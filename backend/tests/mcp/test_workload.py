"""The workload end to end: the flexible mark, what Start proposes and how a move is made.

Proposals exist only after the owner chose a calmer pace, only for Tasks the owner marked as
flexible, and a move goes through `reschedule_tasks` with the version the proposal showed.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from fastmcp import Client
from sqlalchemy import text

from sidekick.api.app import create_app
from sidekick.companion.operations import START_READ
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from sidekick.tasks.domain import Priority, TaskStatus
from tests.db import database_factory
from tests.support.companion import FixedClock, bearer, owner, owner_actor, paired_token
from tests.support.health import health_world
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)
from tests.support.settings import make_settings

pytestmark = pytest.mark.integration

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 11, 23, 12, 0, tzinfo=ZONE)
CLAUDE = frozenset({"tasks:read", "tasks:write", "projects:read", "start:read", "start:write"})


def _app() -> FastAPI:
    settings = make_settings().model_copy(update={"companion_enabled": True})
    app = create_app(settings, database_factory())
    for service in ("work_lists", "day_pace", "tasks"):
        getattr(app.state.container, service).clock = FixedClock(NOON)
    return app


async def _call(app: FastAPI, actor: Actor, name: str, **arguments: Any) -> Any:
    server = create_mcp_server(app.state.container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        return await client.call_tool(name, arguments, raise_on_error=False)


def _tool(app: FastAPI, actor: Actor, name: str, **arguments: Any) -> dict[str, Any]:
    result = asyncio.run(_call(app, actor, name, **arguments))
    assert not result.is_error, result.structured_content
    return dict(result.structured_content or {})


def _create(app: FastAPI, actor: Actor, title: str, **fields: Any) -> dict[str, Any]:
    fields.setdefault("due_at", NOON.date().isoformat())
    created = _tool(
        app, actor, "create_task", title=title, idempotency_key=f"light-{uuid4().hex}", **fields
    )
    return dict(created["task"])


def _update(app: FastAPI, actor: Actor, task: dict[str, Any], **arguments: Any) -> dict[str, Any]:
    updated = _tool(
        app,
        actor,
        "update_task",
        task_id=task["id"],
        version=task["version"],
        idempotency_key=f"light-{uuid4().hex}",
        **{"changes": {}, **arguments},
    )
    return dict(updated["task"])


def _calmer(app: FastAPI, actor: Actor) -> None:
    _tool(app, actor, "set_day_pace", pace="calmer", idempotency_key=f"light-{uuid4().hex}")


def _workload(app: FastAPI, actor: Actor) -> dict[str, Any]:
    return _tool(app, actor, "get_start")["workload"]


def _rows(app: FastAPI, table: str) -> list[dict[str, Any]]:
    with app.state.container.tasks.store._session_factory() as session:
        return [
            dict(row)
            for row in session.execute(text(f"SELECT * FROM sidekick.{table}")).mappings()  # noqa: S608
        ]


def test_the_mark_is_unknown_until_the_owner_says_and_can_be_taken_back() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)

    unsaid = _create(app, actor, "unsaid")
    marked = _create(app, actor, "marked", flexible=True)
    assert (unsaid["flexible"], marked["flexible"]) == (None, True)

    fixed = _update(app, actor, marked, changes={"flexible": False})
    assert fixed["flexible"] is False
    # Another change leaves it, and a null sent without `clear` does too.
    renamed = _update(app, actor, fixed, changes={"title": "renamed", "flexible": None})
    assert renamed["flexible"] is False
    cleared = _update(app, actor, renamed, clear=["flexible"])
    assert cleared["flexible"] is None
    assert _tool(app, actor, "get_task", task_id=cleared["id"])["task"]["flexible"] is None


def test_only_a_task_marked_flexible_without_a_commitment_is_proposed() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    _create(app, actor, "movable", flexible=True, estimated_minutes=20)
    _create(app, actor, "late", flexible=True, due_at="2026-11-20")
    _create(app, actor, "unknown")
    _create(app, actor, "fixed", flexible=False)
    _create(app, actor, "timed", flexible=True, due_at="2026-11-23T15:00:00+01:00")
    recurring = _create(app, actor, "recurring", flexible=True)
    _update(app, actor, recurring, changes={"recurrence": {"frequency": "weekly"}})
    blocked = _create(app, actor, "blocked", flexible=True)
    _update(app, actor, blocked, changes={"status": "blocked"})
    waiting = _create(app, actor, "waiting", flexible=True)
    _update(app, actor, waiting, changes={"waiting_since": NOON.isoformat()})
    _create(app, actor, "later", flexible=True, due_at="2026-11-24", estimated_minutes=60)

    usual = _workload(app, actor)
    assert (usual["movable_count"], usual["proposals"]) == (0, [])
    _calmer(app, actor)
    day = _workload(app, actor)

    assert [move["title"] for move in day["proposals"]] == ["movable", "late"]
    assert day["movable_count"] == 2
    assert day["today"] == {"task_count": 8, "planned_minutes": 20, "unestimated_count": 7}
    assert day["today"] == usual["today"]
    assert [move["proposed_date"] for move in day["proposals"]] == ["2026-11-25", "2026-11-26"]


@pytest.mark.parametrize(
    ("changes", "after", "proposed"),
    [
        ({"due_at": "2026-11-23T15:00:00+01:00"}, None, False),
        ({"due_at": "2026-11-20T09:00:00+01:00"}, None, False),
        ({"status": "blocked"}, None, False),
        ({"due_at": "2026-11-24T09:00:00+01:00"}, None, True),
        ({"due_at": "2026-11-23T23:59:00+01:00"}, None, True),
        ({"due_at": "2026-11-23T15:00:00+01:00"}, "complete", True),
        ({"due_at": "2026-11-23T15:00:00+01:00"}, "archive", True),
    ],
    ids=["time_today", "time_earlier", "blocked", "time_later", "bare_day", "done", "archived"],
)
def test_a_task_whose_open_step_holds_it_to_a_time_or_is_blocked_stays(
    changes: dict[str, str], after: str | None, proposed: bool
) -> None:
    """A move takes the Task's day only: its Steps stay where they are."""

    app = _app()
    user_id = owner(app)
    actor = Actor(user_id, CLAUDE)
    task = _create(app, actor, "movable", flexible=True)
    steps = app.state.container.steps
    writer = owner_actor(user_id)
    step = steps.create_step(writer, UUID(task["id"]), title="step", idempotency_key="step-one-1")
    values: dict[str, Any] = {}
    if "due_at" in changes:
        values["due_at"] = datetime.fromisoformat(changes["due_at"])
    if "status" in changes:
        values["status"] = TaskStatus(changes["status"])
    step = steps.update_step(
        writer, step.id, version=step.version, idempotency_key="step-two-1", **values
    )
    if after == "complete":
        steps.complete_step(writer, step.id, version=step.version, idempotency_key="step-end-1")
    elif after == "archive":
        steps.archive_step(writer, step.id, version=step.version, idempotency_key="step-end-1")
    _calmer(app, actor)

    day = _workload(app, actor)

    assert day["movable_count"] == int(proposed)
    assert [move["title"] for move in day["proposals"]] == (["movable"] if proposed else [])
    assert day["today"]["task_count"] == 1


