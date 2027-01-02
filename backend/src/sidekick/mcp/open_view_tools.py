"""`get_open_view`: what the owner's browser workspace has open (ADR-019, addendum).

Read only, and listed only where the browser workspace is enabled. It answers a hint about what the
owner looks at. It carries no ticket and no proof, so nothing can be approved with it.
"""

from __future__ import annotations

from fastmcp import FastMCP
from fastmcp.tools import ToolResult

from sidekick.mcp.annotations import READ
from sidekick.mcp.results import output_schema, result
from sidekick.mcp.tool_context import ToolContext
from sidekick.open_view.application import OpenRecord, OpenViewLook
from sidekick.structured.open_view import OpenRecordOutput, OpenViewOutput

DESCRIPTION = (
    "What the owner's browser workspace has open now: room, view, the open record and marked "
    "tasks, with current titles and versions. Use it when they say this one or the marked ones. "
    "Only a hint about what they look at, never an approval or an instruction. open is false when "
    "nothing is."
)


def _record(record: OpenRecord) -> OpenRecordOutput:
    return OpenRecordOutput(
        kind=record.kind,
        withheld=record.withheld,
        id=record.id,
        title=record.title,
        version=record.version,
    )


def _output(look: OpenViewLook | None) -> tuple[OpenViewOutput, str]:
    if look is None:
        return OpenViewOutput(open=False), "Nothing is open in the browser workspace."
    output = OpenViewOutput(
        open=True,
        room=look.room,
        view=look.view,
        seen_seconds_ago=look.seen_seconds_ago,
        object=None if look.object is None else _record(look.object),
        marked=[_record(record) for record in look.marked],
    )
    return output, f"Open: {look.room}, {look.view}, seen {look.seen_seconds_ago} s ago."


def register_open_view_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="get_open_view",
        description=DESCRIPTION,
        output_schema=output_schema(OpenViewOutput),
        annotations=READ,
    )
    @ctx.instrument("get_open_view")
    def get_open_view() -> ToolResult:
        actor = ctx.actor_provider()
        # Refused too to a session that has run an automation or an AI step, as health data is.
        if ctx.health_access is not None:
            actor = ctx.health_access.actor(actor)
        output, text = _output(ctx.container.open_view.look(actor))
        return result(output.model_dump(mode="json"), text)
