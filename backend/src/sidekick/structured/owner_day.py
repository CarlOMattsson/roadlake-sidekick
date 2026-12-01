"""The owner's calendar day as a read result states it: the day, its weekday and the zone name.

`get_today_brief` and `get_start` both open with these three, so a model that reads them does not
count the weekday or the zone itself. The text of the same result says it too (`day_line`).
"""

from __future__ import annotations

from datetime import date, datetime
from typing import TypedDict
from zoneinfo import ZoneInfo

from sidekick.shared.locale import DEFAULT_LOCALE, AppLocale, LocalizedText, localized
from sidekick.shared.owner_day import day_label, weekday_name
from sidekick.structured.base import Output

_DAY_LINE: LocalizedText = {
    "sv": "Dag {day}, tidszon {zone}.",
    "en": "Day {day}, time zone {zone}.",
}


class OwnerDayFields(TypedDict):
    day: date
    weekday: str
    timezone: str


class OwnerDayOutput(Output):
    """The head of a result about the owner's day."""

    day: date
    # The weekday name of `day` in the app language, and the IANA name of the owner's zone that
    # `day` is in.
    # Comments, not field docstrings: those would go into the model-visible schema.
    weekday: str
    timezone: str


def owner_day_fields(
    now: datetime, zone: ZoneInfo, locale: AppLocale = DEFAULT_LOCALE
) -> OwnerDayFields:
    """The owner's calendar day at `now`, its weekday in the app language and the zone name."""

    day = now.astimezone(zone).date()
    return OwnerDayFields(day=day, weekday=weekday_name(day, locale), timezone=zone.key)


def day_line(output: OwnerDayOutput | OwnerDayFields, locale: AppLocale = DEFAULT_LOCALE) -> str:
    """The same facts as one text row, after the spoken line, in the app language.

    Reads "Dag torsdag 2026-12-03, tidszon Europe/Stockholm." in Swedish and "Day Thursday
    2026-12-03, time zone Europe/Stockholm." in English.
    """

    fields = output if isinstance(output, dict) else output.model_dump()
    return localized(_DAY_LINE, locale).format(
        day=day_label(fields["day"], locale), zone=fields["timezone"]
    )
