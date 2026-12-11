"""Shared by the tests of a watch's pairing request: the steps of the flow, and a movable clock."""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import func, select

from sidekick.companion.cli import PRESETS
from sidekick.companion.pairing_requests import (
    ApprovedRequest,
    PairingRequestService,
    PendingRequest,
)
from sidekick.shared.persistence.models import (
    AuditEventRow,
    CompanionPairingRequestRow,
    CompanionPairingRow,
    PersonalAccessTokenRow,
)
from sidekick.shared.types import utc_now

REQUESTS = "/companion/v1/pair/requests"
STATUS = "/companion/v1/pair/requests/status"
PAIR = "/companion/v1/pair"
WATCH_LABEL = "Google Pixel Watch 5"


class MovableClock:
    """The clock of the pairing services of a whole app, started at the real time."""

    def __init__(self) -> None:
        self.now = utc_now().replace(microsecond=0)

    def __call__(self) -> datetime:
        return self.now

    def forward(self, **amount: float) -> None:
        self.now += timedelta(**amount)


@pytest.fixture(name="clock")
def _clock(monkeypatch: pytest.MonkeyPatch) -> MovableClock:
    clock = MovableClock()
    # `system_now` looks the function up at call time, so this pins every companion service.
    monkeypatch.setattr("sidekick.companion.service.utc_now", clock)
    return clock


def new_secret() -> str:
    return f"rspair_{secrets.token_urlsafe(32)}"


def desk(app: FastAPI) -> PairingRequestService:
    return app.state.container.pairing_requests


def ask(client: TestClient, secret: str, label: str = WATCH_LABEL) -> Response:
    return client.post(REQUESTS, json={"pairing_secret": secret, "label": label})


def poll(client: TestClient, secret: str) -> Response:
    return client.post(STATUS, json={"pairing_secret": secret})


def claim(client: TestClient, secret: str) -> Response:
    return client.post(PAIR, json={"pairing_secret": secret})


def shown(app: FastAPI, user_id: UUID, code: str) -> PendingRequest:
    pending = desk(app).preview(user_id, code)
    assert pending is not None
    return pending


def approve(app: FastAPI, user_id: UUID, code: str, **choice: Any) -> ApprovedRequest:
    return desk(app).approve(
        user_id, shown(app, user_id, code), **{"scopes": PRESETS["watch"], **choice}
    )


def paired_watch(client: TestClient, app: FastAPI, user_id: UUID) -> str:
    """A watch that went the whole way; returns its credential."""

    secret = new_secret()
    desk(app).open(user_id)
    code = ask(client, secret).json()["code"]
    approve(app, user_id, code)
    return str(claim(client, secret).json()["access_token"])


def count_rows(app: FastAPI, row: type[Any]) -> int:
    with app.state.container.session_factory() as session:
        return session.scalar(select(func.count()).select_from(row)) or 0


def stored_counts(app: FastAPI) -> tuple[int, int, int]:
    """How many requests, pairings and device credentials the database holds."""

    return (
        count_rows(app, CompanionPairingRequestRow),
        count_rows(app, CompanionPairingRow),
        count_rows(app, PersonalAccessTokenRow),
    )


def audit_rows(app: FastAPI) -> list[AuditEventRow]:
    with app.state.container.session_factory() as session:
        return list(
            session.scalars(
                select(AuditEventRow)
                .where(AuditEventRow.event.like("companion.%"))
                .order_by(AuditEventRow.occurred_at, AuditEventRow.id)
            )
        )
