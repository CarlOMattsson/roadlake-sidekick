"""The owner's connections: what can reach Sidekick besides the Claude connector, and revoking one.

`list_connections` lists the personal tokens, paired companion devices and webhook tokens in one
result. `revoke_connection` revokes one of them. Both call `ConnectionService`
(`sidekick.connections`), which asks the service that owns each kind, the same ones the command
line uses. Both need `license:write`, the strictest owner scope, so a token that only reads or
writes records can neither see nor end the other credentials; a companion device or a webhook
token is never accepted by `/mcp/` at all.

No secret is ever returned: the records hold a kind, an id, a label, capabilities and dates, and
the services behind them hold no token, digest or push endpoint to give. Revoking is the only
change this module can make. It cannot be undone, so it is the owner's decision in the app and
nothing the model can do: the tool is hidden from the model and refused unless the call proves the
app made it, the same way as approving an automation (`sidekick.mcp.decision_ticket`). The list
hands the app one ticket for each connection that is not revoked, bound to its id and its kind.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING, Annotated, Literal
from uuid import UUID

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.server.dependencies import get_access_token
from fastmcp.tools import ToolResult
from pydantic import Field

from sidekick.connections.service import CONNECTIONS_SCOPE, ConnectionKind
from sidekick.mcp.annotations import DESTRUCTIVE, READ
from sidekick.mcp.auth import PERSONAL_TOKEN_CLIENT_ID, TOKEN_ID_CLAIM
from sidekick.mcp.change_source import REQUIRES_APP_META
from sidekick.mcp.correlation import request_correlation_id_or_new
from sidekick.mcp.decision_ticket import DecisionTicket, TicketEntry, ticket_binding
from sidekick.mcp.results import output_schema, result
from sidekick.mcp.sidekick_app import SIDEKICK_APP_URI
from sidekick.mcp.text import flat
from sidekick.mcp.tool_context import ToolContext
from sidekick.shared.errors import ConflictError
from sidekick.shared.observability import safe_log_fields
from sidekick.structured.base import Output

if TYPE_CHECKING:
    from sidekick.connections.service import Connection

LOGGER = logging.getLogger("sidekick.mcp.tool")

CONNECTION_TOOL_NAMES = ("list_connections", "revoke_connection")
CONNECTION_TOOL_SCOPES = {name: {CONNECTIONS_SCOPE} for name in CONNECTION_TOOL_NAMES}

KIND_NAMES: dict[ConnectionKind, str] = {
    "personal_token": "personal token",
    "companion_device": "paired device",
    "webhook_token": "webhook token",
    "browser": "signed-in browser",
}
# The sentence that tells Claude where the one connection this list cannot show is managed.
CONNECTOR_NOTE = "The Claude connector itself is managed in Claude's settings, not here."

LIST_DESCRIPTION = (
    "Use this when the user asks what can reach their Sidekick: personal tokens, paired devices, "
    "webhook tokens and signed-in browsers, with scopes, last use, expiry and whether revoked. "
    "Never returns a secret. The Claude connector is not listed; it is managed in Claude's "
    "settings. Read-only. "
    "Needs the owner scope license:write."
)
REVOKE_DESCRIPTION = (
    "App only: the owner revokes one connection from list_connections (kind, connection_id) in "
    "the Connections view, which proves the call with a decision ticket. It cannot be undone: the "
    "credential stops at once and must be paired or created again. A revoked one is answered as "
    "already_revoked. Needs the owner scope license:write."
)
# Revoking is the owner's act inside the open app, so it is hidden from the model and opens no card.
_APP_ONLY = AppConfig(visibility=["app"])
# The server refuses a call without the app's proof (`OwnerDecisionsFromTheApp`): the decision
# ticket bound to the connection id and its kind, or, for one more release, the app's origin mark.
_REQUIRES_APP = {REQUIRES_APP_META: True, **ticket_binding("connection_id", "kind")}
REVOKE_ACTION = "revoke_connection"


# A device holds every capability of the app preset, so the list of one connection must be able to
# name all of them as the set grows; a test keeps the bound above the number that exist.
MAX_CAPABILITIES = 64


class ConnectionRecord(Output):
    """One connection. No token, key, hash or push endpoint exists in it."""

    kind: ConnectionKind
    id: UUID
    label: Annotated[str, Field(max_length=120)]
    capabilities: Annotated[
        list[Annotated[str, Field(max_length=64)]], Field(max_length=MAX_CAPABILITIES)
    ]
    status: Literal["active", "expired", "revoked"]
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
    revoked_at: datetime | None
    # True for the credential this very call is made with: the personal token on `/mcp/`, or the
    # paired device on the device tool server. False for every other connection.
    current: bool


class ConnectionListResult(Output):
    items: Annotated[list[ConnectionRecord], Field(max_length=100)]
    truncated: bool


class RevokeConnectionResult(Output):
    status: Literal["revoked", "already_revoked"]
    connection: ConnectionRecord


_COMPANION_CLIENT_PREFIX = "companion:"


def _own_connection(
    client_id: Callable[[], str] | None,
) -> tuple[ConnectionKind, UUID] | None:
    """Which credential this call is made with, or None when it is not one of the listed kinds
    (the OAuth connector, stdio). A paired device is named by its ticket client, a personal token
    by the id its verifier put on the access token; the kind and id are only ever compared with
    the owner's own list, so nothing of another owner is read or revealed by it."""

    try:
        if client_id is not None:
            client = client_id()
            if client.startswith(_COMPANION_CLIENT_PREFIX):
                return "companion_device", UUID(client.removeprefix(_COMPANION_CLIENT_PREFIX))
            return None
        access = get_access_token()
        if access is not None and access.client_id == PERSONAL_TOKEN_CLIENT_ID:
            return "personal_token", UUID(str(access.claims[TOKEN_ID_CLAIM]))
    except (KeyError, ValueError):
        return None
    return None


