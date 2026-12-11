"""`/companion/v1/library`: the reading library from the paired phone (ADR-005).

Each route is the use case of the library MCP tool of the same name, under the device capabilities
`companion:library:read` and `companion:library:write`. A capability a device was not granted at
pairing is never added later by anything but an explicit `grant`; a library the owner has switched
off, or an instance that leaves the room out, refuses like any other room that is off. No title,
address or text is ever echoed in a refusal or written to a log.
"""

from __future__ import annotations

import json
import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from sidekick.api.app import create_app
from sidekick.api.companion import CompanionProblem, _translate
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.markdown_safety import MarkdownRefusedError
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.db import database_factory
from tests.support.automation_rows import Sql
from tests.support.companion import bearer, companion_app, devices, owner, paired_token
from tests.support.companion_library import (
    CAPTURE_TEXT,
    CAPTURE_TITLE,
    CAPTURE_URL,
    count_rows,
    enable_library,
    seed_item,
)
from tests.support.settings import make_settings

COMPANION = "/companion/v1"
READER = {"companion:library:read"}
WRITER = {"companion:library:read", "companion:library:write"}
WRITE_ONLY = {"companion:library:write"}


def headers(token: str, key: str | None = None) -> dict[str, str]:
    return {**bearer(token), "Idempotency-Key": key or f"key-{uuid4().hex}"}


def assert_problem(response: Any, status: int, code: str, reason: str | None = None) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code
    assert body["api_version"] == "companion.v1"
    assert body.get("reason") == reason
    for secret in (CAPTURE_TEXT, CAPTURE_TITLE, CAPTURE_URL):
        assert secret not in response.text


def capture(client: TestClient, token: str, key: str | None = None, **body: Any) -> Any:
    payload = body or {"url": CAPTURE_URL, "text": CAPTURE_TEXT, "title": CAPTURE_TITLE}
    return client.post(f"{COMPANION}/library/captures", headers=headers(token, key), json=payload)


def library_app(rooms: str | None = None) -> Any:
    """The default instance with the opt-in library room named, or exactly the rooms given."""

    if rooms is None:
        return companion_app(f"{DEFAULT_ENABLED_ROOMS},library")
    settings = make_settings().model_copy(
        update={"companion_enabled": True, "enabled_rooms": rooms}
    )
    return create_app(settings, database_factory())


# --- capturing -----------------------------------------------------------------------------


@pytest.mark.integration
def test_a_capture_saves_an_unprocessed_source_from_the_companion() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        response = capture(client, token)
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        saved = response.json()
        assert saved["already_saved"] is False
        item = saved["item"]
        assert item["captured_via"] == "companion"
        assert item["processing"] == "unprocessed"
        assert item["reading_state"] == "added"
        assert item["read_next"] is False
        assert item["title"] == CAPTURE_TITLE
        assert item["source_domain"] == "example.org"
        # No address: a plain text is a source of its own.
        plain = capture(client, token, text="Mer text")
        assert plain.status_code == 200, plain.text
        assert plain.json()["already_saved"] is False
        # The same address again, with a new key, answers the source that is there.
        same = capture(client, token, url=CAPTURE_URL)
        assert same.json()["already_saved"] is True
        assert same.json()["item"]["id"] == item["id"]
    assert count_rows(app, "library_items") == 2


@pytest.mark.integration
def test_a_capture_with_the_same_key_is_written_once_and_another_payload_is_a_conflict() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        first = capture(client, token, "capture-key-0001")
        replay = capture(client, token, "capture-key-0001")
        assert first.status_code == replay.status_code == 200
        assert replay.json()["item"]["id"] == first.json()["item"]["id"]
        other = capture(client, token, "capture-key-0001", url="https://example.org/annan")
        assert_problem(other, 409, "conflict", "idempotency_key_reused")
    assert count_rows(app, "library_items") == 1


@pytest.mark.integration
def test_a_capture_needs_a_key_and_a_source_and_a_known_shape() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        url = f"{COMPANION}/library/captures"
        no_key = client.post(url, headers=bearer(token), json={"text": CAPTURE_TEXT})
        assert_problem(no_key, 422, "validation_error")
        empty = capture(client, token, title=CAPTURE_TITLE)
        assert_problem(empty, 422, "validation_error")
        assert empty.json()["refusal"] == "source_empty"
        extra = capture(client, token, text=CAPTURE_TEXT, body_markdown="# Jag skriver själv")
        assert_problem(extra, 422, "validation_error")
        too_long = capture(client, token, text="x" * 200_001)
        assert_problem(too_long, 422, "validation_error")
    assert count_rows(app, "library_items") == 0


