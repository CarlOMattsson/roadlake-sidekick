"""Repetition on the device tool gateway (ADR-016): the day's counts, a card, an answer, a pause and
the settings.

The tools are the ones Claude calls; these tests check what the device edge adds: each row's
capability (a read, and writes that also need it), that a card's two sides are library text and so
need the library read capability as well, that the capability the older review routes use opens
none of them, and that what a card asks or answers is never in a refusal or a log.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_library import ANSWER, PROMPT, enable_library, enable_review, seed_card

BASE = "/companion/v1/tools/"
READ = "companion:review:read"
WRITE = "companion:review:write"
LIBRARY = "companion:library:read"
READS = ("get_review",)
WRITES = ("get_review_card", "answer_review", "update_review_settings", "suspend_review_card")
REVIEW_TOOLS = (*READS, *WRITES)


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], *, write: bool = True
) -> Any:
    key = {"Idempotency-Key": f"review-key-{uuid4().hex[:12]}"} if write else {}
    return client.post(BASE + tool, headers={**bearer(token), **key}, json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    assert PROMPT not in response.text and ANSWER not in response.text


@pytest.fixture
def started() -> tuple[FastAPI, Any, dict[str, str]]:
    """An instance with the library room on, an owner with both switches on and one new card."""

    app = companion_app(f"{DEFAULT_ENABLED_ROOMS},library")
    user_id = owner(app)
    enable_library(app, user_id)
    enable_review(app, user_id)
    return app, user_id, seed_card(app, user_id)


def test_the_review_rows_sit_under_the_review_capabilities() -> None:
    for name in REVIEW_TOOLS:
        row = DEVICE_TOOLS[name]
        assert name not in NOT_ON_DEVICES
        assert row.capability == (READ if name in READS else WRITE), name
        assert row.offline is Offline.NONE
    # The settings and a pause reply with the counts or the card state, so they read too; opening a
    # card reads the library text of its two sides.
    for name in ("answer_review", "update_review_settings", "suspend_review_card"):
        assert DEVICE_TOOLS[name].also == READ, name
    assert DEVICE_TOOLS["get_review_card"].also == LIBRARY
    assert DEVICE_TOOLS["get_review"].also is None


@pytest.mark.integration
def test_a_phone_works_through_a_card_pauses_it_and_changes_the_settings(
    started: tuple[FastAPI, Any, dict[str, str]],
) -> None:
    app, user_id, card = started
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, LIBRARY})
        day = structured(post(client, token, "get_review", {}, write=False))
        assert day["new_available"] == 1 and day["next"]["card_id"] == card["card_id"]
        # The counts never say what a card asks.
        assert PROMPT not in str(day) and ANSWER not in str(day)
        face = structured(
            post(client, token, "get_review_card", {"card_id": card["card_id"]}, write=False)
        )
        assert face["front"]["text"] == PROMPT and face["back"]["title"] == ANSWER

        paused = structured(
            post(
                client,
                token,
                "suspend_review_card",
                {"card_id": card["card_id"], "suspended": True},
            )
        )
        assert paused["suspended"] is True
        resumed = structured(
            post(
                client,
                token,
                "suspend_review_card",
                {"card_id": card["card_id"], "suspended": False},
            )
        )
        assert resumed["suspended"] is False

        answered = structured(
            post(
                client,
                token,
                "answer_review",
                {
                    "card_id": card["card_id"],
                    "grade": "good",
                    "reviewed_at": datetime.now(UTC).isoformat(),
                },
            )
        )
        assert answered["done_today"] == 1

        settings = day["settings"]
        changed = structured(
            post(
                client,
                token,
                "update_review_settings",
                {"new_per_day": 3, "expected_version": settings["version"]},
            )
        )
        assert changed["settings"]["new_per_day"] == 3


@pytest.mark.integration
def test_each_review_row_is_forbidden_without_its_capability_and_changes_nothing(
    started: tuple[FastAPI, Any, dict[str, str]],
) -> None:
    app, user_id, card = started
    with TestClient(app) as client:
        calls: dict[str, dict[str, Any]] = {
            "get_review": {},
            "get_review_card": {"card_id": card["card_id"]},
            "answer_review": {
                "card_id": card["card_id"],
                "grade": "good",
                "reviewed_at": datetime.now(UTC).isoformat(),
            },
            "update_review_settings": {"new_per_day": 7},
            "suspend_review_card": {"card_id": card["card_id"], "suspended": True},
        }
        assert set(calls) == set(REVIEW_TOOLS)
        read_only = paired_token(client, app, user_id, scopes={READ})
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        no_library = paired_token(client, app, user_id, scopes={READ, WRITE})
        # The capability of the older routes, and of the rooms next to this one, open none.
        older = paired_token(client, app, user_id, scopes={"companion:review"})
        other = paired_token(
            client, app, user_id, scopes={"companion:library:write", "companion:journal:read"}
        )
        for tool, body in calls.items():
            is_read = tool in READS
            for stranger in (older, other):
                forbidden(post(client, stranger, tool, body, write=not is_read))
            if is_read:
                forbidden(post(client, write_only, tool, body, write=False))
                assert post(client, read_only, tool, body, write=False).status_code == 200
            else:
                forbidden(post(client, read_only, tool, body))
        # A write capability alone does not read the counts its answer carries.
        for tool in ("answer_review", "update_review_settings", "suspend_review_card"):
            forbidden(post(client, write_only, tool, calls[tool]))
        # The two sides of a card are library text: without that read capability it stays shut.
        forbidden(
            post(client, no_library, "get_review_card", calls["get_review_card"], write=False)
        )

        # Nothing a refused call tried was done: the card is still new, awake and unanswered.
        full = paired_token(client, app, user_id, scopes={READ, WRITE, LIBRARY})
        face = structured(
            post(client, full, "get_review_card", {"card_id": card["card_id"]}, write=False)
        )
        assert face["suspended"] is False
        day = structured(post(client, full, "get_review", {}, write=False))
        assert day["done_today"] == 0 and day["settings"]["new_per_day"] != 7


@pytest.mark.integration
def test_what_a_card_asks_and_answers_is_never_logged(
    started: tuple[FastAPI, Any, dict[str, str]], caplog: pytest.LogCaptureFixture
) -> None:
    app, user_id, card = started
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, LIBRARY})
        with caplog.at_level(logging.DEBUG):
            post(client, token, "get_review_card", {"card_id": card["card_id"]}, write=False)
            post(
                client,
                token,
                "answer_review",
                {
                    "card_id": card["card_id"],
                    "grade": "good",
                    "reviewed_at": datetime.now(UTC).isoformat(),
                },
            )
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert PROMPT not in logged and ANSWER not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert {"tool.get_review_card", "tool.answer_review"} <= operations