def _record(item: Connection, own: tuple[ConnectionKind, UUID] | None = None) -> ConnectionRecord:
    return ConnectionRecord(
        kind=item.kind,
        id=item.id,
        label=item.label,
        capabilities=list(item.capabilities),
        status=item.status,
        created_at=item.created_at,
        last_used_at=item.last_used_at,
        expires_at=item.expires_at,
        revoked_at=item.revoked_at,
        current=own == (item.kind, item.id),
    )


def _subject(item: Connection) -> str:
    return f'{KIND_NAMES[item.kind]} "{flat(item.label)}"'


def _list_summary(output: ConnectionListResult) -> str:
    active = sum(1 for item in output.items if item.status == "active")
    more = (
        " The list is cut short; the oldest finished ones are left out." if output.truncated else ""
    )
    return f"Found {len(output.items)} connections, {active} of them active.{more} {CONNECTOR_NOTE}"


def register_connection_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    """Register the list and the revoke tool over the connection use cases."""

    @mcp.tool(
        name="list_connections",
        description=LIST_DESCRIPTION,
        output_schema=output_schema(ConnectionListResult),
        annotations=READ,
        app=AppConfig(resource_uri=SIDEKICK_APP_URI),
    )
    @ctx.instrument("list_connections")
    def list_connections() -> ToolResult:
        listed = ctx.container.connections.list_connections(ctx.actor_provider())
        own = _own_connection(ctx.client_id)
        output = ConnectionListResult(
            items=[_record(item, own) for item in listed.items], truncated=listed.truncated
        )
        reply = result(output.model_dump(mode="json"), _list_summary(output))
        # The app revokes a connection it was shown, so each one that is not revoked comes with its
        # ticket, in the result `_meta` only.
        return ctx.with_tickets(
            reply,
            [
                TicketEntry(REVOKE_ACTION, str(item.id), item.kind)
                for item in listed.items
                if item.status != "revoked"
            ],
        )

    @mcp.tool(
        name=REVOKE_ACTION,
        description=REVOKE_DESCRIPTION,
        output_schema=output_schema(RevokeConnectionResult),
        annotations=DESTRUCTIVE,
        app=_APP_ONLY,
        meta=_REQUIRES_APP,
    )
    @ctx.instrument(REVOKE_ACTION)
    def revoke_connection(
        kind: ConnectionKind, connection_id: UUID, decision_ticket: DecisionTicket = None
    ) -> ToolResult:
        actor = ctx.actor_provider()
        service = ctx.container.connections
        # Who is calling when it is not Claude: the paired device on the device tool server.
        caller = ctx.client_id() if ctx.client_id is not None else None
        own = _own_connection(ctx.client_id)
        if kind == "companion_device" and caller == f"companion:{connection_id}":
            # A device that revokes itself by a mistaken tap loses its own credential with no way
            # back. Another device, Claude or the command line revokes it; the device's own
            # settings unpair it on purpose.
            raise ConflictError("a device does not revoke itself", reason="own_device")
        current = service.get_connection(actor, kind, connection_id)
        if current.status == "revoked":
            # Nothing to do, and nothing written: not even a device's push endpoint is touched.
            output = RevokeConnectionResult(
                status="already_revoked", connection=_record(current, own)
            )
            return result(
                output.model_dump(mode="json"), f"The {_subject(current)} was already revoked."
            )
        correlation_id = request_correlation_id_or_new()
        revocation = service.revoke(actor, kind, connection_id, correlation_id=correlation_id)
        output = RevokeConnectionResult(
            status="already_revoked" if revocation.was_already_revoked else "revoked",
            connection=_record(revocation.connection, own),
        )
        subject = _subject(revocation.connection)
        if not revocation.was_already_revoked:
            LOGGER.info(
                "mcp_connection_revoked",
                extra=safe_log_fields(
                    {
                        "correlation_id": correlation_id,
                        "mcp_tool_name": REVOKE_ACTION,
                        "connection_kind": kind,
                        "connection_id": str(connection_id),
                        "connection_actor": caller if caller is not None else "app",
                    }
                ),
            )
        if revocation.was_already_revoked:
            return result(output.model_dump(mode="json"), f"The {subject} was already revoked.")
        return result(
            output.model_dump(mode="json"),
            f"Revoked the {subject}. It stops working at once and this cannot be undone.",
        )
