"""The closed set of health categories, consent purposes and what a daily value means.

ADR-018, sections 1 and 2. A measured category holds at most one integer per calendar day. A
missing value is absent, never zero. Nothing here holds a time of day, a stage, a route, a record
id or free text, and there is no field to put one in.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from enum import StrEnum
from typing import Final


class Category(StrEnum):
    """What can be stored, each with its own consent, deletion and retention.

    `google_scores` and `pace_history` come later (ADR-018, section 1).
    """

    SLEEP = "sleep"
    STEPS = "steps"
    DISTANCE = "distance"
    ACTIVE_MINUTES = "active_minutes"
    EXERCISE = "exercise"
    RESTING_HEART_RATE = "resting_heart_rate"
    HRV = "hrv"
    CHECK_INS = "check_ins"


MEASURED: Final[tuple[Category, ...]] = tuple(
    item for item in Category if item is not Category.CHECK_INS
)
"""Read through Health Connect. The operator can keep exactly these from Claude (section 11)."""


class Purpose(StrEnum):
    """One thing the owner says yes to: storing a category, or letting Claude read a group."""

    SLEEP = "sleep"
    STEPS = "steps"
    DISTANCE = "distance"
    ACTIVE_MINUTES = "active_minutes"
    EXERCISE = "exercise"
    RESTING_HEART_RATE = "resting_heart_rate"
    HRV = "hrv"
    CHECK_INS = "check_ins"
    CLAUDE_MEASURED = "claude_measured"
    CLAUDE_OWN_ANSWERS = "claude_own_answers"


def storage_purpose(category: Category) -> Purpose:
    return Purpose(category.value)


def stored_category(purpose: Purpose) -> Category | None:
    """The category a storage consent is for; None for a consent about who reads."""

    return Category(purpose.value) if purpose.value in {item.value for item in Category} else None


class Basis(StrEnum):
    """A closed code for what a daily value means; values of two codes are never compared."""

    SESSION = "session"
    """Sleep: the length of the recorded session."""
    TIME_ASLEEP = "time_asleep"
    """Sleep: the determined time asleep."""
    TOTAL = "total"
    ACTIVITY_INTENSITY = "activity_intensity"
    EXERCISE_SESSIONS = "exercise_sessions"
    """Active minutes where the phone has no activity intensity: the exercise sessions' length."""
    SESSIONS = "sessions"
    """Exercise: total minutes of the recorded sessions."""
    RECORDED = "recorded"
    RMSSD = "rmssd"


class ExerciseKind(StrEnum):
    WALK = "walk"
    RUN = "run"
    CYCLE = "cycle"
    STRENGTH = "strength"
    SWIM = "swim"
    OTHER = "other"


@dataclass(frozen=True, slots=True)
class Measure:
    """The bounds of one measured category: integers, `minimum` to `maximum`."""

    unit: str
    minimum: int
    maximum: int
    bases: tuple[Basis, ...]


MEASURES: Final[dict[Category, Measure]] = {
    Category.SLEEP: Measure("minutes", 1, 1440, (Basis.SESSION, Basis.TIME_ASLEEP)),
    Category.STEPS: Measure("steps", 1, 200_000, (Basis.TOTAL,)),
    Category.DISTANCE: Measure("metres", 1, 1_000_000, (Basis.TOTAL,)),
    Category.ACTIVE_MINUTES: Measure(
        "minutes", 1, 1440, (Basis.ACTIVITY_INTENSITY, Basis.EXERCISE_SESSIONS)
    ),
    Category.EXERCISE: Measure("minutes", 1, 1440, (Basis.SESSIONS,)),
    Category.RESTING_HEART_RATE: Measure("bpm", 20, 250, (Basis.RECORDED,)),
    Category.HRV: Measure("ms", 1, 500, (Basis.RMSSD,)),
}

MAX_SESSIONS: Final = 50
RETENTION_DAYS: Final = 365
"""Every category is kept this many days counted from its day, and no read shows older."""
MAX_BATCH_DAYS: Final = 62
_SOURCE = re.compile(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+")
MAX_SOURCE_LENGTH: Final = 150


def is_source_package(value: str) -> bool:
    """An Android application id, as Health Connect names the app a record came from."""

    return len(value) <= MAX_SOURCE_LENGTH and _SOURCE.fullmatch(value) is not None


def ordered_kinds(kinds: Iterable[ExerciseKind]) -> tuple[ExerciseKind, ...]:
    present = set(kinds)
    return tuple(kind for kind in ExerciseKind if kind in present)
