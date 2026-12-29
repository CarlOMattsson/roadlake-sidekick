"""Today's pace: read it, choose it, and drop it when the owner's day is over (ADR-018, section 10).

The day is the owner's calendar day in their zone. The choice needs the Start scopes. It writes no
activity or audit row and logs nothing, and the idempotency record holds the day and the version
only: the payload given to its hash is the same for every choice. So a reused key answers with what
the first use recorded and writes nothing; a changed choice is a new key.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, tzinfo
from typing import Any, Protocol
from uuid import UUID

from sidekick.shared.types import Actor, Clock, IdempotentStore, TransactionalStore, TxSession
from sidekick.start.domain.pace import USUAL, DayPace

READ_SCOPE = "start:read"
WRITE_SCOPE = "start:write"
_OPERATION = "set_day_pace"
# Deliberately without the choice: a hash of it would give the choice away.
_PAYLOAD: dict[str, Any] = {}


class DayPaceStoreProtocol(TransactionalStore, IdempotentStore, Protocol):
    def read_pace(self, session: TxSession, owner_id: UUID, day: date) -> DayPace | None: ...
    def write_pace(self, session: TxSession, owner_id: UUID, day: date, pace: DayPace) -> int: ...
    def prune_paces(self, session: TxSession, today: date) -> int: ...


@dataclass(frozen=True, slots=True)
class TodayPace:
    day: date
    pace: DayPace


class DayPaceService:
    def __init__(self, store: DayPaceStoreProtocol, clock: Clock, zone: tzinfo) -> None:
        self.store = store
        self.clock = clock
        self.zone = zone

    def _today(self) -> date:
        return self.clock.now().astimezone(self.zone).date()

    def today(self, actor: Actor) -> DayPace:
        """The choice for the owner's day; `usual` when none was made."""

        actor.require(READ_SCOPE)
        day = self._today()
        return self.store.transaction(
            lambda session: self.store.read_pace(session, actor.user_id, day) or USUAL
        )

    def choose(self, actor: Actor, pace: DayPace, *, idempotency_key: str) -> TodayPace:
        """Choose today's pace and return the one that holds now."""

        actor.require(WRITE_SCOPE)
        day = self._today()

        def write(session: TxSession) -> TodayPace:
            def execute() -> dict[str, Any]:
                version = self.store.write_pace(session, actor.user_id, day, pace)
                return {"day": day.isoformat(), "version": version}

            self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation=_OPERATION,
                key=idempotency_key,
                payload=_PAYLOAD,
                execute=execute,
                replay=dict,
            )
            return TodayPace(day, self.store.read_pace(session, actor.user_id, day) or USUAL)

        return self.store.transaction(write)

    def prune(self) -> int:
        """Delete every row of a day before the owner's; returns how many went."""

        today = self._today()
        return self.store.transaction(lambda session: self.store.prune_paces(session, today))
