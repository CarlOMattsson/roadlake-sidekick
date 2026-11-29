"""`ConnectionService`: one list over three kinds of credential, and revoking one of them.

A revoked credential must really stop working, an id of another kind or another owner must act as
an unknown id, and nothing here may carry a token, a digest or a push endpoint.
"""

from __future__ import annotations

import dataclasses
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from sidekick.connections.service import (
    CONNECTIONS_SCOPE,
    MAX_CONNECTIONS,
    Connection,
    ConnectionKind,
)
from sidekick.shared.errors import NotFoundError, PermissionDeniedError
from sidekick.shared.persistence.models import AuditEventRow
from sidekick.shared.types import Actor, utc_now
from tests.support.companion import bearer
from tests.support.connections import WITHOUT_OWNER_SCOPE, Connections, build_connections
from tests.support.webhooks import SHOPPING_ITEMS, call_headers, fresh_key

KINDS: tuple[ConnectionKind, ...] = ("personal_token", "companion_device", "webhook_token")
# The only fields a connection has. A new field must be looked at for secrets before it is added.
CONNECTION_FIELDS = {
    "kind",
    "id",
    "label",
    "capabilities",
    "status",
    "created_at",
    "last_used_at",
    "expires_at",
    "revoked_at",
}


def _ids(world: Connections) -> dict[ConnectionKind, UUID]:
    return {
        "personal_token": world.token_id,
        "companion_device": world.device_id,
        "webhook_token": world.hook_id,
    }


def _still_works(world: Connections) -> dict[ConnectionKind, bool]:
    container = world.container
    return {
        "personal_token": container.auth.verify_personal_token(world.token) is not None,
        "companion_device": container.auth.verify_companion_token(world.device_token) is not None,
        "webhook_token": container.webhook_tokens.verify(world.hook_token) is not None,
    }


def _audit_rows(world: Connections) -> list[AuditEventRow]:
    with world.container.session_factory() as session:
        return list(
            session.scalars(select(AuditEventRow).where(AuditEventRow.event.like("%revoked%")))
        )


@pytest.mark.integration
def test_the_list_holds_all_three_kinds_and_no_secret() -> None:
    world = build_connections()
    listed = world.container.connections.list_connections(world.actor)

    assert {item.kind for item in listed.items} == set(KINDS)
    assert not listed.truncated
    by_kind = {item.kind: item for item in listed.items}
    assert by_kind["personal_token"].label == "Claude Code on the laptop"
    assert by_kind["personal_token"].capabilities == ("projects:read", "tasks:read")
    assert by_kind["personal_token"].expires_at is not None
    assert by_kind["companion_device"].label == "Samsung"
    assert by_kind["webhook_token"].capabilities == ("webhook:shopping:add",)
    assert {item.status for item in listed.items} == {"active"}
    assert {field.name for field in dataclasses.fields(Connection)} == CONNECTION_FIELDS
    rendered = repr(listed)
    assert not [secret for secret in world.secrets if secret in rendered]


@pytest.mark.integration
def test_the_list_needs_the_owner_scope_and_shows_only_the_owners_own() -> None:
    world = build_connections()
    other = build_connections(world.app, "someone_else")
    service = world.container.connections

    with pytest.raises(PermissionDeniedError):
        service.list_connections(Actor(world.owner_id, WITHOUT_OWNER_SCOPE))
    with pytest.raises(PermissionDeniedError):
        service.list_connections(Actor(world.owner_id, frozenset()))

    own = {item.id for item in service.list_connections(world.actor).items}
    assert own == {world.token_id, world.device_id, world.hook_id}
    assert own.isdisjoint({other.token_id, other.device_id, other.hook_id})


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_revoking_ends_the_credential_and_leaves_the_others(kind: ConnectionKind) -> None:
    world = build_connections()
    service = world.container.connections
    assert _still_works(world) == dict.fromkeys(KINDS, True)

    revocation = service.revoke(world.actor, kind, _ids(world)[kind], correlation_id="corr-1")

    assert revocation.connection.status == "revoked"
    assert revocation.connection.revoked_at is not None
    assert not revocation.was_already_revoked
    assert _still_works(world) == {name: name != kind for name in KINDS}
    [row] = _audit_rows(world)
    assert row.correlation_id == "corr-1"
    assert row.actor_id == world.owner_id
    assert row.target_id == _ids(world)[kind]


