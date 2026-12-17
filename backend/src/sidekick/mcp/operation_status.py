"""`get_operation_status`: did the write the app sent without an answer get recorded?

App only. When a save or an approval went out and no answer came back, the open app asks here with
the idempotency key it sent, instead of reading the data again and guessing. The answer is
`recorded`, `in_progress` or `unknown`, and for a recorded write the kind, id and version of the
record it made: never text, a recipient, a subject or a digest. `unknown` is also what another
owner's key answers, so the call tells nothing about anyone else's writes. It calls
`OperationStatusService` (`sidekick.operations`), which asks for the read scope of the room the
write belongs to.
"""

from __future__ import annotations

from uuid import UUID

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.tools import ToolResult

from sidekick.mcp.annotations import READ
from sidekick.mcp.change_source import REQUIRES_APP_META
from sidekick.mcp.idempotency import IdempotencyKey
from sidekick.mcp.results import card_result, output_schema
from sidekick.mcp.tool_context import ToolContext
from sidekick.operations.application import (
    OperationName,
    OperationState,
    OperationStatus,
    RecordKind,
)
from sidekick.structured.base import Output

STATUS_TOOL = "get_operation_status"
STATUS_DESCRIPTION = (
    "App only: whether a write sent with this idempotency_key was recorded, for an app that got "
    "no answer. Needs the read scope of the write's room."
)


class ResultRefRecord(Output):
    kind: RecordKind
    id: UUID
    # The record's version as it reads now; null when the record no longer exists.
    version: int | None


class OperationStatusResult(Output):
    status: OperationState
    result_ref: ResultRefRecord | None = None


def operation_status_output(status: OperationStatus) -> OperationStatusResult:
    reference = status.result_ref
    return OperationStatusResult(
        status=status.status,
        result_ref=(
            ResultRefRecord(kind=reference.kind, id=reference.id, version=reference.version)
            if reference is not None
            else None
        ),
    )


def register_operation_status_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name=STATUS_TOOL,
        description=STATUS_DESCRIPTION,
        output_schema=output_schema(OperationStatusResult),
        annotations=READ,
        app=AppConfig(visibility=["app"]),
        # The server refuses a call by name without the app's proof, not only hides the tool.
        meta={REQUIRES_APP_META: True},
    )
    @ctx.instrument(STATUS_TOOL)
    def get_operation_status(
        idempotency_key: IdempotencyKey,
        operation: OperationName,
    ) -> ToolResult:
        status = ctx.container.operation_status.status(
            ctx.actor_provider(), operation=operation, idempotency_key=idempotency_key
        )
        output = operation_status_output(status)
        return card_result(output.model_dump(mode="json"), f"The write is {status.status}.")
