"""The latest recorded day against the owner's own earlier ones (ADR-018, section 9).

Computed on read and never stored. The result only says higher, lower or similar than the
owner's own average; no value is good or bad and no general norm is used. Days without a value
are not there at all, and values of different bases are never compared.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from typing import Final

from sidekick.checkins.domain.trend import Direction
from sidekick.health.domain.categories import Category
from sidekick.health.domain.records import DaySummary

BASELINE_DAYS: Final = 14
"""The average is of up to this many recorded days before the latest one."""
BASELINE_MINIMUM: Final = 3
"""With fewer earlier days there is no average to compare with."""
SIMILAR_WITHIN: Final = Fraction(1, 20)
"""A difference of at most this part of the average is reported as similar."""
SUMMED: Final = frozenset(
    {Category.STEPS, Category.DISTANCE, Category.ACTIVE_MINUTES, Category.EXERCISE}
)
"""Values that grow during the day: today's is not yet the day's and is not compared."""


@dataclass(frozen=True, slots=True)
class Comparison:
    latest: DaySummary
    average: float | None
    days: int
    """How many earlier recorded days of the same basis the average is of."""
    direction: Direction | None


def compare_latest(
    category: Category, rows: Sequence[DaySummary], today: date
) -> Comparison | None:
    """`rows` are one category's days, oldest first; None without a day to compare."""

    if category in SUMMED:
        rows = [row for row in rows if row.day < today]
    if not rows:
        return None
    latest = rows[-1]
    earlier = [row.value for row in rows[:-1] if row.basis is latest.basis][-BASELINE_DAYS:]
    if len(earlier) < BASELINE_MINIMUM:
        return Comparison(latest, None, len(earlier), None)
    average = Fraction(sum(earlier), len(earlier))
    change = latest.value - average
    if abs(change) <= average * SIMILAR_WITHIN:
        direction = Direction.SIMILAR
    else:
        direction = Direction.HIGHER if change > 0 else Direction.LOWER
    return Comparison(latest, float(round(average, 1)), len(earlier), direction)
