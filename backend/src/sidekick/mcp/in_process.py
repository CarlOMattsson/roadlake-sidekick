"""A private tool server whose callers are the owner's own interfaces (ADR-016, ADR-019).

The device tool routes (`sidekick.companion.device_gateway`) and the browser workspace
(`sidekick.web.gateway`) each run the registered MCP tools on a server of their own, built by the
same `create_mcp_server` as the public one and never mounted on HTTP: it has no auth provider, no
network entrance and an actor provider that reads only the call its gateway sets. So the middleware
chain of the public server (NUL and schema checks, the write-reply scopes, confirmation checks and
decision tickets, request logging) runs for these callers exactly as for Claude, and neither
credential has a way into `/mcp`: the public instance never reads a gateway's call.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, cast

import anyio.to_thread
from fastmcp.exceptions import FastMCPError, NotFoundError

from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from sidekick.mcp.server import Channel, create_mcp_server

if TYPE_CHECKING:
    from fastmcp import FastMCP

    from sidekick.composition import Container
    from sidekick.shared.types import Actor


# The argument a write carries its idempotency key in; the route fills it from the header.
IDEMPOTENCY_ARGUMENT = "idempotency_key"


@dataclass(frozen=True, slots=True)
class ToolRefusal:
    """The tool refused the call: its closed code, its closed reason when it gives one and, for a
    decision about many rows, the rows that stood in the way (ids and fixed words)."""

    code: str
    reason: str | None = None
    stopped_rows: tuple[dict[str, str], ...] = ()


@dataclass(frozen=True, slots=True)
class ToolAnswer:
    """What the caller gets back: the tool's structured content, and its decision tickets if any.

    The text blocks a tool writes for a model are never part of it."""

    structured: dict[str, object]
    tickets: dict[str, str] | None


class InProcessToolServer:
    """The private tool server of one application, built on the first call."""

    def __init__(
        self,
        container: Container,
        *,
        actor_provider: Callable[[], Actor],
        client_id: Callable[[], str],
    ) -> None:
        self._container = container
        self._actor_provider = actor_provider
        self._client_id = client_id
        self._server: FastMCP | None = None
        self._lock = threading.Lock()

    def server(self) -> FastMCP:
        with self._lock:
            if self._server is None:
                self._server = create_mcp_server(
                    self._container,
                    actor_provider=self._actor_provider,
                    enable_auth=False,
                    channel=Channel(client_id=self._client_id, change_source="you", http=False),
                )
            return self._server

    async def key_argument(self, name: str) -> bool | None:
        """Whether the tool's own input has an `idempotency_key`, or `None` when this instance
        registers no such tool."""

        server = await anyio.to_thread.run_sync(self.server)
        registered = await server.get_tool(name)
        if registered is None:
            return None
        parameters: dict[str, object] = registered.parameters
        properties = parameters.get("properties")
        return isinstance(properties, dict) and IDEMPOTENCY_ARGUMENT in properties

    async def run(self, name: str, arguments: dict[str, object]) -> ToolAnswer | ToolRefusal:
        """Run the tool inside the caller's call context: its answer, or its refusal. Anything
        unexpected propagates."""

        # The first call builds the server (every tool module is registered): off the event loop.
        server = await anyio.to_thread.run_sync(self.server)
        try:
            result = await server.call_tool(name, arguments)
        except NotFoundError:
            # A tool of a room this instance has switched off is not registered.
            return ToolRefusal("not_found")
        except FastMCPError:
            # The argument checks answer with a closed, value-free message; none of it is sent.
            return ToolRefusal("validation_error")
        structured: dict[str, object] = dict(result.structured_content or {})
        if result.is_error:
            code, reason = structured.get("code"), structured.get("reason")
            rows = structured.get("stopped_rows")
            return ToolRefusal(
                code if isinstance(code, str) else "internal_error",
                reason if isinstance(reason, str) else None,
                tuple(cast("list[dict[str, str]]", rows)) if isinstance(rows, list) else (),
            )
        meta = result.meta or {}
        tickets = meta.get(DECISION_TICKETS_META)
        return ToolAnswer(
            structured, cast("dict[str, str]", tickets) if isinstance(tickets, dict) else None
        )
