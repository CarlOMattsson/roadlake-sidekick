"""The reviewed list of device tools covers every MCP tool exactly once (ADR-016); no database.

`DEVICE_TOOLS` and `NOT_ON_DEVICES` are the one place that says which tools a device may call.
A new MCP tool is in neither until someone decides, and these tests fail until it is in one of them.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from sidekick.companion.cli import PRESETS, SCOPE_DESCRIPTIONS
from sidekick.companion.device_gateway import device_tool_actor
from sidekick.companion.device_tools import (
    CAPABILITY_CLASSES,
    DEVICE_TOOLS,
    NEVER_ON_DEVICES,
    NOT_ON_DEVICES,
    OPTIONAL_SCOPE_CAPABILITY,
    DeviceTool,
)
from sidekick.companion.operations import START_READ, CapabilityMissing
from sidekick.mcp.change_source import OWNER_DECISION_META, REQUIRES_APP_META
from sidekick.mcp.connections import MAX_CAPABILITIES
from sidekick.mcp.decision_ticket import TICKET_REQUIRED_META
from sidekick.mcp.reply_scopes import WRITE_REPLY_READ_SCOPES
from sidekick.mcp.rooms import TOOL_ROOM
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.auth import ALL_SCOPES, COMPANION_SCOPES, CompanionCredential

REPO = Path(__file__).resolve().parents[3]
CONTRACT = json.loads((REPO / "contracts" / "mcp-tools.generated.json").read_text(encoding="utf-8"))
TOOLS: dict[str, dict[str, Any]] = {tool["name"]: tool for tool in CONTRACT}


def test_every_mcp_tool_is_in_exactly_one_of_the_two_tables() -> None:
    assert set(DEVICE_TOOLS) & set(NOT_ON_DEVICES) == set()
    assert set(DEVICE_TOOLS) | set(NOT_ON_DEVICES) == set(TOOLS)


def test_a_tool_that_needs_a_scope_no_device_holds_is_never_a_row() -> None:
    # A tool that names such a scope as one of several it accepts (`any_of`) can be a row when
    # another of them opens it for a device: only `list_ai_steps`, which `tasks:read` also opens.
    either = {"list_ai_steps"}
    named = {name for name, scopes in TOOL_SCOPES.items() if scopes.everything() & NEVER_ON_DEVICES}
    needs_one = named - either
    assert needs_one
    assert needs_one <= set(NOT_ON_DEVICES)
    assert not needs_one & set(DEVICE_TOOLS)
    for name in either:
        assert set(TOOL_SCOPES[name].requires) & NEVER_ON_DEVICES == set()
        assert set(TOOL_SCOPES[name].any_of) - NEVER_ON_DEVICES
        assert set(TOOL_SCOPES[name].optional) & NEVER_ON_DEVICES == set()
    assert {"communications:deliver", "ai:run", "automation:run"} == NEVER_ON_DEVICES


def test_every_row_has_a_known_tool_a_known_capability_and_a_reason_for_the_rest() -> None:
    assert all(reason.strip() for reason in NOT_ON_DEVICES.values())
    for tool in DEVICE_TOOLS.values():
        assert tool.name in TOOLS and tool.name in TOOL_SCOPES and tool.name in TOOL_ROOM
        assert tool.capability in COMPANION_SCOPES and tool.capability in PRESETS["app"]
        assert tool.capability in SCOPE_DESCRIPTIONS
        assert tool.also is None or (tool.also in COMPANION_SCOPES and tool.also in PRESETS["app"])
        assert tool.capability_class in CAPABILITY_CLASSES
        # The watch holds none of them: a tool opens for a phone only.
        assert tool.capability not in PRESETS["watch"]


def test_a_write_row_also_needs_the_read_capability_its_reply_needs() -> None:
    # The Work write capability predates the device tools and its room reads with the capability
    # that reads Tasks; every other room reads with `<its own name>:read`.
    read_of_room = {"companion:work": "companion:tasks:read"}
    # Today's pace borrows the write right of the ready conversations, but its reply is Start's
    # state, which the capability that reads Start opens and `companion:ready:read` does not.
    read_of_row = {"set_day_pace": START_READ.capability}
    for tool in DEVICE_TOOLS.values():
        if tool.name in WRITE_REPLY_READ_SCOPES:
            reply_scope = WRITE_REPLY_READ_SCOPES[tool.name]
            assert reply_scope.endswith(":read")
            # The read capability of the row's own room (`companion:ready:read` for the room's
            # writes, whatever the application scope of its reply is called).
            room = tool.capability.rsplit(":", 1)[0]
            of_room = read_of_room.get(room, f"{room}:read")
            assert tool.also == read_of_row.get(tool.name, of_room), tool.name


def _implied_class(tool: dict[str, Any]) -> str:
    """The lowest class the tool's annotations and meta allow."""

    annotations = tool.get("annotations") or {}
    meta = tool.get("_meta") or {}
    if meta.get(OWNER_DECISION_META) or meta.get(TICKET_REQUIRED_META):
        return "decide"
    if annotations.get("destructiveHint"):
        return "erase"
    if annotations.get("readOnlyHint") is False:
        return "write"
    return "read"