@pytest.mark.integration
def test_a_refused_address_is_422_with_its_closed_code_and_never_the_address() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        response = capture(client, token, url="ftp://example.org/hemlig-adress-sida")
        assert_problem(response, 422, "validation_error")
        assert response.json()["refusal"] == "url_scheme_refused"
        assert "hemlig-adress-sida" not in response.text


@pytest.mark.integration
def test_the_largest_text_fits_one_capture_and_a_larger_body_is_refused_at_the_door() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    line = "😀" * 99 + "\n"
    text = line * 2000
    assert len(text) == 200_000
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        full = capture(client, token, text=text, title="Lång text")
        assert full.status_code == 200, full.text
        assert full.json()["item"]["processing"] == "unprocessed"
        huge = client.post(
            f"{COMPANION}/library/captures",
            headers=headers(token),
            content=json.dumps({"text": "x" * (1024 * 1024)}),
        )
        assert huge.status_code == 413, huge.text


# --- capabilities ----------------------------------------------------------------------------


@pytest.mark.integration
def test_a_device_without_the_capability_is_refused_and_never_gains_it() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    other = f"{COMPANION}/library/{item_id}"
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={"companion:tasks:read"})
        for response in (
            client.get(f"{COMPANION}/library", headers=bearer(token)),
            client.get(other, headers=bearer(token)),
            capture(client, token),
            client.post(
                f"{other}/state", headers=headers(token), json={"version": 1, "read_next": True}
            ),
        ):
            assert_problem(response, 403, "forbidden", "capability_missing")
        # Granting something else, and pairing again, change nothing about it.
        device = devices(app).list_devices(user_id)[0]
        devices(app).grant_scopes(user_id, device.id, {"companion:tasks:complete"})
        shown = client.get(f"{COMPANION}/device", headers=bearer(token)).json()["device"]
        assert sorted(shown["scopes"]) == ["companion:tasks:complete", "companion:tasks:read"]
        assert_problem(
            client.get(f"{COMPANION}/library", headers=bearer(token)),
            403,
            "forbidden",
            "capability_missing",
        )
        # Only a grant that names it gives it.
        devices(app).grant_scopes(user_id, device.id, READER)
        assert client.get(f"{COMPANION}/library", headers=bearer(token)).status_code == 200


@pytest.mark.integration
def test_a_write_needs_the_read_capability_too_and_a_read_cannot_write() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    with TestClient(app) as client:
        write_only = paired_token(client, app, user_id, scopes=WRITE_ONLY)
        read_only = paired_token(client, app, user_id, scopes=READER)
        state = f"{COMPANION}/library/{item_id}/state"
        body = {"version": 1, "read_next": True}
        for token in (write_only, read_only):
            assert_problem(capture(client, token), 403, "forbidden", "capability_missing")
            assert_problem(
                client.post(state, headers=headers(token), json=body),
                403,
                "forbidden",
                "capability_missing",
            )
    assert count_rows(app, "library_items") == 1


@pytest.mark.integration
def test_no_token_is_refused_before_the_body_is_read() -> None:
    app = library_app()
    owner(app)
    with TestClient(app) as client:
        response = client.post(f"{COMPANION}/library/captures", json={"text": CAPTURE_TEXT})
        assert_problem(response, 401, "unauthorized")


# --- reading ---------------------------------------------------------------------------------


@pytest.mark.integration
def test_the_list_pages_by_view_with_a_bounded_limit() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    read = seed_item(app, user_id, title="Läst", reading_state="read", read_at=Sql("now()"))
    unread = [seed_item(app, user_id, title=f"Oläst {index}") for index in range(3)]
    raw = seed_item(app, user_id, title="Rå", processing="unprocessed")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=READER)

        def listed(**params: Any) -> dict[str, Any]:
            response = client.get(f"{COMPANION}/library", params=params, headers=bearer(token))
            assert response.status_code == 200, response.text
            assert response.headers["cache-control"] == "no-store"
            return dict(response.json())

        everything = listed(view="all")
        assert everything["untrusted"] is True
        assert {item["id"] for item in everything["items"]} == {read, raw, *unread}
        assert read not in {item["id"] for item in listed()["items"]}  # read_next is the default
        assert listed(view="unprocessed")["view"] == "unprocessed"
        assert [item["id"] for item in listed(view="unprocessed")["items"]] == [raw]
        first = listed(view="all", limit=2)
        assert len(first["items"]) == 2 and first["has_more"] is True
        second = listed(view="all", limit=2, cursor=first["next_cursor"])
        assert not {item["id"] for item in first["items"]} & {
            item["id"] for item in second["items"]
        }
        for bad in ({"limit": 26}, {"limit": 0}, {"view": "topics"}, {"view": "nonsense"}):
            response = client.get(f"{COMPANION}/library", params=bad, headers=bearer(token))
            assert_problem(response, 422, "validation_error")


