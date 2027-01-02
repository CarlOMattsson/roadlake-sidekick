"""The MCP tools speak of the day on the injected clock, not on the machine's.

The clock is pinned years back, so a tool that read the real clock would add the year to the date
or stamp the card with today.
"""

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastmcp import Client
from mcp.types import TextContent

from sidekick.api.app import create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.companion import FixedClock
from tests.support.settings import make_settings

NOON = datetime(2001, 5, 10, 12, 0, tzinfo=ZoneInfo("Europe/Stockholm"))
DUE = "2001-07-21T12:00:00+02:00"


def _text(result: Any) -> str:
    block = result.content[0]
    assert isinstance(block, TextContent)
    return block.text


@pytest.mark.asyncio
@pytest.mark.integration
async def test_task_project_and_card_use_the_injected_clock() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("clock-owner", "Clock Owner")
    actor = Actor(
        user_id=owner,
        scopes=frozenset({"tasks:read", "tasks:write", "projects:read", "projects:write"}),
    )
    for service in (container.tasks, container.projects, container.work_lists):
        service.clock = FixedClock(NOON)
    area = container.contexts.create_domain(
        actor, name="Home", description=None, idempotency_key="clock-domain-1"
    )
    project = container.projects.create(
        actor,
        title="Roof",
        domain_id=area.id,
        target_date=datetime.fromisoformat(DUE).date(),
        idempotency_key="clock-project-1",
    )
    task = container.tasks.create(
        actor, title="Call", due_at=datetime.fromisoformat(DUE), idempotency_key="clock-task-1"
    )

    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        got_task = await client.call_tool("get_task", {"task_id": str(task.id)})
        got_project = await client.call_tool("get_project", {"project_id": str(project.id)})
        card = await client.call_tool(
            "show_work_changes", {"refs": [{"kind": "task", "id": str(task.id)}]}
        )

    assert "due date 21 July." in _text(got_task)
    assert "target date 21 July." in _text(got_project)
    assert card.structured_content is not None
    issued_at = datetime.fromisoformat(card.structured_content["card"]["issued_at"])
    assert issued_at == NOON
