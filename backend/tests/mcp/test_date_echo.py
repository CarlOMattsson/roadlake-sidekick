"""Write and read results say the stored date with its weekday and the owner's zone.

Dates are given as ISO text and the model may count the weekday wrong. A result that names
"Thursday 2026-12-03 23:59 Europe/Stockholm" lets the model and the owner see a wrong day at once.
Each test reads the text block the model reads (block 1), not the structured content.
"""

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastmcp import Client
from mcp.types import TextContent

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

OWNER_ZONE = ZoneInfo("Europe/Stockholm")
# 2026-12-03 is a Thursday; the owner's day at this clock reading is Wednesday 2026-12-02.
WEDNESDAY_NOON = datetime(2026, 12, 2, 12, 0, tzinfo=OWNER_ZONE)
SCOPES = frozenset(
    {
        "tasks:read",
        "tasks:write",
        "projects:read",
        "projects:write",
        "journal:read",
        "journal:write",
        "shopping:read",
        "shopping:write",
        "start:read",
    }
)


class FixedClock:
    def __init__(self, now: datetime) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now


def _world() -> tuple[Container, Actor]:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("echo-owner", "Echo Owner")
    container.work_lists.clock = FixedClock(WEDNESDAY_NOON)
    container.tasks.clock = FixedClock(WEDNESDAY_NOON)
    return container, Actor(owner, SCOPES)


def _client(container: Container, actor: Actor) -> Client[Any]:
    return Client(create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False))


def _lines(result: Any) -> list[str]:
    block = result.content[0]
    assert isinstance(block, TextContent)
    return block.text.splitlines()


def _data(result: Any) -> dict[str, Any]:
    assert result.structured_content is not None
    return result.structured_content


@pytest.mark.asyncio
@pytest.mark.integration
async def test_create_and_update_task_echo_due_and_earliest_start_with_weekday() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        created = await client.call_tool(
            "create_task",
            {
                "title": "Boka tid",
                "due_at": "2026-12-03",
                "not_before": "2026-12-01T08:00:00+01:00",
                "idempotency_key": "echo-task-create",
            },
        )
        task = _data(created)["task"]
        updated = await client.call_tool(
            "update_task",
            {
                "task_id": task["id"],
                "version": task["version"],
                "idempotency_key": "echo-task-update",
                "changes": {"due_at": "2026-12-04T09:30:00+01:00"},
            },
        )
        undated = await client.call_tool(
            "create_task", {"title": "Utan datum", "idempotency_key": "echo-task-undated"}
        )

    assert _lines(created)[2] == (
        "Stored: due Thursday 2026-12-03 23:59 Europe/Stockholm; "
        "not before Tuesday 2026-12-01 08:00 Europe/Stockholm."
    )
    assert _lines(updated)[2].startswith("Stored: due Friday 2026-12-04 09:30 Europe/Stockholm")
    # A task with no date has no dates row.
    assert len(_lines(undated)) == 2


@pytest.mark.asyncio
@pytest.mark.integration
async def test_create_tasks_names_the_due_day_on_each_row_that_has_one() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        created = await client.call_tool(
            "create_tasks",
            {
                "tasks": [
                    {"title": "Med datum", "due_at": "2026-12-03"},
                    {"title": "Utan datum"},
                ],
                "idempotency_key": "echo-batch-create",
            },
        )

    rows = _lines(created)
    assert rows[1].endswith("Med datum, due Thursday 2026-12-03 23:59 Europe/Stockholm")
    assert rows[2].endswith("Utan datum")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_reschedule_tasks_names_each_new_due_day_in_the_owners_zone() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        created = await client.call_tool(
            "create_task", {"title": "Flytta mig", "idempotency_key": "echo-resched-create"}
        )
        task = _data(created)["task"]
        moved = await client.call_tool(
            "reschedule_tasks",
            {
                "items": [
                    {"task_id": task["id"], "expected_version": task["version"], "when": "tomorrow"}
                ],
                "idempotency_key": "echo-resched",
            },
        )

    # The clock reads Wednesday 2 December, so tomorrow is Thursday 3 December at 23:59.
    assert _lines(moved)[1].endswith("due Thursday 2026-12-03 23:59 Europe/Stockholm")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_step_and_project_dates_are_echoed_with_weekday() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        task = _data(
            await client.call_tool(
                "create_task", {"title": "Med steg", "idempotency_key": "echo-step-task"}
            )
        )["task"]
        step = await client.call_tool(
            "create_task_step",
            {
                "task_id": task["id"],
                "title": "Första",
                "due_at": "2026-12-04T09:30:00+01:00",
                "idempotency_key": "echo-step",
            },
        )
        domain = _data(
            await client.call_tool(
                "create_domain", {"name": "Hem", "idempotency_key": "echo-domain"}
            )
        )["domain"]
        project = await client.call_tool(
            "create_project",
            {
                "domain_id": domain["id"],
                "title": "Renovera",
                "start_date": "2026-11-30",
                "target_date": "2026-12-03",
                "idempotency_key": "echo-project",
            },
        )

    assert _lines(step)[2] == "Stored: due Friday 2026-12-04 09:30 Europe/Stockholm."
    assert _lines(project)[2] == "Stored: start Monday 2026-11-30; target Thursday 2026-12-03."