@pytest.mark.parametrize("tool", sorted(DEVICE_TOOLS.values(), key=lambda row: row.name))
def test_the_class_of_a_capability_is_at_least_what_the_tools_annotations_imply(
    tool: DeviceTool,
) -> None:
    implied = _implied_class(TOOLS[tool.name])
    assert CAPABILITY_CLASSES.index(tool.capability_class) >= CAPABILITY_CLASSES.index(implied)
    # An app-only decision is never a plain write, whatever the annotations say. The status of a
    # write is the one app-only read that decides nothing and opens no record by its own row.
    meta = TOOLS[tool.name].get("_meta") or {}
    if meta.get(REQUIRES_APP_META) and tool.name != "get_operation_status":
        assert tool.capability_class != "read"


def test_a_tool_that_is_a_row_is_not_also_a_second_row_under_another_name() -> None:
    names = [tool.name for tool in DEVICE_TOOLS.values()]
    assert len(names) == len(set(names))
    assert all(re.fullmatch(r"[a-z][a-z0-9_]{1,63}", name) for name in names)


def _credential(*capabilities: str) -> CompanionCredential:
    return CompanionCredential(uuid4(), uuid4(), frozenset(capabilities))


def test_the_optional_scope_table_names_real_scopes_and_capabilities_and_no_denied_scope() -> None:
    for scope, capability in OPTIONAL_SCOPE_CAPABILITY.items():
        assert scope in ALL_SCOPES and scope not in NEVER_ON_DEVICES
        assert capability in COMPANION_SCOPES and capability in PRESETS["app"]


@pytest.mark.parametrize("tool", sorted(DEVICE_TOOLS.values(), key=lambda row: row.name))
def test_the_actor_of_a_row_holds_a_scope_it_only_may_use_when_a_capability_opens_it(
    tool: DeviceTool,
) -> None:
    named = TOOL_SCOPES[tool.name]
    maybe = set(named.any_of) | set(named.optional)
    own = {tool.capability, *([tool.also] if tool.also else [])}
    for held in (own, set(PRESETS["app"]), own | {"companion:tasks:read"}):
        if named.any_of and not any(
            OPTIONAL_SCOPE_CAPABILITY.get(scope) in held for scope in named.any_of
        ):
            # A tool that works per kind of record needs a capability of one kind (see below).
            with pytest.raises(CapabilityMissing):
                device_tool_actor(_credential(*held), tool)
            continue
        scopes = device_tool_actor(_credential(*held), tool).scopes
        assert set(named.requires) <= scopes
        assert not scopes & NEVER_ON_DEVICES
        for scope in scopes - set(named.requires):
            assert scope in maybe
            assert OPTIONAL_SCOPE_CAPABILITY[scope] in held, (tool.name, scope)
        for scope in maybe & set(OPTIONAL_SCOPE_CAPABILITY):
            if OPTIONAL_SCOPE_CAPABILITY[scope] in held:
                assert scope in scopes, (tool.name, scope)


def test_todays_pace_opens_only_with_the_capability_that_reads_start() -> None:
    reply_scope = WRITE_REPLY_READ_SCOPES["set_day_pace"]
    assert reply_scope in START_READ.application_scopes
    tool = DEVICE_TOOLS["set_day_pace"]

    ready_only = _credential("companion:ready:read", "companion:ready:write")
    with pytest.raises(CapabilityMissing):
        device_tool_actor(ready_only, tool)
    actor = device_tool_actor(_credential("companion:ready:write", START_READ.capability), tool)
    assert actor.scopes == {"start:write", reply_scope}


