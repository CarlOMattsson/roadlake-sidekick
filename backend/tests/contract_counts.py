"""Single source for the curated MCP surface: the checked-in contract snapshot.

No test hardcodes the tool names or their count. `contracts/mcp-tools.generated.json` is the
reviewed surface, and `test_generated_contracts.py` pins that snapshot to the runtime export, so a
test that compares a runtime tool list against these names is pinned by the same snapshot.
"""

import json
from pathlib import Path

MCP_TOOLS_SNAPSHOT = Path(__file__).resolve().parents[2] / "contracts" / "mcp-tools.generated.json"


# Listed only beside the browser workspace (`SIDEKICK_WEB_ENABLED`). The snapshot holds the whole
# surface, these included.
WORKSPACE_ONLY_TOOLS = frozenset({"get_open_view"})


def curated_tool_names() -> frozenset[str]:
    """Return the names of the tools in the reviewed curated MCP snapshot."""
    tools = json.loads(MCP_TOOLS_SNAPSHOT.read_text(encoding="utf-8"))
    return frozenset(tool["name"] for tool in tools)


def listed_tools(tools: frozenset[str], *, web_enabled: bool) -> frozenset[str]:
    """Return which of these contract tools a server lists: all of them with the browser
    workspace on, and without the workspace-only ones when it is off."""
    return tools if web_enabled else tools - WORKSPACE_ONLY_TOOLS


def app_only_tool_names() -> frozenset[str]:
    """Return the names the reviewed snapshot marks app-only (`_meta.ui.visibility == ["app"]`)."""
    tools = json.loads(MCP_TOOLS_SNAPSHOT.read_text(encoding="utf-8"))
    return frozenset(
        tool["name"]
        for tool in tools
        if (tool.get("_meta") or {}).get("ui", {}).get("visibility") == ["app"]
    )


def write_tool_names() -> frozenset[str]:
    """Return the names the reviewed snapshot annotates `readOnlyHint: false`."""
    tools = json.loads(MCP_TOOLS_SNAPSHOT.read_text(encoding="utf-8"))
    return frozenset(
        tool["name"]
        for tool in tools
        if (tool.get("annotations") or {}).get("readOnlyHint") is False
    )
