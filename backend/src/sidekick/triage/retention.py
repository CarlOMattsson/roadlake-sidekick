"""What triage does on a timer: expire runs left open and erase the text of ended ones.

The automation worker calls `purge` next to the Communications retention. A reader does not wait
for it to see that a run expired (`TriageRun.effective_state`); the text stays readable in the
database until the worker has erased it, 30 days after the run ended. Each call handles a bounded
batch and returns counts only.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol

from sidekick.shared.types import TransactionalStore, TxSession
from sidekick.triage.domain.run import PURGE_AFTER

RUN_BATCH: Final = 100
"""Runs one call expires or erases; a larger backlog is cleared by the next calls."""


class TriageRetentionStore(TransactionalStore, Protocol):
    def expire_runs(self, session: TxSession, now: datetime, limit: int) -> int: ...
    def purge_ended_runs(
        self, session: TxSession, *, ended_before: datetime, now: datetime, limit: int
    ) -> tuple[int, int]: ...


@dataclass(frozen=True, slots=True)
class TriageCounts:
    runs_expired: int
    runs_purged: int
    items_purged: int


def purge(store: TriageRetentionStore, now: Callable[[], datetime]) -> TriageCounts:
    moment = now()

    def run(session: TxSession) -> TriageCounts:
        expired = store.expire_runs(session, moment, RUN_BATCH)
        runs, items = store.purge_ended_runs(
            session, ended_before=moment - PURGE_AFTER, now=moment, limit=RUN_BATCH
        )
        return TriageCounts(runs_expired=expired, runs_purged=runs, items_purged=items)

    return store.transaction(run)
