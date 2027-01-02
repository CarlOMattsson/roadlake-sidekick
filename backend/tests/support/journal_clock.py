"""A fixed "today" for the spoken Journal dates.

The Journal text leaves the year out of a day in the current year, and reads the current day from
`container.journal.clock`. A test that expects "21 July" pins the clock, so the sentence does not
gain a year when the calendar does. Every Journal service gets the same clock: an entry created by
one and changed by another must not move back in time.
"""

from datetime import UTC, datetime
from typing import Any

from tests.support.companion import FixedClock

# After every journal day the fixtures use, in the same year.
JOURNAL_NOW = datetime(2026, 11, 15, 12, 0, tzinfo=UTC)


def pin_journal_clock(container: Any) -> None:
    clock = FixedClock(JOURNAL_NOW)
    for service in (
        container.journal,
        container.journal_capture,
        container.journal_day,
        container.journal_photos,
        container.journal_analysis,
        container.journal_finalize,
    ):
        service.clock = clock
