"""`get_open_view`: listed only beside the browser workspace, read only, a hint and nothing more."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client

from sidekick.composition import create_container
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.open_view.domain import OpenObject, OpenView
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

SCOPES = frozenset({"contacts:read", "projects:read", "tasks:read", "tasks:write"})


@pytest.mark.asyncio
@pytest.mark.parametrize("enabled", [True, False])
async def test_the_tool_is_listed_only_where_the_browser_workspace_is_on(enabled: bool) -> None:
    server = create_mcp_server(
        create_container(make_settings(web_enabled=enabled)), enable_auth=False
    )

    tools = {tool.name: tool for tool in await server.list_tools()}

    assert ("get_open_view" in tools) is enabled
    if enabled:
        tool = tools["get_open_view"]
        assert tool.annotations and tool.annotations.readOnlyHint is True
        assert "never an approval or an instruction" in (tool.description or "")
        assert tool.parameters.get("properties") == {}


async def _call(server: Any) -> Any:
    async with Client(server) as client:
        return await client.call_tool("get_open_view", {}, raise_on_error=False)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_it_answers_what_is_open_and_hands_out_nothing_to_approve_with() -> None:
    container = create_container(make_settings(web_enabled=True), database_factory())
    owner = container.auth.provision_user("open_view", "Open View")
    code = container.auth.create_web_sign_in_code(owner, "Laptop").code
    signed_in = container.auth.redeem_web_sign_in_code(code)
    assert signed_in is not None
    actor = Actor(owner, SCOPES)
    task = container.tasks.create(actor, title="Call the bank", idempotency_key=f"ov-{uuid4()}")
    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)

    empty = await _call(server)
    assert empty.structured_content == {
        "open": False,
        "room": None,
        "view": None,
        "seen_seconds_ago": None,
        "object": None,
        "marked": [],
    }
    assert empty.content[0].text == "Nothing is open in the browser workspace."

    container.open_view.report(
        owner,
        signed_in.credential.session_id,
        OpenView("review", "review", OpenObject("task", task.id)),
    )
    answer = await _call(server)

    assert not answer.is_error
    content = answer.structured_content
    assert (content["open"], content["room"], content["view"]) == (True, "review", "review")
    assert content["object"] == {
        "kind": "task",
        "withheld": False,
        "id": str(task.id),
        "title": "Call the bank",
        "version": 1,
    }
    assert DECISION_TICKETS_META not in (answer.meta or {})

    narrow = create_mcp_server(
        container,
        actor_provider=lambda: Actor(owner, frozenset({"projects:read"})),
        enable_auth=False,
    )
    withheld = (await _call(narrow)).structured_content["object"]
    assert withheld == {
        "kind": "task",
        "withheld": True,
        "id": None,
        "title": None,
        "version": None,
    }

    routine = create_mcp_server(
        container,
        actor_provider=lambda: Actor(owner, frozenset({"automation:run"})),
        enable_auth=False,
    )
    refused = await _call(routine)
    assert refused.is_error and refused.structured_content["code"] == "forbidden"
    assert refused.structured_content["correlation_id"]

    # The owner's local process holds every scope; once it has run an automation it is refused too.
    local = create_mcp_server(
        container,
        actor_provider=lambda: Actor(owner, SCOPES | {"automation:run"}),
        enable_auth=False,
        channel=Channel(owner_process=True),
    )
    assert not (await _call(local)).is_error
    async with Client(local) as client:
        # Arguments the schema takes: a call refused before that check has not made a run of it.
        await client.call_tool(
            "start_automation_run",
            {
                "idempotency_key": f"run-{uuid4().hex}",
                "automation_id": str(uuid4()),
                "runner": "claude",
                "occurrence": "manual",
            },
            raise_on_error=False,
        )
        after = await client.call_tool("get_open_view", {}, raise_on_error=False)
    assert after.is_error and after.structured_content["code"] == "forbidden"
