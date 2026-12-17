"""The reading library on the device tool gateway (ADR-016): sources, pages, the switch, facts.

The tools are the ones Claude calls; these tests check what the device edge adds: each row's
capability (reads, writes that also need the read capability, an erase for the one that throws a
raw capture away and a decide for the facts a source proposes), that a refused call changes
nothing and echoes nothing, that the share sheet's route and the vault download are not rows, that
another owner's records are not found, and that the texts a phone saves are never written to a log.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.cli import PRESETS
from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_library import (
    CAPTURE_TEXT,
    CAPTURE_TITLE,
    PROMPT,
    count_rows,
    enable_library,
    enable_review,
)

BASE = "/companion/v1/tools/"
READ = "companion:library:read"
WRITE = "companion:library:write"
ERASE = "companion:library:erase"
DECIDE = "companion:library:decide"
REVIEW_WRITE = "companion:review:write"
SECRET = "Hemlig-bibliotekstext-Zebulon"
READS = (
    "list_library",
    "search_library",
    "get_library_item",
    "get_library_page",
    "list_review_facts",
)
WRITES = (
    "save_to_library",
    "update_library_item",
    "save_library_page",
    "update_library_settings",
    "propose_review_facts",
    "trash_review_fact",
)
ERASES = ("process_library_capture",)
DECIDES = ("decide_review_facts",)
LIBRARY_TOOLS = (*READS, *WRITES, *ERASES, *DECIDES)


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], *, write: bool = True
) -> Any:
    key = {"Idempotency-Key": f"library-key-{uuid4().hex[:12]}"} if write else {}
    return client.post(BASE + tool, headers={**bearer(token), **key}, json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    assert SECRET not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app(f"{DEFAULT_ENABLED_ROOMS},library")


def started(app: FastAPI) -> Any:
    """The owner, with the library and repetition switches on."""

    user_id = owner(app)
    enable_library(app, user_id)
    enable_review(app, user_id)
    return user_id


def save(client: TestClient, token: str, **fields: Any) -> dict[str, Any]:
    body = {"url": f"https://example.org/{uuid4().hex}", "title": "Källa", **fields}
    return structured(post(client, token, "save_to_library", body))["item"]


def capture(client: TestClient, token: str, text: str) -> dict[str, Any]:
    """A raw capture, saved the way the share sheet does it (its own route, not a tool row)."""

    response = client.post(
        "/companion/v1/library/captures",
        headers={**bearer(token), "Idempotency-Key": f"capture-key-{uuid4().hex[:12]}"},
        json={"text": text},
    )
    assert response.status_code in (200, 201), response.text
    return dict(response.json()["item"])


def test_the_library_rows_sit_under_the_library_capabilities() -> None:
    for name in LIBRARY_TOOLS:
        row = DEVICE_TOOLS[name]
        assert name not in NOT_ON_DEVICES
        expected = (
            READ
            if name in READS
            else ERASE
            if name in ERASES
            else DECIDE
            if name in DECIDES
            else WRITE
        )
        assert row.capability == expected, name
        assert row.also == (None if name in READS else READ), name
    classes = {name: DEVICE_TOOLS[name].capability_class for name in LIBRARY_TOOLS}
    assert {name for name, kind in classes.items() if kind == "erase"} == set(ERASES)
    assert {name for name, kind in classes.items() if kind == "decide"} == set(DECIDES)
    # The share sheet saves through its own route and the vault is a download: neither is a row.
    for name in ("capture_to_library", "export_library_vault"):
        assert name in NOT_ON_DEVICES and name not in DEVICE_TOOLS
    # The new capabilities are in the phone's preset and not in the watch's.
    assert {ERASE, DECIDE} <= PRESETS["app"]
    assert not {READ, WRITE, ERASE, DECIDE} & PRESETS["watch"]


@pytest.mark.integration
def test_a_phone_saves_reads_changes_and_finds_a_source(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        item = save(
            client, token, title="Hemlig-titel-Zebulon", body_markdown="Texten om kanelbullar."
        )
        again = structured(
            post(client, token, "save_to_library", {"url": item["url"], "title": "Källa"})
        )
        assert again["already_saved"] is True and again["item"]["id"] == item["id"]
        listed = structured(post(client, token, "list_library", {"view": "all"}, write=False))
        assert [row["id"] for row in listed["items"]] == [item["id"]]
        found = structured(
            post(client, token, "search_library", {"query": "kanelbullar"}, write=False)
        )
        assert [row["id"] for row in found["items"]] == [item["id"]]
        read = structured(
            post(
                client,
                token,
                "get_library_item",
                {"item_id": item["id"], "include_body": True},
                write=False,
            )
        )
        assert read["body"]["markdown"] == "Texten om kanelbullar."

        changed = structured(
            post(
                client,
                token,
                "update_library_item",
                {
                    "item_id": item["id"],
                    "expected_version": item["version"],
                    "changes": {"reading_state": "read", "read_next": False},
                },
            )
        )["item"]
        assert changed["reading_state"] == "read" and changed["version"] == item["version"] + 1


@pytest.mark.integration
def test_a_phone_writes_a_wiki_page_and_changes_the_switch(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        item = save(client, token)
        page = structured(
            post(
                client,
                token,
                "save_library_page",
                {"title": "Bakning", "body_markdown": "En sida.", "item_ids": [item["id"]]},
            )
        )["page"]
        read = structured(
            post(client, token, "get_library_page", {"page_id": page["id"]}, write=False)
        )
        assert read["page"]["title"] == "Bakning" and len(read["sources"]) == 1
        off = structured(post(client, token, "update_library_settings", {"enabled": False}))
        assert off["settings"]["enabled"] is False
        # Off keeps everything, and the tools answer that it is off.
        refused = post(client, token, "list_library", {}, write=False)
        assert refused.status_code != 200
        on = structured(post(client, token, "update_library_settings", {"enabled": True}))
        assert on["settings"]["enabled"] is True
        listed = structured(post(client, token, "list_library", {"view": "all"}, write=False))
        assert len(listed["items"]) == 1


@pytest.mark.integration
def test_a_phone_cleans_a_capture_and_the_raw_text_goes_for_good(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        item = capture(client, token, "Sidhuvud\nDen riktiga texten\nSidfot")
        body = {
            "item_id": item["id"],
            "expected_version": item["version"],
            "keep_lines": [{"first": 2, "last": 2}],
            "title": "Den riktiga",
        }
        # The write capability alone does not throw a raw text away.
        writer = paired_token(client, app, user_id, scopes={READ, WRITE})
        forbidden(post(client, writer, "process_library_capture", body))
        reread = structured(
            post(client, token, "get_library_item", {"item_id": item["id"]}, write=False)
        )
        assert reread["item"]["processing"] == "unprocessed"
        done = structured(post(client, token, "process_library_capture", body))["item"]
        assert done["processing"] == "processed" and done["title"] == "Den riktiga"
        after = structured(
            post(
                client,
                token,
                "get_library_item",
                {"item_id": item["id"], "include_body": True},
                write=False,
            )
        )
        assert after["capture"] is None and after["body"]["markdown"] == "Den riktiga texten"


@pytest.mark.integration
def test_a_phone_proposes_decides_lists_and_trashes_facts(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE, REVIEW_WRITE})
        item = save(client, token)
        proposed = post(
            client,
            token,
            "propose_review_facts",
            {
                "item_id": item["id"],
                "facts": [
                    {"prompt": PROMPT, "answer": "Svar A"},
                    {"prompt": "Fråga två?", "answer": "Svar B"},
                ],
            },
        )
        proposal = structured(proposed)
        proposal_id = proposal["proposal_id"]
        # The answer hands this phone the ticket that the decision is bound to.
        assert f"decide_review_facts:{proposal_id}" in proposed.json()["tickets"]
        waiting = structured(
            post(
                client,
                token,
                "list_review_facts",
                {"proposal_id": proposal_id, "state": "proposed"},
                write=False,
            )
        )
        assert len(waiting["facts"]) == 2
        first, second = (fact["id"] for fact in waiting["facts"])
        decided = structured(
            post(
                client,
                token,
                "decide_review_facts",
                {
                    "proposal_id": proposal_id,
                    "accepted_ids": [first],
                    "rejected_ids": [second],
                    "decision_ticket": proposed.json()["tickets"][
                        f"decide_review_facts:{proposal_id}"
                    ],
                },
            )
        )
        assert {fact["id"]: fact["state"] for fact in decided["facts"]} == {
            first: "accepted",
            second: "rejected",
        }
        kept = structured(
            post(client, token, "list_review_facts", {"item_id": item["id"]}, write=False)
        )
        assert [fact["id"] for fact in kept["facts"]] == [first]
        trashed = structured(post(client, token, "trash_review_fact", {"fact_id": first}))["fact"]
        assert trashed["id"] == first
        assert (
            structured(
                post(client, token, "list_review_facts", {"item_id": item["id"]}, write=False)
            )["facts"]
            == []
        )
        # Back out of the trash with the same tool.
        back = structured(
            post(client, token, "trash_review_fact", {"fact_id": first, "trashed": False})
        )["fact"]
        assert back["id"] == first


@pytest.mark.integration
def test_a_decision_needs_its_own_capability_and_a_ticket_from_the_read(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE, REVIEW_WRITE})
        item = save(client, token)
        proposal = structured(
            post(
                client,
                token,
                "propose_review_facts",
                {"item_id": item["id"], "facts": [{"prompt": PROMPT, "answer": "Svar"}]},
            )
        )
        fact_id = structured(
            post(
                client,
                token,
                "list_review_facts",
                {"proposal_id": proposal["proposal_id"], "state": "proposed"},
                write=False,
            )
        )["facts"][0]["id"]
        body = {"proposal_id": proposal["proposal_id"], "accepted_ids": [fact_id]}
        no_decide = paired_token(client, app, user_id, scopes={READ, WRITE, REVIEW_WRITE})
        no_read = paired_token(client, app, user_id, scopes={DECIDE, REVIEW_WRITE})
        for stranger in (no_decide, no_read):
            forbidden(post(client, stranger, "decide_review_facts", body))
        # The capabilities are not enough: the call takes the ticket that the read of the matter
        # hands out.
        forbidden(post(client, token, "decide_review_facts", body))
        # A ticket that was not made for this call is no way in.
        bogus = post(client, token, "decide_review_facts", {**body, "decision_ticket": "v1.0.n.m"})
        assert bogus.status_code in (403, 409, 422), bogus.text
        # Nothing was decided by any of them: the fact still waits.
        still = structured(
            post(
                client,
                token,
                "list_review_facts",
                {"proposal_id": proposal["proposal_id"], "state": "proposed"},
                write=False,
            )
        )
        assert [fact["id"] for fact in still["facts"]] == [fact_id]


@pytest.mark.integration
def test_each_library_row_is_forbidden_without_its_capability_and_changes_nothing(
    app: FastAPI,
) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE, DECIDE, REVIEW_WRITE})
        item = save(client, full, title=SECRET)
        raw = capture(client, full, SECRET)
        page = structured(
            post(client, full, "save_library_page", {"title": "Sida", "body_markdown": "Text"})
        )["page"]
        proposal = structured(
            post(
                client,
                full,
                "propose_review_facts",
                {"item_id": item["id"], "facts": [{"prompt": SECRET, "answer": SECRET}]},
            )
        )
        fact_id = structured(
            post(
                client,
                full,
                "list_review_facts",
                {"proposal_id": proposal["proposal_id"], "state": "proposed"},
                write=False,
            )
        )["facts"][0]["id"]
        calls: dict[str, dict[str, Any]] = {
            "list_library": {"view": "all"},
            "search_library": {"query": "hemlig"},
            "get_library_item": {"item_id": item["id"], "include_body": True},
            "get_library_page": {"page_id": page["id"]},
            "list_review_facts": {"proposal_id": proposal["proposal_id"], "state": "proposed"},
            "save_to_library": {"url": "https://example.org/ny", "title": SECRET},
            "update_library_item": {
                "item_id": item["id"],
                "expected_version": item["version"],
                "changes": {"title": SECRET},
            },
            "save_library_page": {"title": "Ny", "body_markdown": SECRET},
            "update_library_settings": {"enabled": False},
            "propose_review_facts": {
                "item_id": item["id"],
                "facts": [{"prompt": SECRET, "answer": "Andra"}],
            },
            "trash_review_fact": {"fact_id": fact_id},
            "process_library_capture": {
                "item_id": raw["id"],
                "expected_version": raw["version"],
                "keep_lines": [{"first": 1, "last": 1}],
            },
            "decide_review_facts": {
                "proposal_id": proposal["proposal_id"],
                "accepted_ids": [fact_id],
            },
        }
        assert set(calls) == set(LIBRARY_TOOLS)

        read_only = paired_token(client, app, user_id, scopes={READ})
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        writer = paired_token(client, app, user_id, scopes={READ, WRITE})
        # The capabilities of the older routes and of the rooms next to this one open none.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={"companion:review:read", "companion:journal:read", "companion:search:read"},
        )
        for tool, body in calls.items():
            is_read = tool in READS
            forbidden(post(client, other, tool, body, write=not is_read))
            if is_read:
                forbidden(post(client, write_only, tool, body, write=False))
                assert post(client, read_only, tool, body, write=False).status_code == 200
                continue
            forbidden(post(client, read_only, tool, body))
            forbidden(post(client, write_only, tool, body))
            if tool in ERASES or tool in DECIDES:
                forbidden(post(client, writer, tool, body))

        # Nothing a refused call tried was done.
        reread = structured(
            post(client, full, "get_library_item", {"item_id": item["id"]}, write=False)
        )["item"]
        assert reread["version"] == item["version"] and reread["title"] == SECRET
        assert (
            structured(post(client, full, "get_library_item", {"item_id": raw["id"]}, write=False))[
                "item"
            ]["processing"]
            == "unprocessed"
        )
        settings = structured(post(client, full, "update_library_settings", {}))
        assert settings["settings"]["enabled"] is True
        assert count_rows(app, "library_items") == 2


@pytest.mark.integration
def test_the_share_route_and_the_vault_are_not_reachable_through_the_gateway(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=PRESETS["app"])
        for tool in ("capture_to_library", "export_library_vault"):
            response = post(client, token, tool, {}, write=False)
            assert response.status_code == 404, response.text


@pytest.mark.integration
def test_the_watch_cannot_reach_the_library_rows(app: FastAPI) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        watch = paired_token(client, app, user_id, scopes=PRESETS["watch"])
        for tool in ("list_library", "search_library"):
            forbidden(post(client, watch, tool, {"query": "hemlig"}, write=False))
        forbidden(post(client, watch, "save_to_library", {"url": "https://example.org/x"}))


@pytest.mark.integration
def test_another_owners_library_is_not_found(app: FastAPI) -> None:
    mine = started(app)
    theirs = owner(app, "other")
    enable_library(app, theirs)
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes={READ, WRITE})
        theirs_token = paired_token(client, app, theirs, scopes={READ, WRITE, ERASE})
        item = save(client, mine_token, title=SECRET)
        page = structured(
            post(client, mine_token, "save_library_page", {"title": "Min", "body_markdown": SECRET})
        )["page"]
        raw = capture(client, mine_token, SECRET)
        for tool, body, write in (
            ("get_library_item", {"item_id": item["id"], "include_body": True}, False),
            ("get_library_page", {"page_id": page["id"]}, False),
            (
                "update_library_item",
                {
                    "item_id": item["id"],
                    "expected_version": item["version"],
                    "changes": {"title": "Stulen"},
                },
                True,
            ),
            (
                "process_library_capture",
                {
                    "item_id": raw["id"],
                    "expected_version": raw["version"],
                    "keep_lines": [{"first": 1, "last": 1}],
                },
                True,
            ),
            (
                "save_library_page",
                {
                    "page_id": page["id"],
                    "expected_version": page["version"],
                    "title": "Stulen",
                    "body_markdown": "Stulen",
                },
                True,
            ),
        ):
            response = post(client, theirs_token, tool, body, write=write)
            assert response.status_code == 404, (tool, response.text)
            assert SECRET not in response.text
        # The other owner sees none of it in a list or a search either.
        listed = structured(
            post(client, theirs_token, "list_library", {"view": "all"}, write=False)
        )
        assert listed["items"] == []
        found = structured(
            post(client, theirs_token, "search_library", {"query": "Hemlig"}, write=False)
        )
        assert found["items"] == [] and found["pages"] == []
        # Mine is as it was.
        reread = structured(
            post(client, mine_token, "get_library_item", {"item_id": item["id"]}, write=False)
        )["item"]
        assert reread["title"] == SECRET and reread["version"] == item["version"]


@pytest.mark.integration
def test_another_owners_proposal_cannot_be_decided_with_any_ticket(app: FastAPI) -> None:
    mine = started(app)
    theirs = owner(app, "other")
    enable_library(app, theirs)
    enable_review(app, theirs)
    full = {READ, WRITE, DECIDE, REVIEW_WRITE}
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes=full)
        theirs_token = paired_token(client, app, theirs, scopes=full)
        proposals: dict[str, tuple[str, str, str]] = {}
        for name, token in (("mine", mine_token), ("theirs", theirs_token)):
            item = save(client, token)
            proposed = post(
                client,
                token,
                "propose_review_facts",
                {"item_id": item["id"], "facts": [{"prompt": SECRET, "answer": name}]},
            )
            proposal_id = structured(proposed)["proposal_id"]
            fact_id = structured(
                post(
                    client,
                    token,
                    "list_review_facts",
                    {"proposal_id": proposal_id, "state": "proposed"},
                    write=False,
                )
            )["facts"][0]["id"]
            ticket = proposed.json()["tickets"][f"decide_review_facts:{proposal_id}"]
            proposals[name] = (proposal_id, fact_id, ticket)
        mine_id, mine_fact, mine_ticket = proposals["mine"]
        _, _, theirs_ticket = proposals["theirs"]
        # The other owner names my proposal with its own ticket and with mine: neither opens it.
        for ticket in (theirs_ticket, mine_ticket):
            response = post(
                client,
                theirs_token,
                "decide_review_facts",
                {"proposal_id": mine_id, "accepted_ids": [mine_fact], "decision_ticket": ticket},
            )
            assert response.status_code in (403, 404), response.text
            assert SECRET not in response.text
        # Mine still waits, and its own ticket decides it.
        waiting = structured(
            post(
                client,
                mine_token,
                "list_review_facts",
                {"proposal_id": mine_id, "state": "proposed"},
                write=False,
            )
        )
        assert [fact["id"] for fact in waiting["facts"]] == [mine_fact]
        decided = structured(
            post(
                client,
                mine_token,
                "decide_review_facts",
                {
                    "proposal_id": mine_id,
                    "accepted_ids": [mine_fact],
                    "decision_ticket": mine_ticket,
                },
            )
        )
        assert decided["facts"][0]["state"] == "accepted"


@pytest.mark.integration
def test_what_a_phone_saves_to_the_library_is_never_logged(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = started(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE, REVIEW_WRITE})
        with caplog.at_level(logging.DEBUG):
            item = save(client, token, title=CAPTURE_TITLE, body_markdown=CAPTURE_TEXT)
            post(
                client,
                token,
                "save_library_page",
                {"title": "Sida", "body_markdown": CAPTURE_TEXT, "item_ids": [item["id"]]},
            )
            post(client, token, "search_library", {"query": "Hemlig-sparad-text"}, write=False)
            post(
                client,
                token,
                "propose_review_facts",
                {"item_id": item["id"], "facts": [{"prompt": PROMPT, "answer": CAPTURE_TEXT}]},
            )
            forbidden(
                post(
                    client,
                    paired_token(client, app, user_id, scopes={READ}),
                    "save_to_library",
                    {"url": "https://example.org/nej", "title": SECRET},
                )
            )
    logged = " ".join(str(vars(record)) for record in caplog.records)
    for text in (CAPTURE_TEXT, CAPTURE_TITLE, PROMPT, SECRET):
        assert text not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert {"tool.save_to_library", "tool.search_library"} <= operations
