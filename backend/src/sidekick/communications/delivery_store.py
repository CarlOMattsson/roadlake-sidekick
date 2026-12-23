"""Attempts to send a draft, read and written owner-filtered.

An attempt is inserted once and only its outcome, and the digest when the text of its draft is
purged, is written after that: the runtime role has no right to change the rest or to delete one.
The database refuses an attempt without a valid approval and a second one that is live, whatever the
caller checked; both answer as a conflict here. An attempt never holds any of the text.
"""

import logging
from collections.abc import Generator, Iterable
from contextlib import contextmanager
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from sidekick.communications.delivery import (
    ATTEMPT_TIMEOUT,
    Delivery,
    DeliveryError,
    Evidence,
    Outcome,
)
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.persistence.models import CommunicationDeliveryRow

LOGGER = logging.getLogger("sidekick.communications.delivery")

_LIVE_ATTEMPT = "uq_communication_deliveries_live"
_DELIVERY_GUARD = "trg_communication_deliveries_guard"
_MESSAGE_REFERENCE = "fk_communication_deliveries_message_reference_owner"


def _known[Code: StrEnum](kind: type[Code], value: str | None, fallback: Code) -> Code | None:
    if value is None:
        return None
    try:
        return kind(value)
    except ValueError:
        LOGGER.warning(
            "communication delivery holds an unknown value",
            extra={"communication_mode": kind.__name__},
        )
        return fallback


def delivery_from_row(row: CommunicationDeliveryRow) -> Delivery:
    return Delivery(
        id=row.id,
        owner_id=row.owner_id,
        draft_id=row.draft_id,
        digest=row.digest,
        client_id=row.client_id,
        started_at=row.started_at,
        outcome=Outcome(row.outcome),
        outcome_at=row.outcome_at,
        evidence=_known(Evidence, row.evidence, Evidence.AGENT_REPORTED),
        message_reference_id=row.message_reference_id,
        error_code=_known(DeliveryError, row.error_code, DeliveryError.OTHER),
        drafted_at=row.drafted_at,
    )


@contextmanager
def _refusals(session: Session) -> Generator[None]:
    """Write what the block changes; what the database refuses about an attempt is a conflict."""

    try:
        with session.begin_nested():
            yield
            session.flush()
    except IntegrityError as error:
        name = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
        if name == _LIVE_ATTEMPT:
            raise ConflictError(
                "another attempt to send the draft is live", reason="delivery_live"
            ) from None
        if name == _DELIVERY_GUARD:
            raise ConflictError("the attempt does not fit the approval or the outcome") from None
        if name == _MESSAGE_REFERENCE:
            raise NotFoundError("the sent message was not found") from None
        # The driver's message quotes the failing row; nothing of it leaves this module.
        raise ValidationError("the attempt breaks a rule of its table") from None


