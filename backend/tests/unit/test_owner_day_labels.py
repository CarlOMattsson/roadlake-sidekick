"""How a day reads for a model: weekday, owner's zone name, and the shared dates row of a write."""

from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sidekick.mcp.text import stored_dates
from sidekick.shared.owner_day import day_label, moment_label, weekday_name
from sidekick.structured.owner_day import day_line, owner_day_fields

STOCKHOLM = ZoneInfo("Europe/Stockholm")
AUCKLAND = ZoneInfo("Pacific/Auckland")


def test_weekday_name_and_day_label_follow_the_calendar() -> None:
    assert weekday_name(date(2026, 11, 30)) == "Monday"
    assert weekday_name(date(2026, 12, 6)) == "Sunday"
    assert day_label(date(2026, 12, 3)) == "Thursday 2026-12-03"


def test_moment_label_uses_the_owners_wall_clock_and_names_the_zone() -> None:
    # 22:59 UTC on Wednesday 2 December is 23:59 on the same day in Stockholm in winter.
    assert (
        moment_label(datetime(2026, 12, 2, 22, 59, tzinfo=UTC), STOCKHOLM)
        == "Wednesday 2026-12-02 23:59 Europe/Stockholm"
    )
    # 23:30 UTC on Wednesday is already Thursday in Stockholm.
    assert moment_label(datetime(2026, 12, 2, 23, 30, tzinfo=UTC), STOCKHOLM).startswith(
        "Thursday 2026-12-03 00:30"
    )


def test_the_weekday_is_the_owners_not_utc_across_the_zone_offset() -> None:
    instant = datetime(2026, 12, 3, 20, 0, tzinfo=UTC)
    assert moment_label(instant, STOCKHOLM).startswith("Thursday 2026-12-03 21:00")
    assert moment_label(instant, AUCKLAND).startswith("Friday 2026-12-04 09:00")


def test_the_day_after_the_autumn_clock_change_keeps_its_weekday_and_offset() -> None:
    # 25 October 2026 is the 25-hour day when Stockholm goes from CEST to CET at 03:00.
    before = datetime(2026, 10, 25, 0, 30, tzinfo=UTC)  # 02:30 CEST
    after = datetime(2026, 10, 25, 2, 30, tzinfo=UTC)  # 03:30 CET
    assert moment_label(before, STOCKHOLM) == "Sunday 2026-10-25 02:30 Europe/Stockholm"
    assert moment_label(after, STOCKHOLM) == "Sunday 2026-10-25 03:30 Europe/Stockholm"
    # The evening before the change is still the Saturday in UTC and Stockholm alike.
    late = datetime(2026, 10, 24, 21, 59, tzinfo=UTC)
    assert moment_label(late, STOCKHOLM).startswith("Saturday 2026-10-24 23:59")
    # The last minute of the 25th in CET is 23:59 local, which is 22:59 UTC.
    assert moment_label(datetime(2026, 10, 25, 22, 59, tzinfo=UTC), STOCKHOLM).startswith(
        "Sunday 2026-10-25 23:59"
    )


def test_the_day_after_the_spring_clock_change_keeps_its_weekday() -> None:
    # 29 March 2026 is the 23-hour day when Stockholm goes from CET to CEST at 02:00. Its midnight
    # is still CET (23:00 UTC on the 28th); its last minute is CEST (21:59 UTC on the 29th).
    assert moment_label(datetime(2026, 3, 28, 23, 0, tzinfo=UTC), STOCKHOLM).startswith(
        "Sunday 2026-03-29 00:00"
    )
    assert moment_label(datetime(2026, 3, 29, 21, 59, tzinfo=UTC), STOCKHOLM).startswith(
        "Sunday 2026-03-29 23:59"
    )
    assert moment_label(datetime(2026, 3, 29, 22, 0, tzinfo=UTC), STOCKHOLM).startswith(
        "Monday 2026-03-30 00:00"
    )


def test_owner_day_fields_carry_day_weekday_and_the_iana_name() -> None:
    now = datetime(2026, 10, 28, 23, 30, tzinfo=UTC)
    fields = owner_day_fields(now, STOCKHOLM, "en")
    assert fields == {
        "day": date(2026, 10, 29),
        "weekday": "Thursday",
        "timezone": "Europe/Stockholm",
    }
    assert day_line(fields, "en") == "Day Thursday 2026-10-29, time zone Europe/Stockholm."


def test_the_day_fields_and_row_follow_the_app_language_and_default_to_swedish() -> None:
    now = datetime(2026, 10, 28, 23, 30, tzinfo=UTC)
    fields = owner_day_fields(now, STOCKHOLM)
    assert fields["weekday"] == "torsdag"
    assert day_line(fields) == "Dag torsdag 2026-10-29, tidszon Europe/Stockholm."
    assert [weekday_name(date(2026, 11, 30) + timedelta(days=n), "sv") for n in range(7)] == [
        "måndag",
        "tisdag",
        "onsdag",
        "torsdag",
        "fredag",
        "lördag",
        "söndag",
    ]


def test_the_text_of_a_write_stays_english_whatever_the_app_language() -> None:
    assert weekday_name(date(2026, 12, 3)) == "Thursday"
    assert day_label(date(2026, 12, 3)) == "Thursday 2026-12-03"


def test_stored_dates_is_one_row_with_labels_and_leaves_unset_dates_out() -> None:
    zone = STOCKHOLM
    due = datetime(2026, 12, 3, 22, 59, tzinfo=UTC)
    assert stored_dates(zone, due=due, not_before=None) == [
        "Stored: due Thursday 2026-12-03 23:59 Europe/Stockholm."
    ]
    assert stored_dates(zone, due=due, not_before=date(2026, 12, 1)) == [
        "Stored: due Thursday 2026-12-03 23:59 Europe/Stockholm; not before Tuesday 2026-12-01."
    ]
    assert stored_dates(zone, due=None) == []
