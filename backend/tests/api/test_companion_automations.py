"""Automations on a paired phone, through the device tool gateway (ADR-016).

The six rows run as the MCP tools of the same names, so these tests check what is new at the edge:
which capability opens each row, that a write needs the read capability too, that approving is a
capability of its own, that the write scope of an effect comes only from that room's capability,
that running one is never reachable, and that no answer or log line carries another owner's text.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from tests.support.companion import bearer, companion_app, owner, paired_token

TOOLS = "/companion/v1/tools/"
ROWS = {
    "list_automations",
    "get_automation",
    "save_automation",
    "approve_automation",
    "get_automation_report",
    "mark_automation_report_seen",
}
READ = {"companion:automations:read"}
WRITE = READ | {"companion:automations:write"}
DECIDE = READ | {"companion:automations:decide"}
# The write scope of an effect the automation may propose (`create_task`) is the Work room's.
DECIDE_TASKS = DECIDE | {"companion:work:write"}
TITLE = "Hemlig-titel hyresmail"
PURPOSE = "Hemlig-syfte hålla hyran betald"
INSTRUCTION = "Hemlig-instruktion läs hyresvärdens mail och föreslå uppgifter"
CHANGES = {
    "title": TITLE,
    "purpose": PURPOSE,
    "instruction": INSTRUCTION,
    "sources": ["mail"],
    "allowed_effects": ["create_task"],
}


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
        headers["Idempotency-Key"] = f"auto-{uuid4().hex[:16]}"
    return client.post(f"{TOOLS}{tool}", headers=headers, json=body or {})


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1"
    return dict(body["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert body["code"] == "forbidden"
    for secret in (TITLE, PURPOSE, INSTRUCTION):
        assert secret not in response.text


def draft(client: TestClient, token: str, **changes: Any) -> dict[str, Any]:
    body = {"changes": {**CHANGES, **changes}}
    return structured(call(client, token, "save_automation", body, key=True))["automation"]


def approve(
    client: TestClient,
    token: str,
    saved: dict[str, Any],
    *,
    ticket: str | None = None,
    **extra: Any,
) -> Any:
    """Approve the draft as the phone does: with the ticket the read of that automation handed it
    (bound to the phone and to the digest it was shown), unless one is given."""

    by_id = {"automation_id": saved["id"]}
    if ticket is None:
        read = call(client, token, "get_automation", by_id)
        assert read.status_code == 200, read.text
        ticket = read.json()["tickets"][f"approve_automation:{saved['id']}"]
    body = {**by_id, "spec_digest": saved["spec_digest"], "decision_ticket": ticket, **extra}
    return call(client, token, "approve_automation", body, key=True)


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def test_the_six_rows_are_the_reviewed_ones_and_running_one_is_never_a_row() -> None:
    automation = {name for name, tool in DEVICE_TOOLS.items() if "automation" in name}
    assert automation == ROWS
    assert {DEVICE_TOOLS[name].capability_class for name in ROWS} == {"read", "write", "decide"}
    # Marking the report seen needs no ticket; it is a row since the gateway counts as the app.
    assert "mark_automation_report_seen" not in NOT_ON_DEVICES
    assert DEVICE_TOOLS["approve_automation"].capability == "companion:automations:decide"
    assert DEVICE_TOOLS["approve_automation"].also == "companion:automations:read"
    for name in ("start_automation_run", "record_automation_results"):
        assert name not in DEVICE_TOOLS and name in NOT_ON_DEVICES
    # A save and an approval are never put off for later: each answers with a version.
    assert {DEVICE_TOOLS[name].offline for name in ROWS} == {Offline.NONE}


@pytest.mark.integration
def test_a_phone_saves_lists_reads_approves_and_reads_the_report(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        saved = draft(client, token)
        assert saved["title"] == TITLE and saved["state"] == "draft"
        assert saved["approval"] == "not_approved"

        listed = structured(call(client, token, "list_automations"))["items"]
        assert [item["id"] for item in listed] == [saved["id"]]
        read = call(client, token, "get_automation", {"automation_id": saved["id"]})
        assert structured(read)["automation"]["instruction"] == INSTRUCTION
        # The read hands the phone the decision ticket the approval is bound to.
        assert read.json()["tickets"]

        approved = approve(client, token, saved)
        assert structured(approved)["automation"]["approval"] != "not_approved"

        report = structured(call(client, token, "get_automation_report"))
        assert report["totals"]["runs"] == 0


@pytest.mark.integration
def test_a_phone_that_may_not_read_the_priorities_cannot_approve_reading_them(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        saved = draft(client, token, reads_priorities=True)

        forbidden(approve(client, token, saved, shows_priorities=True))

        reads_them = DECIDE_TASKS | {"companion:priorities:read"}
        allowed = paired_token(client, app, user_id, scopes=reads_them)
        approved = approve(client, allowed, saved, shows_priorities=True)
        assert structured(approved)["automation"]["approval"] == "approved"


@pytest.mark.integration
def test_each_row_needs_its_capability_and_a_write_needs_the_read_capability_too(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=WRITE | DECIDE)
        saved = draft(client, full)
        by_id = {"automation_id": saved["id"]}
        decision = {**by_id, "spec_digest": saved["spec_digest"]}
        change = {**by_id, "expected_version": saved["version"], "changes": {"title": "x"}}
        seen = {"seen_until": "2031-01-01T00:00:00Z", "expected_version": 0}

        reader = paired_token(client, app, user_id, scopes=READ)
        assert structured(call(client, reader, "list_automations"))["items"]
        assert structured(call(client, reader, "get_automation", by_id))["automation"]
        assert structured(call(client, reader, "get_automation_report"))["totals"] is not None
        for tool, body in (
            ("save_automation", change),
            ("approve_automation", decision),
            ("mark_automation_report_seen", seen),
        ):
            forbidden(call(client, reader, tool, body, key=True))

        # Writing is not deciding: a device that may draft cannot approve, and the reverse.
        writer = paired_token(client, app, user_id, scopes=WRITE)
        forbidden(approve(client, writer, saved, ticket="v1.0.nonce.mac"))
        changed = structured(call(client, writer, "save_automation", change, key=True))
        decider = paired_token(client, app, user_id, scopes=DECIDE)
        forbidden(call(client, decider, "save_automation", change, key=True))

        # A write or decide capability alone opens no row: the read capability comes with it.
        for alone in ({"companion:automations:write"}, {"companion:automations:decide"}):
            token = paired_token(client, app, user_id, scopes=alone)
            for tool, body in (
                ("list_automations", {}),
                ("get_automation", by_id),
                ("get_automation_report", {}),
                ("save_automation", change),
                ("approve_automation", decision),
                ("mark_automation_report_seen", seen),
            ):
                forbidden(call(client, token, tool, body, key=True))

        # The suggestions and the other rooms' capabilities open none of them.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={
                "companion:suggestions:read",
                "companion:suggestions:decide",
                "companion:start:read",
                "companion:tasks:read",
                "companion:work:write",
            },
        )
        for tool, body in (
            ("list_automations", {}),
            ("get_automation", by_id),
            ("get_automation_report", {}),
            ("save_automation", change),
            ("approve_automation", decision),
            ("mark_automation_report_seen", seen),
        ):
            forbidden(call(client, other, tool, body, key=True))
        assert call(client, "rsc_not-a-token", "list_automations").status_code == 401

        # Nothing a refused call tried was done.
        again = structured(call(client, full, "get_automation", by_id))["automation"]
        assert again["version"] == changed["automation"]["version"]
        assert again["title"] == changed["automation"]["title"] == "x"
        assert again["approval"] == "not_approved"


@pytest.mark.integration
def test_approving_needs_the_work_capability_for_an_effect_that_creates_a_task(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE)
        saved = draft(client, token)
        # The approval is a decision, but each effect's write scope is held through its own room.
        forbidden(approve(client, token, saved))
        unchanged = structured(
            call(client, token, "get_automation", {"automation_id": saved["id"]})
        )
        assert unchanged["automation"]["approval"] == "not_approved"

        with_work = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        assert structured(approve(client, with_work, saved))


@pytest.mark.integration
def test_an_approval_holds_only_for_the_exact_spec(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        saved = draft(client, token)
        by_id = {"automation_id": saved["id"]}
        # The ticket and the digest the owner was shown, then the spec is changed.
        shown = call(client, token, "get_automation", by_id).json()["tickets"]
        call(
            client,
            token,
            "save_automation",
            {
                **by_id,
                "expected_version": saved["version"],
                "changes": {"instruction": "Hemlig-ny-instruktion"},
            },
            key=True,
        )
        stale = approve(client, token, saved, ticket=shown[f"approve_automation:{saved['id']}"])
        assert stale.status_code in (403, 409, 422), stale.text
        read = structured(call(client, token, "get_automation", by_id))
        assert read["automation"]["approval"] == "not_approved"


@pytest.mark.integration
def test_a_phone_never_reaches_another_owners_automation(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes=WRITE | DECIDE_TASKS)
        theirs_token = paired_token(client, app, theirs, scopes=WRITE | DECIDE_TASKS)
        saved = draft(client, mine_token)
        assert structured(call(client, theirs_token, "list_automations"))["items"] == []
        by_id = {"automation_id": saved["id"]}
        mine_ticket = call(client, mine_token, "get_automation", by_id).json()["tickets"][
            f"approve_automation:{saved['id']}"
        ]
        responses = [
            call(client, theirs_token, "get_automation", by_id),
            call(
                client,
                theirs_token,
                "save_automation",
                {**by_id, "expected_version": saved["version"], "changes": {"title": "mine now"}},
                key=True,
            ),
            # The owner's own ticket is bound to the owner's phone: it opens nothing for another.
            approve(client, theirs_token, saved, ticket=mine_ticket),
            call(
                client,
                theirs_token,
                "approve_automation",
                {**by_id, "spec_digest": saved["spec_digest"]},
                key=True,
            ),
        ]
        for response in responses:
            assert response.status_code in (403, 404, 422), response.text
            for secret in (TITLE, PURPOSE, INSTRUCTION):
                assert secret not in response.text
        again = structured(call(client, mine_token, "get_automation", by_id))["automation"]
        assert again["title"] == TITLE and again["approval"] == "not_approved"


@pytest.mark.integration
def test_running_an_automation_is_not_a_route_at_all(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        saved = draft(client, token)
        for tool in ("start_automation_run", "record_automation_results"):
            response = call(client, token, tool, {"automation_id": saved["id"]}, key=True)
            assert response.status_code == 404, response.text


@pytest.mark.integration
def test_the_gateway_lists_the_automation_tools_a_device_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=WRITE | DECIDE)
        tools = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(tools) == ROWS
        read = paired_token(client, app, user_id, scopes=READ)
        assert set(client.get("/companion/v1/device", headers=bearer(read)).json()["tools"]) == {
            "list_automations",
            "get_automation",
            "get_automation_report",
        }
        write_only = paired_token(client, app, user_id, scopes={"companion:automations:write"})
        listed = client.get("/companion/v1/device", headers=bearer(write_only)).json()["tools"]
        assert listed == []


@pytest.mark.integration
def test_no_log_line_carries_the_text_of_an_automation(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITE | DECIDE_TASKS)
        with caplog.at_level(logging.DEBUG):
            saved = draft(client, token)
            by_id = {"automation_id": saved["id"]}
            call(client, token, "get_automation", by_id)
            call(client, token, "list_automations")
            approve(client, token, saved)
    logged = " ".join(str(vars(item)) for item in caplog.records)
    assert logged
    for secret in (TITLE, PURPOSE, INSTRUCTION):
        assert secret not in logged


@pytest.mark.integration
def test_a_phone_marks_the_report_seen_as_the_owner_without_any_app_mark(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        writer = paired_token(client, app, user_id, scopes=WRITE)
        report = structured(call(client, writer, "get_automation_report"))
        body = {
            "seen_until": report["window"]["until"],
            "expected_version": report["report_version"],
        }
        # The write capability alone and the read capability alone both stop at the gateway.
        for scopes in ({"companion:automations:write"}, READ):
            token = paired_token(client, app, user_id, scopes=scopes)
            forbidden(call(client, token, "mark_automation_report_seen", body, key=True))
        assert structured(call(client, writer, "get_automation_report"))["report_version"] == 0

        # The device channel is the owner's own app, so the call needs no origin mark.
        done = structured(call(client, writer, "mark_automation_report_seen", body, key=True))
        assert done["version"] == 1
        assert structured(call(client, writer, "get_automation_report"))["report_version"] == 1
