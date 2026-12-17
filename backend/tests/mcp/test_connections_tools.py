"""`list_connections` and `revoke_connection`: the owner's credentials over MCP.

The list never carries a secret; the revoke is the only change, needs the owner scope and the
app's proof (a decision ticket the list hands the app), and really ends the credential. A companion
device or a webhook token cannot call either tool, because `/mcp/` accepts neither.
"""

from __future__ import annotations

import json
import logging
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastmcp.client.client import CallToolResult
from fastmcp.server.auth import AccessToken
from sqlalchemy import select

from sidekick.mcp.annotations import DESTRUCTIVE, READ
from sidekick.mcp.auth import PERSONAL_TOKEN_CLIENT_ID, TOKEN_ID_CLAIM, PersonalTokenVerifier
from sidekick.mcp.change_source import REQUIRES_APP_META
from sidekick.mcp.connections import CONNECTION_TOOL_NAMES, CONNECTION_TOOL_SCOPES, CONNECTOR_NOTE
from sidekick.mcp.decision_ticket import (
    DECISION_TICKET_BINDING_META,
    DECISION_TICKETS_META,
    TICKET_ARGUMENT,
)
from sidekick.mcp.rooms import TOOL_ROOM
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.persistence.models import AuditEventRow
from sidekick.shared.types import Actor
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import origin_for
from tests.support.companion import bearer
from tests.support.connections import WITHOUT_OWNER_SCOPE, Connections, build_connections

# Names of the secret-bearing columns of the credential tables and of the push endpoint. None of
# them may appear as a key or as text in any answer.
SECRET_COLUMNS = (
    "token_digest",
    "previous_token_digest",
    "previous_valid_until",
    "token_prefix",
    "secret_digest",
    "endpoint",
    "push_endpoint",
    "token_hash",
    "api_key",
    "password",
)
RECORD_KEYS = {
    "kind",
    "id",
    "label",
    "capabilities",
    "status",
    "created_at",
    "last_used_at",
    "expires_at",
    "revoked_at",
    "current",
}


def _code(result: CallToolResult) -> str | None:
    return (result.structured_content or {}).get("code") if result.is_error else None


def _everything(result: CallToolResult) -> str:
    """The structured content and every text block of an answer, as one string."""

    texts = [getattr(part, "text", "") for part in result.content]
    return json.dumps([result.structured_content, texts], default=str)


async def _call(world: Connections, actor: Actor, tool: str, **arguments: Any) -> CallToolResult:
    server = SwitchableServer.build(world.container, actor)
    async with server.client(actor) as client:
        return await client.call_tool(tool, arguments, meta=origin_for(tool), raise_on_error=False)


def _tickets(result: CallToolResult) -> dict[str, str]:
    return dict((result.meta or {}).get(DECISION_TICKETS_META) or {})


def _is_app_only(result: CallToolResult) -> bool:
    structured = result.structured_content or {}
    return (
        result.is_error
        and structured.get("code") == "forbidden"
        and structured.get("reason") == "app_only"
    )


async def _as_host_without_meta(
    world: Connections, tool: str, arguments: dict[str, Any], *, ticket: str | None = None
) -> CallToolResult:
    """A call as a host that drops `params._meta`: no origin mark, the ticket if there is one."""

    server = SwitchableServer.build(world.container, world.actor)
    sent = {**arguments, **({TICKET_ARGUMENT: ticket} if ticket else {})}
    async with server.client(world.actor) as client:
        return await client.call_tool(tool, sent, raise_on_error=False)


def _revoked_event_count(world: Connections) -> int:
    with world.container.session_factory() as session:
        return len(
            list(
                session.scalars(
                    select(AuditEventRow.id).where(AuditEventRow.event.like("%revoked%"))
                )
            )
        )


def _all_work(world: Connections) -> list[bool]:
    container = world.container
    return [
        container.auth.verify_personal_token(world.token) is not None,
        container.auth.verify_companion_token(world.device_token) is not None,
        container.webhook_tokens.verify(world.hook_token) is not None,
    ]


