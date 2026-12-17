"""The facts a client needs to undo a completion exactly, in three model-visible tools.

`update_task` names the Steps its cascade closed or opened again (and only those); `list_task_steps`
gives each Step its `completed_at`; `get_start` gives each Task row in Today the number of its open
Steps. Every id and count is the owner's own; another owner learns nothing and changes nothing.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client
from fastmcp.exceptions import ToolError

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from sidekick.tasks.domain import Task
from sidekick.work.domain import Step
from tests.db import database_factory
from tests.support.settings import make_settings

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


class Board:
    """A Task with one open Step, one Step done before the Task, and one archived Step."""

    def __init__(self, **task_fields: Any) -> None:
        self.container: Container = create_container(make_settings(), database_factory())
        self.owner = self.container.auth.provision_user(f"undo-{uuid4().hex[:8]}", "Owner")
        self.actor = Actor(self.owner, frozenset(MCP_SCOPES))
        self.task: Task = self.container.tasks.create(
            self.actor, title="Pack", idempotency_key=self.key(), **task_fields
        )
        self.open = self.step("Open")
        self.done_before = self.complete(self.step("Done before"))
        archived = self.step("Archived")
        self.container.steps.archive_step(
            self.actor, archived.id, version=archived.version, idempotency_key=self.key()
        )

    @staticmethod
    def key() -> str:
        return f"undo-{uuid4().hex}"

    def step(self, title: str) -> Step:
        return self.container.steps.create_step(
            self.actor, self.task.id, title=title, idempotency_key=self.key()
        )

    def complete(self, step: Step) -> Step:
        return self.container.steps.complete_step(
            self.actor, step.id, version=step.version, idempotency_key=self.key()
        )

    def client(self, actor: Actor | None = None) -> Client[Any]:
        chosen = actor or self.actor
        server = create_mcp_server(self.container, actor_provider=lambda: chosen, enable_auth=False)
        return Client(server)

    def version(self) -> int:
        return self.container.tasks.get(self.actor, self.task.id).version

    async def update(
        self, client: Client[Any], changes: dict[str, Any], key: str | None = None
    ) -> dict[str, Any]:
        done = await client.call_tool(
            "update_task",
            {
                "task_id": str(self.task.id),
                "version": self.version(),
                "idempotency_key": key or self.key(),
                "changes": changes,
            },
        )
        assert done.structured_content is not None
        return done.structured_content


def ids(*steps: Step) -> list[str]:
    return [str(step.id) for step in steps]


async def test_update_task_names_the_steps_the_completion_closed_and_not_those_done_before() -> (
    None
):
    board = Board()
    async with board.client() as client:
        completed = await board.update(client, {"status": "completed"})

    assert completed["steps_closed"] == ids(board.open)
    assert completed["steps_reopened"] == []


async def test_update_task_names_only_the_cascade_closed_steps_when_it_reopens() -> None:
    board = Board()
    async with board.client() as client:
        await board.update(client, {"status": "completed"})
        # Added and ticked off by hand while the Task is done: not what the completion closed.
        by_hand = board.complete(board.step("Added later"))
        reopened = await board.update(client, {"status": "todo"})

    assert reopened["steps_reopened"] == ids(board.open)
    assert str(by_hand.id) not in reopened["steps_reopened"]
    assert str(board.done_before.id) not in reopened["steps_reopened"]
    assert reopened["steps_closed"] == []


async def test_update_task_names_no_step_when_the_status_does_not_move() -> None:
    board = Board()
    async with board.client() as client:
        renamed = await board.update(client, {"title": "Pack again"})

    assert renamed["steps_closed"] == []
    assert renamed["steps_reopened"] == []


async def test_a_replayed_completion_names_no_step_and_closes_nothing_twice() -> None:
    board = Board()
    key = board.key()
    version = board.version()
    async with board.client() as client:
        first = await board.update(client, {"status": "completed"}, key)
        # The same key and the same version: the committed result, not a second run.
        replay = await client.call_tool(
            "update_task",
            {
                "task_id": str(board.task.id),
                "version": version,
                "idempotency_key": key,
                "changes": {"status": "completed"},
            },
        )

    assert first["steps_closed"] == ids(board.open)
    assert replay.structured_content is not None
    assert replay.structured_content["task"]["version"] == first["task"]["version"]
    assert replay.structured_content["steps_closed"] == []


async def test_another_owner_cannot_update_the_task_or_learn_its_steps() -> None:
    board = Board()
    stranger = board.container.auth.provision_user(f"undo-other-{uuid4().hex[:8]}", "Other")
    outsider = Actor(stranger, frozenset(MCP_SCOPES))

    async with board.client(outsider) as client:
        with pytest.raises(ToolError) as refused:
            await board.update(client, {"status": "completed"})

    assert str(board.open.id) not in str(refused.value)
    assert board.container.steps.get_step(board.actor, board.open.id).completed_at is None


async def test_update_task_needs_the_write_scope_and_closes_no_step_without_it() -> None:
    board = Board()
    reader = Actor(board.owner, frozenset({"tasks:read"}))

    async with board.client(reader) as client:
        with pytest.raises(ToolError):
            await board.update(client, {"status": "completed"})

    assert board.container.steps.get_step(board.actor, board.open.id).completed_at is None


async def test_list_task_steps_gives_each_step_its_completion_time_or_null() -> None:
    board = Board()
    async with board.client() as client:
        before = await client.call_tool("list_task_steps", {"task_id": str(board.task.id)})
        await board.update(client, {"status": "completed"})
        after = await client.call_tool("list_task_steps", {"task_id": str(board.task.id)})
    task_done_at = board.container.tasks.get(board.actor, board.task.id).completed_at
    done_before_at = board.container.steps.get_step(board.actor, board.done_before.id).completed_at

    assert before.structured_content is not None
    assert after.structured_content is not None
    opened = {item["id"]: item["completed_at"] for item in before.structured_content["items"]}
    assert opened[str(board.open.id)] is None
    closed = {item["id"]: item["completed_at"] for item in after.structured_content["items"]}
    # The cascade stamps the Task's own completion time; a Step done before keeps its earlier one.
    assert task_done_at is not None and done_before_at is not None
    assert datetime.fromisoformat(closed[str(board.open.id)]) == task_done_at
    assert datetime.fromisoformat(closed[str(board.done_before.id)]) == done_before_at
    assert done_before_at != task_done_at


async def test_get_start_counts_the_open_steps_of_each_task_row_in_today() -> None:
    board = Board(due_at=datetime.now(UTC) - timedelta(days=3))
    async with board.client() as client:
        start = await client.call_tool("get_start", {})

    assert start.structured_content is not None
    rows = {row["id"]: row for row in start.structured_content["today"]["items"]}
    # One Step is open; the one done before and the archived one are not counted.
    assert rows[str(board.task.id)]["open_steps"] == 1
