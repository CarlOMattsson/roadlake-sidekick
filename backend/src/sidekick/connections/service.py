"""One list over the kinds of credential that can reach Sidekick besides the OAuth connector.

A *connection* is a personal token (for MCP clients), a paired companion device, an inbound
webhook token or a browser signed in to the web workspace. Each kind already has its own service
that creates, lists and revokes it for the command line; this module only reads those lists into one
shape and revokes one connection by calling the owning service. It never creates, extends,
re-enables or changes the scopes of a credential, and it never reads a token, a digest or a push
endpoint: the views it is given hold none (a webhook token's display prefix is left out as well).

Revoking cannot be undone. A revoked credential stays revoked; there is no function that lifts the
mark, so the owner pairs the device or creates the token again. The OAuth connector (Claude's own
sign-in) lives in the OAuth store and is outside this list.

Every lookup is by the owner's id, so an id that belongs to another owner or to another kind is
reported as unknown, exactly like an id that does not exist.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sidekick.companion.service import CompanionDeviceService
from sidekick.shared.auth import TOKEN_PURPOSE_MCP, AuthService
from sidekick.shared.errors import NotFoundError
from sidekick.shared.types import Actor, utc_now
from sidekick.webhooks.tokens import WebhookTokenService

ConnectionKind = Literal["personal_token", "companion_device", "webhook_token", "browser"]
ConnectionStatus = Literal["active", "expired", "revoked"]

# The scope both uses need: the strictest owner scope there is, the one that enters the instance's
# license key ("administrative, owner only"). A token that only reads or writes records has no
# right to see or end the other credentials.
CONNECTIONS_SCOPE: Final = "license:write"

# The longest list one call returns. Active connections come first, so a long history of revoked or
# expired credentials never hides an active one.
MAX_CONNECTIONS: Final = 100


@dataclass(frozen=True, slots=True)
class Connection:
    kind: ConnectionKind
    id: UUID
    label: str
    # Application scopes (personal token), device capabilities or webhook scopes, by name.
    capabilities: tuple[str, ...]
    status: ConnectionStatus
    created_at: datetime
    last_used_at: datetime | None
    # None only for a personal token issued without an end date.
    expires_at: datetime | None
    revoked_at: datetime | None


@dataclass(frozen=True, slots=True)
class ConnectionList:
    items: tuple[Connection, ...]
    # More connections exist than `MAX_CONNECTIONS`; the oldest finished ones are left out.
    truncated: bool


@dataclass(frozen=True, slots=True)
class Revocation:
    """What revoking did. With `was_already_revoked` nothing changed, apart from a device's push
    endpoint, which is always removed together with its credential."""

    connection: Connection
    was_already_revoked: bool


def _status(
    revoked_at: datetime | None, expires_at: datetime | None, now: datetime
) -> ConnectionStatus:
    if revoked_at is not None:
        return "revoked"
    if expires_at is not None and expires_at <= now:
        return "expired"
    return "active"


class ConnectionService:
    def __init__(
        self,
        auth: AuthService,
        devices: CompanionDeviceService,
        webhooks: WebhookTokenService,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._auth = auth
        self._devices = devices
        self._webhooks = webhooks
        self._clock = clock

    def list_connections(self, actor: Actor) -> ConnectionList:
        """The owner's connections of every kind, active ones first, newest first within."""

        actor.require(CONNECTIONS_SCOPE)
        now = self._clock()
        found = [
            *self._personal_tokens(actor.user_id, now),
            *self._companion_devices(actor.user_id, now),
            *self._webhook_tokens(actor.user_id, now),
            *self._browsers(actor.user_id, now),
        ]
        found.sort(key=lambda item: item.created_at, reverse=True)
        found.sort(key=lambda item: item.status != "active")
        return ConnectionList(
            tuple(found[:MAX_CONNECTIONS]), truncated=len(found) > MAX_CONNECTIONS
        )

    def get_connection(self, actor: Actor, kind: ConnectionKind, connection_id: UUID) -> Connection:
        """The owner's connection of this kind, or `NotFoundError` for any other id."""

        actor.require(CONNECTIONS_SCOPE)
        return self._find(actor.user_id, kind, connection_id)

    def _find(self, user_id: UUID, kind: ConnectionKind, connection_id: UUID) -> Connection:
        now = self._clock()
        if kind == "personal_token":
            candidates = self._personal_tokens(user_id, now)
        elif kind == "companion_device":
            candidates = self._companion_devices(user_id, now)
        elif kind == "browser":
            candidates = self._browsers(user_id, now)
        else:
            candidates = self._webhook_tokens(user_id, now)
        for item in candidates:
            if item.id == connection_id:
                return item
        raise NotFoundError("connection not found")

    def revoke(
        self,
        actor: Actor,
        kind: ConnectionKind,
        connection_id: UUID,
        *,
        correlation_id: str | None = None,
    ) -> Revocation:
        """Revoke one of the owner's connections through the service that owns its kind.

        Revoking one that is already revoked is allowed and changes nothing. An id of another
        owner or another kind raises `NotFoundError` and changes nothing.
        """

        actor.require(CONNECTIONS_SCOPE)
        user_id = actor.user_id
        before = self._find(user_id, kind, connection_id)
        if kind in ("personal_token", "browser"):
            revoked = self._auth.revoke_personal_token(connection_id, correlation_id=correlation_id)
        elif kind == "companion_device":
            revoked = self._devices.revoke_device(
                user_id, connection_id, correlation_id=correlation_id
            )
        else:
            revoked = self._webhooks.revoke(user_id, connection_id, correlation_id=correlation_id)
        if not revoked:  # gone between the read and the revoke
            raise NotFoundError("connection not found")
        return Revocation(
            connection=self._find(user_id, kind, connection_id),
            was_already_revoked=before.status == "revoked",
        )

    def _personal_tokens(self, user_id: UUID, now: datetime) -> list[Connection]:
        # The token table also holds the companion devices (`purpose = 'companion'`); those are
        # read through the device service, so a device's id is never a personal token's id here.
        return [
            Connection(
                kind="personal_token",
                id=item.id,
                label=item.label,
                capabilities=tuple(sorted(item.scopes)),
                status=_status(item.revoked_at, item.expires_at, now),
                created_at=item.created_at,
                last_used_at=item.last_used_at,
                expires_at=item.expires_at,
                revoked_at=item.revoked_at,
            )
            for item in self._auth.list_personal_tokens(user_id)
            if item.purpose == TOKEN_PURPOSE_MCP
        ]

    def _browsers(self, user_id: UUID, now: datetime) -> list[Connection]:
        # Signed-in browsers only, not sign-in codes that are still unused. `expires_at` is the
        # moment the session stops working if it stays unused.
        return [
            Connection(
                kind="browser",
                id=item.id,
                label=item.label,
                capabilities=tuple(sorted(item.scopes)),
                status=_status(item.revoked_at, item.expires_at, now),
                created_at=item.created_at,
                last_used_at=item.last_used_at,
                expires_at=item.expires_at,
                revoked_at=item.revoked_at,
            )
            for item in self._auth.list_web_sessions(user_id)
        ]

    def _companion_devices(self, user_id: UUID, now: datetime) -> list[Connection]:
        return [
            Connection(
                kind="companion_device",
                id=item.id,
                label=item.label,
                capabilities=item.scopes,
                status=_status(item.revoked_at, item.expires_at, now),
                created_at=item.created_at,
                last_used_at=item.last_used_at,
                expires_at=item.expires_at,
                revoked_at=item.revoked_at,
            )
            for item in self._devices.list_devices(user_id)
        ]

    def _webhook_tokens(self, user_id: UUID, now: datetime) -> list[Connection]:
        return [
            Connection(
                kind="webhook_token",
                id=item.id,
                label=item.label,
                capabilities=tuple(sorted(item.scopes)),
                status=_status(item.revoked_at, item.expires_at, now),
                created_at=item.created_at,
                last_used_at=item.last_used_at,
                expires_at=item.expires_at,
                revoked_at=item.revoked_at,
            )
            for item in self._webhooks.list_tokens(user_id)
        ]
