"""Storage of the pairing window and the requests devices make while it is open (migration 131).

Every method takes an open transaction; `sidekick.companion.pairing_requests` decides what to read
and write. Whatever changes a request first takes the window's row lock (`lock_window`), so a
request, an approval and a new opening never interleave. Nothing here logs, and nothing writes a
secret or a code, only keyed digests.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import cast
from uuid import UUID

from sqlalchemy import CursorResult, delete, exists, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert

from sidekick.shared.persistence.models import (
    CompanionPairingRequestRow,
    CompanionPairingRow,
    CompanionPairingWindowRow,
    UserRow,
)
from sidekick.shared.types import TxSession

WINDOW_ID = 1


@dataclass(frozen=True, slots=True)
class PairingWindow:
    user_id: UUID
    expires_at: datetime
    closed_at: datetime | None

    def is_live(self, now: datetime) -> bool:
        return self.closed_at is None and self.expires_at > now


@dataclass(frozen=True, slots=True)
class StoredRequest:
    """One request as stored. The digest is a keyed digest, never the device's secret."""

    id: UUID
    label: str
    secret_digest: str
    created_at: datetime
    expires_at: datetime
    approved_at: datetime | None


@dataclass(frozen=True, slots=True)
class RequestProgress:
    """A request with the state of the pairing its approval created, if any."""

    id: UUID
    expires_at: datetime
    approved_at: datetime | None
    pairing_expires_at: datetime | None
    pairing_consumed_at: datetime | None
    owner_active: bool


def _stored(row: CompanionPairingRequestRow) -> StoredRequest:
    return StoredRequest(
        id=row.id,
        label=row.label,
        secret_digest=row.secret_digest,
        created_at=row.created_at,
        expires_at=row.expires_at,
        approved_at=row.approved_at,
    )


def lock_window(session: TxSession) -> PairingWindow | None:
    """The window row, held `FOR UPDATE` until the transaction ends; `None` if never opened."""

    row = session.scalar(
        select(CompanionPairingWindowRow)
        .where(CompanionPairingWindowRow.id == WINDOW_ID)
        .with_for_update()
    )
    return None if row is None else PairingWindow(row.user_id, row.expires_at, row.closed_at)


def open_window(session: TxSession, user_id: UUID, now: datetime, expires_at: datetime) -> bool:
    """Open the window for this owner; `False`, and nothing changed, while another owner's is live.

    The condition is part of the statement, so it also holds for two first openings at once, when
    there is no row to lock yet.
    """

    statement = insert(CompanionPairingWindowRow).values(
        id=WINDOW_ID, user_id=user_id, opened_at=now, expires_at=expires_at, closed_at=None
    )
    opened = session.execute(
        statement.on_conflict_do_update(
            index_elements=[CompanionPairingWindowRow.id],
            set_={
                "user_id": statement.excluded.user_id,
                "opened_at": statement.excluded.opened_at,
                "expires_at": statement.excluded.expires_at,
                "closed_at": None,
            },
            where=or_(
                CompanionPairingWindowRow.user_id == user_id,
                CompanionPairingWindowRow.closed_at.is_not(None),
                CompanionPairingWindowRow.expires_at <= now,
            ),
        ).returning(CompanionPairingWindowRow.id)
    ).one_or_none()
    return opened is not None


def close_window(session: TxSession, user_id: UUID, now: datetime) -> None:
    session.execute(
        update(CompanionPairingWindowRow)
        .where(
            CompanionPairingWindowRow.id == WINDOW_ID,
            CompanionPairingWindowRow.user_id == user_id,
            CompanionPairingWindowRow.closed_at.is_(None),
        )
        .values(closed_at=func.greatest(CompanionPairingWindowRow.opened_at, now))
        .execution_options(synchronize_session=False)
    )


def delete_requests(session: TxSession, *, keep: UUID | None = None) -> None:
    """Forget every request, or every one but `keep`."""

    statement = delete(CompanionPairingRequestRow)
    if keep is not None:
        statement = statement.where(CompanionPairingRequestRow.id != keep)
    session.execute(statement.execution_options(synchronize_session=False))


def count_requests(session: TxSession) -> int:
    return session.scalar(select(func.count()).select_from(CompanionPairingRequestRow)) or 0