def _bulk(app: FastAPI, user_id: UUID, count: int) -> None:
    """Flexible Tasks due today without a time, written straight to the table."""

    with app.state.container.tasks.store._session_factory() as session, session.begin():
        session.execute(
            text(
                "INSERT INTO sidekick.tasks (id, owner_id, title, status, priority, version, "
                "attention_requested, created_at, updated_at, due_at, estimated_minutes, flexible) "
                "VALUES (:id, :owner, :title, 'todo', 'normal', 1, false, now(), now(), :due, "
                "10, true)"
            ),
            [
                {
                    "id": uuid4(),
                    "owner": user_id,
                    "title": f"task {number}",
                    "due": NOON.replace(hour=23, minute=59),
                }
                for number in range(count)
            ],
        )


def test_a_long_day_is_counted_whole_and_still_offers_moves() -> None:
    app = _app()
    user_id = owner(app)
    actor = Actor(user_id, CLAUDE)
    _bulk(app, user_id, 1201)
    _calmer(app, actor)

    day = _workload(app, actor)

    assert day["capped"] is False
    assert day["today"] == {"task_count": 1201, "planned_minutes": 12010, "unestimated_count": 0}
    assert (day["movable_count"], len(day["proposals"])) == (1201, 5)


def test_the_order_is_low_priority_then_the_largest_known_estimate_then_the_oldest() -> None:
    app = _app()
    user_id = owner(app)
    actor = Actor(user_id, CLAUDE)
    writer = owner_actor(user_id)

    def seed(title: str, days: int = 0, **fields: Any) -> None:
        due = NOON.replace(hour=23, minute=59) + timedelta(days=days)
        task = app.state.container.tasks.create(
            writer, title=title, due_at=due, idempotency_key=f"order-{title}", **fields
        )
        _update(
            app, actor, {"id": str(task.id), "version": task.version}, changes={"flexible": True}
        )

    seed("urgent", priority=Priority.URGENT, estimated_minutes=480)
    seed("unknown")
    seed("ten", estimated_minutes=10)
    seed("ninety", estimated_minutes=90)
    seed("low", priority=Priority.LOW)
    seed("old-ten", days=-2, estimated_minutes=10)
    _calmer(app, actor)

    day = _workload(app, actor)

    assert [move["title"] for move in day["proposals"]] == [
        "low",
        "ninety",
        "old-ten",
        "ten",
        "unknown",
    ]
    assert day["movable_count"] == 6


