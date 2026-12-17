"""The Control room on the phone: changes, activity, memory, AI use and the connections (ADR-016).

Each row is reached through `POST /companion/v1/tools/<name>` with its own capability and no other.
The connections rows are the admin ones: a lost phone is revoked from another phone with the ticket
the list hands that phone, a device never revokes itself, and no answer, error or log line carries
another connection's token, digest or label.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from sidekick.companion.device_tools import DEVICE_TOOLS, Offline
from sidekick.shared.persistence.models import AuditEventRow
from tests.support.companion import bearer, companion_app, create_task, owner, paired_token
from tests.support.connections import Connections, build_connections

TOOLS = "/companion/v1/tools/"
CONTROL_READ = {"companion:control:read"}
MEMORY_WRITE = {"companion:memory:write"}
MEMORY_ERASE = {"companion:memory:erase"}
ADMIN = {"companion:connections:admin"}
# A memory tool answers for the kinds of record the device's rooms open, so a holder needs one.
ROOM_READ = {"companion:tasks:read"}
ROOM_WRITE = {"companion:work:write"}
OTHER = {"companion:tasks:read", "companion:priorities:read", "companion:priorities:write"}
SECRET_LABEL = "Hemlig enhet om skilsmässan"


def call(client: TestClient, token: str, tool: str, body: dict[str, Any] | None = None) -> Any:
    return client.post(f"{TOOLS}{tool}", headers=bearer(token), json=body or {})


def problem(response: Any, status: int, code: str, reason: str | None = None) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code and body["api_version"] == "companion.v1"
    assert body.get("reason") == reason
    assert SECRET_LABEL not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def device_id_of(client: TestClient, token: str) -> UUID:
    status = client.get("/companion/v1/device", headers=bearer(token))
    assert status.status_code == 200, status.text
    return UUID(status.json()["device"]["id"])


# --- the rows, one capability each --------------------------------------------------------------


def _arguments(app: FastAPI, user_id: UUID, tool: str) -> dict[str, Any]:
    task = create_task(app, user_id)
    return {
        "show_work_changes": {"refs": [{"kind": "task", "id": str(task.id)}]},
        "exclude_from_memory": {"kind": "task", "id": str(task.id)},
        "set_memory_settings": {"expected_version": 0, "paused": True},
    }.get(tool, {})


ROWS = {
    "list_recent_changes": CONTROL_READ,
    "show_work_changes": CONTROL_READ | ROOM_READ,
    "list_assistant_activity": CONTROL_READ | ROOM_READ,
    "get_memory_status": CONTROL_READ | ROOM_READ,
    "get_ai_usage": CONTROL_READ,
    "exclude_from_memory": MEMORY_WRITE | ROOM_WRITE,
    "set_memory_settings": MEMORY_ERASE | CONTROL_READ | ROOM_READ | ROOM_WRITE,
    "list_connections": ADMIN,
}


def test_the_control_rows_are_the_reviewed_ones_and_never_wait_in_the_outbox() -> None:
    control = {
        name: tool
        for name, tool in DEVICE_TOOLS.items()
        if tool.capability.split(":")[1] in {"control", "memory", "connections"}
    }
    # `get_operation_status` is a Control read that needs the `Idempotency-Key` of the write it asks
    # about, so it has no row in `ROWS`; test_companion_operation_status.py answers for it.
    assert set(control) == set(ROWS) | {"revoke_connection", "get_operation_status"}
    assert control["get_operation_status"].capability == "companion:control:read"
    assert control["get_operation_status"].capability_class == "read"
    # A revocation, a memory change and a read of the connections are never put off for later.
    assert {tool.offline for tool in control.values()} == {Offline.NONE}
    assert control["revoke_connection"].capability == "companion:connections:admin"
    assert control["list_connections"].capability == "companion:connections:admin"
    assert control["set_memory_settings"].capability_class == "erase"
    assert control["exclude_from_memory"].capability_class == "write"


@pytest.mark.integration
@pytest.mark.parametrize("tool", sorted(ROWS))
def test_a_row_answers_with_its_capability_and_is_refused_without_it(
    app: FastAPI, tool: str
) -> None:
    user_id = owner(app)
    arguments = _arguments(app, user_id, tool)
    with TestClient(app) as client:
        holder = paired_token(client, app, user_id, scopes=ROWS[tool])
        if tool == "set_memory_settings":
            read = call(client, holder, "get_memory_status").json()["structured"]
            arguments["expected_version"] = read["settings"]["version"]
        answered = call(client, holder, tool, arguments)
        assert answered.status_code == 200, answered.text
        assert answered.json()["tool"] == tool and "structured" in answered.json()
        # Another room's capabilities open nothing here.
        other = paired_token(client, app, user_id, scopes=OTHER)
        problem(call(client, other, tool, arguments), 403, "forbidden", "capability_missing")
        assert call(client, "rsc_not-a-token", tool, arguments).status_code == 401


@pytest.mark.integration
def test_a_memory_change_needs_its_own_write_capability_not_only_the_read_one(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    task_id = str(create_task(app, user_id).id)
    with TestClient(app) as client:
        reader = paired_token(client, app, user_id, scopes=CONTROL_READ)
        problem(
            call(client, reader, "exclude_from_memory", {"kind": "task", "id": task_id}),
            403,
            "forbidden",
            "capability_missing",
        )
        problem(
            call(client, reader, "set_memory_settings", {"expected_version": 0, "paused": True}),
            403,
            "forbidden",
            "capability_missing",
        )
        # Changing the settings needs the read capability as well: it takes the version it read.
        eraser = paired_token(client, app, user_id, scopes=MEMORY_ERASE)
        problem(
            call(client, eraser, "set_memory_settings", {"expected_version": 0, "paused": True}),
            403,
            "forbidden",
            "capability_missing",
        )
        both = paired_token(
            client, app, user_id, scopes=MEMORY_ERASE | CONTROL_READ | ROOM_READ | ROOM_WRITE
        )
        status = call(client, both, "get_memory_status").json()["structured"]
        changed = call(
            client,
            both,
            "set_memory_settings",
            {"expected_version": status["settings"]["version"], "paused": True},
        )
        assert changed.status_code == 200, changed.text
        assert call(client, both, "get_memory_status").json()["structured"]["settings"]["paused"]


@pytest.mark.integration
def test_the_tool_list_of_a_device_names_the_control_rows_it_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        reader = paired_token(client, app, user_id, scopes=CONTROL_READ | ADMIN | ROOM_READ)
        listed = client.get("/companion/v1/device", headers=bearer(reader)).json()["tools"]
        # The capability that reads Tasks opens the reads of the Work rooms as well: they are not
        # Control rows, so they are named apart from the seven that are.
        task_reads = {
            tool.name
            for tool in DEVICE_TOOLS.values()
            if tool.capability == "companion:tasks:read" and tool.also is None
        }
        assert set(listed) - task_reads == {
            "list_recent_changes",
            "show_work_changes",
            "list_assistant_activity",
            "get_memory_status",
            "get_ai_usage",
            "list_connections",
            "revoke_connection",
        }
        assert task_reads <= set(listed)


@pytest.mark.integration
def test_control_read_alone_opens_no_row_that_names_a_task_or_a_kind_of_record(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    task_id = str(create_task(app, user_id, title=SECRET_LABEL).id)
    with TestClient(app) as client:
        reader = paired_token(client, app, user_id, scopes=CONTROL_READ)
        for tool, arguments in (
            ("show_work_changes", {"refs": [{"kind": "task", "id": task_id}]}),
            ("list_assistant_activity", {}),
            ("get_memory_status", {}),
        ):
            problem(call(client, reader, tool, arguments), 403, "forbidden", "capability_missing")
        # What it may call is what it is listed to call: no row that could only be refused.
        listed = client.get("/companion/v1/device", headers=bearer(reader)).json()["tools"]
        assert set(listed) == {"list_recent_changes", "get_ai_usage"}


# --- the connections ----------------------------------------------------------------------------


class World:
    """One owner whose three credentials exist, two phones (one lost) and the app they share."""

    def __init__(self, app: FastAPI, client: TestClient) -> None:
        self.app = app
        self.client = client
        self.connections: Connections = build_connections(app)
        self.owner_id = self.connections.owner_id
        self.holder = paired_token(client, app, self.owner_id, scopes=ADMIN)
        self.holder_id = device_id_of(client, self.holder)
        self.lost = paired_token(client, app, self.owner_id, scopes=CONTROL_READ)
        self.lost_id = device_id_of(client, self.lost)

    def listed(self, token: str | None = None) -> tuple[dict[str, Any], dict[str, str]]:
        response = call(self.client, token or self.holder, "list_connections")
        assert response.status_code == 200, response.text
        body = response.json()
        return body["structured"], body.get("tickets", {})

    def revoke(
        self, kind: str, connection_id: UUID, ticket: str | None, token: str | None = None
    ) -> Any:
        body: dict[str, Any] = {"kind": kind, "connection_id": str(connection_id)}
        if ticket is not None:
            body["decision_ticket"] = ticket
        return call(self.client, token or self.holder, "revoke_connection", body)

    def lost_token_with_admin(self) -> str:
        return paired_token(self.client, self.app, self.owner_id, scopes=ADMIN)

    def lost_works(self) -> bool:
        return self.client.get("/companion/v1/device", headers=bearer(self.lost)).status_code == 200


@pytest.fixture
def world(app: FastAPI) -> Any:
    with TestClient(app) as client:
        yield World(app, client)


@pytest.mark.integration
def test_a_lost_phone_is_revoked_from_another_phone_and_stops_at_once(world: World) -> None:
    listed, tickets = world.listed()
    kinds = {item["id"]: item["kind"] for item in listed["items"]}
    assert str(world.lost_id) in kinds and str(world.holder_id) in kinds
    assert {item["kind"] for item in listed["items"]} == {
        "personal_token",
        "companion_device",
        "webhook_token",
    }
    assert world.lost_works()

    response = world.revoke(
        "companion_device", world.lost_id, tickets[f"revoke_connection:{world.lost_id}"]
    )

    assert response.status_code == 200, response.text
    assert response.json()["structured"]["status"] == "revoked"
    assert response.json()["structured"]["connection"]["status"] == "revoked"
    assert not world.lost_works()
    # The phone that revoked it carries on.
    assert call(world.client, world.holder, "list_connections").status_code == 200
    # The ticket was spent: it holds for no second revocation.
    again = world.revoke(
        "companion_device", world.lost_id, tickets[f"revoke_connection:{world.lost_id}"]
    )
    problem(again, 403, "forbidden")
    fresh_listed, fresh = world.listed()
    revoked_once_more = world.revoke(
        "companion_device", world.lost_id, fresh.get(f"revoke_connection:{world.lost_id}")
    )
    # A revoked connection gets no new ticket, so a second revocation is refused, not repeated.
    assert f"revoke_connection:{world.lost_id}" not in fresh
    problem(revoked_once_more, 403, "forbidden")
    assert {item["id"]: item["status"] for item in fresh_listed["items"]}[str(world.lost_id)] == (
        "revoked"
    )


@pytest.mark.integration
def test_the_list_marks_only_the_phone_that_asks_as_current(world: World) -> None:
    listed, _ = world.listed()
    assert {item["id"] for item in listed["items"] if item["current"]} == {str(world.holder_id)}

    # Another phone of the same owner asking sees itself marked, not the first one.
    other, _ = world.listed(world.lost_token_with_admin())
    marked = {item["id"] for item in other["items"] if item["current"]}
    assert marked and str(world.holder_id) not in marked


@pytest.mark.integration
def test_a_personal_token_and_a_webhook_token_are_revoked_the_same_way(world: World) -> None:
    _, tickets = world.listed()
    token = world.connections
    for kind, connection_id, secret in (
        ("personal_token", token.token_id, token.token),
        ("webhook_token", token.hook_id, token.hook_token),
    ):
        response = world.revoke(kind, connection_id, tickets[f"revoke_connection:{connection_id}"])
        assert response.status_code == 200, response.text
        assert response.json()["structured"]["status"] == "revoked"
        assert secret not in response.text


@pytest.mark.integration
def test_a_device_does_not_revoke_itself_and_the_answer_says_so(world: World) -> None:
    _, tickets = world.listed()
    ticket = tickets[f"revoke_connection:{world.holder_id}"]

    response = world.revoke("companion_device", world.holder_id, ticket)

    problem(response, 409, "conflict", "own_device")
    # Still paired and still able to revoke another connection with a fresh ticket.
    _, fresh = world.listed()
    assert (
        world.revoke(
            "companion_device", world.lost_id, fresh[f"revoke_connection:{world.lost_id}"]
        ).status_code
        == 200
    )
    # The refused ticket was given back: the same call is refused for the same reason, not as spent.
    problem(
        world.revoke("companion_device", world.holder_id, ticket), 409, "conflict", "own_device"
    )


@pytest.mark.integration
def test_a_revocation_without_the_right_ticket_changes_nothing(world: World) -> None:
    _, tickets = world.listed()
    own_ticket = tickets[f"revoke_connection:{world.holder_id}"]
    lost_ticket = tickets[f"revoke_connection:{world.lost_id}"]

    for ticket in (None, "v1.0.nonce.mac", own_ticket, "x" * 400):
        problem(world.revoke("companion_device", world.lost_id, ticket), 403, "forbidden")
    # A ticket handed to another phone is no ticket here (bound to the phone it was issued to).
    other_admin = paired_token(world.client, world.app, world.owner_id, scopes=ADMIN)
    problem(
        world.revoke("companion_device", world.lost_id, lost_ticket, token=other_admin),
        403,
        "forbidden",
    )
    # A ticket for one kind does not revoke a connection of another kind.
    problem(world.revoke("personal_token", world.lost_id, lost_ticket), 403, "forbidden")
    assert world.lost_works()


@pytest.mark.integration
def test_a_device_without_the_admin_capability_neither_lists_nor_revokes(world: World) -> None:
    problem(
        call(world.client, world.lost, "list_connections"), 403, "forbidden", "capability_missing"
    )
    problem(
        call(
            world.client,
            world.lost,
            "revoke_connection",
            {"kind": "companion_device", "connection_id": str(world.holder_id)},
        ),
        403,
        "forbidden",
        "capability_missing",
    )


@pytest.mark.integration
def test_another_owners_connection_is_not_found_and_stays_active(world: World) -> None:
    stranger = build_connections(world.app, username="stranger")
    stranger_admin = paired_token(world.client, world.app, stranger.owner_id, scopes=ADMIN)
    own, tickets = world.listed(stranger_admin)
    assert str(world.holder_id) not in {item["id"] for item in own["items"]}
    own_device = next(i for i in own["items"] if i["kind"] == "companion_device")

    # The stranger has a ticket for a connection of its own and names another owner's.
    response = world.revoke(
        "companion_device",
        world.lost_id,
        tickets[f"revoke_connection:{own_device['id']}"],
        token=stranger_admin,
    )

    assert response.status_code in (403, 404), response.text
    assert world.lost_works()
    assert str(world.lost_id) not in response.text


@pytest.mark.integration
def test_nothing_secret_of_any_connection_is_in_an_answer(world: World) -> None:
    secrets = [*world.connections.secrets, world.holder, world.lost]
    listed = call(world.client, world.holder, "list_connections")
    assert listed.status_code == 200
    for secret in secrets:
        assert secret not in listed.text
    refused = world.revoke("companion_device", world.lost_id, None)
    unknown = world.revoke("companion_device", uuid4(), None)
    for response in (refused, unknown):
        for secret in secrets:
            assert secret not in response.text
    keys = {key for item in listed.json()["structured"]["items"] for key in item}
    assert keys <= {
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
    _, tickets = world.listed()
    ticket = tickets[f"revoke_connection:{world.lost_id}"]
    # The ticket is in the answer's `tickets` only, never in the structured content.
    assert ticket not in str(world.listed()[0])


@pytest.mark.integration
def test_the_revocation_is_logged_with_the_device_as_actor_and_its_correlation_id(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    _, tickets = world.listed()
    correlation = str(uuid4())
    with caplog.at_level(logging.DEBUG):
        response = world.client.post(
            f"{TOOLS}revoke_connection",
            headers={**bearer(world.holder), "X-Correlation-ID": correlation},
            json={
                "kind": "companion_device",
                "connection_id": str(world.lost_id),
                "decision_ticket": tickets[f"revoke_connection:{world.lost_id}"],
            },
        )
    assert response.status_code == 200, response.text

    revoked = [r for r in caplog.records if r.getMessage() == "mcp_connection_revoked"]
    assert len(revoked) == 1
    record = vars(revoked[0])
    assert record["connection_actor"] == f"companion:{world.holder_id}"
    assert record["connection_kind"] == "companion_device"
    assert record["connection_id"] == str(world.lost_id)
    assert record["correlation_id"] == correlation
    logged = " ".join(str(vars(item)) for item in caplog.records)
    for secret in [*world.connections.secrets, world.holder, world.lost]:
        assert secret not in logged
    assert tickets[f"revoke_connection:{world.lost_id}"] not in logged
    # The same correlation id is on the audit row of the revocation.
    with world.app.state.container.session_factory() as session:
        rows = session.scalars(
            select(AuditEventRow).where(AuditEventRow.correlation_id == correlation)
        ).all()
    assert [(row.event, row.target_id, row.source) for row in rows] == [
        ("companion.device_revoked", world.lost_id, "you")
    ]


@pytest.mark.integration
def test_another_owners_record_is_neither_shown_nor_excluded_from_memory(app: FastAPI) -> None:
    owner_a = owner(app, "owner_a")
    owner_b = owner(app, "owner_b")
    task = create_task(app, owner_a, title=SECRET_LABEL)
    with TestClient(app) as client:
        reader = paired_token(
            client, app, owner_b, scopes=CONTROL_READ | MEMORY_WRITE | ROOM_READ | ROOM_WRITE
        )
        refs = {"refs": [{"kind": "task", "id": str(task.id)}]}
        shown = call(client, reader, "show_work_changes", refs)
        assert shown.status_code == 200, shown.text
        assert SECRET_LABEL not in shown.text
        excluded = call(client, reader, "exclude_from_memory", {"kind": "task", "id": str(task.id)})
        problem(excluded, 404, "not_found")
        assert SECRET_LABEL not in call(client, reader, "list_recent_changes").text


@pytest.mark.integration
def test_a_key_sent_for_a_tool_without_one_is_ignored_not_refused(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=ADMIN | CONTROL_READ)
        response = client.post(
            f"{TOOLS}list_connections",
            headers={**bearer(token), "Idempotency-Key": "a-key-nobody-needs"},
            json={},
        )
        assert response.status_code == 200, response.text
        # A key in the body stays refused, for every tool.
        in_body = call(client, token, "list_connections", {"idempotency_key": "body-key-0000001"})
        problem(in_body, 422, "validation_error")