@pytest.mark.integration
def test_one_source_is_read_with_its_text_in_pieces_and_another_owners_is_404() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    stranger = owner(app, "stranger")
    enable_library(app, stranger)
    foreign = seed_item(app, stranger, title="Främmande")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        saved = capture(client, token, text="rad ett\nrad två\nrad tre").json()["item"]
        path = f"{COMPANION}/library/{saved['id']}"
        plain = client.get(path, headers=bearer(token))
        assert plain.status_code == 200
        assert plain.json()["body"] is None and plain.json()["capture"] is None
        assert plain.json()["item"]["has_text"] is True
        full = client.get(path, params={"include_body": True}, headers=bearer(token)).json()
        assert full["body"] is None
        assert full["capture"]["text"] == "rad ett\nrad två\nrad tre"
        assert full["capture"]["first_line"] == 1
        assert full["capture"]["next_offset"] is None
        later = client.get(path, params={"include_body": True, "offset": 8}, headers=bearer(token))
        assert later.json()["capture"]["text"] == "rad två\nrad tre"
        assert later.json()["capture"]["first_line"] == 2
        beyond = client.get(
            path, params={"include_body": True, "offset": 9999}, headers=bearer(token)
        )
        assert_problem(beyond, 400, "bad_request")
        assert_problem(
            client.get(f"{COMPANION}/library/{foreign}", headers=bearer(token)), 404, "not_found"
        )
        assert_problem(
            client.get(f"{COMPANION}/library/{uuid4()}", headers=bearer(token)), 404, "not_found"
        )
        # Nothing of the other owner's shows in the list.
        everything = client.get(
            f"{COMPANION}/library", params={"view": "all"}, headers=bearer(token)
        )
        assert [item["id"] for item in everything.json()["items"]] == [saved["id"]]


# --- the reading state -----------------------------------------------------------------------


@pytest.mark.integration
def test_the_state_marks_a_source_read_or_read_next_and_answers_the_record() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    path = f"{COMPANION}/library/{item_id}/state"
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        marked = client.post(path, headers=headers(token), json={"version": 1, "read_next": True})
        assert marked.status_code == 200, marked.text
        assert marked.headers["cache-control"] == "no-store"
        assert marked.json()["read_next"] is True and marked.json()["version"] == 2
        read = client.post(
            path, headers=headers(token), json={"version": 2, "reading_state": "read"}
        )
        assert read.status_code == 200, read.text
        record = read.json()
        assert record["reading_state"] == "read" and record["read_at"] is not None
        # Marking a source read takes it out of "read next".
        assert record["read_next"] is False and record["version"] == 3


@pytest.mark.integration
def test_a_state_change_is_idempotent_and_refuses_a_stale_version_or_an_empty_change() -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    path = f"{COMPANION}/library/{item_id}/state"
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        body = {"version": 1, "reading_state": "skimmed"}
        first = client.post(path, headers=headers(token, "state-key-0001"), json=body)
        replay = client.post(path, headers=headers(token, "state-key-0001"), json=body)
        assert first.status_code == replay.status_code == 200
        assert replay.json()["version"] == first.json()["version"] == 2
        stale = client.post(path, headers=headers(token), json=body)
        assert_problem(stale, 409, "conflict", "stale_version")
        for bad in (
            {"version": 2},
            {"version": 2, "reading_state": "finished"},
            {"version": 0, "read_next": True},
            {"version": 2, "read_next": True, "title": "Ny titel"},
        ):
            assert_problem(
                client.post(path, headers=headers(token), json=bad), 422, "validation_error"
            )
        # Another owner's source, and one that does not exist, are not found.
        stranger = owner(app, "stranger")
        enable_library(app, stranger)
        foreign = seed_item(app, stranger)
        for missing in (foreign, str(uuid4())):
            response = client.post(
                f"{COMPANION}/library/{missing}/state", headers=headers(token), json=body
            )
            assert_problem(response, 404, "not_found")


