"""The times the turn of a matter is derived from, read and written owner-filtered.

What became of a reply is read from the attempts. What was noted of a matter (`TurnNote`) is kept
as an audit event of ids and closed words, so it needs no column: the audit table is append-only and
never purged.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import and_, func, literal, select
from sqlalchemy.orm import Session

from sidekick.communications.delivery import Outcome
from sidekick.communications.domain import DraftState
from sidekick.communications.turn import NO_FACTS, TurnFacts, TurnNote
from sidekick.shared.change_source import current_change_source
from sidekick.shared.persistence.models import (
    AuditEventRow,
    CommunicationDeliveryRow,
    CommunicationDraftRow,
)
from sidekick.shared.types import new_uuid7

_TARGET: Final = "communication_item"
_EVENT: Final = {note: f"{_TARGET}.{note.value}" for note in TurnNote}


class TurnStore:
    @staticmethod
    def record_note(
        session: Session,
        owner_id: UUID,
        item_id: UUID,
        note: TurnNote,
        at: datetime,
        correlation_id: str | None,
    ) -> None:
        """Note this of the matter, at the service's own time: it is compared with the times of
        the attempts."""

        session.add(
            AuditEventRow(
                id=new_uuid7(),
                actor_id=owner_id,
                event=_EVENT[note],
                outcome="success",
                reason=None,
                correlation_id=correlation_id,
                target_type=_TARGET,
                target_id=item_id,
                related_id=None,
                source=current_change_source(),
                occurred_at=at,
            )
        )

    @staticmethod
    def turn_facts(
        session: Session,
        owner_id: UUID,
        item_ids: Collection[UUID],
        *,
        given_them: Collection[UUID] = (),
        deferred: Collection[UUID] = (),
    ) -> dict[UUID, TurnFacts]:
        """The times of each of the matters.

        Only the notes that can change an answer are read: when a matter was given to the owner,
        for those with an attempt that has not failed; when it was given to another and when it was
        put off, for those named in `given_them` and `deferred`.
        """

        if not item_ids:
            return {}
        delivery = CommunicationDeliveryRow
        # A reply that was saved at its service was sent by the owner some time between that and
        # the report; any other left when its attempt was taken, however late it was settled.
        from_ = func.coalesce(delivery.drafted_at, delivery.started_at)
        sent = delivery.outcome == Outcome.SENT.value
        discarded_unknown = and_(
            delivery.outcome == Outcome.UNKNOWN.value,
            CommunicationDraftRow.state == DraftState.CANCELLED.value,
        )
        attempts: dict[UUID, TurnFacts] = {
            item_id: TurnFacts(
                sent_at=max(filter(None, (drafted_sent_at, sent_from)), default=None),
                reported_at=reported_at,
                sent_from=sent_from,
                attempted_from=attempted_from,
                discarded_unknown_at=discarded_at,
            )
            for (
                item_id,
                drafted_sent_at,
                reported_at,
                sent_from,
                attempted_from,
                discarded_at,
            ) in session.execute(
                select(
                    CommunicationDraftRow.item_id,
                    func.max(delivery.outcome_at).filter(sent, delivery.drafted_at.is_not(None)),
                    func.max(delivery.outcome_at).filter(sent),
                    func.max(from_).filter(sent),
                    func.max(from_),
                    func.max(delivery.outcome_at).filter(discarded_unknown),
                )
                .join(delivery, delivery.draft_id == CommunicationDraftRow.id)
                .where(
                    CommunicationDraftRow.owner_id == owner_id,
                    delivery.owner_id == owner_id,
                    CommunicationDraftRow.item_id.in_(item_ids),
                    delivery.outcome != Outcome.FAILED.value,
                )
                .group_by(CommunicationDraftRow.item_id)
            )
        }
        wanted: dict[TurnNote, set[UUID]] = {
            TurnNote.GIVEN_ME: set(attempts),
            TurnNote.ASSISTANT_GIVEN_ME: set(attempts),
            TurnNote.GIVEN_THEM: set(given_them),
            TurnNote.DEFERRED: set(deferred),
        }
        asked = [_EVENT[note] for note, ids in wanted.items() if ids]
        noted: dict[tuple[UUID | None, str], datetime] = {}
        if asked:
            rows = session.execute(
                select(
                    AuditEventRow.target_id,
                    AuditEventRow.event,
                    func.max(AuditEventRow.occurred_at),
                )
                .where(
                    AuditEventRow.actor_id == owner_id,
                    # Written into the statement: the partial index serves only a plan that
                    # knows the value.
                    AuditEventRow.target_type == literal(_TARGET, literal_execute=True),
                    AuditEventRow.event.in_(asked),
                    AuditEventRow.target_id.in_({one for ids in wanted.values() for one in ids}),
                )
                .group_by(AuditEventRow.target_id, AuditEventRow.event)
            )
            noted = {(item_id, event): at for item_id, event, at in rows}
        facts: dict[UUID, TurnFacts] = {}
        for item_id in item_ids:
            facts[item_id] = replace(
                attempts.get(item_id, NO_FACTS),
                given_me_at=noted.get((item_id, _EVENT[TurnNote.GIVEN_ME])),
                assistant_given_me_at=noted.get((item_id, _EVENT[TurnNote.ASSISTANT_GIVEN_ME])),
                given_them_at=noted.get((item_id, _EVENT[TurnNote.GIVEN_THEM])),
                deferred_at=noted.get((item_id, _EVENT[TurnNote.DEFERRED])),
            )
        return facts
