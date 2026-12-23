"""Approving a reply draft from a paired phone, through the device tool gateway (ADR-016).

`decide_communication_draft` is the owner's decision. On the phone it is a capability of its own
(`companion:communications:decide`, with the read capability) and takes the ticket that the read of
the matter hands this device, bound to the device, the draft, the decision and the text the owner
was shown. The ticket checks of ADR-015 run for this channel as they do for Claude: no ticket, a
ticket of another device or owner, a spent one, a changed text, an expired one and one for another
decision are all refused, and nothing is ever sent from here.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_gateway import device_tool_actor
from sidekick.companion.device_tools import DEVICE_TOOLS, NEVER_ON_DEVICES, NOT_ON_DEVICES, Offline
from sidekick.mcp.communication_decisions import DECIDE_TOOL
from sidekick.mcp.decision_ticket import DecisionTickets, TicketEntry, decision_action, ticket_key
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, devices, owner, paired_token

TOOLS = "/companion/v1/tools/"
READ = "companion:communications:read"
WRITE = "companion:communications:write"
DECIDE = "companion:communications:decide"
SAVE = {READ, WRITE}
FULL = {READ, WRITE, DECIDE}
TITLE = "Hemlig-ärende hyresvärdens mail"
BODY = "Hemlig-svarstext vi accepterar hyran"
RECIPIENT = "hemlig-mottagare@example.test"
SUBJECT = "Hemligt-ämne hyran"
SECRETS = (TITLE, BODY, RECIPIENT, SUBJECT)
DESTINATION = {
    "label": "Anna",
    "provider": "gmail",
    "account_label": "Gmail private",
    "recipients": [RECIPIENT],
    "subject": SUBJECT,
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
        headers["Idempotency-Key"] = f"decide-{uuid4().hex[:16]}"
    return client.post(f"{TOOLS}{tool}", headers=headers, json=body or {})


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    for secret in SECRETS:
        assert secret not in response.text


def ready_draft(client: TestClient, token: str, **changes: Any) -> dict[str, Any]:
    """A matter with a reply the phone saved for review, as it would be shown to the owner."""

    matter = structured(
        call(
            client,
            token,
            "save_communication_items",
            {"items": [{"changes": {"title": TITLE}}]},
            key=True,
        )
    )["items"][0]["item"]
    body = {
        "item_id": matter["id"],
        "body": BODY,
        "state": "ready_for_review",
        "destination": DESTINATION,
        **changes,
    }
    saved = structured(call(client, token, "save_communication_draft", body, key=True))
    return {"item_id": matter["id"], **saved["draft"]}


def shown(client: TestClient, token: str, item_id: str) -> tuple[dict[str, Any], dict[str, str]]:
    """What the owner is shown: the draft with its digest, and the tickets the read handed out."""

    response = call(client, token, "get_communication_item", {"item_id": item_id})
    draft = structured(response)["drafts"][0]
    return draft, dict(response.json().get("tickets") or {})


def approve_key(draft_id: str, decision: str = "approve") -> str:
    return f"{decision_action(DECIDE_TOOL, decision)}:{draft_id}"


def decide(
    client: TestClient,
    token: str,
    draft: dict[str, Any],
    *,
    ticket: str | None,
    decision: str = "approve",
    digest: str | None = None,
) -> Any:
    body: dict[str, Any] = {
        "draft_id": draft["id"],
        "digest": digest or draft["digest"],
        "decision": decision,
    }
    if ticket is not None:
        body["decision_ticket"] = ticket
    return call(client, token, DECIDE_TOOL, body, key=True)


def state_of(client: TestClient, token: str, item_id: str) -> str:
    return str(shown(client, token, item_id)[0]["state"])


@pytest.fixture
def app() -> FastAPI:
    return companion_app(f"{DEFAULT_ENABLED_ROOMS},communications")


def test_deciding_is_a_decide_row_with_the_read_capability_and_sending_is_never_a_row() -> None:
    tool = DEVICE_TOOLS[DECIDE_TOOL]
    assert (tool.capability, tool.also, tool.capability_class) == (DECIDE, READ, "decide")
    assert tool.offline is Offline.NONE  # an approval is made while connected
    assert DECIDE_TOOL not in NOT_ON_DEVICES
    for name in ("begin_communication_delivery", "record_communication_delivery"):
        assert name not in DEVICE_TOOLS and name in NOT_ON_DEVICES
    assert "communications:deliver" in NEVER_ON_DEVICES


@pytest.mark.integration
def test_a_phone_approves_a_draft_with_the_ticket_the_read_handed_it(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        item_id = draft["item_id"]
        read, tickets = shown(client, token, item_id)
        # The read hands the phone the proof for exactly this draft and decision, in `tickets`.
        assert approve_key(read["id"]) in tickets and read["state"] == "ready_for_review"

        decided = structured(decide(client, token, read, ticket=tickets[approve_key(read["id"])]))
        assert decided["draft"]["state"] == "approved"
        assert state_of(client, token, item_id) == "approved"
        # Sending is not here: the hand-over is a tool the phone cannot call at all.
        for tool in ("begin_communication_delivery", "record_communication_delivery"):
            body = {"draft_id": read["id"], "digest": read["digest"]}
            assert call(client, token, tool, body, key=True).status_code == 404


@pytest.mark.integration
def test_the_phone_can_withdraw_what_it_approved_with_the_ticket_of_that_decision(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        read, tickets = shown(client, token, draft["item_id"])
        structured(decide(client, token, read, ticket=tickets[approve_key(read["id"])]))

        approved, tickets = shown(client, token, draft["item_id"])
        assert approve_key(approved["id"], "revoke") in tickets
        # The ticket for revoking is not worth anything for another decision.
        forbidden(
            decide(
                client,
                token,
                approved,
                ticket=tickets[approve_key(approved["id"], "revoke")],
                decision="approve",
            )
        )
        revoked = structured(
            decide(
                client,
                token,
                approved,
                ticket=tickets[approve_key(approved["id"], "revoke")],
                decision="revoke",
            )
        )
        assert revoked["draft"]["state"] == "ready_for_review"


@pytest.mark.integration
def test_deciding_needs_the_decide_capability_and_the_read_capability_with_it(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, full)
        item_id = draft["item_id"]
        read, tickets = shown(client, full, item_id)
        ticket = tickets[approve_key(read["id"])]

        # Reading and writing drafts is not deciding on them, and the ticket does not change that.
        saver = paired_token(client, app, user_id, scopes=SAVE)
        forbidden(decide(client, saver, read, ticket=ticket))
        # The decide capability alone opens no row: the read capability comes with it.
        alone = paired_token(client, app, user_id, scopes={DECIDE})
        forbidden(decide(client, alone, read, ticket=ticket))
        # Another room's capabilities open nothing here.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={
                "companion:work:decide",
                "companion:automations:decide",
                "companion:automations:read",
                "companion:tasks:read",
                "companion:search:read",
            },
        )
        forbidden(decide(client, other, read, ticket=ticket))
        assert decide(client, "rsc_not-a-token", read, ticket=ticket).status_code == 401
        # None of the refused calls decided anything, and the ticket was never spent.
        assert state_of(client, full, item_id) == "ready_for_review"


@pytest.mark.integration
def test_the_gateway_lists_the_decision_only_for_a_device_that_may_make_it(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:

        def listed(scopes: set[str]) -> set[str]:
            token = paired_token(client, app, user_id, scopes=scopes)
            return set(client.get("/companion/v1/device", headers=bearer(token)).json()["tools"])

        assert DECIDE_TOOL in listed(FULL)
        assert DECIDE_TOOL not in listed(SAVE)
        assert DECIDE_TOOL not in listed({DECIDE})
        for name in listed(FULL):
            assert name not in ("begin_communication_delivery", "record_communication_delivery")


@pytest.mark.integration
def test_an_actor_of_a_deciding_device_never_holds_the_right_to_send(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        view = devices(app).list_devices(user_id)[0]
        assert token and DECIDE in view.scopes
    from sidekick.shared.auth import CompanionCredential

    credential = CompanionCredential(
        device_id=view.id, user_id=user_id, scopes=frozenset(FULL | {"companion:search:read"})
    )
    scopes = device_tool_actor(credential, DEVICE_TOOLS[DECIDE_TOOL]).scopes
    assert scopes == {"communications:read", "communications:write"}
    assert not scopes & NEVER_ON_DEVICES


@pytest.mark.integration
def test_a_decision_without_its_ticket_or_with_a_bad_one_is_refused_and_decides_nothing(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        item_id = draft["item_id"]
        read, tickets = shown(client, token, item_id)

        forbidden(decide(client, token, read, ticket=None))
        for bad in ("", "v1.0.nonce.mac", "not-a-ticket", "x" * 500):
            forbidden(decide(client, token, read, ticket=bad))
        # A ticket for a draft that is not this one is worth nothing for this one.
        other = ready_draft(client, token)
        _, other_tickets = shown(client, token, other["item_id"])
        forbidden(decide(client, token, read, ticket=other_tickets[approve_key(other["id"])]))
        assert state_of(client, token, item_id) == "ready_for_review"
        # The proof the read handed out still works once every refusal is behind it.
        assert structured(decide(client, token, read, ticket=tickets[approve_key(read["id"])]))


@pytest.mark.integration
def test_a_ticket_is_spent_by_the_decision_it_was_for(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        read, tickets = shown(client, token, draft["item_id"])
        ticket = tickets[approve_key(read["id"])]
        structured(decide(client, token, read, ticket=ticket))

        # The same ticket again, as a replay or a second tap, decides nothing more.
        forbidden(decide(client, token, read, ticket=ticket))
        # And it does not open the reverse decision either.
        forbidden(decide(client, token, read, ticket=ticket, decision="revoke"))
        assert state_of(client, token, draft["item_id"]) == "approved"


@pytest.mark.integration
def test_a_ticket_covers_the_text_the_owner_was_shown_and_no_other(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        item_id = draft["item_id"]
        read, tickets = shown(client, token, item_id)
        ticket = tickets[approve_key(read["id"])]

        # The text is changed after the owner saw it: the digest and the ticket are for the old one.
        changed = {
            "draft_id": read["id"],
            "expected_version": read["version"],
            "body": "Hemlig-ny-text vi tackar nej",
            "state": "ready_for_review",
        }
        structured(call(client, token, "save_communication_draft", changed, key=True))
        stale = decide(client, token, read, ticket=ticket)
        # The ticket holds for the digest the owner was shown, so the use case is the one that
        # refuses: the draft is not what they saw.
        assert stale.status_code == 409, stale.text
        assert stale.json()["code"] == "conflict"
        for secret in (*SECRETS, "Hemlig-ny-text"):
            assert secret not in stale.text
        assert state_of(client, token, item_id) == "ready_for_review"

        # A digest the owner did not see is refused with a ticket that is bound to the one they did.
        now, fresh = shown(client, token, item_id)
        forbidden(decide(client, token, now, ticket=fresh[approve_key(now["id"])], digest="0" * 64))
        assert state_of(client, token, item_id) == "ready_for_review"
        assert structured(decide(client, token, now, ticket=fresh[approve_key(now["id"])]))


@pytest.mark.integration
def test_a_ticket_is_bound_to_the_phone_it_was_handed_to(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        mine = paired_token(client, app, user_id, scopes=FULL)
        lent = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, mine)
        read, tickets = shown(client, mine, draft["item_id"])

        # Another phone of the same owner, with the same capabilities, cannot use it.
        forbidden(decide(client, lent, read, ticket=tickets[approve_key(read["id"])]))
        assert state_of(client, mine, draft["item_id"]) == "ready_for_review"
        assert structured(decide(client, mine, read, ticket=tickets[approve_key(read["id"])]))


@pytest.mark.integration
def test_an_expired_ticket_is_refused(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        read, _ = shown(client, token, draft["item_id"])
        device = devices(app).list_devices(user_id)[0]
        # A ticket the server would have signed an hour ago: right in every field but its age.
        long_ago = datetime(2020, 1, 1, tzinfo=UTC).timestamp()
        signer = DecisionTickets(
            app.state.container.settings.cursor_signing_key, clock=lambda: long_ago
        )
        entry = TicketEntry(decision_action(DECIDE_TOOL, "approve"), read["id"], read["digest"])
        expired = signer.issue(entry, owner=str(user_id), client=f"companion:{device.id}")
        forbidden(decide(client, token, read, ticket=expired))
        # The same fields with a ticket that has not expired are signed by the server, not by us.
        assert ticket_key(entry) == approve_key(read["id"])
        assert state_of(client, token, draft["item_id"]) == "ready_for_review"


@pytest.mark.integration
def test_a_phone_never_decides_on_another_owners_draft(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes=FULL)
        theirs_token = paired_token(client, app, theirs, scopes=FULL)
        draft = ready_draft(client, mine_token)
        read, tickets = shown(client, mine_token, draft["item_id"])

        # The read of the other owner's matter shows nothing and hands out nothing.
        stranger = call(
            client, theirs_token, "get_communication_item", {"item_id": draft["item_id"]}
        )
        assert stranger.status_code in (403, 404), stranger.text
        assert "tickets" not in stranger.text
        for response in (
            decide(client, theirs_token, read, ticket=None),
            # The owner's own ticket is bound to the owner's phone: it opens nothing for another.
            decide(client, theirs_token, read, ticket=tickets[approve_key(read["id"])]),
        ):
            assert response.status_code in (403, 404), response.text
            for secret in SECRETS:
                assert secret not in response.text
        assert state_of(client, mine_token, draft["item_id"]) == "ready_for_review"


@pytest.mark.integration
def test_no_log_line_carries_the_text_a_ticket_or_the_recipient_of_a_decision(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token)
        read, tickets = shown(client, token, draft["item_id"])
        ticket = tickets[approve_key(read["id"])]
        with caplog.at_level(logging.DEBUG):
            decide(client, token, read, ticket="v1.0.nonce.mac")
            decide(client, token, read, ticket=ticket)
            decide(client, token, read, ticket=ticket)
    logged = " ".join(str(vars(item)) for item in caplog.records)
    assert logged
    for secret in (*SECRETS, ticket, read["digest"]):
        assert secret not in logged


@pytest.mark.integration
def test_a_phone_approves_a_reply_with_attachments_only_after_saying_it_shows_them(
    app: FastAPI,
) -> None:
    """The statement travels as a tool argument through the gateway, on the read and on the tap."""

    user_id = owner(app)
    attachment = {"file_name": "page.html", "media_type": "text/html", "size_bytes": 12}
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        draft = ready_draft(client, token, destination={**DESTINATION, "attachments": [attachment]})
        older, none = shown(client, token, draft["item_id"])
        assert approve_key(older["id"]) not in none
        assert older["approval_requires"] == "shows_v3"

        response = call(
            client,
            token,
            "get_communication_item",
            {"item_id": draft["item_id"], "shows_digest": "v3"},
        )
        read = structured(response)["drafts"][0]
        ticket = response.json()["tickets"][approve_key(read["id"])]
        refused = decide(client, token, read, ticket=ticket)
        assert (refused.status_code, refused.json()["reason"]) == (409, "client_update_required")

        response = call(
            client,
            token,
            "get_communication_item",
            {"item_id": draft["item_id"], "shows_digest": "v3"},
        )
        body = {
            "draft_id": read["id"],
            "digest": read["digest"],
            "decision": "approve",
            "decision_ticket": response.json()["tickets"][approve_key(read["id"])],
            "shows_digest": "v3",
        }
        decided = structured(call(client, token, DECIDE_TOOL, body, key=True))
        assert decided["draft"]["state"] == "approved"
