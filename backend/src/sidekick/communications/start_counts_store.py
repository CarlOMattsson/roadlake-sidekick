"""What the Start view says about Communications: two counts, read in one statement.

Start shows only numbers here, never a title, a note or a name, so nothing is loaded into memory:
the database counts. The two counts follow the room's own overview (`counts_of` in `application`):
a matter counts when it is live (not in the trash), not resolved and open as of `now`, where a
deferred matter whose day has come is open again. Nothing is written and nothing is logged.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from sidekick.communications.domain import ItemState, Responsibility
from sidekick.shared.observability import TelemetryPort
from sidekick.shared.persistence.models import CommunicationItemRow
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor

READ_SCOPE: Final = "communications:read"


@dataclass(frozen=True, slots=True)
class CommunicationStartCounts:
    waiting_on_me: int
    """Open matters the owner has to act on (`responsibility = me`)."""
    follow_up_due: int
    """Open matters whose follow-up day is today or earlier, whoever has to act."""


def _open_as_of(now: datetime) -> ColumnElement[bool]:
    """Open, or deferred with its day passed: the state `effective_state` reads."""

    return or_(
        CommunicationItemRow.state == ItemState.OPEN.value,
        and_(
            CommunicationItemRow.state == ItemState.DEFERRED.value,
            CommunicationItemRow.deferred_until <= now,
        ),
    )


class CommunicationStartCounter(StoreBase):
    """Counts the owner's matters for the Start view. Needs `communications:read`."""

    def __init__(
        self, session_factory: sessionmaker[Session], telemetry: TelemetryPort | None = None
    ) -> None:
        super().__init__(session_factory, telemetry)

    def counts(self, actor: Actor, *, now: datetime, today: date) -> CommunicationStartCounts:
        actor.require(READ_SCOPE)
        return self.transaction(lambda session: self._counts(session, actor.user_id, now, today))

    @staticmethod
    def _counts(
        session: Session, owner_id: UUID, now: datetime, today: date
    ) -> CommunicationStartCounts:
        waiting, due = session.execute(
            select(
                func.count().filter(CommunicationItemRow.responsibility == Responsibility.ME.value),
                func.count().filter(CommunicationItemRow.follow_up_on <= today),
            ).where(
                CommunicationItemRow.owner_id == owner_id,
                CommunicationItemRow.trashed_at.is_(None),
                _open_as_of(now),
            )
        ).one()
        return CommunicationStartCounts(waiting_on_me=waiting, follow_up_due=due)
