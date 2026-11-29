"""The owner's calendar day as a read result states it: the day, its weekday and the zone name.

`get_today_brief` and `get_start` both open with these three, so a model that reads them does not
count the weekday or the zone itself. The text of the same result says it too (`day_line`).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import TypedDict
from zoneinfo import ZoneInfo

from sidekick.shared.owner_day import day_label, weekday_name
from sidekick.structured.base import Output


class OwnerDayFields(TypedDict):
    day: date
    weekday: str
    timezone: str


class OwnerDayOutput(Output):
    """The head of a result about the owner's day."""

    day: date
    # The English weekday name of `day`, and the IANA name of the owner's zone that `day` is in.
    # Comments, not field docstrings: those would go into the model-visible schema.
    weekday: str
    timezone: str


def owner_day_fields(now: datetime, zone: ZoneInfo) -> OwnerDayFields:
    """The owner's calendar day at `now`, with its weekday and the zone name."""

    day = now.astimezone(zone).date()
    return OwnerDayFields(day=day, weekday=weekday_name(day), timezone=zone.key)


def day_line(output: OwnerDayOutput | OwnerDayFields) -> str:
    """The same facts as one text row, after the spoken line.

    Reads "Day Thursday 2026-12-03, time zone Europe/Stockholm."
    """

    fields = output if isinstance(output, dict) else output.model_dump()
    return f"Day {day_label(fields['day'])}, time zone {fields['timezone']}."
