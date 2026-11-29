"""Where the owner's calendar day and month begin, in the owner's time zone, and how a day reads."""

from datetime import date, datetime, tzinfo
from zoneinfo import ZoneInfo

WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


def day_start(now: datetime, zone: tzinfo) -> datetime:
    """The start of the day containing `now` in the owner's time zone."""

    return now.astimezone(zone).replace(hour=0, minute=0, second=0, microsecond=0)


def month_start(now: datetime, zone: tzinfo) -> datetime:
    """The start of the calendar month containing `now` in the owner's time zone."""

    return day_start(now, zone).replace(day=1)


def weekday_name(day: date) -> str:
    """The English weekday name of a calendar day, such as "Thursday"."""

    return WEEKDAYS[day.weekday()]


def day_label(day: date) -> str:
    """A calendar day with its weekday, such as "Thursday 2026-12-03"."""

    return f"{weekday_name(day)} {day.isoformat()}"


def moment_label(instant: datetime, zone: ZoneInfo) -> str:
    """An instant on the owner's wall clock, with weekday and zone name.

    The weekday is that of the owner's calendar day, not of the UTC day: "Thursday 2026-12-03
    23:59 Europe/Stockholm".
    """

    local = instant.astimezone(zone)
    return f"{day_label(local.date())} {local:%H:%M} {zone.key}"
