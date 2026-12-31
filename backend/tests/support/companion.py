"""Shared test helpers moved out of `tests/api/test_companion.py`."""

from __future__ import annotations

from datetime import datetime
from functools import partial
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.api.app import create_app
from sidekick.api.companion import create_companion_router
from sidekick.companion.service import CompanionDeviceService
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

TITLE = "Ring tandläkaren companion-hemlig-titel"


OWNER_SCOPES = frozenset(MCP_SCOPES)


@pytest.fixture(name="frozen_pairing_clock")
def _frozen_pairing_clock(monkeypatch: pytest.MonkeyPatch) -> None:
    """Stop the pairing budgets from refilling in an app built after this fixture, so that how long
    the requests of a test take never changes which of them are refused."""

    monkeypatch.setattr(
        "sidekick.api.app.create_companion_router",
        partial(create_companion_router, clock=lambda: 0.0),
    )


def companion_app(enabled_rooms: str = DEFAULT_ENABLED_ROOMS, **settings: object) -> FastAPI:
    """The app of a fresh instance: by default the rooms it shows without being told, so the
    opt-in Communications room is off unless a test names it."""

    settings = make_settings().model_copy(
        update={"companion_enabled": True, "enabled_rooms": enabled_rooms, **settings}
    )
    return create_app(settings, database_factory())


def devices(app: FastAPI) -> CompanionDeviceService:
    return app.state.container.companion_devices


def owner(app: FastAPI, username: str = "owner") -> UUID:
    return app.state.container.auth.provision_user(username, username.title())


def paired_token(client: TestClient, app: FastAPI, user_id: UUID, **pairing: Any) -> str:
    ticket = devices(app).create_pairing(user_id, "Samsung", **pairing)
    response = client.post("/companion/v1/pair", json={"pairing_secret": ticket.secret})
    assert response.status_code == 201, response.text
    return str(response.json()["access_token"])


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def owner_actor(user_id: UUID) -> Actor:
    return Actor(user_id, OWNER_SCOPES)


def create_task(app: FastAPI, user_id: UUID, title: str = TITLE, **fields: Any) -> Any:
    return app.state.container.tasks.create(
        owner_actor(user_id), title=title, idempotency_key=f"seed-{uuid4()}", **fields
    )


class FixedClock:
    def __init__(self, now: datetime) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now
