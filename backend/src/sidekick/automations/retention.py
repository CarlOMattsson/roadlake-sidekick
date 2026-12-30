"""What automations do on a timer: empty the text of runs and suggestions once its time is up.

The automation worker calls `purge` next to the other retention.

- A datapoint keeps its id, kind, source and fingerprint, so suggestions still point at it; its
  fields and label are emptied 30 days after it was noted (`DATAPOINT_RETENTION`), and no sooner
  than the time of every suggestion that rests on it is over.
- A suggestion keeps everything but its payload, its proposed payload and its rationale, which are
  erased 30 days after the decision on it, or after it ran out (`SUGGESTION_TEXT_RETENTION`).
  Undo needs only the ids and version of the record it created, and dedupe only its fingerprint.

Each call handles a bounded batch of each and returns counts only.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol

from sidekick.automations.domain.suggestion import SUGGESTION_TEXT_RETENTION
from sidekick.shared.types import TransactionalStore, TxSession

PURGE_BATCH: Final = 500
"""Datapoints, and suggestions, one call empties; a larger backlog is cleared by the next calls."""


class AutomationRetentionStore(TransactionalStore, Protocol):
    def purge_datapoints(self, session: TxSession, now: datetime, limit: int) -> int: ...
    def purge_suggestion_texts(
        self, session: TxSession, *, ended_before: datetime, now: datetime, limit: int
    ) -> int: ...


@dataclass(frozen=True, slots=True)
class RetentionCounts:
    datapoints: int
    suggestions: int


def purge(store: AutomationRetentionStore, now: Callable[[], datetime]) -> RetentionCounts:
    moment = now()

    def run(session: TxSession) -> RetentionCounts:
        return RetentionCounts(
            datapoints=store.purge_datapoints(session, moment, PURGE_BATCH),
            suggestions=store.purge_suggestion_texts(
                session,
                ended_before=moment - SUGGESTION_TEXT_RETENTION,
                now=moment,
                limit=PURGE_BATCH,
            ),
        )

    return store.transaction(run)
