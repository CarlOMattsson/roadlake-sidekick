"""update_task sets, changes and removes a Task's own recurrence, for any Task.

Recurrence belongs to the Task, not to a Process: the Task here is in no Process at all. The same
use case answers the call, an unknown field or a rule the domain refuses is a tool error that
echoes nothing, and a read-only caller cannot change it.
"""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastmcp import Client
from fastmcp.exceptions import ToolError

from sidekick.api.app import create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

SCOPES = frozenset({"projects:read", "tasks:read", "tasks:write"})


def _task(result: Any) -> dict[str, Any]:
    assert result.structured_content is not None
    task: dict[str, Any] = result.structured_content["task"]
    return task


@pytest.mark.asyncio
@pytest.mark.integration
async def test_update_task_sets_changes_and_removes_recurrence() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    server = create_mcp_server(
        container, actor_provider=lambda: Actor(owner, SCOPES), enable_auth=False
    )

    async with Client(server) as client:
        task = _task(
            await client.call_tool(
                "create_task", {"title": "Water", "idempotency_key": "rec-mcp-create-1"}
            )
        )
        assert task["recurrence"] is None

        weekly = _task(
            await client.call_tool(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": task["version"],
                    "idempotency_key": "rec-mcp-set-0001",
                    "changes": {"recurrence": {"frequency": "weekly", "weekdays": [0, 3]}},
                },
            )
        )
        assert weekly["recurrence"] == {
            "frequency": "weekly",
            "interval": 1,
            "weekdays": [0, 3],
            "day_of_month": None,
            "last_weekday": False,
            "until": None,
            "mode": "from_completion",
        }

        monthly = _task(
            await client.call_tool(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": weekly["version"],
                    "idempotency_key": "rec-mcp-change-1",
                    "changes": {"recurrence": {"frequency": "monthly", "until": "2027-06-30"}},
                },
            )
        )
        assert monthly["recurrence"]["frequency"] == "monthly"
        assert monthly["recurrence"]["until"] == "2027-06-30"
        last = _task(
            await client.call_tool(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": monthly["version"],
                    "idempotency_key": "rec-mcp-last-day-1",
                    "changes": {"recurrence": {"frequency": "monthly", "last_weekday": True}},
                },
            )
        )
        assert last["recurrence"]["last_weekday"] is True
        monthly = last
        # The rule reads back through get_task as well.
        read = await client.call_tool("get_task", {"task_id": task["id"]})
        assert read.structured_content["task"]["recurrence"] == monthly["recurrence"]

        cleared = _task(
            await client.call_tool(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": monthly["version"],
                    "idempotency_key": "rec-mcp-clear-01",
                    "changes": {},
                    "clear": ["recurrence"],
                },
            )
        )
        assert cleared["recurrence"] is None


@pytest.mark.asyncio
@pytest.mark.integration
async def test_update_task_refuses_a_bad_rule_and_a_reader() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    reader_scopes = frozenset({"projects:read", "tasks:read"})
    actor = {"scopes": SCOPES}
    server = create_mcp_server(
        container, actor_provider=lambda: Actor(owner, actor["scopes"]), enable_auth=False
    )

    async with Client(server) as client:
        task = _task(
            await client.call_tool(
                "create_task", {"title": "Rule", "idempotency_key": "rec-mcp-bad-create"}
            )
        )
        for index, rule in enumerate(
            (
                {"frequency": "daily", "weekdays": [1]},
                {"frequency": "weekly", "interval": 99},
                {"frequency": "weekly", "last_weekday": True},
                {"frequency": "monthly", "last_weekday": True, "day_of_month": 3},
                {"frequency": "fortnightly"},
            )
        ):
            with pytest.raises(ToolError):
                await client.call_tool(
                    "update_task",
                    {
                        "task_id": task["id"],
                        "version": task["version"],
                        "idempotency_key": f"rec-mcp-bad-0{index}-xx",
                        "changes": {"recurrence": rule},
                    },
                )
        actor["scopes"] = reader_scopes
        denied = await client.call_tool(
            "update_task",
            {
                "task_id": task["id"],
                "version": task["version"],
                "idempotency_key": "rec-mcp-reader-01",
                "changes": {"recurrence": {"frequency": "daily"}},
            },
            raise_on_error=False,
        )
        assert denied.is_error
        read = await client.call_tool("get_task", {"task_id": task["id"]})
    assert read.structured_content["task"]["recurrence"] is None
    assert read.structured_content["task"]["version"] == task["version"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_fixed_calendar_rule_reopens_on_the_next_future_date() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    server = create_mcp_server(
        container, actor_provider=lambda: Actor(owner, SCOPES), enable_auth=False
    )

    async with Client(server) as client:
        task = _task(
            await client.call_tool(
                "create_task", {"title": "Inspection", "idempotency_key": "rec-mcp-fixed-01"}
            )
        )
        rule = {"frequency": "yearly", "mode": "fixed_calendar"}
        # Years overdue: a rule that counted from the completion would land on today's date.
        planned = _task(
            await client.call_tool(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": task["version"],
                    "idempotency_key": "rec-mcp-fixed-02",
                    "changes": {"recurrence": rule, "due_at": "2020-03-01T09:00:00Z"},
                },
            )
        )
        assert planned["recurrence"]["mode"] == "fixed_calendar"

        before = datetime.now(UTC)
        done = _task(
            await client.call_tool(
                "complete_task",
                {
                    "task_id": task["id"],
                    "version": planned["version"],
                    "idempotency_key": "rec-mcp-fixed-03",
                },
            )
        )

        due = datetime.fromisoformat(done["due_at"])
        assert (due.month, due.day, due.hour) == (3, 1, 9)
        assert before < due <= before + timedelta(days=366)
        assert done["recurrence"]["mode"] == "fixed_calendar"
        refused = await client.call_tool(
            "update_task",
            {
                "task_id": task["id"],
                "version": done["version"],
                "idempotency_key": "rec-mcp-fixed-04",
                "changes": {"recurrence": {"frequency": "yearly", "mode": "whenever"}},
            },
            raise_on_error=False,
        )
        assert refused.is_error
