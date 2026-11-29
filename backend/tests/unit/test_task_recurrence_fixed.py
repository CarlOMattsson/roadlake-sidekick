"""The fixed-calendar recurrence mode: the schedule, not the completion, sets the next date."""

from datetime import UTC, date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest

from sidekick.shared.errors import ValidationError
from sidekick.shared.types import Actor
from sidekick.tasks.application import TaskService
from sidekick.tasks.domain import RecurrenceRule, TaskStatus
from tests.support.fakes import InMemoryStore, make_cursor_codec

STOCKHOLM = ZoneInfo("Europe/Stockholm")


def utc(year: int, month: int, day: int, hour: int = 8) -> datetime:
    return datetime(year, month, day, hour, tzinfo=UTC)


def fixed(
    frequency: str,
    *,
    interval: int = 1,
    weekdays: tuple[int, ...] = (),
    day_of_month: int | None = None,
    last_weekday: bool = False,
    until: date | None = None,
) -> RecurrenceRule:
    return RecurrenceRule(
        frequency=frequency,
        interval=interval,
        weekdays=weekdays,
        day_of_month=day_of_month,
        last_weekday=last_weekday,
        until=until,
        mode="fixed_calendar",
    )


def test_old_stored_rule_without_a_mode_counts_from_completion() -> None:
    rule = RecurrenceRule.from_data(
        {
            "frequency": "yearly",
            "interval": 1,
            "weekdays": [],
            "day_of_month": None,
            "last_weekday": False,
            "until": None,
        }
    )

    assert rule is not None
    assert rule.mode == "from_completion"
    assert rule.to_data()["mode"] == "from_completion"
    # Completed 20 days late: the old rule still counts a year from the completion.
    assert rule.next_due_at(utc(2026, 4, 1), due_at=utc(2026, 3, 12)) == utc(2027, 4, 1)


def test_the_mode_round_trips_and_an_unknown_mode_is_refused() -> None:
    rule = fixed("monthly", day_of_month=15, until=date(2027, 1, 1))

    assert RecurrenceRule.from_data(rule.to_data()) == rule
    assert rule.to_data()["mode"] == "fixed_calendar"
    with pytest.raises(ValidationError):
        RecurrenceRule(frequency="daily", mode="sometimes")


def test_a_yearly_date_completed_early_moves_one_year_from_its_due_date() -> None:
    next_due = fixed("yearly").next_due_at(utc(2026, 12, 1), due_at=utc(2027, 3, 1))

    assert next_due == utc(2028, 3, 1)


def test_a_yearly_date_completed_late_keeps_its_day_and_is_not_overdue() -> None:
    next_due = fixed("yearly").next_due_at(utc(2026, 11, 28), due_at=utc(2026, 3, 1))

    assert next_due == utc(2027, 3, 1)


def test_a_yearly_date_missed_for_years_lands_on_the_next_future_occurrence() -> None:
    next_due = fixed("yearly").next_due_at(utc(2026, 11, 28), due_at=utc(2023, 3, 1))

    assert next_due == utc(2027, 3, 1)


def test_a_yearly_interval_counts_whole_intervals_from_the_due_date() -> None:
    rule = fixed("yearly", interval=2)

    assert rule.next_due_at(utc(2026, 11, 28), due_at=utc(2026, 3, 1)) == utc(2028, 3, 1)
    assert rule.next_due_at(utc(2031, 1, 1), due_at=utc(2026, 3, 1)) == utc(2032, 3, 1)


def test_a_leap_day_moves_to_the_28th_in_a_year_without_one() -> None:
    assert fixed("yearly").next_due_at(utc(2028, 2, 29), due_at=utc(2028, 2, 29)) == utc(
        2029, 2, 28
    )
    assert fixed("yearly", interval=4).next_due_at(utc(2028, 3, 1), due_at=utc(2028, 2, 29)) == utc(
        2032, 2, 29
    )


def test_the_due_dates_wall_clock_time_is_kept_not_the_completions() -> None:
    next_due = fixed("yearly").next_due_at(
        datetime(2026, 11, 28, 21, 45, tzinfo=UTC), due_at=utc(2026, 3, 1, 9)
    )

    assert next_due == utc(2027, 3, 1, 9)


def test_daily_skips_the_days_that_have_passed_and_stays_on_the_due_time() -> None:
    rule = fixed("daily", interval=3)
    due = utc(2026, 8, 1, 9)

    # 1, 4, 7, ... 31 August are the grid; at 10:00 on the 31st the next one is 3 September.
    assert rule.next_due_at(utc(2026, 8, 31, 10), due_at=due) == utc(2026, 9, 3, 9)
    # Completed before the due time on a grid day, that day is still ahead.
    assert rule.next_due_at(utc(2026, 8, 31, 8), due_at=due) == utc(2026, 8, 31, 9)
    # Completed early: a whole step past the due date, not the completion.
    assert rule.next_due_at(utc(2026, 7, 20), due_at=due) == utc(2026, 8, 4, 9)


def test_a_task_completed_on_its_due_day_moves_a_whole_step() -> None:
    next_due = fixed("daily").next_due_at(utc(2026, 8, 1, 10), due_at=utc(2026, 8, 1, 9))

    assert next_due == utc(2026, 8, 2, 9)


