"""Pure recurring-task schedules.

The schedule is deliberately small and explicit. It describes when the next
occurrence should be due; it never creates rows or performs I/O.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, tzinfo
from typing import Any, TypedDict

from sidekick.shared.errors import ValidationError

# Stepping a monthly rule past a long-overdue due date stops after a century of months.
_MAX_MONTHLY_STEPS = 1200

# A fixed-calendar rule starts at a step that is already at or before today, so the first
# occurrence after now is at most a step or two further on.
_FIXED_LOOKAHEAD = 4

FREQUENCIES = frozenset({"daily", "weekly", "monthly", "yearly"})

# What the next due date counts from: the completion (the default, and what every rule stored
# before the mode existed means) or the schedule itself, whenever the Task is completed.
FROM_COMPLETION = "from_completion"
FIXED_CALENDAR = "fixed_calendar"
MODES = frozenset({FROM_COMPLETION, FIXED_CALENDAR})


class RecurrenceData(TypedDict):
    """A rule as `RecurrenceRule.to_data` serialises it: plain JSON values."""

    frequency: str
    interval: int
    weekdays: list[int]
    day_of_month: int | None
    last_weekday: bool
    until: str | None
    mode: str


def _at_time_of(day: datetime, due_at: datetime | None, zone: tzinfo) -> datetime:
    """`day` (in the owner's zone) set to the wall-clock time of the due date in `zone`.

    A task due at 23:59 stays due at 23:59, and a clock change does not move it. Without a due
    date the day keeps the time it has.
    """

    if due_at is None:
        return day
    clock = due_at.astimezone(zone)
    return day.replace(
        hour=clock.hour, minute=clock.minute, second=clock.second, microsecond=clock.microsecond
    )


@dataclass(frozen=True, slots=True)
class RecurrenceRule:
    frequency: str
    interval: int = 1
    weekdays: tuple[int, ...] = ()
    day_of_month: int | None = None
    last_weekday: bool = False
    until: date | None = None
    mode: str = FROM_COMPLETION

    def __post_init__(self) -> None:
        if self.frequency not in FREQUENCIES:
            raise ValidationError("unsupported recurrence frequency")
        if self.mode not in MODES:
            raise ValidationError("unsupported recurrence mode")
        if not 1 <= self.interval <= 12:
            raise ValidationError("recurrence interval must be between 1 and 12")
        if len(set(self.weekdays)) != len(self.weekdays) or any(
            weekday < 0 or weekday > 6 for weekday in self.weekdays
        ):
            raise ValidationError("recurrence weekdays must be unique values from 0 to 6")
        if len(self.weekdays) > 7:
            raise ValidationError("recurrence may contain at most seven weekdays")
        if self.frequency != "weekly" and self.weekdays:
            raise ValidationError("weekdays are only supported for weekly recurrence")
        if self.day_of_month is not None and not 1 <= self.day_of_month <= 31:
            raise ValidationError("recurrence day of month must be between 1 and 31")
        if self.frequency != "monthly" and self.day_of_month is not None:
            raise ValidationError("day of month is only supported for monthly recurrence")
        if self.last_weekday and self.frequency != "monthly":
            raise ValidationError("the last weekday is only supported for monthly recurrence")
        if self.last_weekday and self.day_of_month is not None:
            raise ValidationError("the last weekday and a day of month cannot be combined")

    @classmethod
    def from_data(cls, value: Mapping[str, Any] | None) -> "RecurrenceRule | None":
        if value is None:
            return None
        until = value.get("until")
        return cls(
            frequency=str(value["frequency"]),
            interval=int(value.get("interval", 1)),
            weekdays=tuple(int(item) for item in value.get("weekdays", ())),
            day_of_month=(int(value["day_of_month"]) if value.get("day_of_month") else None),
            last_weekday=bool(value.get("last_weekday", False)),
            until=(
                until if isinstance(until, date) else date.fromisoformat(until) if until else None
            ),
            # A rule stored before the mode existed has no such key and keeps its old meaning.
            mode=str(value.get("mode") or FROM_COMPLETION),
        )

    def to_data(self) -> RecurrenceData:
        return {
            "frequency": self.frequency,
            "interval": self.interval,
            "weekdays": list(self.weekdays),
            "day_of_month": self.day_of_month,
            "last_weekday": self.last_weekday,
            "until": self.until.isoformat() if self.until else None,
            "mode": self.mode,
        }

    def next_due_at(
        self, anchor: datetime, zone: tzinfo = UTC, due_at: datetime | None = None
    ) -> datetime | None:
        """Return the next occurrence, at the due date's wall-clock time in `zone`.

        The date counts from the anchor (the completion). The time of day is that of `due_at`
        when the Task has one, so a Task due at 23:59 stays due at 23:59; without `due_at` it is
        the anchor's. Weekdays, the day of the month, `until` and the wall-clock time are all read
        in the owner's zone, so a Task completed at 00:30 Stockholm on a Monday recurs on the
        right weekday although that instant is still Sunday in UTC, and a clock change does not
        move the time. The result is in UTC.

        A monthly rule counts its interval from the month the Task was due (`due_at`), so the
        next occurrence is always in a later month than the one just completed. A due date that
        has been passed for months is stepped forward by the interval until the occurrence falls
        after the completion day (the same day counts as passed). With no day of its own it keeps
        the day the Task was due. Without `due_at` the anchor supplies both month and day. The
        last weekday of the month is the last Monday to Friday, so a month that ends on a weekend
        lands on the Friday before.

        A fixed-calendar rule ignores when the Task was completed, except that the result is
        never in the past: see `_next_fixed`.
        """

        anchor = anchor.astimezone(zone)
        if self.mode == FIXED_CALENDAR:
            base = due_at.astimezone(zone) if due_at is not None else anchor
            fixed = self._next_fixed(anchor, base, zone)
            if fixed is None or (self.until is not None and fixed.date() > self.until):
                return None
            return fixed.astimezone(UTC)
        candidate = anchor
        if self.frequency == "daily":
            candidate = anchor + timedelta(days=self.interval)
        elif self.frequency == "weekly":
            if not self.weekdays:
                candidate = anchor + timedelta(days=7 * self.interval)
            elif self.interval > 1:
                # Stay in the anchor's week while an allowed weekday is still ahead of the
                # anchor; otherwise jump `interval` weeks and take the earliest allowed weekday.
                week_start = anchor.date() - timedelta(days=anchor.weekday())
                later = [day for day in self.weekdays if day > anchor.weekday()]
                if later:
                    candidate_date = week_start + timedelta(days=min(later))
                else:
                    candidate_date = (
                        week_start
                        + timedelta(weeks=self.interval)
                        + timedelta(days=min(self.weekdays))
                    )
                candidate = anchor.replace(
                    year=candidate_date.year,
                    month=candidate_date.month,
                    day=candidate_date.day,
                )
            else:
                for days_ahead in range(1, 7 * self.interval + 8):
                    possible = anchor + timedelta(days=days_ahead)
                    if possible.weekday() in self.weekdays:
                        candidate = possible
                        break
        elif self.frequency == "monthly":
            # Count the months from the one the Task was due in, so completing early or late
            # never repeats or skips a month; without a due date the completion month stands.
            # An occurrence on or before the completion day has already passed and is skipped.
            base = due_at.astimezone(zone) if due_at is not None else anchor
            for steps in range(1, _MAX_MONTHLY_STEPS + 1):
                candidate = self._monthly_candidate(anchor, base, steps * self.interval)
                if candidate.date() > anchor.date():
                    break
        elif self.frequency == "yearly":
            year = anchor.year + self.interval
            try:
                candidate = anchor.replace(year=year)
            except ValueError:  # 29 February
                candidate = anchor.replace(year=year, day=28)
        candidate = _at_time_of(candidate, due_at, zone)
        if self.until is not None and candidate.date() > self.until:
            return None
        return candidate.astimezone(UTC)

    def _next_fixed(self, now: datetime, base: datetime, zone: tzinfo) -> datetime | None:
        """The first occurrence of the schedule after both `base` and `now`.

        `base` is the due date the Task had (the completion when it had none) and sets the
        schedule's grid: its wall-clock time, its day, its week for an interval above one. An
        occurrence that has already passed is skipped rather than reopened overdue, so a Task
        completed late lands on the next future occurrence; one completed early still moves a
        whole step past `base`, so nothing is repeated or skipped. A Task due on 29 February
        moves to the 28th in a year without one; the rule stores no origin date, so it stays
        there. All arguments are in the owner's zone; instants are compared in UTC.
        """

        floor = now.astimezone(UTC)
        if self.frequency == "weekly" and self.weekdays:
            return self._next_fixed_weekday(floor, base, zone)
        period = {
            "daily": self.interval,
            "weekly": 7 * self.interval,
            "monthly": self.interval,
            "yearly": self.interval,
        }[self.frequency]
        # Every step before this one falls on a day before today, so it cannot be the answer.
        if self.frequency == "daily" or self.frequency == "weekly":
            elapsed = (now.date() - base.date()).days
        elif self.frequency == "monthly":
            elapsed = (now.year - base.year) * 12 + now.month - base.month
        else:
            elapsed = now.year - base.year
        first = max(1, elapsed // period)
        for step in range(first, first + _FIXED_LOOKAHEAD):
            candidate = self._fixed_candidate(base, step)
            if candidate.astimezone(UTC) > floor:
                return candidate
        return None

    def _fixed_candidate(self, base: datetime, step: int) -> datetime:
        """The `step`-th occurrence after `base`, at `base`'s wall-clock time."""

        if self.frequency == "daily":
            return base + timedelta(days=self.interval * step)
        if self.frequency == "weekly":
            return base + timedelta(days=7 * self.interval * step)
        if self.frequency == "monthly":
            return self._monthly_candidate(base, base, self.interval * step)
        year = base.year + self.interval * step
        try:
            return base.replace(year=year)
        except ValueError:  # 29 February
            return base.replace(year=year, day=28)

    def _next_fixed_weekday(self, floor: datetime, base: datetime, zone: tzinfo) -> datetime | None:
        """A weekly rule's next allowed weekday in a week the interval counts from `base`'s week."""

        base_monday = base.date() - timedelta(days=base.weekday())
        first = max(base.date() + timedelta(days=1), floor.astimezone(zone).date())
        for ahead in range(7 * self.interval + 2):
            day = first + timedelta(days=ahead)
            weeks = (day - timedelta(days=day.weekday()) - base_monday).days // 7
            if day.weekday() not in self.weekdays or weeks % self.interval:
                continue
            candidate = base.replace(year=day.year, month=day.month, day=day.day)
            if candidate.astimezone(UTC) > floor:
                return candidate
        return None

    def _monthly_candidate(self, anchor: datetime, base: datetime, months: int) -> datetime:
        """The occurrence `months` after `base`'s month, at the anchor's wall-clock time.

        `next_due_at` then sets the due date's time of day over it when the Task has one.
        """

        year, month_index = divmod(base.year * 12 + base.month - 1 + months, 12)
        month = month_index + 1
        day = self.day_of_month or base.day
        # Clamp days 29-31 to the last day of the target month.
        next_month = date(year + (month == 12), 1 if month == 12 else month + 1, 1)
        last_day = next_month - timedelta(days=1)
        if self.last_weekday:
            last_day -= timedelta(days=max(0, last_day.weekday() - 4))
        return anchor.replace(
            year=year,
            month=month,
            day=last_day.day if self.last_weekday else min(day, last_day.day),
        )
