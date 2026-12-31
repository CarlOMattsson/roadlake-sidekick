"""The day's workload: to which day a Task is proposed, and the frozen shape of the part.

The choice of days is pure, so no database is needed. Which Tasks may move is decided in the
database and tested in `tests/mcp/test_workload.py`. `fixtures/workload/part.json` is the shape a
view is built against: it changes only together with the clients that read it.
"""

from __future__ import annotations

import inspect
import json
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import get_args
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest

from sidekick.shared.types import Actor
from sidekick.start.application.workload import PlannedRead, compose_workload
from sidekick.start.domain.pace import DayPace
from sidekick.start.domain.workload import (
    HORIZON_DAYS,
    MAX_PROPOSALS,
    DayLoad,
    MovableTask,
    workload,
)

ZONE = ZoneInfo("Europe/Stockholm")
NOW = datetime(2026, 11, 23, 12, 0, tzinfo=ZONE)
TODAY = date(2026, 11, 23)
FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "workload" / "part.json"
ONE = DayLoad(1, 30, 0)


def _task(
    number: int, days: int = 0, minutes: int | None = 30, title: str = "", version: int = 1
) -> MovableTask:
    due_on = TODAY + timedelta(days=days)
    return MovableTask(UUID(int=number), title or f"task {number}", version, due_on, minutes)


def _loads(**by_offset: DayLoad) -> dict[date, DayLoad]:
    """`d0` is today, `d3` three days from now."""

    return {TODAY + timedelta(days=int(name[1:])): load for name, load in by_offset.items()}


@pytest.mark.parametrize("pace", [pace for pace in get_args(DayPace) if pace != "calmer"])
def test_only_a_calmer_pace_proposes_anything(pace: DayPace) -> None:
    found = workload(_loads(d0=ONE), [_task(1)], movable_count=1, pace=pace, today=TODAY)

    assert (found.today, found.movable_count, found.moves) == (ONE, 0, ())


def test_the_rules_take_no_health_input() -> None:
    """The pace the owner chose and the planned Tasks are all there is to go on."""

    assert set(inspect.signature(workload).parameters) == {
        "loads",
        "movable",
        "movable_count",
        "pace",
        "today",
    }
    for module in (workload.__module__, compose_workload.__module__):
        source = inspect.getsource(__import__(module, fromlist=["_"]))
        assert "sidekick.health" not in source and "sidekick.checkins" not in source


def test_an_unknown_estimate_is_counted_and_never_read_as_zero_minutes_of_work() -> None:
    assert DayLoad().plus(None) == DayLoad(1, 0, 1)
    assert DayLoad().plus(30) == DayLoad(1, 30, 0)


def test_the_day_with_fewest_tasks_then_fewest_minutes_then_the_earliest_is_proposed() -> None:
    loads = {
        TODAY + timedelta(days=days): DayLoad(1, 60 if days != 4 else 15, 0)
        for days in range(1, HORIZON_DAYS + 1)
    }
    found = workload(loads, [_task(1)], movable_count=1, pace="calmer", today=TODAY)

    (move,) = found.moves
    assert move.proposed_on == TODAY + timedelta(days=4)
    assert move.destination == DayLoad(1, 15, 0)

    del loads[TODAY + timedelta(days=1)]
    free = workload(loads, [_task(1)], movable_count=1, pace="calmer", today=TODAY)
    assert free.moves[0].proposed_on == TODAY + timedelta(days=1)
    assert free.moves[0].destination == DayLoad()


def test_several_proposals_are_spread_and_each_shows_what_its_day_holds_now() -> None:
    tasks = [_task(number) for number in range(1, 4)]

    found = workload({}, tasks, movable_count=3, pace="calmer", today=TODAY)

    assert [move.proposed_on for move in found.moves] == [
        TODAY + timedelta(days=days) for days in (1, 2, 3)
    ]
    assert {move.destination for move in found.moves} == {DayLoad()}


def test_the_proposals_keep_the_order_given_and_are_bounded() -> None:
    tasks = [_task(number) for number in range(1, 9)]

    found = workload({}, tasks, movable_count=8, pace="calmer", today=TODAY)

    assert [move.task.id.int for move in found.moves] == list(range(1, MAX_PROPOSALS + 1))
    assert found.movable_count == 8


@dataclass
class _Planned:
    loads: dict[date, DayLoad]
    movable: list[MovableTask] = field(default_factory=list)
    asked: list[tuple[date, date, int]] = field(default_factory=list)

    def planned_days(self, actor: Actor, *, today: date, last_day: date, limit: int) -> PlannedRead:
        self.asked.append((today, last_day, limit))
        return PlannedRead(self.loads, self.movable, len(self.movable))


ACTOR = Actor(UUID(int=99), frozenset({"tasks:read"}))


def test_the_same_read_is_made_on_every_pace() -> None:
    """Otherwise a span would tell which pace the owner chose."""

    asked = []
    for pace in get_args(DayPace):
        source = _Planned(_loads(d0=ONE), [_task(1)])
        compose_workload(ACTOR, NOW, ZONE, source, pace)
        asked.append(source.asked)

    assert asked[0] == asked[1] == asked[2] != []


def test_a_day_with_nothing_planned_has_no_part() -> None:
    assert compose_workload(ACTOR, NOW, ZONE, _Planned(_loads(d1=ONE)), "calmer") is None


def test_the_read_reaches_the_last_day_offered() -> None:
    source = _Planned({})

    compose_workload(ACTOR, NOW, ZONE, source, "usual")

    assert source.asked == [(TODAY, TODAY + timedelta(days=HORIZON_DAYS), MAX_PROPOSALS)]


def test_the_shape_of_the_part_is_frozen() -> None:
    source = _Planned(
        _loads(d0=DayLoad(3, 60, 1), d1=DayLoad(1, 60, 0)),
        [
            _task(1, -1, minutes=45, title="Sort the receipts", version=4),
            _task(2, minutes=None, title="Water the plants"),
        ],
    )

    part = compose_workload(ACTOR, NOW, ZONE, source, "calmer")

    assert part is not None
    assert part.model_dump(mode="json") == json.loads(FIXTURE.read_text(encoding="utf-8"))