class DeliveryStore:
    """The attempts of a draft. Static and owner-filtered; `SqlCommunicationStore` adds the
    transaction boundary, idempotency and audit."""

    @staticmethod
    def attempts_of(session: Session, owner_id: UUID, draft_id: UUID) -> list[Delivery]:
        """Every attempt made for the draft, newest first."""

        rows = session.scalars(
            select(CommunicationDeliveryRow)
            .where(
                CommunicationDeliveryRow.owner_id == owner_id,
                CommunicationDeliveryRow.draft_id == draft_id,
            )
            .order_by(
                CommunicationDeliveryRow.started_at.desc(), CommunicationDeliveryRow.id.desc()
            )
        )
        return [delivery_from_row(row) for row in rows]

    @staticmethod
    def latest_evidence(
        session: Session, owner_id: UUID, draft_ids: Iterable[UUID]
    ) -> dict[UUID, Evidence]:
        """What the newest attempt of each draft rests on; a draft without an attempt that has an
        outcome is left out. One query for the page, owner-filtered."""

        ids = list(draft_ids)
        if not ids:
            return {}
        rows = session.execute(
            select(CommunicationDeliveryRow.draft_id, CommunicationDeliveryRow.evidence)
            .where(
                CommunicationDeliveryRow.owner_id == owner_id,
                CommunicationDeliveryRow.draft_id.in_(ids),
            )
            .distinct(CommunicationDeliveryRow.draft_id)
            .order_by(
                CommunicationDeliveryRow.draft_id,
                CommunicationDeliveryRow.started_at.desc(),
                CommunicationDeliveryRow.id.desc(),
            )
        ).tuples()
        known = {
            draft_id: _known(Evidence, stored, Evidence.AGENT_REPORTED) for draft_id, stored in rows
        }
        return {draft_id: found for draft_id, found in known.items() if found is not None}

    @staticmethod
    def drafted_times(
        session: Session, owner_id: UUID, draft_ids: Iterable[UUID]
    ) -> dict[UUID, datetime]:
        """When each draft was last saved at its service; one never saved there is left out."""

        ids = list(draft_ids)
        if not ids:
            return {}
        rows = session.execute(
            select(CommunicationDeliveryRow.draft_id, func.max(CommunicationDeliveryRow.drafted_at))
            .where(
                CommunicationDeliveryRow.owner_id == owner_id,
                CommunicationDeliveryRow.draft_id.in_(ids),
                CommunicationDeliveryRow.drafted_at.is_not(None),
            )
            .group_by(CommunicationDeliveryRow.draft_id)
        ).tuples()
        return {draft_id: saved_at for draft_id, saved_at in rows if saved_at is not None}

    @staticmethod
    def get_attempt(
        session: Session, owner_id: UUID, attempt_id: UUID, *, lock: bool = False
    ) -> Delivery:
        """One attempt by id. The caller that will write locks the draft first, then the attempt."""

        statement = select(CommunicationDeliveryRow).where(
            CommunicationDeliveryRow.id == attempt_id,
            CommunicationDeliveryRow.owner_id == owner_id,
        )
        if lock:
            statement = statement.with_for_update().execution_options(populate_existing=True)
        row = session.scalar(statement)
        if row is None:
            raise NotFoundError("communication delivery not found")
        return delivery_from_row(row)

    @staticmethod
    def add_attempt(session: Session, attempt: Delivery) -> None:
        """Insert the attempt. Write it while the draft still is `approved`, before the draft moves
        to `delivery_pending` in the same transaction: the database compares the two."""

        with _refusals(session):
            session.add(
                CommunicationDeliveryRow(
                    id=attempt.id,
                    owner_id=attempt.owner_id,
                    draft_id=attempt.draft_id,
                    digest=attempt.digest,
                    client_id=attempt.client_id,
                    started_at=attempt.started_at,
                    outcome=attempt.outcome.value,
                )
            )

    @staticmethod
    def save_outcome(session: Session, attempt: Delivery) -> None:
        """Write what became of an attempt; nothing else of it can change."""

        row = session.scalar(
            select(CommunicationDeliveryRow)
            .where(
                CommunicationDeliveryRow.id == attempt.id,
                CommunicationDeliveryRow.owner_id == attempt.owner_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            raise NotFoundError("communication delivery not found")
        with _refusals(session):
            row.outcome = attempt.outcome.value
            row.outcome_at = attempt.outcome_at
            row.evidence = None if attempt.evidence is None else attempt.evidence.value
            row.error_code = None if attempt.error_code is None else attempt.error_code.value
            row.message_reference_id = attempt.message_reference_id
            row.drafted_at = attempt.drafted_at

    @staticmethod
    def overdue_attempts(session: Session, now: datetime, limit: int) -> list[tuple[UUID, UUID]]:
        """The owner and the draft of at most `limit` attempts of any owner (the worker's job) that
        nobody reported on in time, oldest first. Nothing is locked: the caller looks again once it
        holds the draft."""

        rows = session.execute(
            select(CommunicationDeliveryRow.owner_id, CommunicationDeliveryRow.draft_id)
            .where(
                CommunicationDeliveryRow.outcome == Outcome.PENDING.value,
                CommunicationDeliveryRow.started_at <= now - ATTEMPT_TIMEOUT,
            )
            .order_by(CommunicationDeliveryRow.started_at, CommunicationDeliveryRow.id)
            .limit(limit)
        )
        return [(owner_id, draft_id) for owner_id, draft_id in rows.tuples()]

    @staticmethod
    def clear_digests(session: Session, owner_id: UUID, draft_id: UUID) -> None:
        session.execute(
            update(CommunicationDeliveryRow)
            .where(
                CommunicationDeliveryRow.owner_id == owner_id,
                CommunicationDeliveryRow.draft_id == draft_id,
                CommunicationDeliveryRow.digest.is_not(None),
            )
            .values(digest=None)
        )
