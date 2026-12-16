"""The reviewed list of device tools covers every MCP tool exactly once (ADR-016); no database.

`DEVICE_TOOLS` and `NOT_ON_DEVICES` are the one place that says which tools a device may call.
A new MCP tool is in neither until someone decides, and these tests fail until it is in one of them.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

from sidekick.companion.cli import PRESETS, SCOPE_DESCRIPTIONS
from sidekick.companion.device_tools import (
    CAPABILITY_CLASSES,
    DEVICE_TOOLS,
    NEVER_ON_DEVICES,
    NOT_ON_DEVICES,
    DeviceTool,
)
from sidekick.mcp.change_source import OWNER_DECISION_META, REQUIRES_APP_META
from sidekick.mcp.decision_ticket import TICKET_REQUIRED_META
from sidekick.mcp.reply_scopes import WRITE_REPLY_READ_SCOPES
from sidekick.mcp.rooms import TOOL_ROOM
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.auth import COMPANION_SCOPES

REPO = Path(__file__).resolve().parents[3]
CONTRACT = json.loads((REPO / "contracts" / "mcp-tools.generated.json").read_text(encoding="utf-8"))
TOOLS: dict[str, dict[str, Any]] = {tool["name"]: tool for tool in CONTRACT}


def test_every_mcp_tool_is_in_exactly_one_of_the_two_tables() -> None:
    assert set(DEVICE_TOOLS) & set(NOT_ON_DEVICES) == set()
    assert set(DEVICE_TOOLS) | set(NOT_ON_DEVICES) == set(TOOLS)


def test_a_tool_that_needs_a_scope_no_device_holds_is_never_a_row() -> None:
    needs_one = {
        name for name, scopes in TOOL_SCOPES.items() if scopes.everything() & NEVER_ON_DEVICES
    }
    assert needs_one
    assert needs_one <= set(NOT_ON_DEVICES)
    assert not needs_one & set(DEVICE_TOOLS)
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
    for tool in DEVICE_TOOLS.values():
        if tool.name in WRITE_REPLY_READ_SCOPES:
            read_scope = WRITE_REPLY_READ_SCOPES[tool.name]
            assert tool.also is not None, tool.name
            assert tool.also.endswith(":read") and read_scope.split(":")[0] in tool.also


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
    # An app-only decision is never a plain write, whatever the annotations say.
    meta = TOOLS[tool.name].get("_meta") or {}
    if meta.get(REQUIRES_APP_META):
        assert tool.capability_class != "read"


def test_a_tool_that_is_a_row_is_not_also_a_second_row_under_another_name() -> None:
    names = [tool.name for tool in DEVICE_TOOLS.values()]
    assert len(names) == len(set(names))
    assert all(re.fullmatch(r"[a-z][a-z0-9_]{1,63}", name) for name in names)
