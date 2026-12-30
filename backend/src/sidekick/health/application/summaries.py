"""Uploading and reading measured days (ADR-018, sections 2 to 5 and 9).

The phone sends one integer per category and day under the consent it was queued with. A later
reading of a day wins, a day that disappeared at the source is deleted, and nothing about a
value is recorded outside the health tables.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, tzinfo
from uuid import UUID

from sidekick.health.application.data import HealthData
from sidekick.health.application.gate import HealthGate, SeenSequence
from sidekick.health.application.guard import GuardService
from sidekick.health.application.ports import SummaryStore
from sidekick.health.application.retention import first_open_day, today_in
from sidekick.health.domain.categories import (
    MAX_BATCH_DAYS,
    MAX_SESSIONS,
    MEASURED,
    MEASURES,
    Category,
    Purpose,
    is_source_package,
    ordered_kinds,
    storage_purpose,
)
from sidekick.health.domain.consent import (
    READ_SCOPE,
    WRITE_SCOPE,
    require_owner_actor,
)
from sidekick.health.domain.records import DaySummary
from sidekick.shared.errors import ConflictError
from sidekick.shared.errors.core import ValidationError
from sidekick.shared.types import Actor, Clock, TxSession

# How far ahead of the server a phone's clock may be before its reading time is not believed.
CLOCK_SKEW = timedelta(minutes=5)


@dataclass(frozen=True, slots=True)
class Batch:
    """One upload of one category, queued under `consent_id`."""

    category: Category
    consent_id: UUID
    rows: Sequence[DaySummary] = ()
    removed: Sequence[date] = ()


@dataclass(frozen=True, slots=True)
class BatchResult:
    """The days written and removed; no values, so that a retry can be answered from them."""

    days: tuple[date, ...]
    removed: tuple[date, ...]


class SummaryService:
    def __init__(
        self,
        store: SummaryStore,
        data: HealthData,
        guard: GuardService,
        clock: Clock,
        zone: tzinfo,
        *,
        claude_may_read: bool,
    ) -> None:
        self._store = store
        self._data = data
        self._guard = guard
        self._gate = HealthGate(store, guard)
        self._clock = clock
        self._zone = zone
        # The operator's brake on measured data (section 11).
        self._claude_may_read = claude_may_read

    def upload(
        self,
        actor: Actor,
        device_id: UUID,
        batch: Batch,
        *,
        key: str,
        seen: SeenSequence | None = None,
    ) -> BatchResult:
        require_owner_actor(actor, WRITE_SCOPE)
        rows = self._checked(batch)
        removed = tuple(sorted(set(batch.removed)))
        self._gate.begin(seen)
        category = batch.category
        # No value in the payload: the recorded hash must not be guessable from the values.
        written = [row.day.isoformat() for row in rows]
        gone = [day.isoformat() for day in removed]
        payload = {"consent_id": str(batch.consent_id), "days": written, "removed": gone}

        def write(session: TxSession) -> dict[str, list[str]]:
            def execute() -> dict[str, list[str]]:
                consent = self._gate.require_upload(
                    session,
                    actor.user_id,
                    storage_purpose(category),
                    device_id=device_id,
                    consent_id=batch.consent_id,
                )
                for row in rows:
                    self._store.save_day(
                        session,
                        actor.user_id,
                        category,
                        row,
                        stored_at=self._clock.now(),
                        consent_id=consent.consent_id,
                    )
                for day in removed:
                    if self._data.delete_day(session, actor.user_id, category, day):
                        self._guard.record(
                            session, actor.user_id, storage_purpose(category), day=day
                        )
                return {"days": written, "removed": gone}

            return self._store.idempotent(
                session,
                actor_id=actor.user_id,
                operation=f"health_put_{category.value}",
                key=key,
                payload=payload,
                execute=execute,
                replay=dict,
            )

        record = self._store.transaction(write)
        if removed:
            self._guard.flush()
        return BatchResult(
            tuple(date.fromisoformat(day) for day in record["days"]),
            tuple(date.fromisoformat(day) for day in record["removed"]),
        )

    def history(
        self,
        actor: Actor,
        category: Category,
        first: date,
        last: date,
        *,
        seen: SeenSequence | None = None,
    ) -> list[DaySummary]:
        """The days `first` to `last` of one measured category that are still kept."""

        require_owner_actor(actor, READ_SCOPE)
        _require_measured(category)
        self._gate.begin(seen)
        first = max(first, first_open_day(today_in(self._clock, self._zone)))

        def read(session: TxSession) -> Sequence[DaySummary]:
            self._gate.refuse_held(session, actor.user_id)
            self._gate.require_consent(session, actor.user_id, storage_purpose(category))
            return self._store.days(session, actor.user_id, category, first, last)

        return list(self._store.transaction(read))

    def shared_with_claude(
        self, actor: Actor, categories: Sequence[Category], first: date, last: date
    ) -> dict[Category, list[DaySummary]]:
        """The kept days of those of `categories` that are collected, for Claude.

        `not_shared` without the owner's consent for Claude, with the operator's brake on, or
        while the data is held; it says nothing about what is stored (sections 7 and 11).
        """

        require_owner_actor(actor, READ_SCOPE)
        for category in categories:
            _require_measured(category)
        self._gate.begin()
        first = max(first, first_open_day(self.today()))

        def read(session: TxSession) -> dict[Category, list[DaySummary]]:
            self._require_claude(session, actor.user_id)
            collected = {
                item.purpose
                for item in self._store.consents(session, actor.user_id)
                if item.allows_reading
            }
            return {
                category: list(self._store.days(session, actor.user_id, category, first, last))
                for category in categories
                if storage_purpose(category) in collected
            }

        return self._store.transaction(read)

    def today(self) -> date:
        """The owner's calendar day."""

        return today_in(self._clock, self._zone)

    def _require_claude(self, session: TxSession, owner_id: UUID) -> None:
        if not self._claude_may_read or self._gate.held(session, owner_id):
            raise ConflictError(reason="not_shared")
        self._gate.require_claude_consent(session, owner_id, Purpose.CLAUDE_MEASURED)

    def _checked(self, batch: Batch) -> list[DaySummary]:
        """The rows in day order, or a refusal that names no value."""

        _require_measured(batch.category)
        if len(batch.rows) > MAX_BATCH_DAYS or len(batch.removed) > MAX_BATCH_DAYS:
            raise ValidationError("too many days in one upload")
        days = [row.day for row in batch.rows]
        if len(set(days)) != len(days) or set(days) & set(batch.removed):
            raise ValidationError("a day appears twice in the upload")
        today = today_in(self._clock, self._zone)
        earliest = first_open_day(today)
        if any(day > today for day in batch.removed):
            raise ValidationError("a removed day is after today")
        if any(not earliest <= day <= today for day in days):
            raise ValidationError("a day is outside what is kept")
        now = self._clock.now()
        return [
            _checked_row(batch.category, _not_from_the_future(row, now))
            for row in sorted(batch.rows, key=lambda item: item.day)
        ]