def test_weekly_without_weekdays_steps_whole_weeks_from_the_due_date() -> None:
    rule = fixed("weekly", interval=2)
    due = utc(2026, 8, 3)

    assert rule.next_due_at(utc(2026, 8, 20), due_at=due) == utc(2026, 8, 31)
    assert rule.next_due_at(utc(2026, 8, 1), due_at=due) == utc(2026, 8, 17)


def test_weekly_weekdays_with_an_interval_keep_the_due_weeks_grid() -> None:
    rule = fixed("weekly", interval=2, weekdays=(0, 3))
    due = utc(2026, 8, 3)  # Monday

    # Due Monday: the next allowed day in the same week is Thursday 6 August.
    assert rule.next_due_at(utc(2026, 8, 3, 9), due_at=due) == utc(2026, 8, 6)
    # Done late on Wednesday 12 August: the off week is skipped, Monday 17 August is next.
    assert rule.next_due_at(utc(2026, 8, 12), due_at=due) == utc(2026, 8, 17)
    # Done on Monday 17 August after the due time: Thursday 20 August.
    assert rule.next_due_at(utc(2026, 8, 17, 12), due_at=due) == utc(2026, 8, 20)


def test_weekly_weekdays_completed_early_do_not_skip_the_coming_day() -> None:
    rule = fixed("weekly", weekdays=(0, 3))

    # Due Thursday 6 August, done on Monday 3 August: the next one is the Monday after the due day.
    assert rule.next_due_at(utc(2026, 8, 3, 7), due_at=utc(2026, 8, 6)) == utc(2026, 8, 10)


def test_monthly_counts_from_the_due_month_and_is_never_overdue() -> None:
    rule = fixed("monthly", day_of_month=15)

    assert rule.next_due_at(utc(2026, 9, 20), due_at=utc(2026, 8, 15)) == utc(2026, 10, 15)
    assert rule.next_due_at(utc(2026, 7, 1), due_at=utc(2026, 8, 15)) == utc(2026, 9, 15)
    assert rule.next_due_at(utc(2026, 8, 14), due_at=utc(2026, 8, 15)) == utc(2026, 9, 15)


def test_monthly_month_end_clamps_and_the_last_weekday_is_kept() -> None:
    assert fixed("monthly", day_of_month=31).next_due_at(
        utc(2027, 1, 31, 12), due_at=utc(2027, 1, 31)
    ) == utc(2027, 2, 28)
    assert fixed("monthly", last_weekday=True).next_due_at(
        utc(2026, 8, 31, 12), due_at=utc(2026, 8, 31)
    ) == utc(2026, 9, 30)


def test_a_rule_without_a_due_date_counts_from_the_completion() -> None:
    assert fixed("yearly").next_due_at(utc(2026, 8, 21, 10)) == utc(2027, 8, 21, 10)
    assert fixed("weekly", weekdays=(4,)).next_due_at(utc(2026, 8, 21, 10)) == utc(2026, 8, 28, 10)


def test_the_schedule_is_read_in_the_owner_zone() -> None:
    # Due Monday 24 August 00:30 in Stockholm (Sunday 22:30 UTC); done on the following Friday.
    rule = fixed("weekly", weekdays=(0,))
    due = datetime(2026, 8, 23, 22, 30, tzinfo=UTC)

    next_due = rule.next_due_at(utc(2026, 8, 28), STOCKHOLM, due)

    assert next_due == datetime(2026, 8, 30, 22, 30, tzinfo=UTC)
    assert next_due is not None
    assert next_due.astimezone(STOCKHOLM).weekday() == 0
    # A wall-clock time survives the autumn change of clock.
    daily = fixed("daily").next_due_at(
        datetime(2026, 10, 24, 12, tzinfo=UTC), STOCKHOLM, datetime(2026, 10, 24, 7, tzinfo=UTC)
    )
    assert daily == datetime(2026, 10, 25, 8, tzinfo=UTC)  # 09:00 CET, as 09:00 CEST was


def test_until_ends_a_fixed_rule() -> None:
    rule = fixed("yearly", until=date(2027, 12, 31))

    assert rule.next_due_at(utc(2026, 11, 28), due_at=utc(2026, 3, 1)) == utc(2027, 3, 1)
    assert rule.next_due_at(utc(2027, 4, 1), due_at=utc(2027, 3, 1)) is None


class _Clock:
    def __init__(self, now: datetime) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now


def test_completing_a_fixed_calendar_task_reopens_it_on_the_next_future_occurrence() -> None:
    actor = Actor(UUID(int=1), frozenset({"tasks:read", "tasks:write"}))
    service = TaskService(InMemoryStore(), _Clock(utc(2026, 4, 1)), make_cursor_codec())
    task = service.create(
        actor,
        title="Vehicle inspection",
        idempotency_key="fixed-calendar-1",
        due_at=utc(2026, 3, 1, 9),
        recurrence=fixed("yearly").to_data(),
    )

    done = service.complete(actor, task.id, version=task.version, idempotency_key="fixed-done-1")

    assert done.status is TaskStatus.TODO
    assert done.due_at == utc(2027, 3, 1, 9)
    assert done.last_completed_at == utc(2026, 4, 1)
    assert done.recurrence == fixed("yearly")
