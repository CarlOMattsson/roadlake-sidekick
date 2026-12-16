"""`/companion/v1/tools/<name>`: the device tool routes (ADR-016).

One route per row of `DEVICE_TOOLS` (`sidekick.companion.device_tools`), registered by a loop over
the table: there is no tool-name parameter, so a name that is not a row is a 404 before anything
runs. Each route verifies the device credential, checks the row's capability, and then runs the
MCP tool of that name in process (`sidekick.companion.device_gateway`), so the answer is the
tool's own structured content and its refusals are the tool's own closed errors in the problem
envelope below.

- `POST /companion/v1/tools/<name>` with the tool's arguments as the JSON object body (at most
  256 KiB; `{}` for a tool without arguments). The idempotency key of a write is the
  `Idempotency-Key` header and never a body field. 200 `{"api_version", "tool", "structured",
  "tickets"?}`; `tickets` are the decision tickets the tool issued, bound to this device.

`GET /companion/v1/device` lists the names a device may call now as `tools`.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Annotated, Any

import pydantic_core
from fastapi import Header, Request
from fastapi.responses import JSONResponse
from pydantic import RootModel

from sidekick.api.companion import (
    API_VERSION,
    CompanionProblem,
    CompanionRouter,
    CompanionRouteSpec,
    Credential,
    RequestBody,
    no_store_headers,
)
from sidekick.companion.device_gateway import (
    IDEMPOTENCY_ARGUMENT,
    DeviceToolGateway,
    ToolRefusal,
    device_tool_actor,
)
from sidekick.companion.device_tools import DEVICE_TOOLS, DeviceTool
from sidekick.shared.errors.core import InternalFaultError

MAX_TOOL_BODY_BYTES = 256 * 1024


class ToolArguments(RootModel[dict[str, Any]]):
    """The arguments of one tool call: the tool's own input schema checks them, not this model."""


TOOL_BODY = RequestBody(ToolArguments, MAX_TOOL_BODY_BYTES)
OptionalKey = Annotated[str | None, Header(alias="Idempotency-Key", min_length=8, max_length=128)]

# The closed codes of an MCP tool's `error_result` as the companion envelope (ADR-010): a refusal
# the tool states in its own words is never copied, only its code and, for a conflict, its reason.
_REFUSALS: dict[str, tuple[int, str, str]] = {
    "forbidden": (403, "forbidden", "Forbidden"),
    "unauthorized": (403, "forbidden", "Forbidden"),
    "not_found": (404, "not_found", "Not found"),
    "conflict": (409, "conflict", "Conflict"),
    "idempotency_conflict": (409, "conflict", "Conflict"),
    "validation_error": (422, "validation_error", "Request validation failed"),
    "photo_refused": (422, "validation_error", "Request validation failed"),
    "library_refused": (422, "validation_error", "Request validation failed"),
    "markdown_refused": (422, "validation_error", "Request validation failed"),
    "library_off": (422, "validation_error", "Request validation failed"),
    "review_off": (422, "validation_error", "Request validation failed"),
}
_CONFLICT_REASONS = ("stale_version", "not_completed", "own_device")


def _problem(refusal: ToolRefusal) -> CompanionProblem:
    mapped = _REFUSALS.get(refusal.code)
    if mapped is None:
        # `unavailable`, `internal_error` and any code not listed: a server fault, not a client's.
        raise InternalFaultError("a device tool failed")
    status, code, title = mapped
    reason: str | None = None
    if refusal.code == "idempotency_conflict":
        reason = "idempotency_key_reused"
    elif code == "conflict" and refusal.reason in _CONFLICT_REASONS:
        reason = refusal.reason
    elif refusal.code == "library_off":
        reason = "library_off"
    return CompanionProblem(status, code, title, reason=reason)


def _handler(tool: DeviceTool) -> Callable[..., Awaitable[JSONResponse]]:
    async def call_tool(
        request: Request, credential: Credential, idempotency_key: OptionalKey = None
    ) -> JSONResponse:
        # The capability is checked before the body is read.
        actor = device_tool_actor(credential, tool)
        arguments = dict((await TOOL_BODY.read(request)).root)
        if IDEMPOTENCY_ARGUMENT in arguments:
            raise CompanionProblem(422, "validation_error", "Request validation failed")
        gateway: DeviceToolGateway = request.app.state.device_gateway
        # A tool with no idempotency key of its own (a read, the memory settings, a revocation) has
        # none to keep: the header is ignored there, as on the other companion reads.
        if idempotency_key is not None and await gateway.takes_idempotency_key(tool):
            arguments[IDEMPOTENCY_ARGUMENT] = idempotency_key
        answer = await gateway.call(
            tool,
            arguments,
            device_id=credential.device_id,
            actor=actor,
            correlation_id=str(request.scope.get("sidekick.correlation_id", "unknown")),
        )
        if isinstance(answer, ToolRefusal):
            raise _problem(answer)
        content: dict[str, Any] = {
            "api_version": API_VERSION,
            "tool": tool.name,
            "structured": answer.structured,
        }
        if answer.tickets:
            content["tickets"] = answer.tickets
        return JSONResponse(
            headers=no_store_headers, content=pydantic_core.to_jsonable_python(content)
        )

    return call_tool


def add_tool_routes(router: CompanionRouter) -> None:
    """Register one route per device tool on the companion router."""

    for tool in DEVICE_TOOLS.values():
        router.add(
            CompanionRouteSpec("POST", f"/tools/{tool.name}", f"tool.{tool.name}", body=TOOL_BODY),
            _handler(tool),
        )