def request_by_secret(session: TxSession, secret_digest: str) -> StoredRequest | None:
    row = session.scalar(
        select(CompanionPairingRequestRow).where(
            CompanionPairingRequestRow.secret_digest == secret_digest
        )
    )
    return None if row is None else _stored(row)


def digest_is_taken(session: TxSession, secret_digest: str, code_digest: str) -> bool:
    """True if the code belongs to a stored request, or the secret to a pairing already made."""

    return bool(
        session.scalar(
            select(
                or_(
                    exists().where(CompanionPairingRequestRow.code_digest == code_digest),
                    exists().where(CompanionPairingRow.secret_digest == secret_digest),
                )
            )
        )
    )


def add_request(
    session: TxSession,
    *,
    request_id: UUID,
    user_id: UUID,
    label: str,
    secret_digest: str,
    code_digest: str,
    now: datetime,
    expires_at: datetime,
) -> None:
    session.add(
        CompanionPairingRequestRow(
            id=request_id,
            user_id=user_id,
            label=label,
            secret_digest=secret_digest,
            code_digest=code_digest,
            created_at=now,
            expires_at=expires_at,
            approved_at=None,
            pairing_id=None,
        )
    )
    session.flush()


def progress(session: TxSession, secret_digest: str) -> RequestProgress | None:
    """One read: the request with this secret, its pairing, and whether its owner is active."""

    row = session.execute(
        select(
            CompanionPairingRequestRow.id,
            CompanionPairingRequestRow.expires_at,
            CompanionPairingRequestRow.approved_at,
            CompanionPairingRow.expires_at,
            CompanionPairingRow.consumed_at,
            UserRow.active,
        )
        .join(UserRow, UserRow.id == CompanionPairingRequestRow.user_id)
        .outerjoin(
            CompanionPairingRow, CompanionPairingRow.id == CompanionPairingRequestRow.pairing_id
        )
        .where(CompanionPairingRequestRow.secret_digest == secret_digest)
    ).one_or_none()
    return None if row is None else RequestProgress(*row)


def request_by_code(
    session: TxSession, user_id: UUID, code_digest: str, *, lock: bool = False
) -> StoredRequest | None:
    """This owner's request with this code. With `lock` the row is held `FOR UPDATE`, which the
    runtime role may do because it may update the two approval columns."""

    statement = select(CompanionPairingRequestRow).where(
        CompanionPairingRequestRow.user_id == user_id,
        CompanionPairingRequestRow.code_digest == code_digest,
    )
    row = session.scalar(statement.with_for_update() if lock else statement)
    return None if row is None else _stored(row)


def count_other_pending(session: TxSession, user_id: UUID, request_id: UUID, now: datetime) -> int:
    return (
        session.scalar(
            select(func.count())
            .select_from(CompanionPairingRequestRow)
            .where(
                CompanionPairingRequestRow.user_id == user_id,
                CompanionPairingRequestRow.id != request_id,
                CompanionPairingRequestRow.approved_at.is_(None),
                CompanionPairingRequestRow.expires_at > now,
            )
        )
        or 0
    )


def mark_approved(
    session: TxSession, request_id: UUID, code_digest: str, pairing_id: UUID, now: datetime
) -> bool:
    """Approve the request if it is still pending and unexpired, in one conditional UPDATE."""

    result = session.execute(
        update(CompanionPairingRequestRow)
        .where(
            CompanionPairingRequestRow.id == request_id,
            CompanionPairingRequestRow.code_digest == code_digest,
            CompanionPairingRequestRow.approved_at.is_(None),
            CompanionPairingRequestRow.expires_at > now,
        )
        .values(approved_at=now, pairing_id=pairing_id)
        .execution_options(synchronize_session=False)
    )
    return cast("CursorResult[object]", result).rowcount == 1


def delete_pending_request(session: TxSession, user_id: UUID, request_id: UUID) -> bool:
    """Delete this owner's request unless it has been approved; `False` if there was none."""

    result = session.execute(
        delete(CompanionPairingRequestRow)
        .where(
            CompanionPairingRequestRow.id == request_id,
            CompanionPairingRequestRow.user_id == user_id,
            CompanionPairingRequestRow.approved_at.is_(None),
        )
        .execution_options(synchronize_session=False)
    )
    return cast("CursorResult[object]", result).rowcount == 1
