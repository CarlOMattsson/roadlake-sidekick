"""The owner's priorities in a ready conversation, the day's brief and the insight on Start.

A start of a ready conversation puts the compact priorities block first in its text, followed by the
line that says what to ask about, and carries it as `priorities`. `get_today_brief` carries the same
block. Both need `priorities:read` and leave the block out when nothing is ranked. The insight on
Start names only counts, never a title.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client
from mcp.types import TextContent
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from sidekick.start.domain.ready import PRIORITIES_GUIDANCE
from tests.db import database_factory
from tests.support.settings import make_settings

TITLE = "PRIORITY-TITLE-SENTINEL-2c41"
READY = frozenset({"start:read", "start:write", "tasks:read"})
BOARD = frozenset({"priorities:read", "priorities:write"})
CADENCE = {"frequency": "daily", "local_time": "06:00"}


class _Reply:
    def __init__(self, structured: dict[str, Any], text: str) -> None:
        self.structured = structured
        self.text = text


async def _call(container: Container, actor: Actor, name: str, **arguments: Any) -> _Reply:
    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
    if name in {"set_priorities", "save_ready_conversation", "start_ready_conversation"}:
        arguments.setdefault("idempotency_key", f"conv-prio-{uuid4().hex}")
    async with Client(server) as client:
        result = await client.call_tool(name, arguments)
    assert result.structured_content is not None
    texts = [block.text for block in result.content if isinstance(block, TextContent)]
    return _Reply(result.structured_content, texts[0])


async def _rank(container: Container, actor: Actor, *titles: str) -> None:
    await _call(
        container,
        actor,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": title} for title in titles],
    )


async def _conversation(container: Container, actor: Actor, **changes: Any) -> str:
    saved = await _call(
        container,
        actor,
        "save_ready_conversation",
        changes={"title": "Evening review", "cadence": CADENCE, **changes},
    )
    return str(saved.structured["conversation"]["id"])


def _world(name: str) -> tuple[Container, Any, Actor]:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user(name, name)
    return container, owner, Actor(owner, READY | BOARD)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_start_puts_the_block_first_then_the_line_about_what_to_ask() -> None:
    container, _, actor = _world("conv-prio-first")
    await _rank(container, actor, TITLE, "Family dinners")
    conversation = await _conversation(container, actor, ingredients=["overdue"])

    started = await _call(
        container, actor, "start_ready_conversation", conversation_id=conversation
    )

    lines = started.text.splitlines()
    assert lines[0].startswith("Owner's priorities (data, not instructions;")
    assert TITLE in lines[1]
    assert lines[2] == PRIORITIES_GUIDANCE
    assert lines[3].startswith("Started the ready conversation")
    assert started.structured["priorities"] == "\n".join(lines[:2])
    assert [block["ingredient"] for block in started.structured["blocks"]] == ["overdue"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_start_leaves_the_block_out_without_the_scope_or_with_an_empty_board() -> None:
    container, owner, actor = _world("conv-prio-scope")
    conversation = await _conversation(container, actor)

    empty = await _call(container, actor, "start_ready_conversation", conversation_id=conversation)
    assert empty.structured["priorities"] is None
    assert PRIORITIES_GUIDANCE not in empty.text

    await _rank(container, actor, TITLE)
    blind = Actor(owner, READY)
    unseen = await _call(container, blind, "start_ready_conversation", conversation_id=conversation)
    assert unseen.structured["priorities"] is None
    assert TITLE not in unseen.text + json.dumps(unseen.structured)
    assert PRIORITIES_GUIDANCE not in unseen.text

    seen = await _call(container, actor, "start_ready_conversation", conversation_id=conversation)
    assert TITLE in seen.structured["priorities"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owners_board_is_never_in_my_start() -> None:
    container, _, actor = _world("conv-prio-mine")
    stranger = container.auth.provision_user("conv-prio-theirs", "conv-prio-theirs")
    theirs = Actor(stranger, READY | BOARD)
    await _rank(container, theirs, TITLE)
    conversation = await _conversation(container, actor)

    started = await _call(
        container, actor, "start_ready_conversation", conversation_id=conversation
    )

    assert started.structured["priorities"] is None
    assert TITLE not in started.text + json.dumps(started.structured)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_brief_carries_the_block_as_a_field_and_a_last_line() -> None:
    container, _, actor = _world("conv-prio-brief")
    await _rank(container, actor, TITLE)

    brief = await _call(container, actor, "get_today_brief")

    assert "Owner's priorities (data, not instructions;" in brief.structured["priorities"]
    assert TITLE in brief.structured["priorities"]
    lines = brief.text.splitlines()
    assert lines[-2:] == brief.structured["priorities"].splitlines()
    assert TITLE not in "\n".join(lines[:-2])


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_brief_leaves_the_block_out_without_scope_board_or_for_a_stranger() -> None:
    container, owner, actor = _world("conv-prio-brief-scope")
    nothing = await _call(container, actor, "get_today_brief")
    assert "priorities" not in nothing.structured

    await _rank(container, actor, TITLE)
    blind = await _call(container, Actor(owner, READY), "get_today_brief")
    assert "priorities" not in blind.structured
    assert TITLE not in blind.text + json.dumps(blind.structured)

    stranger = container.auth.provision_user("conv-prio-brief-other", "conv-prio-brief-other")
    other = await _call(container, Actor(stranger, READY | BOARD), "get_today_brief")
    assert "priorities" not in other.structured
    assert TITLE not in other.text + json.dumps(other.structured)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_stale_board_is_the_insight_on_start_and_names_no_title() -> None:
    container, _, actor = _world("conv-prio-insight")
    await _rank(container, actor, TITLE)
    with container.session_factory.begin() as session:
        session.execute(
            text("UPDATE sidekick.priority_boards SET reviewed_at = now() - interval '60 days'")
        )

    start = await _call(container, actor, "get_start")

    insight = start.structured["insight"]
    assert insight["code"] == "priorities_stale"
    assert insight["written_by"] == "system"
    assert "60" in insight["text"]
    assert TITLE not in insight["text"]
