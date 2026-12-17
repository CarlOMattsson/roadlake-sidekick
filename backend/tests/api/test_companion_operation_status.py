"""`get_operation_status` on a paired phone (ADR-016): did a write that got no answer get recorded?

The phone asks with the idempotency key of its own write, sent as the `Idempotency-Key` header as
for a write. The row is the Control read capability and opens no record by itself: the call holds
the read scope of the write's room only when the device holds that room's capability, so a phone
without the Journal capability is refused a journal write's status. The answer is bound to the
owner of the credential: another owner's key is `unknown`, exactly as a key never used, and what it
says is a kind, an id and a version, never the written text.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, owner, paired_token

BASE = "/companion/v1/tools/"
STATUS = "get_operation_status"
CONTROL = "companion:control:read"
JOURNAL_READ = "companion:journal:read"
JOURNAL_WRITE = "companion:journal:write"
COMMUNICATIONS_READ = "companion:communications:read"
JOURNAL = {JOURNAL_READ, JOURNAL_WRITE}
SECRET = "Hemlig dagbokstext Zebulon"
DAY = "2026-07-21"
WRITE_ENTRY = "write_journal_entry"
DECIDE = "decide_communication_draft"


@pytest.fixture
def app() -> FastAPI:
    return companion_app(f"{DEFAULT_ENABLED_ROOMS},communications")


def write_entry(client: TestClient, token: str, key: str) -> dict[str, Any]:
    response = client.post(
        BASE + WRITE_ENTRY,
        headers={**bearer(token), "Idempotency-Key": key},
        json={"journal_date": DAY, "title": "En dag", "source_text": SECRET},
    )
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"]["entry"])


def ask(client: TestClient, token: str, key: str | None, operation: str = WRITE_ENTRY) -> Any:
    headers = {**bearer(token), **({"Idempotency-Key": key} if key is not None else {})}
    return client.post(BASE + STATUS, headers=headers, json={"operation": operation})


def answer(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    assert SECRET not in response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    assert SECRET not in response.text


def new_key() -> str:
    return f"status-key-{uuid4().hex[:12]}"


def test_the_status_row_is_a_control_read_with_no_queue_and_no_second_capability() -> None:
    row = DEVICE_TOOLS[STATUS]
    assert STATUS not in NOT_ON_DEVICES
    assert (row.capability, row.also, row.capability_class) == (CONTROL, None, "read")
    assert row.offline is Offline.NONE


@pytest.mark.integration
def test_a_phone_gets_the_status_of_its_own_write_and_nothing_of_its_text(app: FastAPI) -> None:
    user_id = owner(app)
    key = new_key()
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={CONTROL, *JOURNAL})
        entry = write_entry(client, token, key)
        recorded = answer(ask(client, token, key))
        assert recorded["status"] == "recorded"
        assert recorded["result_ref"] == {
            "kind": "journal_entry",
            "id": entry["id"],
            "version": entry["version"],
        }
        # A key never used, and a write that was not made, is unknown.
        assert answer(ask(client, token, new_key())) == {"status": "unknown", "result_ref": None}


@pytest.mark.integration
def test_another_owners_key_is_unknown_to_a_phone(app: FastAPI) -> None:
    mine, theirs = owner(app), owner(app, "theirs")
    key = new_key()
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes={CONTROL, *JOURNAL})
        theirs_token = paired_token(client, app, theirs, scopes={CONTROL, *JOURNAL})
        entry = write_entry(client, mine_token, key)
        assert answer(ask(client, mine_token, key))["status"] == "recorded"
        stranger = ask(client, theirs_token, key)
        assert answer(stranger) == {"status": "unknown", "result_ref": None}
        assert entry["id"] not in stranger.text


@pytest.mark.integration
def test_a_phone_is_refused_the_status_of_a_room_it_holds_no_capability_for(app: FastAPI) -> None:
    user_id = owner(app)
    key = new_key()
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={CONTROL, *JOURNAL})
        write_entry(client, token, key)
        # The Journal capability opens a journal write's status and not a reply decision's.
        forbidden(ask(client, token, key, DECIDE))
        # The Communications capability alone opens the tool, but not the journal's status.
        comms = paired_token(client, app, user_id, scopes={CONTROL, COMMUNICATIONS_READ})
        forbidden(ask(client, comms, key, WRITE_ENTRY))
        assert answer(ask(client, comms, key, DECIDE))["status"] == "unknown"


@pytest.mark.integration
def test_the_status_needs_the_control_capability_and_a_room_to_look_in(app: FastAPI) -> None:
    user_id = owner(app)
    key = new_key()
    with TestClient(app) as client:
        for scopes, listed in (
            ({CONTROL, JOURNAL_READ}, True),
            ({CONTROL, COMMUNICATIONS_READ}, True),
            ({CONTROL}, False),
            ({JOURNAL_READ}, False),
        ):
            token = paired_token(client, app, user_id, scopes=scopes)
            tools = client.get("/companion/v1/device", headers=bearer(token)).json()["tools"]
            assert (STATUS in tools) is listed, scopes
            if not listed:
                forbidden(ask(client, token, key))


@pytest.mark.integration
def test_a_phone_cannot_ask_after_an_operation_outside_the_list_or_without_a_key(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={CONTROL, *JOURNAL})
        for operation in ("get_journal_day", "create_journal_source", "", "anything"):
            assert ask(client, token, new_key(), operation).status_code == 422, operation
        assert ask(client, token, None).status_code == 422
        # The key is the header and never a body field, as for every device tool.
        body = client.post(
            BASE + STATUS,
            headers=bearer(token),
            json={"operation": WRITE_ENTRY, "idempotency_key": new_key()},
        )
        assert body.status_code == 422


@pytest.mark.integration
def test_no_log_line_carries_the_text_of_the_write_it_asks_about(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    key = new_key()
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={CONTROL, *JOURNAL})
        with caplog.at_level(logging.DEBUG):
            write_entry(client, token, key)
            ask(client, token, key)
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert logged
    assert SECRET not in logged