@pytest.mark.asyncio
@pytest.mark.integration
async def test_journal_writes_name_the_journal_day_with_weekday() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        written = await client.call_tool(
            "write_journal_entry",
            {
                "journal_date": "2026-12-03",
                "title": "Torsdag",
                "source_text": "En dag.",
                "idempotency_key": "echo-journal",
            },
        )

    assert "Stored: journal day Thursday 2026-12-03." in _lines(written)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_shopping_results_name_the_target_date_with_weekday() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        shopping_list = _data(
            await client.call_tool(
                "create_shopping_list", {"name": "Present", "idempotency_key": "echo-list"}
            )
        )["shopping_list"]
        added = await client.call_tool(
            "add_shopping_items",
            {
                "list_id": shopping_list["id"],
                "items": [{"client_ref": "gift", "name": "Bok", "target_date": "2026-12-03"}],
                "idempotency_key": "echo-add",
            },
        )
        item = _data(added)["items"][0]["item"]
        updated = await client.call_tool(
            "update_shopping_item",
            {
                "item_id": item["id"],
                "item": {"target_date": "2026-12-04"},
                "version": item["version"],
                "idempotency_key": "echo-item-update",
            },
        )

    assert ", target date Thursday 2026-12-03" in "\n".join(_lines(added))
    assert _lines(updated)[1].endswith(", target date Friday 2026-12-04.")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_get_start_states_the_weekday_and_zone_in_both_blocks() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        start = await client.call_tool("get_start", {})

    structured = _data(start)
    assert (structured["day"], structured["weekday"], structured["timezone"]) == (
        "2026-12-02",
        "onsdag",
        "Europe/Stockholm",
    )
    # The app language is Swedish by default; the weekday and the day row follow it, the text of
    # the write results above stays English.
    assert _lines(start)[-1] == "Dag onsdag 2026-12-02, tidszon Europe/Stockholm."


@pytest.mark.asyncio
@pytest.mark.integration
async def test_complete_task_on_a_recurring_task_echoes_the_next_due_day() -> None:
    container, actor = _world()
    async with _client(container, actor) as client:
        created = await client.call_tool(
            "create_task",
            {
                "title": "Veckostäd",
                "due_at": "2026-12-03",
                "idempotency_key": "echo-recurring-create",
            },
        )
        task = _data(created)["task"]
        repeating = await client.call_tool(
            "update_task",
            {
                "task_id": task["id"],
                "version": task["version"],
                "idempotency_key": "echo-recurring-repeat",
                "changes": {"recurrence": {"frequency": "weekly"}},
            },
        )
        task = _data(repeating)["task"]
        completed = await client.call_tool(
            "complete_task",
            {
                "task_id": task["id"],
                "version": task["version"],
                "idempotency_key": "echo-recurring-complete",
            },
        )

    # The echo names the due date the completion stored: a week after completion, at the old 23:59.
    assert _data(completed)["task"]["due_at"].startswith("2026-12-09")
    assert _lines(completed)[2] == "Stored: due Wednesday 2026-12-09 23:59 Europe/Stockholm."