def test_a_scope_with_no_device_capability_is_never_given_as_an_optional_part() -> None:
    """A device holding every capability that exists still gets, beyond what a tool requires, only
    scopes the table opens by a capability: none is handed out by default."""

    everything = _credential(*PRESETS["app"])
    for tool in DEVICE_TOOLS.values():
        extra = device_tool_actor(everything, tool).scopes - set(TOOL_SCOPES[tool.name].requires)
        assert extra <= set(OPTIONAL_SCOPE_CAPABILITY), tool.name
    unmapped = set(ALL_SCOPES) - set(OPTIONAL_SCOPE_CAPABILITY)
    assert {"start:read", "automation:write", "license:write"} <= unmapped


def test_a_communications_scope_reaches_a_tool_that_only_may_use_it_by_its_capability() -> None:
    """A tool that only may use a Communications scope holds it when the device holds the
    Communications capability, and no other room's capability opens it."""

    comms = {"companion:communications:read", "companion:communications:write"}
    assert OPTIONAL_SCOPE_CAPABILITY["communications:read"] == "companion:communications:read"
    assert OPTIONAL_SCOPE_CAPABILITY["communications:write"] == "companion:communications:write"
    everything = _credential(*PRESETS["app"])
    others = _credential(*(PRESETS["app"] - comms))
    for scope in ("communications:read", "communications:write"):
        for tool in DEVICE_TOOLS.values():
            named = TOOL_SCOPES[tool.name]
            if scope in named.requires:
                continue
            may_use = scope in (*named.any_of, *named.optional)
            assert (scope in device_tool_actor(everything, tool).scopes) == may_use, tool.name
            try:
                held = device_tool_actor(others, tool).scopes
            except CapabilityMissing:
                continue  # a Communications row does not open without its own capability
            assert scope not in held, tool.name


def test_the_search_rows_open_with_their_own_capability_and_a_room_to_look_in() -> None:
    """`search` and `recall_memory` work per kind of record: the row's capability alone opens
    nothing, and the kinds they answer with are those of the rooms the device can read."""

    for name in ("search", "recall_memory"):
        tool = DEVICE_TOOLS[name]
        with pytest.raises(CapabilityMissing):
            device_tool_actor(_credential(tool.capability), tool)
        with pytest.raises(CapabilityMissing):
            device_tool_actor(_credential("companion:tasks:read"), tool)
        scopes = device_tool_actor(
            _credential(tool.capability, "companion:tasks:read", "companion:journal:read"), tool
        ).scopes
        assert scopes == {"tasks:read", "projects:read", "journal:read"}
        full = device_tool_actor(_credential(*PRESETS["app"]), tool).scopes
        assert full == {"tasks:read", "projects:read", "contacts:read", "journal:read"}
    # The overview needs no room to open; it shows the parts of the rooms the device can read.
    brief = DEVICE_TOOLS["get_today_brief"]
    assert device_tool_actor(_credential(brief.capability), brief).scopes == frozenset()
    with_shopping = _credential(brief.capability, "companion:shopping:read")
    assert device_tool_actor(with_shopping, brief).scopes == {"shopping:read"}


def test_a_board_reader_gets_the_links_of_another_room_only_with_that_rooms_capability() -> None:
    tool = DEVICE_TOOLS["get_priorities"]
    alone = device_tool_actor(_credential("companion:priorities:read"), tool).scopes
    assert alone == {"priorities:read"}
    with_tasks = device_tool_actor(
        _credential("companion:priorities:read", "companion:tasks:read"), tool
    ).scopes
    assert with_tasks == {"priorities:read", "tasks:read", "projects:read"}


def test_a_board_reader_on_the_app_preset_gets_the_names_of_its_contacts_tasks_and_projects() -> (
    None
):
    tool = DEVICE_TOOLS["get_priorities"]
    scopes = device_tool_actor(_credential(*PRESETS["app"]), tool).scopes
    assert {"priorities:read", "contacts:read", "tasks:read", "projects:read"} <= scopes
    only_contacts = device_tool_actor(
        _credential("companion:priorities:read", "companion:contacts:read"), tool
    ).scopes
    assert only_contacts == {"priorities:read", "contacts:read"}


