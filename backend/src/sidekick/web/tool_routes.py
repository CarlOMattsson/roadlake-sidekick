"""`POST /tools/<name>`: one route per row of `WEB_TOOLS`, the answer shaped as for a paired
device.

The body is the tool's arguments as a JSON object, and the idempotency key of a write is the
`Idempotency-Key` header and never a body field. 200 `{"api_version", "tool", "structured",
"tickets"?}`; `tickets` are the decision tickets the tool issued, bound to this session. A refusal
is the tool's own closed code in the problem envelope, with the closed `reason` the tool gives and,
where a decision about many rows was stopped, `stopped_rows`: the page draws the same views as
Claude's app and reads what that app reads. A paired device is answered with less.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, Final, get_args

import pydantic_core
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from sidekick.api.companion import CompanionProblem
from sidekick.api.companion_tools import TOOL_BODY, OptionalKey, refusal_problem
from sidekick.mcp.in_process import IDEMPOTENCY_ARGUMENT, ToolRefusal
from sidekick.shared.errors.core import SidekickErrorReason
from sidekick.web.gateway import WebToolGateway
from sidekick.web.session import API_VERSION, require_session
from sidekick.web.tools import WEB_TOOL_ORDER

_CLOSED_REASONS: Final = frozenset(get_args(SidekickErrorReason))


def web_refusal_problem(refusal: ToolRefusal) -> CompanionProblem:
    """The device's mapping of the code, plus what the views read besides it. Only a reason of the
    closed list is passed on. A server fault raises, as for a device."""

    problem = refusal_problem(refusal)
    if problem.reason is None and refusal.reason in _CLOSED_REASONS:
        problem.reason = refusal.reason
    if refusal.stopped_rows:
        extra: dict[str, object] = {"stopped_rows": list(refusal.stopped_rows)}
        problem.extra = extra
    return problem


def _handler(name: str) -> Callable[..., Awaitable[JSONResponse]]:
    async def call_tool(request: Request, idempotency_key: OptionalKey = None) -> JSONResponse:
        # The session is checked before the body is read.
        credential = await require_session(request)
        arguments: dict[str, Any] = dict((await TOOL_BODY.read(request)).root)
        if IDEMPOTENCY_ARGUMENT in arguments:
            raise CompanionProblem(422, "validation_error", "Request validation failed")
        gateway: WebToolGateway = request.app.state.web_gateway
        if idempotency_key is not None and await gateway.key_argument(name):
            arguments[IDEMPOTENCY_ARGUMENT] = idempotency_key
        answer = await gateway.call(
            name,
            arguments,
            credential=credential,
            correlation_id=str(request.scope.get("sidekick.correlation_id", "unknown")),
        )
        if isinstance(answer, ToolRefusal):
            raise web_refusal_problem(answer)
        content: dict[str, Any] = {
            "api_version": API_VERSION,
            "tool": name,
            "structured": answer.structured,
        }
        if answer.tickets:
            content["tickets"] = answer.tickets
        return JSONResponse(pydantic_core.to_jsonable_python(content))

    return call_tool


async def _unknown_tool() -> None:
    raise HTTPException(404)


def add_tool_routes(app: FastAPI) -> None:
    for name in WEB_TOOL_ORDER:
        app.add_api_route(
            f"/tools/{name}", _handler(name), methods=["POST"], include_in_schema=False
        )
    # Any other name is unknown, whatever the method.
    app.add_api_route(
        "/tools/{name:path}",
        _unknown_tool,
        methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        include_in_schema=False,
    )