def test_the_tools_are_in_the_control_room_with_the_owner_scope() -> None:
    assert CONNECTION_TOOL_NAMES == ("list_connections", "revoke_connection")
    assert {TOOL_ROOM[name] for name in CONNECTION_TOOL_NAMES} == {"control"}
    for name in CONNECTION_TOOL_NAMES:
        assert set(TOOL_SCOPES[name].requires) == CONNECTION_TOOL_SCOPES[name] == {"license:write"}


@pytest.mark.asyncio
async def test_the_list_is_read_only_and_the_revoke_is_destructive() -> None:
    world = build_connections()
    server = SwitchableServer.build(world.container, world.actor)
    async with server.client(world.actor) as client:
        tools = {tool.name: tool for tool in await client.list_tools()}

    listed = tools["list_connections"].annotations
    revoking = tools["revoke_connection"].annotations
    assert listed is not None and listed.readOnlyHint is True and listed.destructiveHint is False
    assert revoking is not None and revoking.readOnlyHint is False
    assert revoking.destructiveHint is True
    assert (READ["readOnlyHint"], DESTRUCTIVE["destructiveHint"]) == (True, True)
    # The only write is revoking: nothing here creates, extends or changes a credential.
    assert {name for name in tools if "connection" in name} == set(CONNECTION_TOOL_NAMES)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_list_holds_the_fields_a_view_needs_and_no_secret() -> None:
    world = build_connections()

    answer = await _call(world, world.actor, "list_connections")

    assert not answer.is_error
    structured = answer.structured_content or {}
    items = structured["items"]
    assert {item["kind"] for item in items} == {
        "personal_token",
        "companion_device",
        "webhook_token",
    }
    assert structured["truncated"] is False
    for item in items:
        assert set(item) == RECORD_KEYS
    everything = _everything(answer)
    assert not [secret for secret in world.secrets if secret in everything]
    assert not [column for column in SECRET_COLUMNS if column in everything]
    text = " ".join(getattr(part, "text", "") for part in answer.content)
    assert CONNECTOR_NOTE in text
    assert "Found 3 connections, 3 of them active." in text


def _as_access_token(
    monkeypatch: pytest.MonkeyPatch, client_id: str, claims: dict[str, str]
) -> None:
    """The request's access token, as the verifier on `/mcp/` would have set it."""

    token = AccessToken(token="t", client_id=client_id, scopes=[], claims=claims)
    monkeypatch.setattr("sidekick.mcp.connections.get_access_token", lambda: token)


