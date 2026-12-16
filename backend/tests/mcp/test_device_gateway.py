"""The device tool gateway runs the registered MCP tool in process on a private server (ADR-016).

These tests prove what the design rests on: that `FastMCP.call_tool` runs Sidekick's whole
middleware chain without an HTTP request or an access token, that the device's call (actor,
correlation id) follows the tool into its worker thread, that two servers built by the same factory
in one process do not disturb each other, and that a device's call is never seen by the public
server.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.api.app import Container, create_container
from sidekick.companion.device_gateway import (
    DeviceToolAnswer,
    DeviceToolGateway,
    ToolRefusal,
    device_actor,
    device_client_id,
    device_tool_actor,
)
from sidekick.companion.device_tools import DEVICE_TOOLS, NEVER_ON_DEVICES, DeviceTool
from sidekick.mcp.decision_ticket import (
    DecisionTickets,
    TicketEntry,
    TicketRefusal,
    request_client_id,
    with_tickets,
)
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.auth import CompanionCredential
from sidekick.shared.errors import AuthenticationRequiredError
from sidekick.shared.observability import is_registered_tool
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

KEY = "gateway-key-0001"


@pytest.fixture
def container() -> Container:
    return create_container(make_settings(), database_factory())


def credential(container: Container, *scopes: str) -> CompanionCredential:
    user_id = container.auth.provision_user("owner", "Owner")
    return CompanionCredential(uuid4(), user_id, frozenset(scopes))


async def run(
    gateway: DeviceToolGateway,
    credential: CompanionCredential,
    name: str,
    arguments: dict[str, Any],
    *,
    actor: Actor | None = None,
    correlation_id: str = "11111111-1111-4111-8111-111111111111",
) -> DeviceToolAnswer | ToolRefusal:
    tool = DEVICE_TOOLS[name]
    return await gateway.call(
        tool,
        arguments,
        device_id=credential.device_id,
        actor=actor or device_tool_actor(credential, tool),
        correlation_id=correlation_id,
    )


async def call(
    gateway: DeviceToolGateway,
    credential: CompanionCredential,
    name: str,
    arguments: dict[str, Any],
) -> dict[str, Any]:
    """The tool's structured content; the call must have been answered."""

    answer = await run(gateway, credential, name, arguments)
    assert isinstance(answer, DeviceToolAnswer), answer
    return answer.structured


async def refused(
    gateway: DeviceToolGateway,
    credential: CompanionCredential,
    name: str,
    arguments: dict[str, Any],
    *,
    actor: Actor | None = None,
) -> ToolRefusal:
    answer = await run(gateway, credential, name, arguments, actor=actor)
    assert isinstance(answer, ToolRefusal), answer
    return answer


@pytest.mark.integration
@pytest.mark.asyncio
async def test_call_tool_runs_the_tool_with_no_request_and_no_access_token(
    container: Container,
) -> None:
    held = credential(container, "companion:priorities:read", "companion:priorities:write")
    gateway = DeviceToolGateway(container)
    board = await call(gateway, held, "get_priorities", {})
    saved = await call(
        gateway,
        held,
        "set_priorities",
        {
            "expected_version": board["version"],
            "changes": [{"op": "add", "tier": "top", "title": "Gateway"}],
            "idempotency_key": KEY,
        },
    )
    # The tool's own structured content: the actor that wrote it is the device's owner.
    assert saved["version"] > board["version"]
    assert (await call(gateway, held, "get_priorities", {}))["version"] == saved["version"]


@pytest.mark.integration
@pytest.mark.asyncio
async def test_the_middleware_chain_answers_for_a_device(container: Container) -> None:
    held = credential(container, "companion:priorities:read", "companion:priorities:write")
    gateway = DeviceToolGateway(container)
    # NulFreeArguments and the schema check: refused before the tool body, with no value echoed.
    nul = await refused(
        gateway,
        held,
        "set_priorities",
        {
            "expected_version": 1,
            "changes": [{"op": "add", "tier": "top", "title": "a\u0000b"}],
            "idempotency_key": KEY,
        },
    )
    assert nul.code == "validation_error"
    schema = await refused(
        gateway, held, "set_priorities", {"expected_version": "one", "changes": []}
    )
    assert schema.code == "validation_error"
    # WriteReplyScopes: a writer that may not read the board is refused before anything is
    # written, even for a first write.
    write_only = Actor(held.user_id, frozenset({"priorities:write"}))
    forbidden = await refused(
        gateway,
        held,
        "set_priorities",
        {
            "expected_version": 1,
            "changes": [{"op": "add", "tier": "top", "title": "Nej"}],
            "idempotency_key": KEY,
        },
        actor=write_only,
    )
    assert forbidden.code == "forbidden"
    board = await call(gateway, held, "get_priorities", {})
    assert board["version"] == 1


