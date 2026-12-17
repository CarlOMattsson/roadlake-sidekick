"""A phone paired with the app preset holds every device capability without a `grant`
(ADR-005 amendment 2026-12-16).

The server widens a live phone when it starts. A phone is recognised by what it holds (the core of
every version of the preset and nothing outside it; one widened before also holds
`companion:today:read`), so a device paired narrow on purpose, a watch, a revoked device and an
expired one keep what they had, and revoking a lost phone still works.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from sidekick.companion.service import (
    APP_PRESET_SCOPES,
    FIRST_WIDENED_PHONE_SCOPES,
    CompanionDeviceService,
    is_preset_phone,
)
from sidekick.shared.auth import COMPANION_SCOPES
from sidekick.shared.persistence.models import AuditEventRow, PersonalAccessTokenRow
from tests.support.companion import bearer, companion_app, devices, owner

# What a phone paired with the first `app` preset held.
PHONE = {"companion:tasks:read", "companion:tasks:complete", "companion:push"}
WATCH = {"companion:today:read", "companion:tasks:complete", "companion:shopping:read"}
# What a phone widened by an earlier server holds: the first widening's rights and today's tasks.
WIDENED_BEFORE = set(FIRST_WIDENED_PHONE_SCOPES | {"companion:today:read"})
SHOPPING = "/companion/v1/shopping/lists"
SENTINEL = "widen-secret-sentinel-42"


def pair(app: FastAPI, user_id: UUID, scopes: set[str]) -> str:
    """Pair a device in the store, before any server start, and return its credential."""

    ticket = devices(app).create_pairing(user_id, "Samsung", scopes=scopes)
    paired = devices(app).exchange(ticket.secret)
    assert paired is not None
    return paired.token


def scopes_of(app: FastAPI, user_id: UUID) -> list[frozenset[str]]:
    return [frozenset(device.scopes) for device in devices(app).list_devices(user_id)]


def widened_rows(app: FastAPI, user_id: UUID) -> int:
    container: Any = app.state.container
    with container.session_factory() as session:
        return len(
            list(
                session.scalars(
                    select(AuditEventRow.id).where(
                        AuditEventRow.actor_id == user_id,
                        AuditEventRow.event == "companion.device_scopes_granted",
                        AuditEventRow.reason == "default_all",
                    )
                )
            )
        )


def test_the_phone_rule_names_the_core_the_preset_and_no_watch() -> None:
    assert is_preset_phone(frozenset(PHONE))
    assert is_preset_phone(APP_PRESET_SCOPES)
    assert not is_preset_phone(frozenset({"companion:tasks:read", "companion:tasks:complete"}))
    assert not is_preset_phone(frozenset({"companion:tasks:read"}))
    # A watch that was also given `companion:tasks:read` still holds `companion:today:read`.
    assert not is_preset_phone(frozenset(PHONE | {"companion:today:read"}))
    # A phone widened before holds `companion:today:read` and what the first widening gave.
    assert is_preset_phone(frozenset(WIDENED_BEFORE))
    assert is_preset_phone(COMPANION_SCOPES)
    assert not is_preset_phone(frozenset(WIDENED_BEFORE | {"companion:ai:run"}))


@pytest.mark.integration
def test_an_old_phone_gets_every_capability_when_the_server_starts() -> None:
    app = companion_app()
    user_id = owner(app)
    token = pair(app, user_id, PHONE)
    assert scopes_of(app, user_id) == [frozenset(PHONE)]
    with TestClient(app) as client:
        assert scopes_of(app, user_id) == [COMPANION_SCOPES]
        # Shopping was not granted when the phone was paired; now it reads it.
        assert client.get(SHOPPING, headers=bearer(token)).status_code == 200
    assert widened_rows(app, user_id) == 1


@pytest.mark.integration
def test_widening_is_idempotent_and_leaves_no_second_audit_row() -> None:
    app = companion_app()
    user_id = owner(app)
    pair(app, user_id, PHONE)
    assert devices(app).widen_phones() == 1
    assert devices(app).widen_phones() == 0
    assert scopes_of(app, user_id) == [COMPANION_SCOPES]
    assert widened_rows(app, user_id) == 1


@pytest.mark.integration
def test_a_phone_widened_before_gets_what_has_come_since() -> None:
    app = companion_app()
    user_id = owner(app)
    token = pair(app, user_id, WIDENED_BEFORE)
    assert scopes_of(app, user_id) == [frozenset(WIDENED_BEFORE)]
    with TestClient(app) as client:
        assert scopes_of(app, user_id) == [COMPANION_SCOPES]
        assert client.get(SHOPPING, headers=bearer(token)).status_code == 200
    assert widened_rows(app, user_id) == 1
    assert devices(app).widen_phones() == 0
    assert scopes_of(app, user_id) == [COMPANION_SCOPES]
    assert widened_rows(app, user_id) == 1


@pytest.mark.integration
def test_a_device_paired_narrow_on_purpose_and_a_watch_are_left_alone() -> None:
    app = companion_app()
    user_id = owner(app)
    narrow = [
        {"companion:tasks:read"},
        {"companion:tasks:read", "companion:tasks:complete"},  # no push
        WATCH,
        WATCH | {"companion:tasks:read"},  # a watch that was granted task reading
        PHONE | {"companion:today:read"},
        # A watch given some phone rights is not a phone widened before.
        WATCH | PHONE,
    ]
    for scopes in narrow:
        pair(app, user_id, scopes)
    assert devices(app).widen_phones() == 0
    assert set(scopes_of(app, user_id)) == {frozenset(scopes) for scopes in narrow}
    assert widened_rows(app, user_id) == 0


@pytest.mark.integration
def test_a_revoked_and_an_expired_phone_are_not_touched() -> None:
    app = companion_app()
    user_id = owner(app)
    pair(app, user_id, PHONE)
    pair(app, user_id, PHONE)
    revoked, expiring = devices(app).list_devices(user_id)
    assert devices(app).revoke_device(user_id, revoked.id)
    container: Any = app.state.container
    with container.session_factory.begin() as session:
        session.execute(
            update(PersonalAccessTokenRow)
            .where(PersonalAccessTokenRow.id == expiring.id)
            .values(expires_at=datetime.now(UTC) - timedelta(days=1))
        )
    assert devices(app).widen_phones() == 0
    assert scopes_of(app, user_id) == [frozenset(PHONE), frozenset(PHONE)]
    assert widened_rows(app, user_id) == 0


@pytest.mark.integration
def test_every_owners_phone_is_widened_and_only_scopes_are_added() -> None:
    app = companion_app()
    first, second = owner(app), owner(app, "second")
    pair(app, first, PHONE)
    pair(app, second, PHONE | {"companion:shopping:read"})
    assert devices(app).widen_phones() == 2
    assert scopes_of(app, first) == scopes_of(app, second) == [COMPANION_SCOPES]


@pytest.mark.integration
def test_a_widened_phone_is_still_revoked() -> None:
    app = companion_app()
    user_id = owner(app)
    token = pair(app, user_id, PHONE)
    assert devices(app).widen_phones() == 1
    (device,) = devices(app).list_devices(user_id)
    assert devices(app).revoke_device(user_id, device.id)
    with TestClient(app) as client:
        assert client.get(SHOPPING, headers=bearer(token)).status_code == 401


@pytest.mark.integration
def test_the_start_log_carries_a_count_and_nothing_else(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = companion_app()
    user_id = owner(app)
    token = pair(app, user_id, PHONE)
    with caplog.at_level(logging.INFO), TestClient(app):
        pass
    (record,) = [r for r in caplog.records if r.getMessage() == "sidekick_companion_phones_widened"]
    assert record.companion_devices_widened == 1  # type: ignore[attr-defined]
    assert isinstance(record.companion_devices_widened, int)  # type: ignore[attr-defined]
    assert token not in caplog.text and str(user_id) not in caplog.text


@pytest.mark.integration
def test_a_failing_widening_does_not_stop_the_server_and_logs_only_the_class(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def fail(self: CompanionDeviceService) -> int:
        raise RuntimeError(SENTINEL)

    monkeypatch.setattr(CompanionDeviceService, "widen_phones", fail)
    app = companion_app()
    user_id = owner(app)
    token = pair(app, user_id, PHONE)
    with caplog.at_level(logging.INFO), TestClient(app) as client:
        # The server is up and the phone keeps the rights it had.
        assert client.get(SHOPPING, headers=bearer(token)).status_code == 403
    (record,) = [r for r in caplog.records if r.getMessage() == "sidekick_companion_widen_failed"]
    assert record.error_type == "RuntimeError"  # type: ignore[attr-defined]
    assert SENTINEL not in caplog.text
    assert not record.exc_info
    assert scopes_of(app, user_id) == [frozenset(PHONE)]


def test_the_only_capability_outside_the_app_preset_is_todays_tasks() -> None:
    # `companion:today:read` is the one right a phone is not paired with: a watch holds it, and a
    # phone widened by an older server may. Any new capability belongs in the preset.
    assert {"companion:today:read"} == COMPANION_SCOPES - APP_PRESET_SCOPES


@pytest.mark.integration
def test_a_fully_widened_phone_gets_the_capabilities_that_have_come_since() -> None:
    app = companion_app()
    user_id = owner(app)
    newest = {"companion:library:erase", "companion:library:decide"}
    held = COMPANION_SCOPES - newest
    token = pair(app, user_id, set(held))
    assert is_preset_phone(held)
    assert scopes_of(app, user_id) == [held]
    with TestClient(app) as client:
        assert scopes_of(app, user_id) == [COMPANION_SCOPES]
        assert client.get(SHOPPING, headers=bearer(token)).status_code == 200
    assert widened_rows(app, user_id) == 1
    assert devices(app).widen_phones() == 0
