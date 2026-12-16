"""The ready conversations of Start on a paired phone, through the device tool gateway (ADR-016).

`list`, `save`, `skip` and `start_ready_conversation` run as the MCP tools of the same names, so
these tests check what is new at the edge: which capability opens each row, that a write needs the
read capability too, that the owner's records stay the owner's, and that the parts a start reads
from other rooms are read only when the device holds those rooms' capabilities.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS
from tests.support.companion import bearer, companion_app, owner, paired_token

LIST = "/companion/v1/tools/list_ready_conversations"
SAVE = "/companion/v1/tools/save_ready_conversation"
SKIP = "/companion/v1/tools/skip_ready_conversation"
START = "/companion/v1/tools/start_ready_conversation"
ROWS = {
    "list_ready_conversations",
    "save_ready_conversation",
    "skip_ready_conversation",
    "start_ready_conversation",
}
READ = {"companion:ready:read"}
FULL = {"companion:ready:read", "companion:ready:write"}
TITLE = "Kvällsgenomgång hemlig-titel"
INSTRUCTION = "Gå igenom min dag hemlig-instruktion"
# Ready from midnight, so a start works at any time of day.
CADENCE = {"frequency": "daily", "local_time": "00:00"}


def headers(token: str, *, key: bool = True) -> dict[str, str]:
    return {**bearer(token), **({"Idempotency-Key": f"ready-{uuid4().hex[:16]}"} if key else {})}


def post(
    client: TestClient, token: str, path: str, body: dict[str, Any], *, key: bool = True
) -> Any:
    return client.post(path, headers=headers(token, key=key), json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1"
    return dict(body["structured"])


def save(client: TestClient, token: str, **changes: Any) -> dict[str, Any]:
    fields = {
        "title": TITLE,
        "instruction": INSTRUCTION,
        "cadence": CADENCE,
        "ingredients": ["shopping_open"],
        **changes,
    }
    return structured(post(client, token, SAVE, {"changes": fields}))["conversation"]


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert body["code"] == "forbidden" and body.get("reason") == "capability_missing"
    assert TITLE not in response.text and INSTRUCTION not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


@pytest.mark.integration
def test_the_four_rows_are_listed_with_the_ready_capabilities() -> None:
    assert set(DEVICE_TOOLS) >= ROWS
    for name in ROWS:
        tool = DEVICE_TOOLS[name]
        capability, also = (
            ("companion:ready:read", None)
            if name == "list_ready_conversations"
            else ("companion:ready:write", "companion:ready:read")
        )
        assert (tool.capability, tool.also) == (capability, also)


@pytest.mark.integration
def test_a_phone_saves_lists_skips_and_starts_a_ready_conversation(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        saved = save(client, token)
        assert saved["title"] == TITLE and saved["state"] == "active"

        listed = structured(post(client, token, LIST, {}, key=False))["items"]
        assert [item["id"] for item in listed] == [saved["id"]]
        assert listed[0]["ready"] is True

        skipped = structured(post(client, token, SKIP, {"conversation_id": saved["id"]}))
        assert skipped["conversation"]["day_state"] == "skipped"
        undone = structured(
            post(client, token, SKIP, {"conversation_id": saved["id"], "undo": True})
        )
        assert undone["conversation"]["day_state"] != "skipped"

        started = structured(post(client, token, START, {"conversation_id": saved["id"]}))
        assert started["conversation"]["day_state"] == "started"
        assert started["instruction_notice"]
        assert started["conversation"]["instruction"] == INSTRUCTION

        # The phone can also pause and archive: the tool's own `paused` and `archived` fields.
        archived = structured(
            post(
                client,
                token,
                SAVE,
                {
                    "conversation_id": saved["id"],
                    "expected_version": started["conversation"]["version"],
                    "changes": {"archived": True},
                },
            )
        )["conversation"]
        assert archived["state"] == "archived"


@pytest.mark.integration
def test_each_row_needs_its_capability_and_a_write_needs_the_read_capability_too(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        saved = save(client, full)
        conversation = {"conversation_id": saved["id"]}

        read_only = paired_token(client, app, user_id, scopes=READ)
        assert structured(post(client, read_only, LIST, {}, key=False))["items"]
        for path, body in (
            (SAVE, {"changes": {"title": "x"}}),
            (SKIP, conversation),
            (START, conversation),
        ):
            forbidden(post(client, read_only, path, body))

        write_only = paired_token(client, app, user_id, scopes={"companion:ready:write"})
        for path, body in (
            (LIST, {}),
            (SAVE, {"changes": {"title": "x"}}),
            (SKIP, conversation),
            (START, conversation),
        ):
            forbidden(post(client, write_only, path, body))

        # A capability of another room opens none of them.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={"companion:start:read", "companion:tasks:read", "companion:priorities:read"},
        )
        for path, body in (
            (LIST, {}),
            (SAVE, {"changes": {"title": "x"}}),
            (SKIP, conversation),
            (START, conversation),
        ):
            forbidden(post(client, other, path, body))

        # Nothing a refused call tried was done.
        again = structured(post(client, full, LIST, {}, key=False))["items"]
        assert [item["title"] for item in again] == [TITLE]
        assert again[0]["day_state"] is None


@pytest.mark.integration
def test_a_phone_never_reaches_another_owners_conversation(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes=FULL)
        theirs_token = paired_token(client, app, theirs, scopes=FULL)
        saved = save(client, mine_token)
        assert structured(post(client, theirs_token, LIST, {}, key=False))["items"] == []
        for path, body in (
            (SKIP, {"conversation_id": saved["id"]}),
            (START, {"conversation_id": saved["id"]}),
            (SAVE, {"conversation_id": saved["id"], "expected_version": 1, "changes": {}}),
        ):
            response = post(client, theirs_token, path, body)
            assert response.status_code in (404, 422), response.text
            assert TITLE not in response.text and INSTRUCTION not in response.text


@pytest.mark.integration
def test_a_start_reads_another_room_only_with_that_rooms_capability(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        saved = save(client, token, ingredients=["shopping_open"])
        started = structured(post(client, token, START, {"conversation_id": saved["id"]}))
        assert [block["ingredient"] for block in started["blocks"]] == []
        assert started.get("priorities") is None

        shopping = paired_token(client, app, user_id, scopes=FULL | {"companion:shopping:read"})
        started = structured(post(client, shopping, START, {"conversation_id": saved["id"]}))
        assert [block["ingredient"] for block in started["blocks"]] == ["shopping_open"]


@pytest.mark.integration
def test_the_owners_priorities_come_with_a_start_only_for_a_phone_that_may_read_them(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        board = paired_token(
            client,
            app,
            user_id,
            scopes=FULL | {"companion:priorities:read", "companion:priorities:write"},
        )
        saved = save(client, board)
        changed = client.post(
            "/companion/v1/tools/set_priorities",
            headers=headers(board),
            json={
                "expected_version": 1,
                "changes": [{"op": "add", "tier": "top", "title": "Ring läkaren hemlig-prio"}],
            },
        )
        assert changed.status_code == 200, changed.text

        with_board = structured(post(client, board, START, {"conversation_id": saved["id"]}))
        assert "hemlig-prio" in str(with_board.get("priorities"))

        plain = paired_token(client, app, user_id, scopes=FULL)
        without = structured(post(client, plain, START, {"conversation_id": saved["id"]}))
        assert without.get("priorities") is None
        assert "hemlig-prio" not in str(without)


@pytest.mark.integration
def test_the_gateway_lists_the_ready_tools_a_device_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        tools = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(tools) == ROWS
        read = paired_token(client, app, user_id, scopes=READ)
        assert client.get("/companion/v1/device", headers=bearer(read)).json()["tools"] == [
            "list_ready_conversations"
        ]