@pytest.mark.integration
def test_a_revoked_device_and_webhook_token_are_refused_at_their_entrances() -> None:
    world = build_connections()
    service = world.container.connections
    with TestClient(world.app) as client:
        assert (
            client.get("/companion/v1/device", headers=bearer(world.device_token)).status_code
            == 200
        )
        service.revoke(world.actor, "companion_device", world.device_id)
        service.revoke(world.actor, "webhook_token", world.hook_id)
        device = client.get("/companion/v1/device", headers=bearer(world.device_token))
        hook = client.post(
            SHOPPING_ITEMS,
            headers=call_headers(world.hook_token, fresh_key()),
            json={"name": "Mjölk"},
        )
    assert device.status_code == 401
    assert hook.status_code == 401


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_revoking_twice_changes_nothing_the_second_time(kind: ConnectionKind) -> None:
    world = build_connections()
    service = world.container.connections
    first = service.revoke(world.actor, kind, _ids(world)[kind])
    rows = len(_audit_rows(world))

    again = service.revoke(world.actor, kind, _ids(world)[kind])

    assert again.was_already_revoked
    assert again.connection.revoked_at == first.connection.revoked_at
    assert len(_audit_rows(world)) == rows


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_an_unknown_id_is_not_found(kind: ConnectionKind) -> None:
    world = build_connections()
    with pytest.raises(NotFoundError):
        world.container.connections.revoke(world.actor, kind, uuid4())
    with pytest.raises(NotFoundError):
        world.container.connections.get_connection(world.actor, kind, uuid4())
    assert _still_works(world) == dict.fromkeys(KINDS, True)
    assert _audit_rows(world) == []


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_an_id_of_another_kind_is_not_found_and_revokes_nothing(kind: ConnectionKind) -> None:
    world = build_connections()
    ids = _ids(world)
    for other_kind in KINDS:
        if other_kind == kind:
            continue
        with pytest.raises(NotFoundError):
            world.container.connections.revoke(world.actor, kind, ids[other_kind])
    assert _still_works(world) == dict.fromkeys(KINDS, True)
    assert _audit_rows(world) == []


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_another_owners_id_is_not_found_and_revokes_nothing(kind: ConnectionKind) -> None:
    world = build_connections()
    other = build_connections(world.app, "someone_else")
    with pytest.raises(NotFoundError):
        world.container.connections.revoke(other.actor, kind, _ids(world)[kind])
    assert _still_works(world) == dict.fromkeys(KINDS, True)
    assert _audit_rows(world) == []


@pytest.mark.integration
@pytest.mark.parametrize("kind", KINDS)
def test_revoking_needs_the_owner_scope(kind: ConnectionKind) -> None:
    world = build_connections()
    weak = Actor(world.owner_id, WITHOUT_OWNER_SCOPE)
    with pytest.raises(PermissionDeniedError) as refused:
        world.container.connections.revoke(weak, kind, _ids(world)[kind])
    assert CONNECTIONS_SCOPE in str(refused.value)
    assert _still_works(world) == dict.fromkeys(KINDS, True)
    assert _audit_rows(world) == []


@pytest.mark.integration
def test_an_expired_connection_is_listed_as_expired_and_active_ones_come_first() -> None:
    world = build_connections()
    container = world.container
    container.auth.create_personal_token(
        world.owner_id,
        "Old token",
        frozenset({"tasks:read"}),
        expires_at=utc_now() - timedelta(days=1),
    )
    container.connections.revoke(world.actor, "personal_token", world.token_id)

    items = container.connections.list_connections(world.actor).items

    assert [item.status for item in items][:2] == ["active", "active"]
    assert {item.status for item in items[2:]} == {"expired", "revoked"}
    assert len(items) <= MAX_CONNECTIONS