def _current_ids(answer: CallToolResult) -> set[str]:
    return {item["id"] for item in (answer.structured_content or {})["items"] if item["current"]}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_list_marks_the_personal_token_the_call_is_made_with(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = build_connections()
    _as_access_token(monkeypatch, PERSONAL_TOKEN_CLIENT_ID, {TOKEN_ID_CLAIM: str(world.token_id)})

    answer = await _call(world, world.actor, "list_connections")

    assert _current_ids(answer) == {str(world.token_id)}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_connection_is_current_for_the_connector_or_an_unknown_token_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = build_connections()
    # No access token at all (stdio), the OAuth connector, a malformed id and an id that is not
    # on the list: none of them marks a connection.
    assert _current_ids(await _call(world, world.actor, "list_connections")) == set()
    for client_id, claims in (
        ("sidekick-github-oauth", {TOKEN_ID_CLAIM: str(world.token_id)}),
        (PERSONAL_TOKEN_CLIENT_ID, {TOKEN_ID_CLAIM: "not-a-uuid"}),
        (PERSONAL_TOKEN_CLIENT_ID, {}),
        (PERSONAL_TOKEN_CLIENT_ID, {TOKEN_ID_CLAIM: str(uuid4())}),
    ):
        _as_access_token(monkeypatch, client_id, claims)
        answer = await _call(world, world.actor, "list_connections")
        assert not answer.is_error
        assert _current_ids(answer) == set()


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owners_token_id_marks_nothing_and_reveals_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = build_connections()
    stranger = build_connections(world.app, "stranger")
    _as_access_token(
        monkeypatch, PERSONAL_TOKEN_CLIENT_ID, {TOKEN_ID_CLAIM: str(stranger.token_id)}
    )

    answer = await _call(world, world.actor, "list_connections")

    assert _current_ids(answer) == set()
    assert str(stranger.token_id) not in _everything(answer)
    assert not [secret for secret in stranger.secrets if secret in _everything(answer)]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_personal_token_verifier_puts_the_token_id_on_the_access_token() -> None:
    world = build_connections()

    verified = await PersonalTokenVerifier(world.container.auth).verify_token(world.token)

    assert verified is not None
    assert verified.client_id == PERSONAL_TOKEN_CLIENT_ID
    assert verified.claims[TOKEN_ID_CLAIM] == str(world.token_id)
    assert world.token not in json.dumps(verified.claims)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_list_needs_the_owner_scope() -> None:
    world = build_connections()

    refused = await _call(world, Actor(world.owner_id, WITHOUT_OWNER_SCOPE), "list_connections")

    assert _code(refused) == "forbidden"
    assert not [secret for secret in world.secrets if secret in _everything(refused)]
    assert "personal_token" not in _everything(refused)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_revoke_is_hidden_from_the_model_and_needs_the_apps_proof() -> None:
    world = build_connections()
    server = SwitchableServer.build(world.container, world.actor)
    async with server.client(world.actor) as client:
        tools = {tool.name: tool for tool in await client.list_tools()}

    meta = tools["revoke_connection"].meta or {}
    assert meta["ui"]["visibility"] == ["app"]
    assert "resourceUri" not in meta["ui"]
    assert meta[REQUIRES_APP_META] is True
    assert meta[DECISION_TICKET_BINDING_META] == {"object": "connection_id", "digest": "kind"}
    assert "confirm" not in tools["revoke_connection"].inputSchema["properties"]
    assert "app" not in (tools["list_connections"].meta or {}).get("ui", {}).get("visibility", [])


@pytest.mark.asyncio
@pytest.mark.integration
async def test_revoking_without_the_apps_proof_is_refused_and_changes_nothing() -> None:
    world = build_connections()
    arguments = {"kind": "companion_device", "connection_id": str(world.device_id)}

    # The model's call: no origin mark and no ticket.
    named = await _as_host_without_meta(world, "revoke_connection", arguments)
    # A ticket that was not issued for this call, or was made up.
    made_up = await _as_host_without_meta(
        world, "revoke_connection", arguments, ticket="v1.9999999999.abc.def"
    )

    assert _is_app_only(named) and _is_app_only(made_up)
    assert _all_work(world) == [True, True, True]
    assert _revoked_event_count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_list_hands_out_a_meta_ticket_for_each_connection_not_revoked() -> None:
    world = build_connections()
    revoked = {"kind": "webhook_token", "connection_id": str(world.hook_id)}
    await _call(world, world.actor, "revoke_connection", **revoked)

    listed = await _call(world, world.actor, "list_connections")

    assert set(_tickets(listed)) == {
        f"revoke_connection:{world.token_id}",
        f"revoke_connection:{world.device_id}",
    }
    assert not [t for t in _tickets(listed).values() if t in _everything(listed)]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_ticket_from_the_list_revokes_once_without_the_origin_mark() -> None:
    world = build_connections()
    server = SwitchableServer.build(world.container, world.actor)
    arguments = {"kind": "companion_device", "connection_id": str(world.device_id)}
    async with server.client(world.actor) as client:
        listed = await client.call_tool("list_connections", {}, meta=origin_for("list_connections"))
        ticket = _tickets(listed)[f"revoke_connection:{world.device_id}"]
        # The ticket of another connection of the same owner does not hold for this one.
        other = _tickets(listed)[f"revoke_connection:{world.token_id}"]
        crossed = await client.call_tool(
            "revoke_connection", {**arguments, TICKET_ARGUMENT: other}, raise_on_error=False
        )
        # The ticket was made for the kind it was listed under.
        wrong_kind = await client.call_tool(
            "revoke_connection",
            {
                "kind": "webhook_token",
                "connection_id": str(world.device_id),
                TICKET_ARGUMENT: ticket,
            },
            raise_on_error=False,
        )
        assert _is_app_only(crossed) and _is_app_only(wrong_kind)
        assert _all_work(world) == [True, True, True]

        done = await client.call_tool(
            "revoke_connection", {**arguments, TICKET_ARGUMENT: ticket}, raise_on_error=False
        )
        again = await client.call_tool(
            "revoke_connection", {**arguments, TICKET_ARGUMENT: ticket}, raise_on_error=False
        )

    assert not done.is_error
    assert (done.structured_content or {})["status"] == "revoked"
    assert _all_work(world) == [True, False, True]
    assert _revoked_event_count(world) == 1
    # A spent ticket is refused: the replay does nothing.
    assert _is_app_only(again)
    assert _revoked_event_count(world) == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_ticket_is_not_valid_for_another_owner() -> None:
    world = build_connections()
    other = build_connections(world.app, "someone_else")
    server = SwitchableServer.build(world.container, world.actor)
    async with server.client(world.actor) as client:
        listed = await client.call_tool("list_connections", {}, meta=origin_for("list_connections"))
        ticket = _tickets(listed)[f"revoke_connection:{world.device_id}"]
        server.switch.use(other.actor)
        refused = await client.call_tool(
            "revoke_connection",
            {
                "kind": "companion_device",
                "connection_id": str(world.device_id),
                TICKET_ARGUMENT: ticket,
            },
            raise_on_error=False,
        )

    assert _is_app_only(refused)
    assert _all_work(world) == [True, True, True]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_ticket_for_a_connection_revoked_since_the_list_answers_already_revoked() -> None:
    world = build_connections()
    server = SwitchableServer.build(world.container, world.actor)
    arguments = {"kind": "personal_token", "connection_id": str(world.token_id)}
    async with server.client(world.actor) as client:
        listed = await client.call_tool("list_connections", {}, meta=origin_for("list_connections"))
        ticket = _tickets(listed)[f"revoke_connection:{world.token_id}"]
        await client.call_tool("revoke_connection", arguments, meta=origin_for("revoke_connection"))
        events = _revoked_event_count(world)

        again = await client.call_tool(
            "revoke_connection", {**arguments, TICKET_ARGUMENT: ticket}, raise_on_error=False
        )

    assert (again.structured_content or {})["status"] == "already_revoked"
    assert _revoked_event_count(world) == events


@pytest.mark.asyncio
@pytest.mark.integration
@pytest.mark.parametrize(
    ("kind", "which"),
    [("personal_token", 0), ("companion_device", 1), ("webhook_token", 2)],
)
async def test_revoking_with_the_apps_mark_ends_that_credential_and_audits_it(
    kind: str, which: int, caplog: pytest.LogCaptureFixture
) -> None:
    world = build_connections()
    ids = {
        "personal_token": world.token_id,
        "companion_device": world.device_id,
        "webhook_token": world.hook_id,
    }
    caplog.set_level(logging.DEBUG)

    answer = await _call(
        world,
        world.actor,
        "revoke_connection",
        kind=kind,
        connection_id=str(ids[kind]),
    )

    assert not answer.is_error
    structured = answer.structured_content or {}
    assert structured["status"] == "revoked"
    assert structured["connection"]["status"] == "revoked"
    assert structured["connection"]["revoked_at"] is not None
    text = " ".join(getattr(part, "text", "") for part in answer.content)
    assert "cannot be undone" in text
    assert _all_work(world) == [index != which for index in range(3)]
    with world.container.session_factory() as session:
        [event] = session.scalars(
            select(AuditEventRow).where(AuditEventRow.event.like("%revoked%"))
        )
    assert event.actor_id == world.owner_id
    assert event.target_id == ids[kind]
    assert event.source == "you"
    assert event.correlation_id
    logged = " ".join(record.getMessage() + str(record.__dict__) for record in caplog.records)
    assert not [secret for secret in world.secrets if secret in logged]
    assert "Claude Code on the laptop" not in logged and "Home Assistant" not in logged


@pytest.mark.asyncio
@pytest.mark.integration
async def test_revoking_a_revoked_connection_says_so_and_adds_no_event() -> None:
    world = build_connections()
    arguments = {"kind": "webhook_token", "connection_id": str(world.hook_id)}
    await _call(world, world.actor, "revoke_connection", **arguments)
    events = _revoked_event_count(world)

    again = await _call(world, world.actor, "revoke_connection", **arguments)
    unmarked = await _as_host_without_meta(world, "revoke_connection", arguments)

    assert (again.structured_content or {})["status"] == "already_revoked"
    assert _is_app_only(unmarked)
    assert _revoked_event_count(world) == events


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_revoked_connection_is_answered_without_calling_the_revoke(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = build_connections()
    arguments = {"kind": "companion_device", "connection_id": str(world.device_id)}
    await _call(world, world.actor, "revoke_connection", **arguments)

    def refuse(*_: object, **__: object) -> None:
        raise AssertionError("the revoke ran for a connection that was already revoked")

    monkeypatch.setattr(type(world.container.connections), "revoke", refuse)

    again = await _call(world, world.actor, "revoke_connection", **arguments)

    assert not again.is_error
    assert (again.structured_content or {})["status"] == "already_revoked"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_unknown_id_and_an_id_of_another_kind_are_not_found() -> None:
    world = build_connections()
    confused = [
        ("personal_token", world.device_id),
        ("companion_device", world.hook_id),
        ("webhook_token", world.token_id),
        ("companion_device", uuid4()),
    ]

    for kind, connection_id in confused:
        answer = await _call(
            world,
            world.actor,
            "revoke_connection",
            kind=kind,
            connection_id=str(connection_id),
        )
        assert _code(answer) == "not_found", (kind, connection_id)

    assert _all_work(world) == [True, True, True]
    assert _revoked_event_count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owners_connection_is_not_found() -> None:
    world = build_connections()
    other = build_connections(world.app, "someone_else")

    answer = await _call(
        world,
        world.actor,
        "revoke_connection",
        kind="companion_device",
        connection_id=str(other.device_id),
    )

    assert _code(answer) == "not_found"
    assert _all_work(other) == [True, True, True]
    listed = await _call(world, world.actor, "list_connections")
    ids = {item["id"] for item in (listed.structured_content or {})["items"]}
    assert str(other.device_id) not in ids


@pytest.mark.asyncio
@pytest.mark.integration
async def test_revoking_needs_the_owner_scope_even_with_the_apps_mark() -> None:
    world = build_connections()

    refused = await _call(
        world,
        Actor(world.owner_id, WITHOUT_OWNER_SCOPE),
        "revoke_connection",
        kind="personal_token",
        connection_id=str(world.token_id),
    )

    assert _code(refused) == "forbidden"
    assert _all_work(world) == [True, True, True]
    assert _revoked_event_count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_device_or_webhook_token_cannot_reach_the_mcp_entrance() -> None:
    world = build_connections()
    handshake = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "t", "version": "1"},
        },
    }
    headers = {"Accept": "application/json, text/event-stream"}
    async with (
        world.app.router.lifespan_context(world.app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=world.app), base_url="http://testserver"
        ) as client,
    ):
        statuses = [
            (
                await client.post("/mcp/", headers={**bearer(token), **headers}, json=handshake)
            ).status_code
            for token in (world.device_token, world.hook_token)
        ]
    assert statuses == [401, 401]
