"""The day's workload, and on a lighter day which Tasks could move to which day.

Pure functions over plain values: no storage, no clock (the caller passes `today`) and no
framework. The same input gives the same answer. Moves are proposed only when the owner chose a
calmer pace. Nothing measured or answered about the owner's health is an input, so it can neither
make a proposal nor change one (ADR-018).

Which Tasks may move at all, and in which order they are offered, is decided where they are read
(`work.persistence.listing.WorkListStore.work_movable_tasks`): the owner marked them flexible and
nothing holds them to their day.

The day proposed is one of the next `HORIZON_DAYS`: the one with the fewest open Tasks, then the
fewest estimated minutes, then the earliest. An earlier proposal counts on its day when the day of
a later one is chosen, so that several moves do not all land on the same day; the load a proposal
shows is what the day holds now.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Final
from uuid import UUID

from sidekick.start.domain.pace import DayPace

HORIZON_DAYS: Final = 7
MAX_PROPOSALS: Final = 5


@dataclass(frozen=True, slots=True)
class DayLoad:
    """How full a day is."""

    task_count: int = 0
    planned_minutes: int = 0
    """The sum of the estimates that exist."""
    unestimated_count: int = 0

    def plus(self, minutes: int | None) -> DayLoad:
        """The load with one more Task; None is an unknown estimate, never zero."""

        return DayLoad(
            self.task_count + 1,
            self.planned_minutes + (minutes or 0),
            self.unestimated_count + (minutes is None),
        )


@dataclass(frozen=True, slots=True)
class MovableTask:
    """A Task that may move."""

    id: UUID
    title: str
    version: int
    due_on: date
    """The due day in the owner's zone."""
    estimated_minutes: int | None


@dataclass(frozen=True, slots=True)
class Move:
    task: MovableTask
    proposed_on: date
    destination: DayLoad
    """What the proposed day holds now, without this move or any other."""


@dataclass(frozen=True, slots=True)
class Workload:
    today: DayLoad
    """The open Tasks due today or earlier."""
    movable_count: int = 0
    moves: tuple[Move, ...] = ()
    """At most `MAX_PROPOSALS`, the Task that can best wait first."""


def workload(
    loads: Mapping[date, DayLoad],
    movable: Sequence[MovableTask],
    *,
    movable_count: int,
    pace: DayPace,
    today: date,
) -> Workload:
    """Today's load, and the moves on a calmer pace.

    `loads` holds the days that have a Task, everything due earlier under `today`. `movable` is
    in the order the Tasks are to be offered, and `movable_count` is how many there are in all.
    """

    due_today = loads.get(today, DayLoad())
    if pace != "calmer":
        return Workload(today=due_today)
    days = [today + timedelta(days=offset) for offset in range(1, HORIZON_DAYS + 1)]
    held = {day: loads.get(day, DayLoad()) for day in days}
    filled = dict(held)
    moves: list[Move] = []
    for task in movable[:MAX_PROPOSALS]:
        day = min(days, key=lambda d: (filled[d].task_count, filled[d].planned_minutes, d))
        moves.append(Move(task=task, proposed_on=day, destination=held[day]))
        filled[day] = filled[day].plus(task.estimated_minutes)
    return Workload(today=due_today, movable_count=movable_count, moves=tuple(moves))