def test_a_day_is_the_owners_and_closed_and_set_aside_tasks_are_no_load() -> None:
    app = _app()
    user_id = owner(app)
    actor = Actor(user_id, CLAUDE)
    _create(app, actor, "movable", flexible=True)
    done = _create(app, actor, "done", flexible=True)
    _update(app, actor, done, changes={"status": "completed"})
    _create(app, actor, "archived", flexible=True)
    with app.state.container.tasks.store._session_factory() as session, session.begin():
        session.execute(
            text("UPDATE sidekick.tasks SET archived_at = now() WHERE title = 'archived'")
        )
    _create(app, actor, "undated", flexible=True, due_at=None)
    # Half past midnight tomorrow for the owner is still today in UTC.
    _create(app, actor, "tomorrow", due_at="2026-11-24T00:30:00+01:00", estimated_minutes=5)
    _calmer(app, actor)

    day = _workload(app, actor)

    assert day["today"] == {"task_count": 1, "planned_minutes": 0, "unestimated_count": 1}
    (move,) = day["proposals"]
    assert (move["proposed_date"], move["destination"]["task_count"]) == ("2026-11-25", 0)


def test_opening_again_or_keeping_the_plan_changes_nothing() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    _create(app, actor, "movable", flexible=True)
    _calmer(app, actor)
    before = [_rows(app, table) for table in ("tasks", "day_pace", "domain_events")]

    assert _workload(app, actor) == _workload(app, actor)

    assert [_rows(app, table) for table in ("tasks", "day_pace", "domain_events")] == before


