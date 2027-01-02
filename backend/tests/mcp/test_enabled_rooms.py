"""A room that is switched off (`SIDEKICK_ENABLED_ROOMS`) takes its MCP tools with it.

Nothing here needs a database: the server is built and its listing read, no tool is called.
"""

from __future__ import annotations

import pytest
from fastmcp import FastMCP

from sidekick.api.app import create_container
from sidekick.lifecycle import RecordKind
from sidekick.mcp.rooms import ROOM_TOOLS, TOOL_ROOM
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.config import Settings
from sidekick.shared.rooms import ROOMS, disabled_scopes
from sidekick.structured.trash import READ_SCOPE_BY_KIND
from tests.contract_counts import curated_tool_names, listed_tools
from tests.support.settings import make_settings

SNAPSHOT_TOOLS = curated_tool_names()


def _settings(rooms: str, web_enabled: bool) -> Settings:
    """The test settings with the rooms set directly, so the validator is not what is under test."""
    return make_settings(web_enabled=web_enabled).model_copy(update={"enabled_rooms": rooms})


def _server(rooms: str, *, web_enabled: bool = False) -> FastMCP:
    return create_mcp_server(create_container(_settings(rooms, web_enabled)), enable_auth=False)


async def _names(rooms: str, *, web_enabled: bool = False) -> frozenset[str]:
    server = _server(rooms, web_enabled=web_enabled)
    return frozenset(tool.name for tool in await server.list_tools())


def _tools_of(*rooms: str) -> frozenset[str]:
    """What those rooms list while the browser workspace is off."""
    tools = frozenset[str]().union(*(ROOM_TOOLS[room] for room in rooms))
    return listed_tools(tools, web_enabled=False)


def test_every_tool_of_the_contract_has_exactly_one_room() -> None:
    assert frozenset(TOOL_ROOM) == SNAPSHOT_TOOLS
    assert sum(len(tools) for tools in ROOM_TOOLS.values()) == len(SNAPSHOT_TOOLS)
    assert set(ROOM_TOOLS) == set(ROOMS)


@pytest.mark.asyncio
async def test_a_work_only_instance_can_still_delete_and_undo() -> None:
    names = await _names("work")

    assert {"list_trash", "move_to_trash", "restore_from_trash"} <= names


def test_the_trash_skips_the_records_of_a_room_that_is_off() -> None:
    """The trash lists a kind only to an actor who reads it; an off room's scopes are taken off."""
    off = disabled_scopes({"work", "control"})
    for kind, scope in READ_SCOPE_BY_KIND.items():
        if kind in {RecordKind.CONTACT, RecordKind.JOURNAL_ENTRY, RecordKind.SHOPPING_ITEM}:
            assert scope in off, kind


@pytest.mark.asyncio
@pytest.mark.parametrize("web_enabled", [False, True])
async def test_with_every_room_on_the_tools_are_the_contract(web_enabled: bool) -> None:
    names = await _names(",".join(ROOMS), web_enabled=web_enabled)

    assert names == listed_tools(SNAPSHOT_TOOLS, web_enabled=web_enabled)


@pytest.mark.asyncio
async def test_a_work_only_instance_registers_the_work_and_start_tools_and_nothing_else() -> None:
    names = await _names("work")

    assert names == _tools_of("work", "start")
    for room in ("journal", "shopping", "contacts", "control"):
        assert not names & frozenset(ROOM_TOOLS[room]), room


@pytest.mark.asyncio
@pytest.mark.parametrize("room", ["journal", "shopping", "contacts", "control"])
async def test_each_room_brings_back_only_its_own_tools(room: str) -> None:
    names = await _names(f"work,{room}")

    assert names == _tools_of("work", "start", room)


@pytest.mark.asyncio
async def test_start_stays_when_the_list_leaves_it_out() -> None:
    names = await _names("work,journal")

    assert "get_start" in names
    assert "get_start" in await _names("work")


@pytest.mark.asyncio
async def test_the_journal_cannot_be_written_when_the_journal_is_off() -> None:
    names = await _names("work,shopping,contacts,control")

    assert "write_journal_entry" not in names
    assert "get_journal_day" not in names
    assert "add_shopping_items" in names
    assert "create_contact" in names


@pytest.mark.asyncio
async def test_the_instructions_name_only_the_rooms_that_are_on() -> None:
    work_only = _server("work").instructions or ""
    everything = _server(",".join(ROOMS)).instructions or ""

    for name in ("write_journal_entry", "add_shopping_items", "create_contact", "journal"):
        assert name not in work_only, name
        assert name in everything, name
    assert "Always a card" not in work_only
    assert "Always a card: add_shopping_items" in everything


@pytest.mark.asyncio
async def test_the_instructions_keep_the_rooms_that_stay() -> None:
    text = _server("work,journal").instructions or ""

    assert "tasks, projects, agenda, journal." in text
    assert "(att göra, idag, projekt, dagbok)" in text
    assert "Always a card: write_journal_entry." in text
    assert "add_contact_alias" not in text


def test_the_instructions_say_what_communications_holds_only_when_the_room_is_on() -> None:
    on = _server("work,communications").instructions or ""
    off = _server("work,journal").instructions or ""

    # Early enough for a client that keeps only the first 2 KB of the instructions.
    line = on[:2048].split("Mail or messages awaiting a reply")[1].split("\n")[0]
    assert "save_communication_items" in line
    assert "never sends or fetches any by itself" in line
    assert "only the owner approves" in line
    assert "communication" not in off.lower()