def test_a_row_that_works_per_kind_of_record_is_usable_only_with_a_capability_of_one_kind() -> None:
    for name in ("get_memory_status", "exclude_from_memory", "set_memory_settings"):
        tool = DEVICE_TOOLS[name]
        own = {tool.capability, *([tool.also] if tool.also else [])}
        with pytest.raises(CapabilityMissing):
            device_tool_actor(_credential(*own), tool)
        kind = "companion:work:write" if tool.capability_class != "read" else "companion:tasks:read"
        assert device_tool_actor(_credential(*own, kind), tool).scopes


def test_automation_scope_comes_only_with_the_automations_capability_not_the_inbox() -> None:
    tool = DEVICE_TOOLS["start_ready_conversation"]
    ready = {"companion:ready:read", "companion:ready:write"}
    assert OPTIONAL_SCOPE_CAPABILITY["automation:read"] == "companion:automations:read"
    # The inbox of suggestions is another capability: it opens no automation.
    inbox = device_tool_actor(_credential(*ready, "companion:suggestions:read"), tool).scopes
    assert "automation:read" not in inbox
    own = device_tool_actor(_credential(*ready, "companion:automations:read"), tool).scopes
    assert "automation:read" in own


def test_approving_holds_the_write_scope_of_an_effect_only_with_that_rooms_capability() -> None:
    tool = DEVICE_TOOLS["approve_automation"]
    held = {tool.capability, "companion:automations:read"}
    # The reply shows the automation, so the read scope comes with the write scope.
    base = {"automation:read", "automation:write"}
    assert device_tool_actor(_credential(*held), tool).scopes == base
    full = device_tool_actor(
        _credential(*held, "companion:work:write", "companion:contacts:write"), tool
    ).scopes
    assert full == base | {"tasks:write", "contacts:write"}


def test_the_ai_rows_hold_the_tasks_scopes_and_never_the_right_to_run_a_step() -> None:
    held = {"companion:tasks:read", "companion:work:write", "companion:work:decide"}
    for name, expected in (
        ("list_ai_steps", {"tasks:read"}),
        ("get_ai_plan", {"tasks:read"}),
        ("approve_ai_plan", {"tasks:write"}),
        ("run_ai_plan", {"tasks:write"}),
        ("review_ai_step_result", {"tasks:write"}),
    ):
        scopes = device_tool_actor(_credential(*held), DEVICE_TOOLS[name]).scopes
        assert expected <= scopes, name
        assert "ai:run" not in scopes, name
    # `list_ai_steps` also accepts `ai:run`; a device without it reads the steps by `tasks:read`.
    assert TOOL_SCOPES["list_ai_steps"].any_of == ("ai:run", "tasks:read")


def test_the_connection_list_can_name_every_capability_a_device_may_hold() -> None:
    """A phone holds the whole app preset, and `list_connections` answers with its capabilities:
    a bound the preset has outgrown makes the answer fail for an owner who has a phone paired."""

    assert len(COMPANION_SCOPES) <= MAX_CAPABILITIES - 8
    assert len(PRESETS["app"]) <= MAX_CAPABILITIES - 8


def test_a_library_row_holds_no_scope_of_another_room_but_the_one_a_decision_makes() -> None:
    """The library rows are the library's own: none holds a Work, Contacts or Journal scope, and
    the device's other capabilities add none to them. Only the owner's decision on proposed facts
    holds the Repetition write scope, because a yes makes a Repetition card."""

    everything = _credential(*PRESETS["app"])
    rows = [
        tool for tool in DEVICE_TOOLS.values() if tool.capability.startswith("companion:library:")
    ]
    assert len(rows) == 13
    for tool in rows:
        own = {tool.capability, *([tool.also] if tool.also else [])}
        for held in (everything, _credential(*own)):
            scopes = device_tool_actor(held, tool).scopes
            assert {scope.split(":")[0] for scope in scopes} <= {"library", "review"}, tool.name
        alone = device_tool_actor(_credential(*own), tool).scopes
        assert ("review:write" in alone) == (tool.name == "decide_review_facts"), tool.name
    decide = DEVICE_TOOLS["decide_review_facts"]
    held = device_tool_actor(_credential(decide.capability, "companion:library:read"), decide)
    assert held.scopes == {"library:read", "library:write", "review:write"}
