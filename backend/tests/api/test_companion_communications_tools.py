"""Communications on a paired phone, through the device tool gateway (ADR-016).

The four rows run as the MCP tools of the same names, so these tests check what is new at the edge:
which capability opens each row, that a write needs the read capability too, that the room is
opt-in, that a link names a person, task or project only with that room's capability, that a draft
is saved but never approved, and that sending a reply is not a route at all.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NEVER_ON_DEVICES, NOT_ON_DEVICES, Offline
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, create_task, owner, paired_token

TOOLS = "/companion/v1/tools/"
ROWS = {
    "get_communications",
    "get_communication_item",
    "save_communication_items",
    "save_communication_draft",
}
READ = {"companion:communications:read"}
WRITE = READ | {"companion:communications:write"}
TITLE = "Hemlig-ärende hyresvärdens mail"
NOTE = "Hemlig-anteckning om hyreshöjningen"
BODY = "Hemlig-svarstext om hyran"
TASK_TITLE = "Hemlig-uppgift betala hyran"


def call(
    client: TestClient,
    token: str,
    tool: str,
    body: dict[str, Any] | None = None,
    *,
    key: bool = False,
) -> Any:
    headers = bearer(token)
    if key:
        headers["Idempotency-Key"] = f"comm-{uuid4().hex[:16]}"
    return client.post(f"{TOOLS}{tool}", headers=headers, json=body or {})


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1"
    return dict(body["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    for secret in (TITLE, NOTE, BODY, TASK_TITLE):
        assert secret not in response.text


def save_matter(client: TestClient, token: str, **changes: Any) -> dict[str, Any]:
    body = {"items": [{"changes": {"title": TITLE, "note": NOTE, **changes}}]}
    saved = structured(call(client, token, "save_communication_items", body, key=True))
    return dict(saved["items"][0]["item"])


def save_draft(client: TestClient, token: str, matter: dict[str, Any], **fields: Any) -> Any:
    body = {"item_id": matter["id"], "body": BODY, "state": "ready_for_review", **fields}
    return call(client, token, "save_communication_draft", body, key=True)


@pytest.fixture
def app() -> FastAPI:
    return companion_app(f"{DEFAULT_ENABLED_ROOMS},communications")


def test_the_four_rows_are_the_reviewed_ones_and_sending_is_never_a_row() -> None:
    comms = {name for name in DEVICE_TOOLS if "communication" in name}
    # Deciding on a draft is a fifth row with a capability of its own (see ..._decide.py).
    assert comms == ROWS | {"decide_communication_draft"}
    assert {DEVICE_TOOLS[name].capability_class for name in ROWS} == {"read", "write"}
    assert DEVICE_TOOLS["save_communication_draft"].also == "companion:communications:read"
    assert DEVICE_TOOLS["save_communication_items"].also == "companion:communications:read"
    # A matter and a draft are saved while connected: each answers with a version.
    assert {DEVICE_TOOLS[name].offline for name in ROWS} == {Offline.NONE}
    for name in ("begin_communication_delivery", "record_communication_delivery"):
        assert name not in DEVICE_TOOLS and name in NOT_ON_DEVICES
    assert "communications:deliver" in NEVER_ON_DEVICES


@pytest.mark.integration
def test_a_phone_saves_a_matter_and_a_draft_and_reads_them_back(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE)
        matter = save_matter(client, token)
        assert matter["title"] == TITLE and matter["state"] == "open"

        saved = structured(save_draft(client, token, matter))
        assert saved["draft"]["state"] == "ready_for_review"

        queue = structured(call(client, token, "get_communications"))
        assert [row["id"] for row in queue["items"]] == [matter["id"]]
        detail = call(client, token, "get_communication_item", {"item_id": matter["id"]})
        read = structured(detail)
        assert read["item"]["title"] == TITLE
        assert [draft["body"] for draft in read["drafts"]] == [BODY]
        assert read["drafts"][0]["state"] == "ready_for_review"
        # Nothing here hands the phone a way to approve the draft: it holds no decision, so the
        # read carries no ticket for one.
        assert "tickets" not in detail.json()


@pytest.mark.integration
def test_a_draft_cannot_be_saved_as_approved_or_sent(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE)
        matter = save_matter(client, token)
        for state in ("approved", "sent", "delivered"):
            response = save_draft(client, token, matter, state=state)
            assert response.status_code == 422, response.text
            assert BODY not in response.text
        read = structured(call(client, token, "get_communication_item", {"item_id": matter["id"]}))
        assert read["drafts"] == []


@pytest.mark.integration
def test_each_row_needs_its_capability_and_a_write_needs_the_read_capability_too(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=WRITE)
        matter = save_matter(client, full)
        by_id = {"item_id": matter["id"]}
        save = {
            "items": [
                {
                    "item_id": matter["id"],
                    "expected_version": matter["version"],
                    "changes": {"title": "x"},
                }
            ]
        }
        draft = {**by_id, "body": BODY}

        reader = paired_token(client, app, user_id, scopes=READ)
        assert structured(call(client, reader, "get_communications"))["items"]
        assert structured(call(client, reader, "get_communication_item", by_id))["item"]
        forbidden(call(client, reader, "save_communication_items", save, key=True))
        forbidden(call(client, reader, "save_communication_draft", draft, key=True))

        # A write capability alone opens no row: the read capability comes with it.
        alone = paired_token(client, app, user_id, scopes={"companion:communications:write"})
        for tool, body in (
            ("get_communications", {}),
            ("get_communication_item", by_id),
            ("save_communication_items", save),
            ("save_communication_draft", draft),
        ):
            forbidden(call(client, alone, tool, body, key=True))

        # Another room's capabilities open none of them, search and memory included.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={
                "companion:search:read",
                "companion:tasks:read",
                "companion:contacts:read",
                "companion:contacts:write",
                "companion:work:write",
                "companion:journal:read",
                "companion:priorities:read",
                "companion:priorities:write",
            },
        )
        for tool, body in (
            ("get_communications", {}),
            ("get_communication_item", by_id),
            ("save_communication_items", save),
            ("save_communication_draft", draft),
        ):
            forbidden(call(client, other, tool, body, key=True))
        assert call(client, "rsc_not-a-token", "get_communications").status_code == 401

        # Nothing a refused call tried was done.
        again = structured(call(client, full, "get_communication_item", by_id))
        assert again["item"]["title"] == TITLE and again["item"]["version"] == matter["version"]
        assert again["drafts"] == []


@pytest.mark.integration
def test_the_room_is_opt_in_and_a_device_of_an_instance_without_it_gets_no_route() -> None:
    app = companion_app()
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE)
        listed = client.get("/companion/v1/device", headers=bearer(token)).json()["tools"]
        assert listed == []
        for tool in ROWS:
            response = call(client, token, tool, {}, key=True)
            # A read of a room that is off is not found; a write is refused before the lookup,
            # because the room's scopes are taken off the call. Neither does anything.
            read = DEVICE_TOOLS[tool].capability_class == "read"
            assert response.status_code == (404 if read else 403), response.text


@pytest.mark.integration
def test_a_link_names_a_task_only_with_the_capability_that_reads_tasks(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, TASK_TITLE)
    with TestClient(app) as client:
        comms = paired_token(client, app, user_id, scopes=WRITE)
        matter = save_matter(client, comms, task_id=str(task.id))
        by_id = {"item_id": matter["id"]}

        # The matter shows that it has a task, and the id it was given, and nothing else of it.
        for response in (
            call(client, comms, "get_communication_item", by_id),
            call(client, comms, "get_communications"),
        ):
            assert TASK_TITLE not in response.text, response.text
        shown = structured(call(client, comms, "get_communication_item", by_id))["item"]
        assert shown["task_id"] == str(task.id) and shown["task_title"] is None

        with_tasks = paired_token(client, app, user_id, scopes=WRITE | {"companion:tasks:read"})
        for response in (
            call(client, with_tasks, "get_communication_item", by_id),
            call(client, with_tasks, "get_communications"),
        ):
            assert TASK_TITLE in response.text, response.text
        shown = structured(call(client, with_tasks, "get_communication_item", by_id))["item"]
        assert shown["task_title"] == TASK_TITLE


@pytest.mark.integration
def test_a_phone_never_reaches_another_owners_matters(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes=WRITE)
        theirs_token = paired_token(client, app, theirs, scopes=WRITE)
        matter = save_matter(client, mine_token)
        assert structured(call(client, theirs_token, "get_communications"))["items"] == []
        by_id = {"item_id": matter["id"]}
        responses = [
            call(client, theirs_token, "get_communication_item", by_id),
            call(
                client,
                theirs_token,
                "save_communication_items",
                {
                    "items": [
                        {
                            "item_id": matter["id"],
                            "expected_version": matter["version"],
                            "changes": {"title": "mine now"},
                        }
                    ]
                },
                key=True,
            ),
            save_draft(client, theirs_token, matter),
        ]
        for response in responses:
            assert response.status_code in (403, 404, 422), response.text
            for secret in (TITLE, NOTE, BODY):
                assert secret not in response.text
        again = structured(call(client, mine_token, "get_communication_item", by_id))
        assert again["item"]["title"] == TITLE and again["drafts"] == []


@pytest.mark.integration
def test_sending_a_reply_is_not_a_route_at_all_and_deciding_needs_its_own_capability(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE)
        matter = save_matter(client, token)
        for tool in (
            "begin_communication_delivery",
            "record_communication_delivery",
            "poll_communications",
        ):
            response = call(client, token, tool, {"item_id": matter["id"]}, key=True)
            assert response.status_code == 404, response.text
        # Reading and writing drafts does not open the owner's decision.
        decision = call(client, token, "decide_communication_draft", {}, key=True)
        forbidden(decision)


@pytest.mark.integration
def test_the_gateway_lists_the_communications_tools_a_device_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=WRITE)
        tools = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(tools) == ROWS
        read = paired_token(client, app, user_id, scopes=READ)
        assert set(client.get("/companion/v1/device", headers=bearer(read)).json()["tools"]) == {
            "get_communications",
            "get_communication_item",
        }
        write_only = paired_token(client, app, user_id, scopes={"companion:communications:write"})
        assert client.get("/companion/v1/device", headers=bearer(write_only)).json()["tools"] == []


@pytest.mark.integration
def test_no_log_line_carries_the_text_of_a_matter_or_a_draft(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE)
        with caplog.at_level(logging.DEBUG):
            matter = save_matter(client, token)
            save_draft(client, token, matter)
            call(client, token, "get_communication_item", {"item_id": matter["id"]})
            call(client, token, "get_communications")
    logged = " ".join(str(vars(item)) for item in caplog.records)
    assert logged
    for secret in (TITLE, NOTE, BODY):
        assert secret not in logged
