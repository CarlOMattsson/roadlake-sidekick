"""What Communications does on a timer: erase what is past its time and settle silent attempts.

The worker calls the three steps every five minutes. Some instances run no worker, so no reader
relies on the first two: every read filters source context on `expires_at`, and an attempt nobody
reported on reads as unknown from the moment it times out (`delivery_as_of`). The text of a sent
reply is the exception: it can be read until a worker has erased it.

`purge` erases expired source context and reviews older than 90 days; a matter keeps its
`last_checked_at`. `settle_silent_attempts` writes an overdue attempt down as unknown, and nothing
is tried again. `purge_sent_texts` erases the text of a reply
sent, or saved as a draft at the service, 24 hours ago when the matter's source is reference only,
with its attachments and the digests that could confirm a guess of it.

Each run handles a bounded batch and only counts are returned, so the caller can log counts and
nothing else. The last two take one draft at a time, in a transaction of its own and under the locks
every other writer takes, and look again once they hold them: where a second worker or a report came
first, there is nothing left to do.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Protocol
from uuid import UUID

from sidekick.communications.delivery import purge_sent_text, sent_text_expires_at
from sidekick.communications.delivery_service import (
    DeliveryStoreProtocol,
    lock_draft,
    write_time_out,
)
from sidekick.communications.domain import Draft, SourceKind
from sidekick.communications.sources import REVIEW_RETENTION, ContextPolicy
from sidekick.shared.errors import NotFoundError
from sidekick.shared.errors.core import SidekickError
from sidekick.shared.types import TransactionalStore, TxSession

PURGE_BATCH: Final = 1000
"""Rows of each kind one run erases; a larger backlog is cleared by the next runs."""
DRAFT_BATCH: Final = 100
"""Drafts one run settles, and erases the text of, in one transaction each."""
PURGE_SECONDS: Final = 300


class RetentionStore(TransactionalStore, Protocol):
    def purge_expired_context(self, session: TxSession, now: datetime, limit: int) -> int: ...
    def purge_old_reviews(self, session: TxSession, before: datetime, limit: int) -> int: ...


class DraftRetentionStore(DeliveryStoreProtocol, Protocol):
    def overdue_attempts(
        self, session: TxSession, now: datetime, limit: int
    ) -> list[tuple[UUID, UUID]]: ...
    def expired_sent_texts(
        self, session: TxSession, now: datetime, kept: Collection[SourceKind], limit: int
    ) -> list[tuple[UUID, UUID]]: ...
    def save_purged_draft(
        self, session: TxSession, draft: Draft, expected_version: int
    ) -> None: ...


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


def settle_silent_attempts(
    store: DraftRetentionStore, now: Callable[[], datetime], correlation_id: str
) -> int:
    """Write down as unknown the attempts nobody reported on in time; returns how many."""

    def settle(session: TxSession, owner_id: UUID, draft_id: UUID) -> bool:
        _, draft = lock_draft(store, session, owner_id, draft_id, include_trashed=True)
        return write_time_out(store, session, draft, now(), correlation_id) is not draft

    found = store.transaction(lambda session: store.overdue_attempts(session, now(), DRAFT_BATCH))
    return _one_by_one(store, found, settle)


def purge_sent_texts(
    store: DraftRetentionStore,
    now: Callable[[], datetime],
    policy_of: Callable[[SourceKind], ContextPolicy],
) -> int:
    """Erase the text of replies past their time, sent or saved as a draft at the service; returns
    how many. The matter keeps its place in the queue: nothing happened that the owner needs to
    look at."""

    kept = [kind for kind in SourceKind if policy_of(kind) is not ContextPolicy.REFERENCE_ONLY]

    def erase(session: TxSession, owner_id: UUID, draft_id: UUID) -> bool:
        item, draft = lock_draft(store, session, owner_id, draft_id, include_trashed=True)
        moment = now()
        attempts = store.attempts_of(session, owner_id, draft_id)
        drafted_at = attempts[0].drafted_at if attempts else None
        expires_at = sent_text_expires_at(draft, policy_of(item.source_kind), drafted_at)
        if expires_at is None or moment < expires_at:
            return False
        purged = purge_sent_text(draft, now=moment, drafted_at=drafted_at)
        store.save_purged_draft(session, purged, draft.version)
        return True

    found = store.transaction(
        lambda session: store.expired_sent_texts(session, now(), kept, DRAFT_BATCH)
    )
    return _one_by_one(store, found, erase)


def _one_by_one(
    store: TransactionalStore,
    found: Iterable[tuple[UUID, UUID]],
    step: Callable[[TxSession, UUID, UUID], bool],
) -> int:
    """Take each draft in a transaction of its own and count those that changed. A draft that was
    erased meanwhile is passed over. One that is refused does not keep the others waiting: the
    refusal is raised when all have had their turn."""

    changed = 0
    refusal: SidekickError | None = None
    for owner_id, draft_id in found:

        def run(session: TxSession, owner: UUID = owner_id, draft: UUID = draft_id) -> bool:
            return step(session, owner, draft)

        try:
            changed += store.transaction(run)
        except NotFoundError:
            continue
        except SidekickError as error:
            refusal = refusal or error
    if refusal is not None:
        raise refusal
    return changed
