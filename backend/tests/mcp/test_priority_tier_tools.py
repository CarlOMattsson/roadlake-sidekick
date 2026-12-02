"""`priority_tier` on the Task rows of `list_tasks`, `get_work_agenda` and `get_review_queue`.

The tier is the one the owner's priority board gives a Task (phase 2.1 of issue #62). It is read
only with `priorities:read` and is null without it, never an error. It breaks ties and never
overrides a date: in the agenda between equal due times, in the review queue inside a bucket, and
`list_tasks` keeps its order (latest change first).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client

from sidekick.api.app import Container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from sidekick.tasks.application.models import UpdateTaskCommand
from tests.support.priority_tier_world import World

pytestmark = pytest.mark.integration

SAME_TIME = datetime.now(UTC) - timedelta(days=3)
EARLIER = SAME_TIME - timedelta(days=2)
LONG_OVERDUE = datetime.now(UTC) - timedelta(days=30)
TIERS_BY_TITLE = {"Plain": None, "Not now": "not_now", "Top": "top", "Important": "important"}


async def _call(container: Container, actor: Actor, name: str, **arguments: Any) -> dict[str, Any]:
    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        result = await client.call_tool(name, arguments)
    assert result.structured_content is not None
    return result.structured_content


def _board(world: World, **fields: Any) -> dict[str, Any]:
    """Four Tasks that nothing but the board tells apart, made in the order that the plain order
    (by id) would list them: plain, not now, top, important."""

    tasks = {title: world.task(title, **fields) for title in TIERS_BY_TITLE}
    for title, tier in TIERS_BY_TITLE.items():
        if tier is not None:
            world.rank(tier, ("task", tasks[title].id), title=title)
    return tasks


def _titles(rows: list[dict[str, Any]], tasks: dict[str, Any]) -> list[str]:
    by_id = {str(task.id): title for title, task in tasks.items()}
    return [by_id[row["id"]] for row in rows if row["id"] in by_id]


def _by_id(tasks: dict[str, Any]) -> list[str]:
    return [title for _, title in sorted((str(t.id), title) for title, t in tasks.items())]


@pytest.mark.asyncio
async def test_the_agenda_breaks_a_tie_between_equal_due_times_by_tier_and_dates_win() -> None:
    world = World("tier-agenda")
    earlier = world.task("Earlier, plain", due_at=EARLIER)
    tasks = _board(world, due_at=SAME_TIME)

    seen = await _call(world.container, world.reader, "get_work_agenda", limit=25)
    items = seen["items"]

    # Dates win: the earlier due time stays first whatever the board says.
    assert items[0]["id"] == str(earlier.id)
    assert _titles(items[1:], tasks) == ["Top", "Important", "Plain", "Not now"]
    assert {i["id"]: i["priority_tier"] for i in items[1:]} == {
        str(tasks[title].id): tier for title, tier in TIERS_BY_TITLE.items()
    }
    assert items[0]["priority_tier"] is None


@pytest.mark.asyncio
async def test_the_agenda_without_the_board_scope_has_no_tier_and_does_not_use_it() -> None:
    world = World("tier-agenda-blind")
    tasks = _board(world, due_at=SAME_TIME)

    seen = await _call(world.container, world.blind, "get_work_agenda", limit=25)

    assert _titles(seen["items"], tasks) == _by_id(tasks)
    assert {item["priority_tier"] for item in seen["items"]} == {None}


@pytest.mark.asyncio
async def test_the_agenda_pages_through_the_tier_order_without_a_repeat() -> None:
    world = World("tier-agenda-pages")
    tasks = _board(world, due_at=SAME_TIME)
    seen: list[dict[str, Any]] = []
    cursor = None
    while True:
        arguments: dict[str, Any] = {"limit": 1}
        if cursor:
            arguments["cursor"] = cursor
        page = await _call(world.container, world.reader, "get_work_agenda", **arguments)
        seen += page["items"]
        cursor = page["next_cursor"]
        if cursor is None:
            break

    assert _titles(seen, tasks) == ["Top", "Important", "Plain", "Not now"]


@pytest.mark.asyncio
async def test_list_tasks_carries_the_tier_and_keeps_its_order() -> None:
    world = World("tier-list")
    tasks = _board(world)

    with_board = await _call(world.container, world.reader, "list_tasks", limit=25)
    without = await _call(world.container, world.blind, "list_tasks", limit=25)

    # Latest change first, whatever the board says: the newest Task is the last one made.
    assert _titles(with_board["tasks"], tasks) == list(reversed(tasks))
    assert _titles(without["tasks"], tasks) == list(reversed(tasks))
    assert {row["id"]: row["priority_tier"] for row in with_board["tasks"]} == {
        str(tasks[title].id): tier for title, tier in TIERS_BY_TITLE.items()
    }
    assert {row["priority_tier"] for row in without["tasks"]} == {None}


@pytest.mark.asyncio
async def test_the_review_queue_orders_a_bucket_by_tier_and_pages_through_it() -> None:
    world = World("tier-review")
    tasks = _board(world, due_at=LONG_OVERDUE)

    queue = await _call(world.container, world.reader, "get_review_queue", limit=10)
    assert _titles(queue["tasks"], tasks) == ["Top", "Important", "Plain", "Not now"]
    assert {row["bucket"] for row in queue["tasks"]} == {"long_overdue"}
    assert [row["priority_tier"] for row in queue["tasks"]] == ["top", "important", None, "not_now"]

    paged: list[dict[str, Any]] = []
    cursor = None
    while True:
        arguments: dict[str, Any] = {"limit": 1}
        if cursor:
            arguments["cursor"] = cursor
        page = await _call(world.container, world.reader, "get_review_queue", **arguments)
        paged += page["tasks"]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert _titles(paged, tasks) == ["Top", "Important", "Plain", "Not now"]


@pytest.mark.asyncio
async def test_the_review_queue_keeps_buckets_first_and_ignores_the_board_without_the_scope() -> (
    None
):
    world = World("tier-review-buckets")
    tasks = _board(world, due_at=LONG_OVERDUE)
    # A Task that is only overdue is in a later bucket than a long overdue one, whatever its tier.
    overdue_top = world.task("Overdue, top", due_at=datetime.now(UTC) - timedelta(days=2))
    world.rank("top", ("task", overdue_top.id))

    with_board = await _call(world.container, world.reader, "get_review_queue", limit=10)
    without = await _call(world.container, world.blind, "get_review_queue", limit=10)

    assert [row["id"] for row in with_board["tasks"]][-1] == str(overdue_top.id)
    assert _titles(without["tasks"], tasks) == _by_id(tasks)
    assert {row["priority_tier"] for row in without["tasks"]} == {None}


@pytest.mark.asyncio
async def test_get_start_rows_of_today_carry_the_tier_only_with_the_board_scope() -> None:
    world = World("tier-start")
    tasks = _board(world, due_at=LONG_OVERDUE)
    tier_of = {str(task.id): TIERS_BY_TITLE[title] for title, task in tasks.items()}

    with_board = await _call(world.container, world.reader, "get_start")
    without = await _call(world.container, world.blind, "get_start")

    rows = with_board["today"]["items"]
    assert len(rows) == 3  # the part shows at most three rows
    assert {row["id"]: row["priority_tier"] for row in rows} == {
        row["id"]: tier_of[row["id"]] for row in rows
    }
    assert any(row["priority_tier"] is not None for row in rows)
    assert {row["priority_tier"] for row in without["today"]["items"]} == {None}


@pytest.mark.asyncio
async def test_get_task_says_whether_the_task_is_an_ambition() -> None:
    world = World("tier-ambition")
    plain = world.task("Plain")
    dream = world.task("Dream")
    world.container.tasks.update(
        world.writer,
        dream.id,
        version=dream.version,
        idempotency_key=f"ambition-{uuid4().hex}",
        command=UpdateTaskCommand(ambition=True),
    )

    seen_plain = await _call(world.container, world.reader, "get_task", task_id=str(plain.id))
    seen_dream = await _call(world.container, world.reader, "get_task", task_id=str(dream.id))

    assert seen_plain["task"]["ambition"] is False
    assert seen_dream["task"]["ambition"] is True
