"""Which MCP calls may touch health data (ADR-018, section 7), in one place.

Automations and AI steps never read it. A token that holds a runner scope is refused outright.
The owner's own local process (stdio) holds every scope, so there the scopes say nothing: what
counts is whether this session has started an automation run or an AI step, after which it is
refused for as long as it lasts. The second rule needs no scope, so it could later be the only one
for a connector as well. Turning Claude's access off is never refused: it reads no health data.
"""

from __future__ import annotations

from typing import Final

from fastmcp.server.dependencies import get_http_request
from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from fastmcp.tools import ToolResult
from mcp.types import CallToolRequestParams

from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.auth import RUNNER_SCOPES
from sidekick.shared.errors import PermissionDeniedError
from sidekick.shared.types import Actor

# The tools only a run calls, those that require a runner scope. Calling one makes the session a
# run: from there on it acts for an automation or an AI step.
RUN_TOOLS: Final = frozenset(
    name for name, scopes in TOOL_SCOPES.items() if RUNNER_SCOPES.intersection(scopes.requires)
)
_LOCAL: Final = "stdio"


def _session() -> str | None:
    """The session the call belongs to: the one local process outside HTTP, else the transport's
    session id. `None` for an HTTP client that keeps no session; only a token with a runner scope
    can start a run there, and that is refused on its scope."""

    try:
        request = get_http_request()
    except RuntimeError:
        return _LOCAL
    return request.headers.get("mcp-session-id") or None


class HealthAccess(Middleware):
    def __init__(self, *, owner_process: bool = False) -> None:
        self._owner_process = owner_process
        self._ran: set[str] = set()

    async def on_call_tool(
        self,
        context: MiddlewareContext[CallToolRequestParams],
        call_next: CallNext[CallToolRequestParams, ToolResult],
    ) -> ToolResult:
        session = _session()
        if context.message.name in RUN_TOOLS and session is not None:
            # Noted before the call: a start that fails has still shown what the session is for.
            self._ran.add(session)
        return await call_next(context)

    def actor(self, held: Actor) -> Actor:
        """The actor the health services see, or a refusal."""

        if _session() in self._ran:
            raise PermissionDeniedError("health data is not for automations", reason="run_session")
        if not self._owner_process:
            return held
        return self.narrowing(held)

    def narrowing(self, held: Actor) -> Actor:
        """The actor for what only takes Claude's access away: the switches and turning one off.
        Never refused, whatever the session has run and whatever scopes its token holds."""

        return Actor(held.user_id, held.scopes - RUNNER_SCOPES)

    def announces(self, held: Actor) -> bool:
        """Whether this session is told that health data is here at all."""

        try:
            return not self.actor(held).scopes & RUNNER_SCOPES
        except PermissionDeniedError:
            return False