def test_a_confirmed_move_is_one_reschedule_and_a_stale_proposal_is_refused() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    task = _create(app, actor, "movable", flexible=True)
    other = _create(app, actor, "other", flexible=True)
    _calmer(app, actor)
    first, second = _workload(app, actor)["proposals"]
    assert first["task_id"] == task["id"]

    def move(proposal: dict[str, Any], key: str) -> Any:
        return asyncio.run(
            _call(
                app,
                actor,
                "reschedule_tasks",
                items=[
                    {
                        "task_id": proposal["task_id"],
                        "expected_version": proposal["version"],
                        "when": proposal["proposed_date"],
                    }
                ],
                idempotency_key=key,
            )
        )

    moved = move(first, "lighter-move-0001")
    assert not moved.is_error, moved.structured_content
    assert moved.structured_content["tasks"][0]["due_at"].startswith(first["proposed_date"])
    # A retry answers with the same result and moves nothing twice.
    again = move(first, "lighter-move-0001")
    assert again.structured_content == moved.structured_content

    # The owner changed the second Task after the proposal was read.
    _update(app, actor, other, changes={"flexible": False})
    refused = move(second, "lighter-move-0002")
    assert refused.is_error
    assert refused.structured_content["reason"] == "stale_version"
    assert _workload(app, actor)["proposals"] == []
    assert len(_rows(app, "tasks")) == 2


def test_the_phone_reads_the_same_part_and_the_scopes_and_owner_hold() -> None:
    app = _app()
    user_id = owner(app)
    actor = Actor(user_id, CLAUDE)
    _create(app, actor, "movable", flexible=True)
    _calmer(app, actor)

    with TestClient(app) as client:
        token = paired_token(
            client, app, user_id, scopes={"companion:start:read", "companion:tasks:read"}
        )
        response = client.get("/companion/v1/start", headers=bearer(token))
    assert response.status_code == 200, response.text
    phone = Actor(user_id, START_READ.application_scopes)
    assert response.json()["workload"] == _workload(app, phone)

    assert "workload" not in _tool(app, Actor(user_id, frozenset({"start:read"})), "get_start")
    # Without the Start scope the pace is not read, so nothing is proposed.
    reader = _workload(app, Actor(user_id, frozenset({"tasks:read"})))
    assert reader["proposals"] == []
    stranger = Actor(owner(app, "other"), CLAUDE)
    _calmer(app, stranger)
    assert "workload" not in _tool(app, stranger, "get_start")


def test_health_data_alone_proposes_nothing(tmp_path: Path) -> None:
    """Short sleep and a low answer are stored and shared with Claude; no pace was chosen."""

    factory = database_factory()
    world = health_world(factory, tmp_path)
    for service in ("work_lists", "tasks"):
        getattr(world.container, service).clock = FixedClock(NOON)
    app = SimpleNamespace(state=SimpleNamespace(container=world.container))
    actor = Actor(world.owner, CLAUDE | {"health:read"})
    _create(app, actor, "movable", flexible=True)
    world.seed_summaries("sleep", *range(14))
    world.seed_answer(0)

    start = _tool(app, actor, "get_start")

    assert start["pace"] == "usual"
    assert (start["workload"]["movable_count"], start["workload"]["proposals"]) == (0, [])


def test_the_spoken_lines_hold_counts_and_no_title_of_a_task() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    _create(app, actor, "secret-title", flexible=True, estimated_minutes=25)
    _create(app, actor, "other-secret", due_at=(NOON - timedelta(days=1)).date().isoformat())
    _calmer(app, actor)

    spoken = asyncio.run(_call(app, actor, "get_start")).content[0].text

    assert "25" in spoken and "secret" not in spoken


def test_a_failed_read_is_named_in_the_answer_and_its_log_holds_no_title(
    all_logs: _Collector, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    _create(app, actor, "secret-title", flexible=True)
    _calmer(app, actor)

    def broken(actor: Actor, **days: Any) -> Any:
        raise RuntimeError("secret-title")

    monkeypatch.setattr(app.state.container.work_lists, "planned_days", broken)
    start = _tool(app, actor, "get_start")

    assert start["unavailable"] == [{"part": "workload", "error": "unavailable"}]
    assert "workload" not in start and "today" in start
    assert {
        record.__dict__["operation"]
        for record in all_logs.records
        if record.getMessage() == "start_part_unavailable"
    } == {"get_start.workload"}
    logged = str([record.__dict__ for record in all_logs.records])
    assert "secret-title" not in logged
