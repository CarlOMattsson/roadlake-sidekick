"""The Contacts room on the device tool gateway (ADR-016): the thirteen contact tools.

The tools are the ones Claude calls; these tests check what the device edge adds: the capability of
each row (and the capability of the other side of a link), that a write needs more than its own
capability, that a refused call changes nothing and echoes nothing, and that a contact written from
the phone is the owner's own, found again by the same tools and by the MCP use cases.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS
from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_work import seed_work

BASE = "/companion/v1/tools/"
READ = "companion:contacts:read"
WRITE = "companion:contacts:write"
ERASE = "companion:contacts:erase"
WORK_READ = "companion:tasks:read"
FULL = {READ, WRITE, ERASE, WORK_READ}
SECRET = "Hemlig kontakt Zebulon"
CONTACT_TOOLS = (
    "list_contacts",
    "get_contact_context",
    "list_task_contacts",
    "create_contact",
    "update_contact",
    "archive_contact",
    "restore_contact",
    "add_contact_alias",
    "remove_contact_alias",
    "link_contact_to_project",
    "unlink_contact_from_project",
    "link_contact_to_task",
    "unlink_contact_from_task",
)


def headers(token: str, key: str | None = None) -> dict[str, str]:
    return {**bearer(token), **({"Idempotency-Key": key} if key else {})}


def key() -> str:
    return f"contact-key-{uuid4().hex[:12]}"


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], write: bool = True
) -> Any:
    return client.post(BASE + tool, headers=headers(token, key() if write else None), json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def create(client: TestClient, token: str, name: str = SECRET) -> dict[str, Any]:
    return structured(post(client, token, "create_contact", {"display_name": name}))["contact"]


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert body["code"] == "forbidden" and body.get("reason") == "capability_missing"
    assert SECRET not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def test_every_contact_tool_is_a_row_under_a_contacts_capability() -> None:
    assert set(CONTACT_TOOLS) <= set(DEVICE_TOOLS)
    for name in CONTACT_TOOLS:
        assert DEVICE_TOOLS[name].capability.startswith("companion:contacts:"), name
    # Taking something away (an alias, a link) is its own capability, apart from writing.
    erasing = {name for name in CONTACT_TOOLS if DEVICE_TOOLS[name].capability == ERASE}
    assert erasing == {
        "remove_contact_alias",
        "unlink_contact_from_project",
        "unlink_contact_from_task",
    }
    # A link names the capability that reads the record on its other side, in the row itself.
    for name in (
        "link_contact_to_project",
        "unlink_contact_from_project",
        "link_contact_to_task",
        "unlink_contact_from_task",
        "get_contact_context",
        "list_task_contacts",
    ):
        assert DEVICE_TOOLS[name].also == WORK_READ, name


@pytest.mark.integration
def test_a_phone_lists_creates_changes_archives_and_restores_a_contact(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        contact = create(client, token)
        assert contact["display_name"] == SECRET
        listed = structured(post(client, token, "list_contacts", {"q": "Zebulon"}, write=False))
        assert [item["id"] for item in listed["contacts"]] == [contact["id"]]
        changed = structured(
            post(
                client,
                token,
                "update_contact",
                {
                    "contact_id": contact["id"],
                    "expected_version": contact["version"],
                    "changes": {"organization": "Zebulon AB"},
                },
            )
        )["contact"]
        assert changed["organization"] == "Zebulon AB" and changed["version"] > contact["version"]
        archived = structured(
            post(
                client,
                token,
                "archive_contact",
                {"contact_id": contact["id"], "expected_version": changed["version"]},
            )
        )["contact"]
        assert archived["archived"] is True or archived.get("archived_at")
        hidden = structured(post(client, token, "list_contacts", {"q": "Zebulon"}, write=False))
        assert hidden["contacts"] == []
        restored = structured(
            post(
                client,
                token,
                "restore_contact",
                {"contact_id": contact["id"], "expected_version": archived["version"]},
            )
        )["contact"]
        assert restored["id"] == contact["id"]
        context = structured(
            post(client, token, "get_contact_context", {"contact_id": contact["id"]}, write=False)
        )
        assert context["contact"]["display_name"] == SECRET


@pytest.mark.integration
def test_a_phone_adds_and_removes_an_alias(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        contact = create(client, token)
        added = structured(
            post(
                client,
                token,
                "add_contact_alias",
                {
                    "contact_id": contact["id"],
                    "value": "Zeb",
                    "expected_version": contact["version"],
                },
            )
        )["contact"]
        (alias,) = added["aliases"]
        removed = structured(
            post(
                client,
                token,
                "remove_contact_alias",
                {
                    "contact_id": contact["id"],
                    "alias_id": alias["id"],
                    "expected_version": added["version"],
                },
            )
        )["contact"]
        assert removed["aliases"] == []


@pytest.mark.integration
def test_a_phone_links_and_unlinks_a_contact_to_a_project_and_a_task(app: FastAPI) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        contact = create(client, token)
        for tool, record in (
            ("link_contact_to_project", {"project_id": str(work.project.id)}),
            ("link_contact_to_task", {"task_id": str(work.task.id)}),
        ):
            linked = structured(post(client, token, tool, {"contact_id": contact["id"], **record}))
            assert linked["linked"] is True
        context = structured(
            post(client, token, "get_contact_context", {"contact_id": contact["id"]}, write=False)
        )
        assert [item["id"] for item in context["projects"]["items"]] == [str(work.project.id)]
        task_contacts = structured(
            post(client, token, "list_task_contacts", {"task_id": str(work.task.id)}, write=False)
        )
        assert [item["id"] for item in task_contacts["items"]] == [contact["id"]]
        for tool, record in (
            ("unlink_contact_from_project", {"project_id": str(work.project.id)}),
            ("unlink_contact_from_task", {"task_id": str(work.task.id)}),
        ):
            gone = structured(post(client, token, tool, {"contact_id": contact["id"], **record}))
            assert gone["linked"] is False
        after = structured(
            post(client, token, "list_task_contacts", {"task_id": str(work.task.id)}, write=False)
        )
        assert after["items"] == []


@pytest.mark.integration
def test_a_contact_written_from_the_phone_is_the_owners_and_nobody_elses(app: FastAPI) -> None:
    user_id = owner(app)
    other_id = owner(app, "other")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        other = paired_token(client, app, other_id, scopes=FULL)
        contact = create(client, token)
        seen = structured(post(client, other, "list_contacts", {}, write=False))
        assert seen["contacts"] == []
        missing = post(client, other, "get_contact_context", {"contact_id": contact["id"]}, False)
        assert missing.status_code == 404 and SECRET not in missing.text
        refused = post(
            client,
            other,
            "update_contact",
            {
                "contact_id": contact["id"],
                "expected_version": contact["version"],
                "changes": {"organization": "x"},
            },
        )
        assert refused.status_code == 404 and SECRET not in refused.text


@pytest.mark.integration
@pytest.mark.parametrize(
    ("tool", "held"),
    [
        ("list_contacts", {WRITE, ERASE, WORK_READ}),
        ("get_contact_context", {READ}),  # the projects and tasks need the work read capability
        ("get_contact_context", {WORK_READ}),
        ("list_task_contacts", {READ}),
        ("create_contact", {WRITE}),  # a write answers with the record: it needs read too
        ("create_contact", {READ}),
        ("update_contact", {READ}),
        ("archive_contact", {READ}),
        ("restore_contact", {READ}),
        ("add_contact_alias", {READ}),
        ("remove_contact_alias", {READ, WRITE}),  # taking away is its own capability
        ("remove_contact_alias", {ERASE}),
        ("link_contact_to_project", {WRITE, READ}),  # no capability to read the project
        ("link_contact_to_project", {READ, WORK_READ}),
        ("unlink_contact_from_project", {READ, WRITE, WORK_READ}),
        ("link_contact_to_task", {WRITE, READ}),
        ("link_contact_to_task", {READ, WORK_READ}),
        ("unlink_contact_from_task", {READ, WRITE, WORK_READ}),
        ("unlink_contact_from_task", {ERASE}),  # no capability to read the task
    ],
)
def test_a_call_without_every_capability_of_its_row_is_forbidden_before_anything_runs(
    app: FastAPI, tool: str, held: set[str]
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=held)
        body = {
            "contact_id": str(uuid4()),
            "project_id": str(uuid4()),
            "task_id": str(uuid4()),
            "alias_id": str(uuid4()),
            "expected_version": 1,
            "display_name": SECRET,
            "value": SECRET,
            "changes": {"organization": SECRET},
        }
        wanted = {
            "list_contacts": {},
            "get_contact_context": {"contact_id": body["contact_id"]},
            "list_task_contacts": {"task_id": body["task_id"]},
            "create_contact": {"display_name": SECRET},
            "update_contact": {k: body[k] for k in ("contact_id", "expected_version", "changes")},
            "archive_contact": {k: body[k] for k in ("contact_id", "expected_version")},
            "restore_contact": {k: body[k] for k in ("contact_id", "expected_version")},
            "add_contact_alias": {k: body[k] for k in ("contact_id", "expected_version", "value")},
            "remove_contact_alias": {
                k: body[k] for k in ("contact_id", "expected_version", "alias_id")
            },
            "link_contact_to_project": {k: body[k] for k in ("contact_id", "project_id")},
            "unlink_contact_from_project": {k: body[k] for k in ("contact_id", "project_id")},
            "link_contact_to_task": {k: body[k] for k in ("contact_id", "task_id")},
            "unlink_contact_from_task": {k: body[k] for k in ("contact_id", "task_id")},
        }[tool]
        forbidden(post(client, token, tool, wanted, write=DEVICE_TOOLS[tool].capability != READ))
        # Nothing was written by the refused call.
        full = paired_token(client, app, user_id, scopes=FULL)
        assert structured(post(client, full, "list_contacts", {}, write=False))["contacts"] == []


@pytest.mark.integration
def test_the_device_lists_the_contact_tools_it_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        listed = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(CONTACT_TOOLS) <= set(listed)
        read_only = paired_token(client, app, user_id, scopes={READ})
        tools = client.get("/companion/v1/device", headers=bearer(read_only)).json()["tools"]
        assert {"list_contacts"} <= set(tools) and not set(tools) & {"create_contact"}
        assert "get_contact_context" not in tools and "list_task_contacts" not in tools


@pytest.mark.integration
def test_a_refusal_never_echoes_what_the_phone_sent(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        for body in (
            {"display_name": SECRET, "unknown_field": SECRET},
            {"display_name": f"{SECRET}\u0000"},
            {"display_name": ""},
        ):
            response = post(client, token, "create_contact", body)
            assert response.status_code == 422, response.text
            assert response.json()["code"] == "validation_error"
            assert SECRET not in response.text
        in_body = post(
            client,
            token,
            "create_contact",
            {"display_name": SECRET, "idempotency_key": "body-key-0000001"},
        )
        assert in_body.status_code == 422 and SECRET not in in_body.text
        missing_key = client.post(
            BASE + "create_contact", headers=headers(token), json={"display_name": SECRET}
        )
        assert missing_key.status_code == 422 and SECRET not in missing_key.text


@pytest.mark.integration
def test_logs_name_the_operation_and_never_the_contact(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        with caplog.at_level(logging.DEBUG):
            create(client, token)
            post(client, token, "create_contact", {"display_name": f"{SECRET}\u0000"})
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert SECRET not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert "tool.create_contact" in operations
