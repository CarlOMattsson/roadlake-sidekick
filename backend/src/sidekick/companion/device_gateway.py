"""Runs a listed MCP tool in process for one paired device (ADR-016).

The device tool routes (`sidekick.api.companion_tools`) hand each call here. The tool is the one
the public MCP server registers, run on the private server of `sidekick.mcp.in_process`, so a
device token has no way into `/mcp`: the public instance never reads this module's call.

The actor of a call is the device's owner holding the scopes the tool requires (`TOOL_SCOPES`) and,
of the scopes it only may use, those whose room the device holds a capability for
(`OPTIONAL_SCOPE_CAPABILITY`), minus `NEVER_ON_DEVICES`, and only when the device holds the row's
capability. The rooms the instance has switched off take their scopes away on the private server.
"""

from __future__ import annotations

from collections.abc import Collection, Generator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import UUID

from sidekick.companion.device_tools import (
    DEVICE_TOOLS,
    NEVER_ON_DEVICES,
    OPTIONAL_SCOPE_CAPABILITY,
    DeviceTool,
)
from sidekick.companion.operations import CapabilityMissing
from sidekick.companion.push_outbox_store import acting_device
from sidekick.mcp.correlation import ambient_correlation_id
from sidekick.mcp.decision_ticket import DEVICE_CLIENT_PREFIX
from sidekick.mcp.in_process import (
    IDEMPOTENCY_ARGUMENT,
    InProcessToolServer,
    ToolRefusal,
)
from sidekick.mcp.in_process import ToolAnswer as DeviceToolAnswer
from sidekick.mcp.rooms import TOOL_ROOM
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.errors import AuthenticationRequiredError
from sidekick.shared.types import Actor

if TYPE_CHECKING:
    from sidekick.composition import Container
    from sidekick.shared.auth import CompanionCredential

__all__ = [
    "IDEMPOTENCY_ARGUMENT",
    "DeviceToolAnswer",
    "DeviceToolGateway",
    "ToolRefusal",
    "device_actor",
    "device_client_id",
    "device_tool_actor",
    "device_tool_names",
]


@dataclass(frozen=True, slots=True)
class _DeviceCall:
    device_id: UUID
    actor: Actor


_CALL: ContextVar[_DeviceCall | None] = ContextVar("sidekick_device_tool_call", default=None)


def _current() -> _DeviceCall:
    call = _CALL.get()
    if call is None:
        raise AuthenticationRequiredError("a device tool call is required")
    return call


def device_actor() -> Actor:
    """The actor of the device tool call in progress; the private server's actor provider."""

    return _current().actor


def device_client_id() -> str:
    """The client a decision ticket is bound to on the device server: `companion:<device id>`."""

    return f"{DEVICE_CLIENT_PREFIX}{_current().device_id}"


@contextmanager
def _device_call(call: _DeviceCall) -> Generator[None]:
    token = _CALL.set(call)
    try:
        yield
    finally:
        _CALL.reset(token)


def _usable(credential: CompanionCredential, tool: DeviceTool) -> bool:
    """Whether the device may call `tool` at all: it holds the row's capabilities, and for a tool
    that works per kind of record (`any_of`) a capability that opens at least one of those kinds,
    so a tool that could only be refused is neither listed nor started."""

    if tool.capability not in credential.scopes:
        return False
    if tool.also is not None and tool.also not in credential.scopes:
        return False
    any_of = TOOL_SCOPES[tool.name].any_of
    return not any_of or any(
        OPTIONAL_SCOPE_CAPABILITY.get(scope) in credential.scopes for scope in any_of
    )


def device_tool_actor(credential: CompanionCredential, tool: DeviceTool) -> Actor:
    """The actor for one call of `tool`, or `CapabilityMissing` when a capability is missing."""

    if not _usable(credential, tool):
        raise CapabilityMissing(tool.name)
    named = TOOL_SCOPES[tool.name]
    # What the tool requires is what the row's capabilities open. What it only may use (a part of
    # the answer, an argument) is added scope by scope, when the device holds the room's capability.
    scopes = set(named.requires)
    for scope in (*named.any_of, *named.optional):
        capability = OPTIONAL_SCOPE_CAPABILITY.get(scope)
        if capability is not None and capability in credential.scopes:
            scopes.add(scope)
    return Actor(credential.user_id, frozenset(scopes) - NEVER_ON_DEVICES)


def device_tool_names(credential: CompanionCredential, enabled_rooms: Collection[str]) -> list[str]:
    """The device tools this device may call now: its capabilities, and the rooms that are on."""

    return [
        tool.name
        for tool in DEVICE_TOOLS.values()
        if _usable(credential, tool) and TOOL_ROOM.get(tool.name) in enabled_rooms
    ]


class DeviceToolGateway(InProcessToolServer):
    """The private tool server of one application for its paired devices."""

    def __init__(self, container: Container) -> None:
        super().__init__(container, actor_provider=device_actor, client_id=device_client_id)

    async def takes_idempotency_key(self, tool: DeviceTool) -> bool:
        """Whether the tool's own input has an `idempotency_key`: a write without one (the memory
        settings, a revocation) has nothing to keep and ignores the header."""

        takes = await self.key_argument(tool.name)
        # Not registered on this instance: the call answers `not_found`; a key goes to a write.
        return tool.capability_class != "read" if takes is None else takes

    async def call(
        self,
        tool: DeviceTool,
        arguments: dict[str, object],
        *,
        device_id: UUID,
        actor: Actor,
        correlation_id: str,
    ) -> DeviceToolAnswer | ToolRefusal:
        """Run the tool: its answer, or its refusal. Anything unexpected propagates."""

        with (
            _device_call(_DeviceCall(device_id, actor)),
            ambient_correlation_id(correlation_id),
            acting_device(device_id),
        ):
            return await self.run(tool.name, arguments)
