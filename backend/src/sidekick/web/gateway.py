"""Runs a listed MCP tool in process for one browser session (ADR-019).

The actor of a call is the session's owner holding the scopes the tool names (`TOOL_SCOPES`), cut
down to the scopes of the session. A decision ticket is bound to `web:<session id>`, so neither
Claude nor a paired device can use one the browser was given, and the browser cannot use theirs.
"""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

from sidekick.mcp.correlation import ambient_correlation_id
from sidekick.mcp.decision_ticket import WEB_CLIENT_PREFIX
from sidekick.mcp.in_process import InProcessToolServer, ToolAnswer, ToolRefusal
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.errors import AuthenticationRequiredError
from sidekick.shared.types import Actor

if TYPE_CHECKING:
    from sidekick.composition import Container
    from sidekick.shared.auth import WebCredential


@dataclass(frozen=True, slots=True)
class _WebCall:
    session_id: UUID
    actor: Actor


_CALL: ContextVar[_WebCall | None] = ContextVar("sidekick_web_tool_call", default=None)


def _current() -> _WebCall:
    call = _CALL.get()
    if call is None:
        raise AuthenticationRequiredError("a browser tool call is required")
    return call


def web_actor() -> Actor:
    """The actor of the browser tool call in progress; the private server's actor provider."""

    return _current().actor


def web_client_id() -> str:
    """The client a decision ticket is bound to: `web:<session id>`."""

    return f"{WEB_CLIENT_PREFIX}{_current().session_id}"


@contextmanager
def _web_call(call: _WebCall) -> Generator[None]:
    token = _CALL.set(call)
    try:
        yield
    finally:
        _CALL.reset(token)


def web_tool_actor(credential: WebCredential, name: str) -> Actor:
    """The actor for one call of the tool `name`."""

    return Actor(credential.user_id, TOOL_SCOPES[name].everything() & credential.scopes)


class WebToolGateway(InProcessToolServer):
    """The private tool server of the browser workspace."""

    def __init__(self, container: Container) -> None:
        super().__init__(container, actor_provider=web_actor, client_id=web_client_id)

    async def call(
        self,
        name: str,
        arguments: dict[str, object],
        *,
        credential: WebCredential,
        correlation_id: str,
    ) -> ToolAnswer | ToolRefusal:
        """Run the tool: its answer, or its refusal. Anything unexpected propagates."""

        call = _WebCall(credential.session_id, web_tool_actor(credential, name))
        with _web_call(call), ambient_correlation_id(correlation_id):
            return await self.run(name, arguments)
