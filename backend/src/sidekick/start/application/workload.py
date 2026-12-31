"""The `workload` part of Start: today's planned load, and the moves offered on a calmer day.

Read only and deterministic: the choice of days is in `start.domain.workload`; this layer asks for
each day's load and the Tasks that may move, and answers with closed records. Nothing is stored, so
opening, dismissing or keeping the plan changes nothing. A move is made with the existing reschedule
of one Task, whose expected version refuses a proposal about a Task that has changed since.

The same reads are made on every pace: a log or a span must not tell which one the owner chose
(ADR-018, section 10).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, tzinfo
from typing import Protocol
from uuid import UUID

from sidekick.shared.types import Actor
from sidekick.start.application.compose import ClosedRecord
from sidekick.start.domain.pace import DayPace
from sidekick.start.domain.workload import (
    HORIZON_DAYS,
    MAX_PROPOSALS,
    DayLoad,
    MovableTask,
    workload,
)


# A class docstring would travel in the tool's outputSchema (a budgeted size), so these records are
# described by comments.
# How full a day is: its open Tasks, the sum of their estimates and how many have none.
class StartDayLoad(ClosedRecord):
    task_count: int
    planned_minutes: int
    unestimated_count: int


# One Task that could move: the version to send back, its day now and the day offered, with what
# that day holds now.
class StartDayMove(ClosedRecord):
    task_id: UUID
    title: str
    version: int
    estimated_minutes: int | None
    current_date: date
    proposed_date: date
    destination: StartDayLoad


class StartWorkload(ClosedRecord):
    today: StartDayLoad
    movable_count: int
    """0, and no proposals, unless the pace is calmer."""
    proposals: list[StartDayMove]
    capped: bool
    """Always False: every Task is counted."""


@dataclass(frozen=True, slots=True)
class PlannedRead:
    loads: Mapping[date, DayLoad]
    """The days that have a Task; everything due earlier is under today."""
    movable: Sequence[MovableTask]
    """The one to offer first leads."""
    movable_count: int


class PlannedSource(Protocol):
    def planned_days(self, actor: Actor, *, today: date, last_day: date, limit: int) -> PlannedRead:
        """Each day's load up to `last_day` and up to `limit` Tasks that may move. Needs
        `tasks:read`."""
        ...


def compose_workload(
    actor: Actor, now: datetime, zone: tzinfo, source: PlannedSource, pace: DayPace
) -> StartWorkload | None:
    """None when nothing is planned for today or earlier: the part has nothing to say."""

    today = now.astimezone(zone).date()
    last_day = today + timedelta(days=HORIZON_DAYS)
    read = source.planned_days(actor, today=today, last_day=last_day, limit=MAX_PROPOSALS)
    found = workload(
        read.loads, read.movable, movable_count=read.movable_count, pace=pace, today=today
    )
    if not found.today.task_count:
        return None
    return StartWorkload(
        today=_load(found.today),
        movable_count=found.movable_count,
        proposals=[
            StartDayMove(
                task_id=move.task.id,
                title=move.task.title,
                version=move.task.version,
                estimated_minutes=move.task.estimated_minutes,
                current_date=move.task.due_on,
                proposed_date=move.proposed_on,
                destination=_load(move.destination),
            )
            for move in found.moves
        ],
        capped=False,
    )


def _load(load: DayLoad) -> StartDayLoad:
    return StartDayLoad(
        task_count=load.task_count,
        planned_minutes=load.planned_minutes,
        unestimated_count=load.unestimated_count,
    )
