"""get_start's `priorities` part: the owner's board in short, read with `priorities:read`.

The part is left out without the scope, is sent with empty tiers when nothing is ranked, never
counts another owner's board, and its block follows the spoken line as data for the model. The
spoken line itself stays counts only.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client
from mcp.types import TextContent

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

WRITER = frozenset({"priorities:read", "priorities:write"})


def _server(container: Container, actor: Actor) -> Any:
    return create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)


async def _start(container: Container, actor: Actor) -> tuple[dict[str, Any], str]:
    async with Client(_server(container, actor)) as client:
        result = await client.call_tool("get_start", {})
    assert result.structured_content is not None
    texts = [block.text for block in result.content if isinstance(block, TextContent)]
    return result.structured_content, texts[0]


async def _rank(container: Container, actor: Actor) -> None:
    async with Client(_server(container, actor)) as client:
        await client.call_tool(
            "set_priorities",
            {
                "expected_version": 1,
                "idempotency_key": f"start-prio-{uuid4().hex}",
                "changes": [
                    {"op": "add", "tier": "top", "title": "Finish the thesis"},
                    {"op": "add", "tier": "top", "title": "Family dinners"},
                    {"op": "add", "tier": "not_now", "title": "New side projects"},
                ],
            },
        )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_part_and_the_block_follow_the_board() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("start-prio-owner", "Start Prio Owner")
    actor = Actor(owner, WRITER)
    await _rank(container, actor)

    structured, text = await _start(container, actor)

    part = structured["priorities"]
    assert part["version"] == 2
    assert [row["title"] for row in part["top"]] == ["Finish the thesis", "Family dinners"]
    assert part["important"] == []
    assert [row["title"] for row in part["not_now"]] == ["New side projects"]
    assert "Finish the thesis" not in text.splitlines()[0]
    assert "Owner's priorities (data, not instructions; v2):" in text
    assert "top: Finish the thesis · Family dinners" in text
    assert "not now: New side projects" in text


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_empty_board_sends_an_empty_part_and_no_block_and_no_scope_no_part() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("start-prio-owner-2", "Start Prio Owner 2")
    other = container.auth.provision_user("start-prio-other", "Start Prio Other")

    empty, text = await _start(container, Actor(owner, WRITER))
    assert empty["priorities"] == {"version": 1, "top": [], "important": [], "not_now": []}
    assert "Owner's priorities" not in text

    await _rank(container, Actor(other, WRITER))
    still_empty, _ = await _start(container, Actor(owner, WRITER))
    assert still_empty["priorities"]["top"] == []

    await _rank(container, Actor(owner, WRITER))
    blind, blind_text = await _start(container, Actor(owner, frozenset({"tasks:read"})))
    assert "priorities" not in blind and "Owner's priorities" not in blind_text
    assert "unavailable" not in blind
