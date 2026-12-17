"""Each Task of the agenda says how many of its Steps are still open, in one read for the page.

`open_steps` counts the Steps that are not completed, leaving out archived ones, as the Step
count of the Task's own page does. It is 0 for a Task without Steps (and for every other kind of
record), never counts another owner's Steps, and costs a fixed number of statements however many
Tasks the page has (the statement count is held by `test_work_list_queries`).
"""

from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from fastmcp import Client

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from sidekick.tasks.domain import TaskStatus
from tests.db import database_factory
from tests.support.companion import (
    bearer,
    companion_app,
    create_task,
    owner,
    owner_actor,
    paired_token,
)
from tests.support.settings import make_settings

SCOPES = frozenset({"projects:read", "projects:write", "tasks:read", "tasks:write"})


def _actor(container: Container, username: str) -> Actor:
    return Actor(container.auth.provision_user(username, username.title()), SCOPES)


def _add_step(container: Container, actor: Actor, task_id: UUID, title: str, key: str) -> Any:
    return container.steps.create_step(actor, task_id, title=title, idempotency_key=key)


def _task(container: Container, actor: Actor, title: str, key: str) -> Any:
    return container.tasks.create(actor, title=title, idempotency_key=key)


async def _agenda(container: Container, actor: Actor, **arguments: Any) -> dict[str, Any]:
    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        answer = await client.call_tool("get_work_agenda", {"limit": 100, **arguments})
    assert not answer.is_error, answer.structured_content
    return {item["id"]: item for item in answer.structured_content["items"]}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_open_steps_counts_the_steps_that_are_not_completed_or_archived() -> None:
    container = create_container(make_settings(), database_factory())
    actor = _actor(container, "open-steps")
    none = _task(container, actor, "No steps", "os-none")
    some = _task(container, actor, "Some steps", "os-some")
    all_done = _task(container, actor, "All done", "os-done")
    waiting = _add_step(container, actor, some.id, "Waiting", "os-s1")
    going = _add_step(container, actor, some.id, "Going", "os-s2")
    container.steps.update_step(
        actor,
        going.id,
        version=going.version,
        idempotency_key="os-s2-going",
        status=TaskStatus.IN_PROGRESS,
    )
    done = _add_step(container, actor, some.id, "Done", "os-s3")
    container.steps.complete_step(actor, done.id, version=done.version, idempotency_key="os-s3-d")
    gone = _add_step(container, actor, some.id, "Archived", "os-s4")
    container.steps.archive_step(actor, gone.id, version=gone.version, idempotency_key="os-s4-a")
    only = _add_step(container, actor, all_done.id, "Only", "os-s5")
    container.steps.complete_step(actor, only.id, version=only.version, idempotency_key="os-s5-d")

    items = await _agenda(container, actor, include_undated=True, kind="task")

    assert items[str(none.id)]["open_steps"] == 0
    assert items[str(some.id)]["open_steps"] == 2
    assert items[str(waiting.task_id)]["open_steps"] == 2
    assert items[str(all_done.id)]["open_steps"] == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_open_steps_never_counts_another_owners_steps() -> None:
    container = create_container(make_settings(), database_factory())
    mine = _actor(container, "open-steps-mine")
    other = _actor(container, "open-steps-other")
    task = _task(container, mine, "Mine", "os-mine")
    _add_step(container, mine, task.id, "One", "os-mine-1")
    stranger = _task(container, other, "Theirs", "os-theirs")
    for index in range(3):
        _add_step(container, other, stranger.id, f"Their step {index}", f"os-theirs-{index}")

    items = await _agenda(container, mine, include_undated=True, kind="task")

    assert items[str(task.id)]["open_steps"] == 1
    assert str(stranger.id) not in items


@pytest.mark.integration
def test_the_companion_agenda_carries_open_steps_too() -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title="With steps")
    container = app.state.container
    actor = owner_actor(user_id)
    for index in range(2):
        _add_step(container, actor, task.id, f"Step {index}", f"companion-open-{index}")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        response = client.get(
            "/companion/v1/work/agenda",
            params={"include_undated": "true", "kind": "task"},
            headers=bearer(token),
        )

    assert response.status_code == 200, response.text
    items = {item["id"]: item for item in response.json()["items"]}
    assert items[str(task.id)]["open_steps"] == 2
