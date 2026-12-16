"""The device tool gateway runs the registered MCP tool in process on a private server (ADR-016).

These tests prove what the design rests on: that `FastMCP.call_tool` runs Sidekick's whole
middleware chain without an HTTP request or an access token, that the device's call (actor,
correlation id) follows the tool into its worker thread, that two servers built by the same factory
in one process do not disturb each other, and that a device's call is never seen by the public
server.
"""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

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
from sidekick.shared.auth import COMPANION_SCOPES, CompanionCredential
from sidekick.shared.errors import AuthenticationRequiredError
from sidekick.shared.observability import is_registered_tool
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

KEY = "gateway-key-0001"


@pytest.fixture
def container() -> Container:
    return create_container(make_settings(), database_factory())


def credential(container: Container, *scopes: str, username: str = "owner") -> CompanionCredential:
    user_id = container.auth.provision_user(username, username.title())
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
    # A device that holds every capability there is.
    held = credential(container, *COMPANION_SCOPES)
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


PRIORITIES = ("companion:priorities:read", "companion:priorities:write")


async def call_with(
    gateway: DeviceToolGateway,
    credential: CompanionCredential,
    name: str,
    arguments: dict[str, Any],
    *,
    correlation_id: str,
) -> dict[str, Any]:
    answer = await run(gateway, credential, name, arguments, correlation_id=correlation_id)
    assert isinstance(answer, DeviceToolAnswer), answer
    return answer.structured


@pytest.mark.integration
@pytest.mark.asyncio
async def test_two_devices_calling_at_once_never_share_an_actor_or_a_correlation_id(
    container: Container,
) -> None:
    first = credential(container, *PRIORITIES, username="first")
    second = credential(container, *PRIORITIES, username="second")
    gateway = DeviceToolGateway(container)
    versions = {"first": 1, "second": 1}
    correlations: dict[str, UUID] = {}

    async def change(name: str, held: CompanionCredential, round_number: int) -> None:
        correlation = str(uuid4())
        correlations[correlation] = held.user_id
        saved = await call_with(
            gateway,
            held,
            "set_priorities",
            {
                "expected_version": versions[name],
                "changes": [
                    {
                        "op": "add",
                        "tier": ("top", "important", "not_now")[round_number % 3],
                        "title": f"{name}-{round_number}",
                    }
                ],
                "idempotency_key": f"{name}-key-{round_number:04d}",
            },
            correlation_id=correlation,
        )
        versions[name] = saved["version"]

    for round_number in range(6):
        await asyncio.gather(
            change("first", first, round_number), change("second", second, round_number)
        )

    # Each owner's board holds that owner's changes only, whatever the interleaving was.
    for held, mine, other in ((first, "first-", "second-"), (second, "second-", "first-")):
        board = str(await call(gateway, held, "get_priorities", {}))
        assert all(f"{mine}{n}" in board for n in range(6))
        assert other not in board
    # Every change is audited as its own owner's, under the correlation id its call carried.
    with container.session_factory() as session:
        rows = session.execute(
            text(
                "SELECT correlation_id, actor_id FROM sidekick.audit_events "
                "WHERE correlation_id = ANY(:ids)"
            ),
            {"ids": list(correlations)},
        ).all()
    assert {correlation for correlation, _ in rows} == set(correlations)
    assert all(str(correlations[correlation]) == str(actor_id) for correlation, actor_id in rows)


@pytest.mark.integration
@pytest.mark.asyncio
async def test_a_room_that_is_switched_off_takes_its_scopes_from_the_device_actor(
    container: Container,
) -> None:
    held = credential(
        container, "companion:ready:read", "companion:ready:write", "companion:shopping:read"
    )
    on = DeviceToolGateway(container)
    saved = await call(
        on,
        held,
        "save_ready_conversation",
        {
            "changes": {
                "title": "Inköp",
                "cadence": {"frequency": "daily", "local_time": "00:00"},
                "ingredients": ["shopping_open"],
            },
            "idempotency_key": "ready-save-0001",
        },
    )
    conversation = saved["conversation"]["id"]
    # The device holds the Shopping capability, so with Shopping on the start reads it.
    started = await call(
        on,
        held,
        "start_ready_conversation",
        {"conversation_id": conversation, "idempotency_key": "ready-start-0001"},
    )
    assert [block["ingredient"] for block in started["blocks"]] == ["shopping_open"]
    # The same device on an instance that switched Shopping off: the scope is gone from the actor.
    off_settings = make_settings().model_copy(update={"enabled_rooms": "work,start,journal"})
    off = DeviceToolGateway(create_container(off_settings, container.session_factory))
    started = await call(
        off,
        held,
        "start_ready_conversation",
        {"conversation_id": conversation, "idempotency_key": "ready-start-0002"},
    )
    assert started["blocks"] == []


@pytest.mark.integration
@pytest.mark.asyncio
async def test_a_row_takes_the_header_key_exactly_when_its_own_input_has_one(
    container: Container,
) -> None:
    gateway = DeviceToolGateway(container)
    expected = {
        "get_priorities": False,
        "set_priorities": True,
        "list_contacts": False,
        "create_contact": True,
        "save_ready_conversation": True,
        "set_memory_settings": False,
        "revoke_connection": False,
        "list_connections": False,
    }
    takes = {name: await gateway.takes_idempotency_key(DEVICE_TOOLS[name]) for name in expected}
    assert takes == expected