# --- the owner's switch, the room and the logs ------------------------------------------------


@pytest.mark.integration
def test_a_library_the_owner_has_not_switched_on_is_422_library_off_on_every_route() -> None:
    app = library_app()
    user_id = owner(app)
    item_id = seed_item(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=WRITER)
        responses = [
            client.get(f"{COMPANION}/library", headers=bearer(token)),
            client.get(f"{COMPANION}/library/{item_id}", headers=bearer(token)),
            capture(client, token),
            client.post(
                f"{COMPANION}/library/{item_id}/state",
                headers=headers(token),
                json={"version": 1, "read_next": True},
            ),
        ]
        for response in responses:
            assert_problem(response, 422, "validation_error", "library_off")
            assert "refusal" not in response.json()
    assert count_rows(app, "library_items") == 1


@pytest.mark.integration
def test_a_room_that_is_off_has_no_library_route() -> None:
    app = library_app("work,shopping")
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        responses = [
            client.get(f"{COMPANION}/library", headers=bearer(token)),
            client.get(f"{COMPANION}/library/{item_id}", headers=bearer(token)),
            capture(client, token),
            client.post(
                f"{COMPANION}/library/{item_id}/state",
                headers=headers(token),
                json={"version": 1, "read_next": True},
            ),
        ]
        assert [response.status_code for response in responses] == [404, 404, 404, 404]
        assert client.get(f"{COMPANION}/device", headers=bearer(token)).status_code == 200


@pytest.mark.integration
def test_the_library_room_is_opt_in_so_a_default_instance_has_no_library_route() -> None:
    app = companion_app()
    user_id = owner(app)
    enable_library(app, user_id)
    item_id = seed_item(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        responses = [
            client.get(f"{COMPANION}/library", headers=bearer(token)),
            client.get(f"{COMPANION}/library/{item_id}", headers=bearer(token)),
            capture(client, token),
        ]
        assert [response.status_code for response in responses] == [404, 404, 404]
    assert count_rows(app, "library_items") == 1


@pytest.mark.integration
def test_no_log_record_carries_a_title_an_address_or_a_text(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = library_app()
    user_id = owner(app)
    enable_library(app, user_id)
    caplog.set_level(logging.DEBUG)
    watched = [logging.getLogger(name) for name in ("sidekick", "uvicorn", "fastapi", "fastmcp")]
    for logger in watched:
        logger.addHandler(caplog.handler)
    try:
        with TestClient(app) as client:
            token = paired_token(client, app, user_id, scopes=WRITER)
            saved = capture(client, token).json()["item"]
            capture(client, token, url="ftp://example.org/" + CAPTURE_TITLE, text=CAPTURE_TEXT)
            capture(client, token, title=CAPTURE_TITLE)
            client.get(
                f"{COMPANION}/library/{saved['id']}?include_body=true", headers=bearer(token)
            )
            client.get(f"{COMPANION}/library?view=all", headers=bearer(token))
    finally:
        for logger in watched:
            logger.removeHandler(caplog.handler)
    records = [r for r in caplog.records if not r.name.startswith(("httpx", "httpcore"))]
    assert any(record.getMessage() == "companion_request" for record in records)
    for record in records:
        rendered = f"{record.getMessage()} {record.__dict__}"
        for forbidden in (CAPTURE_TEXT, CAPTURE_TITLE, "hemlig-adress-sida", token):
            assert forbidden not in rendered, (record.name, record.getMessage())


# --- the refusals the envelope carries ---------------------------------------------------------


def test_the_envelope_carries_a_library_refusal_as_its_closed_code_and_nothing_else() -> None:
    for error, refusal in (
        (LibraryRefusedError("source_empty"), "source_empty"),
        (MarkdownRefusedError("line_too_long"), "line_too_long"),
    ):
        problem = _translate(error)
        assert isinstance(problem, CompanionProblem)
        assert (problem.status, problem.code) == (422, "validation_error")
        assert problem.extra == {"refusal": refusal} and problem.reason is None
    # A refusal that is not a closed code (a text) is sent without it, never echoed.
    echoed = _translate(LibraryRefusedError("Hemlig text som inte är en kod"))
    assert isinstance(echoed, CompanionProblem)
    assert echoed.extra is None and echoed.status == 422
