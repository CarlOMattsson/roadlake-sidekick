"""The worker runs the latest due period and counts the earlier ones as skipped."""

from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from sidekick.shared.cadence import Cadence
from sidekick.shared.errors import ValidationError
from sidekick.work.domain import plan_due_run

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=UTC)


def test_a_period_that_is_due_now_is_run_without_skipping() -> None:
    plan = plan_due_run(NOW, Cadence.DAILY.interval, now=NOW)

    assert (plan.scheduled_for, plan.skipped_count, plan.skipped) == (NOW, 0, False)
    assert plan.first_skipped is None and plan.last_skipped is None


def test_one_missed_period_is_that_period() -> None:
    marker = NOW - timedelta(hours=20)

    plan = plan_due_run(marker, Cadence.DAILY.interval, now=NOW)

    assert plan.scheduled_for == marker
    assert plan.skipped_count == 0


def test_forty_missed_daily_periods_run_the_latest_and_skip_the_rest() -> None:
    marker = NOW - timedelta(days=40, hours=3)

    plan = plan_due_run(marker, Cadence.DAILY.interval, now=NOW)

    assert plan.scheduled_for == marker + timedelta(days=40)
    assert plan.scheduled_for <= NOW < plan.scheduled_for + Cadence.DAILY.interval
    assert plan.skipped_count == 40
    assert plan.first_skipped == marker
    assert plan.last_skipped == marker + timedelta(days=39)


def test_the_planned_period_is_never_in_the_future() -> None:
    for days in range(0, 400, 7):
        marker = NOW - timedelta(days=days, minutes=1)
        for cadence in Cadence:
            plan = plan_due_run(marker, cadence.interval, now=NOW)
            assert plan.scheduled_for <= NOW
            assert plan.scheduled_for + cadence.interval > NOW


def test_daylight_saving_does_not_miscount_periods() -> None:
    stockholm = ZoneInfo("Europe/Stockholm")
    # The database stores UTC. 08:00 local on 2026-10-20 is UTC+2; the clocks go back on 10-25.
    marker = datetime(2026, 10, 20, 8, 0, tzinfo=stockholm).astimezone(UTC)
    now = datetime(2026, 10, 28, 8, 0, tzinfo=stockholm).astimezone(UTC)

    plan = plan_due_run(marker, Cadence.DAILY.interval, now=now)

    # Eight whole 24-hour periods and one extra hour: eight periods are skipped past the marker,
    # and the planned period is the latest one at or before now, exactly 8 x 24 hours later.
    assert plan.skipped_count == 8
    assert plan.scheduled_for == marker + timedelta(days=8)
    assert plan.scheduled_for <= now < plan.scheduled_for + Cadence.DAILY.interval


def test_a_future_marker_is_not_planned() -> None:
    with pytest.raises(ValidationError):
        plan_due_run(NOW + timedelta(seconds=1), Cadence.DAILY.interval, now=NOW)
