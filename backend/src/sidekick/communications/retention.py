"""What Communications erases on a timer: expired source context and old reviews.

The worker calls `purge` every five minutes. Context text is the owner's own to see for at most 24
hours: a late purge leaks nothing, because every read filters on `expires_at`, but the rows are
erased outright all the same. Reviews older than 90 days are erased; a matter keeps its
`last_checked_at`. Each run handles a bounded batch and only counts are returned, so the caller can
log counts and nothing else. The two later phases add their steps here (the attempt timeout and the
purge of a sent reply's text).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol

from sidekick.communications.sources import REVIEW_RETENTION
from sidekick.shared.types import TransactionalStore, TxSession

PURGE_BATCH: Final = 1000
"""Rows of each kind one run erases; a larger backlog is cleared by the next runs."""
PURGE_SECONDS: Final = 300


class RetentionStore(TransactionalStore, Protocol):
    def purge_expired_context(self, session: TxSession, now: datetime, limit: int) -> int: ...
    def purge_old_reviews(self, session: TxSession, before: datetime, limit: int) -> int: ...


@dataclass(frozen=True, slots=True)
class PurgeCounts:
    context_rows: int
    reviews: int


def purge(store: RetentionStore, now: Callable[[], datetime]) -> PurgeCounts:
    """Erase expired context rows and reviews past their retention, one bounded batch of each."""

    moment = now()

    def run(session: TxSession) -> PurgeCounts:
        return PurgeCounts(
            context_rows=store.purge_expired_context(session, moment, PURGE_BATCH),
            reviews=store.purge_old_reviews(session, moment - REVIEW_RETENTION, PURGE_BATCH),
        )

    return store.transaction(run)