@pytest.mark.integration
@pytest.mark.asyncio
async def test_the_actor_never_holds_a_scope_no_device_may_hold(container: Container) -> None:
    held = credential(container, "companion:priorities:read", "companion:priorities:write")
    for tool in DEVICE_TOOLS.values():
        assert not device_tool_actor(held, tool).scopes & NEVER_ON_DEVICES


@pytest.mark.integration
@pytest.mark.asyncio
async def test_the_call_follows_the_tool_into_its_worker_thread_and_ends_with_it(
    container: Container,
) -> None:
    held = credential(container, "companion:priorities:read")
    gateway = DeviceToolGateway(container)
    # A sync tool runs in a worker thread: it reads the actor from the device call, not a token.
    assert (await call(gateway, held, "get_priorities", {}))["version"] == 1
    with pytest.raises(AuthenticationRequiredError):
        device_actor()
    with pytest.raises(AuthenticationRequiredError):
        device_client_id()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_a_device_call_is_invisible_to_the_public_server_and_both_coexist(
    container: Container,
) -> None:
    held = credential(container, "companion:priorities:read")
    gateway = DeviceToolGateway(container)
    private = gateway.server()
    public = create_mcp_server(container, enable_auth=False)
    assert private is not public
    # The same curated surface, listed by both.
    assert {tool.name for tool in await private.list_tools()} == {
        tool.name for tool in await public.list_tools()
    }
    assert is_registered_tool("get_priorities")
    # While a device call is running, the public server still has no actor: its provider reads
    # only an access token.
    tool = DEVICE_TOOLS["get_priorities"]
    actor = device_tool_actor(held, tool)
    from sidekick.companion.device_gateway import _device_call, _DeviceCall

    with _device_call(_DeviceCall(held.device_id, actor)):
        refused = await public.call_tool("get_priorities", {})
        assert refused.is_error and refused.structured_content["code"] == "unauthorized"
        assert request_client_id() == "stdio"
        assert device_client_id() == f"companion:{held.device_id}"
    # And the device server answers a device call after the public one was used.
    assert (await call(gateway, held, "get_priorities", {}))["version"] == 1


def test_a_ticket_for_a_device_is_bound_to_that_device_and_to_no_other_client() -> None:
    from fastmcp.tools import ToolResult

    tickets = DecisionTickets("secret-for-the-gateway-test-0123456789")
    owner, device = uuid4(), UUID(int=7)
    entry = TicketEntry("approve_ai_plan", str(uuid4()), "digest")
    result = with_tickets(
        ToolResult(structured_content={}),
        tickets,
        Actor(owner, frozenset()),
        [entry],
        client_id=lambda: f"companion:{device}",
    )
    ticket = next(iter(result.meta["com.roadlake.sidekick/decisionTickets"].values()))
    assert tickets.verify(ticket, entry, owner=str(owner), client="stdio") is TicketRefusal.MISMATCH
    assert tickets.verify(ticket, entry, owner=str(owner), client="sidekick-github-oauth") is (
        TicketRefusal.MISMATCH
    )
    other = f"companion:{UUID(int=8)}"
    assert tickets.verify(ticket, entry, owner=str(owner), client=other) is TicketRefusal.MISMATCH
    assert not isinstance(
        tickets.verify(ticket, entry, owner=str(owner), client=f"companion:{device}"),
        TicketRefusal,
    )


@pytest.mark.integration
@pytest.mark.asyncio
async def test_a_row_whose_tool_is_not_registered_is_a_not_found_refusal(
    container: Container,
) -> None:
    held = credential(container, "companion:priorities:read")
    gateway = DeviceToolGateway(container)
    ghost = DeviceTool("no_such_tool", "companion:priorities:read")
    refusal = await gateway.call(
        ghost,
        {},
        device_id=held.device_id,
        actor=Actor(held.user_id, frozenset()),
        correlation_id="11111111-1111-4111-8111-111111111111",
    )
    assert refusal == ToolRefusal("not_found")
