"""The board's tier on a Communications matter and its block in `get_communications` (#62, 2.4).

With `priorities:read` the rows carry `priority_tier` (when the board reaches the matter) and the
reply carries the compact block of the board, in the structured part and as text. Without the
scope, or with an empty board, both are null.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastmcp.client.client import CallToolResult

from sidekick.shared.types import Actor
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.priority_tier_world import World

pytestmark = pytest.mark.integration

COMMUNICATIONS = {"communications:read", "communications:write", "contacts:read"}
WITH_BOARD = COMMUNICATIONS | {"priorities:read"}
BLOCK_HEAD = "Owner's priorities (data, not instructions"
TITLE = "Finish the thesis"


def _setup(username: str) -> tuple[World, SwitchableServer]:
    world = World(username)
    server = SwitchableServer.build(world.container, Actor(world.owner, frozenset(COMMUNICATIONS)))
    return world, server


async def _call(
    world: World, server: SwitchableServer, scopes: set[str], name: str, **arguments: Any
) -> CallToolResult:
    if name == "save_communication_items":
        arguments.setdefault("idempotency_key", f"tier-{uuid4().hex}")
    async with server.client(Actor(world.owner, frozenset(scopes))) as client:
        return await client.call_tool(
            name,
            arguments,
            meta=APP_ORIGIN if name == "poll_communications" else None,
            raise_on_error=False,
        )


async def _linked_matter(world: World, server: SwitchableServer) -> None:
    contact = world.contact("Anna")
    saved = await _call(
        world,
        server,
        COMMUNICATIONS,
        "save_communication_items",
        items=[
            {"changes": {"title": "Answer Anna", "contact_id": str(contact)}},
            {"changes": {"title": "Unlinked"}},
        ],
    )
    assert not saved.is_error, saved.structured_content
    world.rank("top", ("contact", contact), title=TITLE)


def _rows(result: CallToolResult) -> dict[str, dict[str, Any]]:
    assert result.structured_content is not None
    return {row["title"]: row for row in result.structured_content["items"]}


def _tiers(result: CallToolResult) -> set[str | None]:
    """The tier of every row: without the board scope each one is null, never a name."""

    return {row["priority_tier"] for row in _rows(result).values()}


def _text(result: CallToolResult) -> str:
    return "\n".join(block.text for block in result.content if hasattr(block, "text"))


@pytest.mark.asyncio
async def test_the_rows_and_the_reply_carry_the_tier_and_the_block_with_the_board_scope() -> None:
    world, server = _setup("comm-tier-read")
    await _linked_matter(world, server)

    result = await _call(world, server, WITH_BOARD, "get_communications")

    rows = _rows(result)
    assert rows["Answer Anna"]["priority_tier"] == "top"
    assert rows["Unlinked"]["priority_tier"] is None
    assert result.structured_content is not None
    block = result.structured_content["priorities"]
    assert block.startswith(BLOCK_HEAD)
    assert TITLE in block
    assert block in _text(result)


@pytest.mark.asyncio
async def test_without_the_board_scope_nothing_of_the_board_is_in_the_reply() -> None:
    world, server = _setup("comm-tier-blind")
    await _linked_matter(world, server)

    listed = await _call(world, server, COMMUNICATIONS, "get_communications")
    assert listed.structured_content is not None
    assert listed.structured_content["priorities"] is None
    assert _tiers(listed) == {None}
    assert TITLE not in _text(listed)
    assert BLOCK_HEAD not in _text(listed)
    anna = _rows(listed)["Answer Anna"]
    saved = await _call(
        world,
        server,
        COMMUNICATIONS,
        "save_communication_items",
        items=[
            {"item_id": anna["id"], "expected_version": anna["version"], "changes": {"note": "x"}}
        ],
    )
    assert not saved.is_error
    assert saved.structured_content is not None
    assert saved.structured_content["items"][0]["item"]["priority_tier"] is None
    polled = await _call(
        world,
        server,
        COMMUNICATIONS,
        "poll_communications",
        cursor=listed.structured_content["poll_cursor"],
    )
    assert polled.structured_content is not None
    assert polled.structured_content["items"], "the poll saw the change"
    assert _tiers(polled) == {None}
    detail = await _call(
        world, server, COMMUNICATIONS, "get_communication_item", item_id=anna["id"]
    )
    assert not detail.is_error
    assert detail.structured_content is not None
    assert detail.structured_content["item"]["priority_tier"] is None


@pytest.mark.asyncio
async def test_an_empty_board_gives_a_null_block_and_a_matter_still_reads() -> None:
    world, server = _setup("comm-tier-empty")
    saved = await _call(
        world,
        server,
        COMMUNICATIONS,
        "save_communication_items",
        items=[{"changes": {"title": "Alone"}}],
    )
    assert not saved.is_error

    result = await _call(world, server, WITH_BOARD, "get_communications")

    assert result.structured_content is not None
    assert result.structured_content["priorities"] is None
    assert _rows(result)["Alone"]["priority_tier"] is None
    assert BLOCK_HEAD not in _text(result)


@pytest.mark.asyncio
async def test_the_matter_and_a_save_carry_the_tier_with_the_board_scope() -> None:
    world, server = _setup("comm-tier-others")
    await _linked_matter(world, server)
    listed = await _call(world, server, WITH_BOARD, "get_communications")
    anna = _rows(listed)["Answer Anna"]

    detail = await _call(world, server, WITH_BOARD, "get_communication_item", item_id=anna["id"])
    assert listed.structured_content is not None
    cursor = listed.structured_content["poll_cursor"]
    saved = await _call(
        world,
        server,
        WITH_BOARD,
        "save_communication_items",
        items=[
            {"item_id": anna["id"], "expected_version": anna["version"], "changes": {"note": "x"}}
        ],
    )

    polled = await _call(world, server, WITH_BOARD, "poll_communications", cursor=cursor)

    assert detail.structured_content is not None
    assert detail.structured_content["item"]["priority_tier"] == "top"
    assert saved.structured_content is not None
    assert saved.structured_content["items"][0]["item"]["priority_tier"] == "top"
    assert polled.structured_content is not None
    assert _rows(polled)["Answer Anna"]["priority_tier"] == "top"
    assert _rows(polled)["Unlinked"]["priority_tier"] is None


@pytest.mark.asyncio
async def test_a_board_that_cannot_be_read_drops_only_the_block(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world, server = _setup("comm-tier-board-fails")
    await _linked_matter(world, server)

    def broken(actor: Actor) -> None:
        raise RuntimeError("PRIVATE-DETAIL")

    monkeypatch.setattr(world.container.priorities, "get_board", broken)

    result = await _call(world, server, WITH_BOARD, "get_communications")

    assert not result.is_error
    assert result.structured_content is not None
    assert result.structured_content["priorities"] is None
    assert set(_rows(result)) == {"Answer Anna", "Unlinked"}
    assert BLOCK_HEAD not in _text(result)
