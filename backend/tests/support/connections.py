"""One owner with a personal token, a paired device and a webhook token, for the tests."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from uuid import UUID

from fastapi import FastAPI
from sqlalchemy import select

from sidekick.composition import Container
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.persistence.models import PersonalAccessTokenRow, WebhookTokenRow
from sidekick.shared.types import Actor, utc_now
from sidekick.webhooks.tokens import WEBHOOK_SHOPPING_ADD
from tests.support.webhooks import webhook_app

# The owner scope both connection tools need, and the same scopes without it.
OWNER_ACTOR_SCOPES = frozenset(MCP_SCOPES)
WITHOUT_OWNER_SCOPE = OWNER_ACTOR_SCOPES - {"license:write"}


@dataclass(frozen=True, slots=True)
class Connections:
    """The three credentials of one owner, with the secrets a test must never find in an answer."""

    app: FastAPI
    owner_id: UUID
    token: str
    token_id: UUID
    device_token: str
    device_id: UUID
    hook_token: str
    hook_id: UUID

    @property
    def container(self) -> Container:
        container: Container = self.app.state.container
        return container

    @property
    def actor(self) -> Actor:
        return Actor(self.owner_id, OWNER_ACTOR_SCOPES)

    @property
    def secrets(self) -> list[str]:
        """The three credentials themselves, and every digest and prefix stored for them."""

        found = [self.token, self.device_token, self.hook_token]
        with self.container.session_factory() as session:
            for row in session.scalars(select(PersonalAccessTokenRow)):
                found += [row.token_digest, row.previous_token_digest or ""]
            for hook in session.scalars(select(WebhookTokenRow)):
                found += [hook.token_digest, hook.token_prefix]
        return [value for value in found if value]


def build_connections(app: FastAPI | None = None, username: str = "owner") -> Connections:
    """The three credentials of a new owner; pass the app of another owner to share its database."""

    app = app or webhook_app(companion=True)
    container: Container = app.state.container
    owner_id = container.auth.provision_user(username, username.title())
    token = container.auth.create_personal_token(
        owner_id,
        "Claude Code on the laptop",
        frozenset({"tasks:read", "projects:read"}),
        expires_at=utc_now() + timedelta(days=30),
    )
    [personal] = container.auth.list_personal_tokens(owner_id)
    ticket = container.companion_devices.create_pairing(owner_id, "Samsung")
    paired = container.companion_devices.exchange(ticket.secret)
    assert paired is not None
    issued = container.webhook_tokens.create(owner_id, "Home Assistant", [WEBHOOK_SHOPPING_ADD])
    return Connections(
        app=app,
        owner_id=owner_id,
        token=token,
        token_id=personal.id,
        device_token=paired.token,
        device_id=paired.device.id,
        hook_token=issued.token,
        hook_id=issued.record.id,
    )
