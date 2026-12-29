"""Storage of visible push reminders: the `push_reminders` rows and their outbox pushes.

`SqlReminderStore` implements the port `ReminderScheduler` and `ReminderService` work against. The
rules (which reminders are due, how many tests an hour) are decided there and passed in; this
module reads and writes, and queues the matching `r` pushes in the same transaction. Titles are
stored and returned, never logged. The repetition reminder reads the owner's review settings, due
cards and answers of the day through the review store's own queries; it stores a count only.
Whether the owner's day is a calmer one is read through the pace store's own query; nothing about it
is stored here.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Any, cast
from uuid import UUID

from sqlalchemy import ColumnElement, CursorResult, and_, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from sidekick.companion.push_outbox_store import enqueue_reminder_push
from sidekick.companion.push_reminder_models import (
    DueTask,
    NewReminder,
    NoActiveSubscription,
    PendingItem,
    PendingReminders,
    PendingSummary,
    PushTestRateLimited,
    ReminderNotFound,
    ReminderTooOld,
)
from sidekick.companion.push_subscription_store import record_device_event
from sidekick.review.domain.cards import CardSource, ReviewSettings
from sidekick.review.domain.scheduling import CardState, Phase, SchedulableCard
from sidekick.review.persistence import ReviewStore
from sidekick.shared.persistence.models import (
    PushReminderRow,
    PushSubscriptionRow,
    ReviewCardRow,
    TaskRow,
)
from sidekick.shared.persistence.stores.task_parents import task_parents_live
from sidekick.shared.types import new_uuid7
from sidekick.start.persistence import SqlDayPaceStore
from sidekick.tasks.domain import TaskStatus

# The most cards one day can have due: the upper bound of the owner's daily review limit.
MAX_DUE_CARDS = 1000


def _open_live_task() -> list[ColumnElement[bool]]:
    """A task that is neither completed, an ambition, trashed, archived nor under a trashed parent.

    An ambition is never due or reminded of; the domain keeps its dates empty, and this keeps a
    reminder away even from a row that disagrees.
    """

    return [
        TaskRow.status != TaskStatus.COMPLETED.value,
        TaskRow.ambition_since.is_(None),
        TaskRow.trashed_at.is_(None),
        TaskRow.archived_at.is_(None),
        task_parents_live(),
    ]


class SqlReminderStore:
    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._session_factory = session_factory

    def subscribed_owners(self) -> list[UUID]:
        """Owners with at least one active push subscription."""

        with self._session_factory() as session:
            return list(
                session.scalars(
                    select(PushSubscriptionRow.user_id)
                    .where(PushSubscriptionRow.revoked_at.is_(None))
                    .distinct()
                )
            )

    def reminder_exists(self, user_id: UUID, dedup_key: str) -> bool:
        with self._session_factory() as session:
            return (
                session.scalar(
                    select(PushReminderRow.id).where(
                        PushReminderRow.user_id == user_id, PushReminderRow.dedup_key == dedup_key
                    )
                )
                is not None
            )

    def due_tasks(
        self, user_id: UUID, now: datetime, *, lookback: timedelta, lead: timedelta
    ) -> Sequence[DueTask]:
        """Open, live tasks of the owner due between `now - lookback` and `now + lead`."""

        with self._session_factory() as session:
            rows = session.execute(
                select(TaskRow.id, TaskRow.title, TaskRow.due_at, TaskRow.created_at).where(
                    TaskRow.owner_id == user_id,
                    *_open_live_task(),
                    or_(TaskRow.not_before.is_(None), TaskRow.not_before <= now),
                    TaskRow.due_at.is_not(None),
                    TaskRow.due_at >= now - lookback,
                    TaskRow.due_at <= now + lead,
                )
            ).all()
        return [
            # The query keeps only tasks with a due time, which the column type cannot express.
            DueTask(task_id, title, cast(datetime, due_at), created_at)
            for task_id, title, due_at, created_at in rows
        ]

    def calmer_day(self, user_id: UUID, day: date) -> bool:
        """Whether the owner chose the calmer pace for `day`."""

        with self._session_factory.begin() as session:
            return SqlDayPaceStore.read_pace(session, user_id, day) == "calmer"

    def review_settings(self, user_id: UUID) -> ReviewSettings | None:
        """The owner's repetition settings; None when they never changed any (repetition is off)."""

        with self._session_factory() as session:
            return ReviewStore.get_settings(session, user_id)

    def review_due_cards(self, user_id: UUID, before: datetime) -> Sequence[SchedulableCard]:
        """The owner's answered cards in play that are due before `before`, earliest first, at
        most `MAX_DUE_CARDS`. Only what the day's selection needs; nothing a card asks about."""

        with self._session_factory() as session:
            rows = session.execute(
                select(
                    ReviewCardRow.id,
                    ReviewCardRow.fsrs_state,
                    ReviewCardRow.due_at,
                    ReviewCardRow.created_at,
                )
                .where(
                    ReviewCardRow.owner_id == user_id,
                    # The app's count holds fact cards only; so does the phone's.
                    ReviewCardRow.source_kind == CardSource.LIBRARY_FACT.value,
                    ReviewCardRow.fsrs_state != Phase.NEW.value,
                    ReviewCardRow.due_at < before,
                    ReviewCardRow.suspended_at.is_(None),
                    ReviewCardRow.retired_at.is_(None),
                )
                .order_by(ReviewCardRow.due_at, ReviewCardRow.id)
                .limit(MAX_DUE_CARDS)
            ).all()
        return [
            SchedulableCard(card_id, CardState(phase=Phase(phase), due_at=due_at), created_at)
            for card_id, phase, due_at, created_at in rows
        ]

    def review_answers(self, user_id: UUID, since: datetime, until: datetime) -> int:
        """How many answers the owner gave in `[since, until)`."""

        with self._session_factory() as session:
            return ReviewStore.count_answers(session, user_id, since, until)

    def create_reminder(self, user_id: UUID, reminder: NewReminder, now: datetime) -> bool:
        """Create the reminder unless its dedup key exists, and queue its `r` pushes in the same
        transaction. False when it already existed."""

        with self._session_factory.begin() as session:
            created = session.scalar(
                insert(PushReminderRow)
                .values(
                    id=new_uuid7(),
                    user_id=user_id,
                    kind=reminder.kind,
                    task_id=reminder.task_id,
                    dedup_key=reminder.dedup_key,
                    payload_title=reminder.payload_title,
                    summary_today=reminder.summary_today,
                    summary_overdue=reminder.summary_overdue,
                    due_at=reminder.due_at,
                    review_due=reminder.review_due,
                    scheduled_for=reminder.scheduled_for,
                    created_at=now,
                )
                .on_conflict_do_nothing(index_elements=["user_id", "dedup_key"])
                .returning(PushReminderRow.id)
            )
            if created is None:
                return False
            enqueue_reminder_push(session, user_id, created, now=now)
        return True

    def pending(
        self, user_id: UUID, now: datetime, *, max_age: timedelta, limit: int
    ) -> PendingReminders:
        """The owner's unacknowledged reminders scheduled within `max_age`, oldest first, and the
        newest summary. A due reminder is left out when its task was completed, trashed, archived,
        lost a live parent or was given another `due_at`."""

        fresh = and_(
            PushReminderRow.user_id == user_id,
            PushReminderRow.acked_at.is_(None),
            PushReminderRow.scheduled_for >= now - max_age,
            # A snoozed reminder waits for its time.
            PushReminderRow.scheduled_for <= now,
        )
        task_is_current = and_(*_open_live_task(), TaskRow.due_at == PushReminderRow.due_at)
        with self._session_factory() as session:
            rows = [
                (row, version)
                for row, version in session.execute(
                    select(PushReminderRow, TaskRow.version)
                    .outerjoin(TaskRow, TaskRow.id == PushReminderRow.task_id)
                    .where(
                        fresh,
                        PushReminderRow.kind != "summary",
                        or_(PushReminderRow.kind != "due", task_is_current),
                    )
                    .order_by(PushReminderRow.scheduled_for.desc(), PushReminderRow.id.desc())
                    .limit(limit)
                )
            ]
            summary = session.scalar(
                select(PushReminderRow)
                .where(fresh, PushReminderRow.kind == "summary")
                .order_by(PushReminderRow.scheduled_for.desc(), PushReminderRow.id.desc())
                .limit(1)
            )
        rows.reverse()
        return PendingReminders(
            items=tuple(
                PendingItem(
                    row.id,
                    row.kind,
                    row.payload_title or "",
                    row.task_id,
                    row.due_at,
                    version,
                    row.scheduled_for,
                    row.review_due,
                )
                for row, version in rows
            ),
            summary=(
                PendingSummary(summary.id, summary.summary_today or 0, summary.summary_overdue or 0)
                if summary is not None
                else None
            ),
        )

    def acknowledge(self, user_id: UUID, ids: Sequence[UUID], now: datetime) -> int:
        """Mark the owner's own unacknowledged reminders among `ids` shown; returns how many."""

        with self._session_factory.begin() as session:
            result = session.execute(
                update(PushReminderRow)
                .where(
                    PushReminderRow.user_id == user_id,
                    PushReminderRow.id.in_(ids),
                    PushReminderRow.acked_at.is_(None),
                    # A snoozed reminder has not been shown yet this time.
                    PushReminderRow.scheduled_for <= now,
                )
                .values(acked_at=now)
                .execution_options(synchronize_session=False)
            )
        return int(cast(CursorResult[Any], result).rowcount)

    def snooze(
        self,
        user_id: UUID,
        reminder_id: UUID,
        *,
        fired_at: datetime,
        until: datetime,
        max_age: timedelta,
        now: datetime,
    ) -> datetime | None:
        """Schedule the owner's due reminder again at `until` and queue its `r` pushes for then,
        in one transaction; the Task is only read. See `ReminderService.snooze`."""

        with self._session_factory.begin() as session:
            # Locked, so of two presses on the same showing only one moves it.
            row = session.scalar(
                select(PushReminderRow)
                .where(
                    PushReminderRow.id == reminder_id,
                    PushReminderRow.user_id == user_id,
                    PushReminderRow.kind == "due",
                )
                .with_for_update()
            )
            if row is None:
                raise ReminderNotFound
            current = session.scalar(
                select(TaskRow.id).where(
                    TaskRow.id == row.task_id, TaskRow.due_at == row.due_at, *_open_live_task()
                )
            )
            if current is None:
                return None
            # Already snoozed, or a press on an earlier showing: nothing moves, also when the
            # request names the showing that is still to come.
            if row.scheduled_for > now or row.scheduled_for != fired_at:
                return row.scheduled_for
            # Counted from the first showing, so repeated snoozing cannot keep it alive for ever.
            if until >= row.created_at + max_age:
                raise ReminderTooOld
            row.scheduled_for = until
            row.acked_at = None
            enqueue_reminder_push(session, user_id, reminder_id, send_at=until, now=now)
        return until

    def queue_test(
        self,
        user_id: UUID,
        device_id: UUID,
        *,
        title: str,
        now: datetime,
        per_hour: int,
        correlation_id: str | None,
    ) -> None:
        """Queue the device's test reminder and its `r` push, and audit it, in one transaction.

        Raises `PushTestRateLimited` when the device already queued `per_hour` tests in the last
        hour and `NoActiveSubscription` when it has no subscription to send to; nothing is
        written then."""

        prefix = f"t:{device_id}:"
        with self._session_factory.begin() as session:
            # Two simultaneous requests of one device must not both pass the count.
            session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                {"key": f"push-test:{device_id}"},
            )
            recent = session.scalar(
                select(func.count())
                .select_from(PushReminderRow)
                .where(
                    PushReminderRow.user_id == user_id,
                    PushReminderRow.kind == "test",
                    PushReminderRow.dedup_key.startswith(prefix),
                    PushReminderRow.created_at > now - timedelta(hours=1),
                )
            )
            if (recent or 0) >= per_hour:
                raise PushTestRateLimited
            reminder_id = new_uuid7()
            session.add(
                PushReminderRow(
                    id=reminder_id,
                    user_id=user_id,
                    kind="test",
                    dedup_key=f"{prefix}{reminder_id}",
                    payload_title=title,
                    scheduled_for=now,
                    created_at=now,
                )
            )
            session.flush()
            queued = enqueue_reminder_push(
                session, user_id, reminder_id, only_device_id=device_id, now=now
            )
            if not queued:
                raise NoActiveSubscription
            record_device_event(
                session, user_id, "companion.push_test_queued", device_id, correlation_id
            )
