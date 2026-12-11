"""`/companion/v1/review`: the day's spaced repetition on the paired phone (ADR-005).

One capability, `companion:review`, reads the counts and a card and answers a batch. The counts
never say what a card asks; a card's text is library text and is answered only on the card route.
Each answer has its own key (`client_review_id`), so a phone that was offline can send the same
answers again. No question or answer is ever written to a log.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from sidekick.api.app import create_app
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.db import database_factory
from tests.support.companion import bearer, companion_app, devices, owner, paired_token
from tests.support.companion_library import (
    ANSWER,
    PROMPT,
    count_rows,
    enable_library,
    enable_review,
    seed_card,
)
from tests.support.settings import make_settings

COMPANION = "/companion/v1"
REVIEWER = {"companion:review"}


def assert_problem(response: Any, status: int, code: str, reason: str | None = None) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code
    assert body["api_version"] == "companion.v1"
    assert body.get("reason") == reason
    assert PROMPT not in response.text and ANSWER not in response.text


def answer(card_id: str, key: str | None = None, **fields: Any) -> dict[str, Any]:
    return {
        "card_id": card_id,
        "grade": "good",
        "reviewed_at": datetime.now(UTC).isoformat(),
        "client_review_id": key or f"review-{uuid4().hex[:16]}",
        **fields,
    }


def send(client: TestClient, token: str, *answers: dict[str, Any]) -> Any:
    return client.post(
        f"{COMPANION}/review/answers", headers=bearer(token), json={"answers": list(answers)}
    )


def review_app(rooms: str | None = None) -> Any:
    """The default instance with the opt-in library room named, or exactly the rooms given."""

    if rooms is None:
        return companion_app(f"{DEFAULT_ENABLED_ROOMS},library")
    settings = make_settings().model_copy(
        update={"companion_enabled": True, "enabled_rooms": rooms}
    )
    return create_app(settings, database_factory())


def started() -> tuple[Any, Any, dict[str, str]]:
    """An app whose owner has both switches on and one new card."""

    app = review_app()
    user_id = owner(app)
    enable_library(app, user_id)
    enable_review(app, user_id)
    return app, user_id, seed_card(app, user_id)


# --- reading ----------------------------------------------------------------------------------


@pytest.mark.integration
def test_the_day_is_counts_and_the_next_card_and_never_what_a_card_asks() -> None:
    app, user_id, card = started()
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        response = client.get(f"{COMPANION}/review", headers=bearer(token))
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        day = response.json()
        assert day["new_available"] == 1 and day["due"] == 1 and day["done_today"] == 0
        assert day["next"] == {"card_id": card["card_id"], "kind": "fact"}
        assert day["settings"]["enabled"] is True
        assert PROMPT not in response.text and ANSWER not in response.text


@pytest.mark.integration
def test_a_card_is_read_with_both_sides_and_another_owners_is_404() -> None:
    app, user_id, card = started()
    stranger = owner(app, "stranger")
    enable_library(app, stranger)
    foreign = seed_card(app, stranger)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        response = client.get(f"{COMPANION}/review/cards/{card['card_id']}", headers=bearer(token))
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        face = response.json()
        assert face["front"] == {"text": PROMPT}
        assert face["back"]["title"] == ANSWER and face["kind"] == "fact"
        assert face["card_id"] == card["card_id"] and face["source_item_id"] == card["item_id"]
        assert face["suspended"] is False
        for missing in (foreign["card_id"], str(uuid4())):
            gone = client.get(f"{COMPANION}/review/cards/{missing}", headers=bearer(token))
            assert_problem(gone, 404, "not_found")


# --- capabilities -----------------------------------------------------------------------------


@pytest.mark.integration
def test_a_device_without_the_capability_is_refused_and_never_gains_it() -> None:
    app, user_id, card = started()
    with TestClient(app) as client:
        token = paired_token(
            client, app, user_id, scopes={"companion:library:read", "companion:library:write"}
        )
        refused = [
            client.get(f"{COMPANION}/review", headers=bearer(token)),
            client.get(f"{COMPANION}/review/cards/{card['card_id']}", headers=bearer(token)),
            send(client, token, answer(card["card_id"])),
        ]
        for response in refused:
            assert_problem(response, 403, "forbidden", "capability_missing")
        device = devices(app).list_devices(user_id)[0]
        devices(app).grant_scopes(user_id, device.id, {"companion:tasks:read"})
        assert_problem(
            client.get(f"{COMPANION}/review", headers=bearer(token)),
            403,
            "forbidden",
            "capability_missing",
        )
        devices(app).grant_scopes(user_id, device.id, REVIEWER)
        assert client.get(f"{COMPANION}/review", headers=bearer(token)).status_code == 200
    assert count_rows(app, "review_log") == 0


@pytest.mark.integration
def test_no_token_is_refused_before_the_body_is_read() -> None:
    app, _user_id, card = started()
    with TestClient(app) as client:
        response = client.post(
            f"{COMPANION}/review/answers", json={"answers": [answer(card["card_id"])]}
        )
        assert_problem(response, 401, "unauthorized")


# --- answering --------------------------------------------------------------------------------


@pytest.mark.integration
def test_an_answer_is_written_on_the_companion_channel_and_moves_the_day() -> None:
    app, user_id, card = started()
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        response = send(client, token, answer(card["card_id"], duration_ms=4200))
        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        body = response.json()
        assert body["outcomes"] == ["ok"]
        assert body["review"]["done_today"] == 1 and body["review"]["new_available"] == 0
    assert count_rows(app, "review_log") == 1
    store: Any = app.state.container.session_factory
    with store.begin() as session:
        from sqlalchemy import text

        row = session.execute(
            text("SELECT channel, rating, duration_ms FROM sidekick.review_log")
        ).one()
    assert (row.channel, row.rating, row.duration_ms) == ("companion", 3, 4200)


@pytest.mark.integration
def test_a_batch_has_one_outcome_for_each_answer_in_the_order_sent() -> None:
    app, user_id, card = started()
    stranger = owner(app, "stranger")
    enable_library(app, stranger)
    foreign = seed_card(app, stranger)
    old = datetime.now(UTC) - timedelta(days=31)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        first = answer(card["card_id"], "review-key-0001", grade="again")
        assert send(client, token, first).json()["outcomes"] == ["ok"]
        # The same key again is a success that wrote nothing, and does not stop the others.
        mixed = send(
            client,
            token,
            first,
            answer(foreign["card_id"]),
            answer(str(uuid4())),
            answer(card["card_id"], "review-key-0002", reviewed_at=old.isoformat()),
            answer(card["card_id"], "review-key-0003"),
        )
        assert mixed.status_code == 200, mixed.text
        assert mixed.json()["outcomes"] == ["duplicate", "card_gone", "card_gone", "too_old", "ok"]
    assert count_rows(app, "review_log") == 2


@pytest.mark.integration
def test_the_same_batch_sent_again_after_an_offline_stretch_writes_nothing_twice() -> None:
    app, user_id, card = started()
    batch = [answer(card["card_id"], f"offline-key-{index:04d}") for index in range(3)]
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        assert send(client, token, *batch).json()["outcomes"] == ["ok", "ok", "ok"]
        again = send(client, token, *batch)
        assert again.json()["outcomes"] == ["duplicate", "duplicate", "duplicate"]
    assert count_rows(app, "review_log") == 3


@pytest.mark.integration
def test_a_batch_holds_one_to_fifty_answers_of_a_known_shape() -> None:
    app, user_id, card = started()
    card_id = card["card_id"]
    good = answer(card_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        fifty = [answer(card_id, f"fifty-key-{index:04d}") for index in range(50)]
        assert send(client, token, *fifty).status_code == 200
        many = [answer(card_id, f"extra-key-{index:04d}") for index in range(51)]
        refusals = [
            send(client, token, *many),
            send(client, token),
            send(client, token, {**good, "grade": "hard"}),
            send(client, token, {**good, "grade": 3}),
            send(client, token, {**good, "reviewed_at": "2026-12-11T10:00:00"}),
            send(client, token, {**good, "client_review_id": "kort"}),
            send(client, token, {**good, "client_review_id": "x" * 65}),
            send(client, token, {**good, "duration_ms": -1}),
            send(client, token, {**good, "duration_ms": 600_001}),
            send(client, token, {**good, "card_id": "inte-ett-id"}),
            send(client, token, {**good, "channel": "app"}),
            client.post(f"{COMPANION}/review/answers", headers=bearer(token), json={}),
        ]
        for response in refusals:
            assert_problem(response, 422, "validation_error")
    assert count_rows(app, "review_log") == 50


@pytest.mark.integration
def test_the_latest_answer_is_changed_by_its_id_and_an_earlier_one_or_a_reused_key_is_not() -> None:
    app, user_id, card = started()
    card_id = card["card_id"]
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        slip = send(client, token, answer(card_id, "review-key-0001", grade="again")).json()
        assert slip["review"]["later_today"] == 1
        last = slip["review"]["last_answer"]
        assert last["card_id"] == card_id
        change = answer(card_id, "change-key-0001", corrects=last["answer_id"])
        changed = send(client, token, change).json()
        assert changed["outcomes"] == ["ok"]
        assert (changed["review"]["done_today"], changed["review"]["later_today"]) == (1, 0)

        # Each has its own outcome, and the batch goes on after one that cannot be written.
        mixed = send(
            client,
            token,
            change,
            answer(card_id, "review-key-0001", grade="good"),
            answer(card_id, "change-key-0002", corrects=last["answer_id"]),
            answer(card_id, "change-key-0003", corrects=str(uuid4())),
            answer(card_id, "review-key-0002"),
        )
        assert mixed.status_code == 200, mixed.text
        assert mixed.json()["outcomes"] == [
            "duplicate",
            "conflict",
            "not_changeable",
            "not_changeable",
            "ok",
        ]
        assert mixed.json()["review"]["done_today"] == 2
        malformed = send(client, token, {**change, "corrects": "inte-ett-id"})
        assert_problem(malformed, 422, "validation_error")
        assert "last_answer" not in client.get(f"{COMPANION}/review", headers=bearer(token)).json()
    assert count_rows(app, "review_log") == 3


# --- the owner's switches, the room and the logs ------------------------------------------------


@pytest.mark.integration
def test_repetition_the_owner_has_not_switched_on_shows_an_empty_day() -> None:
    app = review_app()
    user_id = owner(app)
    enable_library(app, user_id)
    card = seed_card(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        day = client.get(f"{COMPANION}/review", headers=bearer(token)).json()
        assert day["due"] == 0 and day["new_available"] == 0 and day["next"] is None
        assert day["settings"]["enabled"] is False
        assert card["card_id"] not in str(day)


@pytest.mark.integration
def test_with_the_library_room_off_the_day_is_empty_and_no_card_is_served() -> None:
    app = review_app("work,shopping")
    user_id = owner(app)
    enable_library(app, user_id)
    enable_review(app, user_id)
    card = seed_card(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=REVIEWER)
        day = client.get(f"{COMPANION}/review", headers=bearer(token))
        assert day.status_code == 200, day.text
        assert day.json()["new_available"] == 0 and day.json()["next"] is None
        # A card is library text: its route goes with the room.
        gone = client.get(f"{COMPANION}/review/cards/{card['card_id']}", headers=bearer(token))
        assert gone.status_code == 404
        # Repetition belongs to Start, which is always on: an answer is still written.
        assert send(client, token, answer(card["card_id"])).json()["outcomes"] == ["ok"]


@pytest.mark.integration
def test_no_log_record_carries_a_question_an_answer_or_a_card_id(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app, user_id, card = started()
    caplog.set_level(logging.DEBUG)
    watched = [logging.getLogger(name) for name in ("sidekick", "uvicorn", "fastapi", "fastmcp")]
    for logger in watched:
        logger.addHandler(caplog.handler)
    try:
        with TestClient(app) as client:
            token = paired_token(client, app, user_id, scopes=REVIEWER)
            client.get(f"{COMPANION}/review", headers=bearer(token))
            client.get(f"{COMPANION}/review/cards/{card['card_id']}", headers=bearer(token))
            send(client, token, answer(card["card_id"], "log-check-key-0001"))
            send(client, token, answer(card["card_id"], "log-check-key-0001"))
            send(client, token, answer(str(uuid4())), {"card_id": card["card_id"]})
    finally:
        for logger in watched:
            logger.removeHandler(caplog.handler)
    records = [r for r in caplog.records if not r.name.startswith(("httpx", "httpcore"))]
    assert any(record.getMessage() == "companion_request" for record in records)
    for record in records:
        rendered = f"{record.getMessage()} {record.__dict__}"
        for forbidden in (PROMPT, ANSWER, card["card_id"], "log-check-key-0001", token):
            assert forbidden not in rendered, (record.name, record.getMessage())