def _not_from_the_future(row: DaySummary, now: datetime) -> DaySummary:
    """A later reading replaces an earlier one, so a reading dated ahead by a wrong clock would
    keep every correct one out of that day."""

    return replace(row, read_at=now) if row.read_at > now + CLOCK_SKEW else row


def _require_measured(category: Category) -> None:
    if category not in MEASURED:
        raise ValidationError("not a measured category")


def _checked_row(category: Category, row: DaySummary) -> DaySummary:
    measure = MEASURES[category]
    if not measure.minimum <= row.value <= measure.maximum:
        raise ValidationError("a value is outside the bounds of the category")
    if row.basis not in measure.bases:
        raise ValidationError("the basis does not belong to the category")
    if not is_source_package(row.source):
        raise ValidationError("the source is not an app package")
    exercise = category is Category.EXERCISE
    if exercise != (row.sessions is not None) or exercise != bool(row.kinds):
        raise ValidationError("sessions and kinds belong to exercise, and it needs both")
    if row.sessions is not None and not 1 <= row.sessions <= MAX_SESSIONS:
        raise ValidationError("the number of sessions is out of bounds")
    if row.kinds is None:
        return row
    return DaySummary(
        row.day,
        row.value,
        row.basis,
        row.source,
        row.read_at,
        row.sessions,
        ordered_kinds(row.kinds),
    )
