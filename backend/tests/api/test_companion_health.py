"""The phone's health routes (ADR-018: HD-02, HD-03, HD-09, contract of
`sidekick.api.companion_health_models`)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.cli import PRESETS
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.health.infrastructure.guard_file import GUARD_FILE_NAME
from tests.support.companion import bearer, companion_app, owner, paired_token

pytestmark = pytest.mark.integration

BASE = "/companion/v1/health"
SOURCE = "com.example.watch"
# The zone of the instance under test. The server counts days there, so the test does too.
OWNER_ZONE = "UTC"


class Phone:
    def __init__(self, client: TestClient, token: str) -> None:
        self.client = client
        self.headers = bearer(token)

    def get(self, path: str, **params: Any) -> Any:
        return self.client.get(BASE + path, params=params, headers=self.headers)

    def send(self, method: str, path: str, body: Any = None, key: str | None = None) -> Any:
        headers = dict(self.headers)
        if method == "PUT" and key is None:
            key = str(uuid4())
        if key is not None:
            headers["Idempotency-Key"] = key
        return self.client.request(method, BASE + path, json=body, headers=headers)

    def grant(self, purpose: str) -> str:
        answer = self.send("PUT", f"/consents/{purpose}", {"version": CONSENT_VERSION})
        assert answer.status_code == 200, answer.text
        return str(answer.json()["consent"]["consent_id"])

    def upload(
        self, category: str, consent_id: str, rows: list[dict[str, Any]], **body: Any
    ) -> Any:
        key = body.pop("key", None)
        payload = {"consent_id": consent_id, "rows": rows, **body}
        return self.send("PUT", f"/summaries/{category}", payload, key)

    def days(self, category: str) -> list[tuple[str, int]]:
        answer = self.get(f"/summaries/{category}")
        assert answer.status_code == 200, answer.text
        return [(row["day"], row["value"]) for row in answer.json()["rows"]]


def day(ago: int = 0) -> str:
    today = datetime.now(ZoneInfo(OWNER_ZONE)).date()
    return (today - timedelta(days=ago)).isoformat()


def row(ago: int = 1, value: int = 420, **fields: Any) -> dict[str, Any]:
    return {
        "day": day(ago),
        "value": value,
        "basis": "session",
        "source": SOURCE,
        "read_at": datetime.now(UTC).isoformat(),
        **fields,
    }


def refused(answer: Any, reason: str) -> None:
    assert answer.status_code == 409, answer.text
    assert answer.json()["reason"] == reason, answer.text


@pytest.fixture
def instance(tmp_path: Path) -> Iterator[tuple[FastAPI, TestClient, UUID, Phone]]:
    app = companion_app(state_directory=tmp_path, owner_timezone=OWNER_ZONE)
    user_id = owner(app)
    with TestClient(app) as client:
        yield app, client, user_id, Phone(client, paired_token(client, app, user_id))


def test_everything_is_off_until_the_owner_says_yes(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance

    answer = phone.get("/consents").json()

    assert {item["state"] for item in answer["purposes"]} == {"off"}
    assert answer["consent_version"] == CONSENT_VERSION
    assert answer["held"] is None
    assert answer["texts"]["intended_purpose"]["sv"]
    refused(phone.get("/summaries/sleep"), "not_shared")
    refused(phone.upload("sleep", str(uuid4()), [row()]), "consent_changed")
    stale = phone.send("PUT", "/consents/sleep", {"version": CONSENT_VERSION - 1})
    assert stale.status_code == 422


def test_an_upload_is_kept_under_its_consent_and_the_later_reading_wins(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")
    early = (datetime.now(UTC) - timedelta(hours=3)).isoformat()

    first = phone.upload("sleep", consent_id, [row(2, 400), row(1, 420)])
    phone.upload("sleep", consent_id, [row(1, 300, read_at=early)])

    assert first.status_code == 200, first.text
    assert first.json()["days"] == [day(2), day(1)]
    assert phone.days("sleep") == [(day(2), 400), (day(1), 420)]


def test_a_removed_day_is_deleted_and_recorded(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")
    phone.upload("sleep", consent_id, [row(2), row(1)])
    before = phone.get("/consents").json()["guard"]["sequence"]

    answer = phone.upload("sleep", consent_id, [], removed=[day(2)])

    assert answer.json()["removed"] == [day(2)]
    assert answer.json()["guard"]["sequence"] == before + 1
    assert [item[0] for item in phone.days("sleep")] == [day(1)]


@pytest.mark.parametrize("stop", ["pause", "withdraw", "delete_data", "another_phone"])
def test_a_queued_upload_is_dropped_once_its_consent_is_gone(
    instance: tuple[FastAPI, TestClient, UUID, Phone], stop: str
) -> None:
    app, client, user_id, phone = instance
    consent_id = phone.grant("sleep")
    sender = phone
    if stop == "pause":
        phone.send("POST", "/consents/sleep/pause", {"paused": True})
    elif stop == "withdraw":
        phone.send("DELETE", "/consents/sleep")
    elif stop == "delete_data":
        phone.send("DELETE", "/categories/sleep/data")
    else:
        sender = Phone(client, paired_token(client, app, user_id))

    refused(sender.upload("sleep", consent_id, [row()]), "consent_changed")


def test_a_retry_after_a_withdrawal_writes_nothing(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")
    batch = [row()]
    phone.upload("sleep", consent_id, batch, key="batch-0001")
    phone.send("DELETE", "/consents/sleep")

    again = phone.upload("sleep", consent_id, batch, key="batch-0001")

    assert again.status_code == 200, again.text
    phone.grant("sleep")
    assert phone.days("sleep") == []


@pytest.mark.parametrize(
    "bad",
    [
        {"value": 7777777},
        {"value": 0},
        {"basis": "total"},
        {"source": "not a package 7777777"},
        {"day": day(-1)},
        {"day": day(365)},
        {"sessions": 3, "kinds": ["run"]},
        {"started_at": "2026-01-01T23:10:00Z"},
        {"note": "7777777"},
    ],
)
def test_a_row_outside_the_contract_is_refused_without_echoing_it(
    instance: tuple[FastAPI, TestClient, UUID, Phone], bad: dict[str, Any]
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")

    answer = phone.upload("sleep", consent_id, [{**row(), **bad}])

    assert answer.status_code == 422, answer.text
    assert "7777777" not in answer.text
    assert phone.days("sleep") == []


def test_exercise_needs_its_sessions_and_kinds(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance
    consent_id = phone.grant("exercise")
    plain = row(1, 45, basis="sessions")

    assert phone.upload("exercise", consent_id, [plain]).status_code == 422
    full = {**plain, "sessions": 2, "kinds": ["cycle", "run", "run"]}
    assert phone.upload("exercise", consent_id, [full]).status_code == 200
    stored = phone.get("/summaries/exercise").json()["rows"][0]
    assert (stored["sessions"], stored["kinds"]) == (2, ["run", "cycle"])


def test_only_a_phone_with_the_capability_and_only_its_own_owner(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    app, client, user_id, phone = instance
    consent_id = phone.grant("sleep")
    phone.upload("sleep", consent_id, [row()])
    watch = Phone(client, paired_token(client, app, user_id, scopes=PRESETS["watch"]))
    stranger_id = owner(app, "stranger")
    stranger = Phone(client, paired_token(client, app, stranger_id))

    for answer in (
        watch.get("/consents"),
        watch.get("/summaries/sleep"),
        watch.upload("sleep", consent_id, [row()]),
        watch.send("DELETE", "/consents/sleep"),
    ):
        assert answer.status_code == 403, answer.text
    refused(stranger.get("/summaries/sleep"), "not_shared")
    refused(stranger.upload("sleep", consent_id, [row(3)]), "consent_changed")
    stranger.grant("sleep")
    assert stranger.days("sleep") == []
    stranger.send("DELETE", "/consents/sleep")
    assert phone.days("sleep") == [(day(1), 420)]

    answer = {
        "consent_id": phone.grant("check_ins"),
        "instrument": "morning",
        "instrument_version": 1,
        "day": day(),
        "slot": "morning",
        "answers": {"energy": 4},
    }
    assert phone.send("PUT", "/check-ins", answer).status_code == 200
    refused(stranger.send("PUT", "/check-ins", answer), "consent_changed")
    stranger.grant("check_ins")
    assert stranger.get("/check-ins").json()["check_ins"] == []
    assert stranger.send("DELETE", f"/check-ins/{day()}").status_code == 200
    assert len(phone.get("/check-ins").json()["check_ins"]) == 1


def test_the_questions_are_data_with_every_step_named(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance

    questions = phone.get("/questions").json()["questions"]

    daily = [(q["instrument"], q["key"]) for q in questions if q["frequency"] == "daily"]
    assert daily == [
        ("morning", "sleep_quality"),
        ("morning", "energy"),
        ("midday", "energy"),
        ("midday", "wellbeing"),
        ("evening", "wellbeing"),
        ("evening", "stress"),
    ]
    assert {q["instrument"] for q in questions if q["default_on"]} == {"morning", "evening"}
    assert all(len(q["labels"]) == 5 for q in questions if q["frequency"] == "daily")
    assert {q["higher_is"] for q in questions if q["key"] == "stress"} == {"worse"}


def checkin(consent_id: str, **fields: Any) -> dict[str, Any]:
    return {
        "consent_id": consent_id,
        "instrument": "evening",
        "instrument_version": 1,
        "day": day(),
        "slot": "evening",
        "answers": {"wellbeing": 4, "stress": 2},
        **fields,
    }


def test_a_check_in_holds_the_day_and_part_of_day_and_can_be_redone_and_deleted(
    instance: tuple[FastAPI, TestClient, UUID, Phone],
) -> None:
    *_, phone = instance
    consent_id = phone.grant("check_ins")
    phone.send("PUT", "/check-ins", checkin(consent_id))

    redone = phone.send("PUT", "/check-ins", checkin(consent_id, answers={"stress": 5}))

    assert redone.status_code == 200, redone.text
    assert phone.get("/check-ins").json()["check_ins"] == [
        {
            "instrument": "evening",
            "instrument_version": 1,
            "day": day(),
            "slot": "evening",
            # Answer by answer: what was not sent again stays.
            "answers": {"wellbeing": 4, "stress": 5},
        }
    ]
    assert phone.send("DELETE", f"/check-ins/{day()}").status_code == 200
    assert phone.get("/check-ins").json()["check_ins"] == []


@pytest.mark.parametrize(
    "fields",
    [
        {"slot": "morning"},
        {"slot": None},
        {"instrument_version": 2},
        {"answers": {"mood": 3}},
        {"answers": {"stress": 6}},
        {"answers": {"stress": True}},
        {"instrument_version": True},
        {"day": day(400)},
    ],
)
def test_a_check_in_that_does_not_fit_its_question_is_refused(
    instance: tuple[FastAPI, TestClient, UUID, Phone], fields: dict[str, Any]
) -> None:
    *_, phone = instance
    consent_id = phone.grant("check_ins")

    answer = phone.send("PUT", "/check-ins", checkin(consent_id, **fields))

    assert answer.status_code == 422, answer.text


def test_held_data_is_unreadable_until_the_owner_answers(
    instance: tuple[FastAPI, TestClient, UUID, Phone], tmp_path: Path
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")
    answers = phone.grant("check_ins")
    phone.upload("sleep", consent_id, [row()])
    guard = phone.get("/consents").json()["guard"]
    # What a restored disk image looks like: this phone has seen more than the database knows.
    held = phone.get(
        "/consents", seen_instance=guard["instance_id"], seen_sequence=guard["sequence"] + 1
    ).json()["held"]

    assert held["rows"] == 1 and held["categories"] == ["sleep"]
    refused(phone.get("/summaries/sleep"), "held")
    refused(phone.get("/check-ins"), "held")
    refused(phone.upload("sleep", consent_id, [row(2)]), "held")
    refused(phone.send("PUT", "/check-ins", checkin(answers)), "held")
    refused(phone.send("PUT", "/consents/steps", {"version": CONSENT_VERSION}), "held")

    kept = phone.send("POST", "/held", {"answer": "keep"})

    assert kept.status_code == 200, kept.text
    assert kept.json()["held"] is None
    states = {item["purpose"]: item for item in kept.json()["purposes"]}
    assert states["sleep"]["state"] == "active"
    assert states["sleep"]["consent_id"] != consent_id
    assert states["check_ins"]["state"] == "off"
    assert phone.days("sleep") == [(day(1), 420)]
    assert (tmp_path / GUARD_FILE_NAME).exists()


@pytest.mark.parametrize("answer", ["keep", "delete"])
def test_an_answered_restore_is_not_asked_again(
    instance: tuple[FastAPI, TestClient, UUID, Phone], answer: str
) -> None:
    *_, phone = instance
    consent_id = phone.grant("sleep")
    phone.upload("sleep", consent_id, [row()])
    guard = phone.get("/consents").json()["guard"]
    seen = {"instance_id": guard["instance_id"], "sequence": guard["sequence"] + 5}
    query = {"seen_instance": seen["instance_id"], "seen_sequence": seen["sequence"]}
    assert phone.get("/consents", **query).json()["held"] is not None

    answered = phone.send("POST", "/held", {"answer": answer, "seen": seen})

    assert answered.status_code == 200, answered.text
    again = phone.get("/consents", **query).json()
    assert again["held"] is None
    assert again["guard"]["sequence"] >= seen["sequence"]


def test_with_the_features_off_there_are_no_health_routes(tmp_path: Path) -> None:
    app = companion_app(state_directory=tmp_path, health_enabled=False)
    user_id = owner(app)
    with TestClient(app) as client:
        phone = Phone(client, paired_token(client, app, user_id))

        assert phone.get("/consents").status_code == 404
        assert phone.upload("sleep", str(uuid4()), [row()]).status_code == 404
        device = client.get("/companion/v1/device", headers=phone.headers).json()

    assert device["health_enabled"] is False


def test_a_phone_paired_before_health_data_gets_the_capability_and_still_nothing_is_shared(
    tmp_path: Path,
) -> None:
    app = companion_app(state_directory=tmp_path)
    user_id = owner(app)
    before = frozenset(
        scope for scope in PRESETS["app"] if not scope.startswith("companion:health")
    )
    with TestClient(app) as client:
        phone = Phone(client, paired_token(client, app, user_id, scopes=before))
        assert phone.get("/consents").status_code == 403

    with TestClient(app) as client:  # the next start widens the phone
        phone.client = client
        consents = phone.get("/consents")
        assert consents.status_code == 200, consents.text
        assert {item["state"] for item in consents.json()["purposes"]} == {"off"}
        # The capability opens the routes; without a yes nothing is read, stored or shown.
        refused(phone.get("/summaries/sleep"), "not_shared")
        refused(phone.get("/check-ins"), "not_shared")
        refused(phone.upload("sleep", str(uuid4()), [row()]), "consent_changed")
        refused(phone.send("PUT", "/check-ins", checkin(str(uuid4()))), "consent_changed")


@pytest.mark.parametrize("path", ["/check-ins", "/summaries/steps"])
def test_a_range_that_ends_before_what_is_kept_is_refused(
    instance: tuple[FastAPI, TestClient, UUID, Phone], path: str
) -> None:
    *_, phone = instance
    phone.grant("check_ins")
    phone.grant("steps")

    for last in ("0001-01-01", day(400)):
        answer = phone.get(path, to=last)

        assert answer.status_code == 422, answer.text
