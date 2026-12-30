"""The two kinds of stored health rows, as the use cases see them (ADR-018, section 2)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

from sidekick.health.domain.categories import Basis, ExerciseKind


@dataclass(frozen=True, slots=True)
class DaySummary:
    """One measured category on one of the owner's calendar days."""

    day: date
    value: int
    basis: Basis
    source: str
    read_at: datetime
    sessions: int | None = None
    kinds: tuple[ExerciseKind, ...] | None = None


@dataclass(frozen=True, slots=True)
class CheckinRow:
    """One answered question. `slot` is a part of the day, or `day` for a question without one."""

    day: date
    slot: str
    instrument_id: str
    instrument_version: int
    question_key: str
    value: int
    stored_at: datetime
