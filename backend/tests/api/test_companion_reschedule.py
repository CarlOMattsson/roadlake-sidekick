"""`POST /companion/v1/tasks/{id}/reschedule` ("Imorgon" on a reminder or the watch): one Task to
one day through the `reschedule_tasks` use case, under its own capability, which reads nothing."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from tests.support.companion import bearer, companion_app, create_task, owner, paired_token
from tests.support.companion import owner_actor as actor_of

RESCHEDULE = {"companion:tasks:reschedule"}
SECRET = "Hemlig flyttad titel 9K"
DAY = "2031-03-04"


def path(task_id: UUID) -> str:
    return f"/companion/v1/tasks/{task_id}/reschedule"


def move(client: TestClient, token: str, task: Any, *, key: str | None = None, **body: Any) -> Any:
    return client.post(
        path(task.id),
        headers=bearer(token) | {"Idempotency-Key": key or f"move-{uuid4()}"},
        json={"version": task.version, "day": DAY} | body,
    )


def stored(app: FastAPI, user_id: UUID, task_id: UUID) -> Any:
    return app.state.container.tasks.get(actor_of(user_id), task_id)


@pytest.mark.integration
def test_a_task_moves_to_the_day_and_a_device_without_the_read_right_gets_a_receipt(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client, caplog.at_level(logging.DEBUG):
        token = paired_token(client, app, user_id, scopes=RESCHEDULE)
        response = move(client, token, task)
    assert response.status_code == 200, response.text
    after = stored(app, user_id, task.id)
    assert response.json() == {
        "ok": True,
        "id": str(task.id),
        "version": after.version,
        "status": "todo",
    }
    assert after.version == task.version + 1
    # No time of day before: the end of the owner's day (Stockholm, UTC+1).
    assert after.due_at.astimezone(UTC) == datetime(2031, 3, 4, 22, 59, tzinfo=UTC)
    assert after.title == SECRET
    assert response.headers["cache-control"] == "no-store"
    assert SECRET not in caplog.text


@pytest.mark.integration
def test_a_device_that_may_read_tasks_gets_the_whole_task() -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=RESCHEDULE | {"companion:tasks:read"})
        body = move(client, token, task).json()
    assert body["task"]["title"] == SECRET
    assert body["task"]["id"] == str(task.id)


@pytest.mark.integration
def test_a_replay_moves_nothing_twice_and_a_reused_key_is_refused() -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=RESCHEDULE)
        first = move(client, token, task, key="reminder-r1.reschedule")
        replay = move(client, token, task, key="reminder-r1.reschedule")
        other_day = move(client, token, task, key="reminder-r1.reschedule", day="2031-03-05")
    assert first.json() == replay.json()
    assert other_day.status_code == 409
    assert stored(app, user_id, task.id).version == task.version + 1


@pytest.mark.integration
def test_a_stale_version_is_a_conflict_that_changes_nothing() -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=RESCHEDULE)
        assert move(client, token, task).status_code == 200
        stale = move(client, token, task, day="2031-03-09")
    assert stale.status_code == 409
    assert stale.json()["code"] == "conflict"
    assert stale.json()["reason"] == "stale_version"
    assert SECRET not in stale.text
    assert stored(app, user_id, task.id).version == task.version + 1


@pytest.mark.integration
@pytest.mark.parametrize(
    "body",
    [
        {"day": None},
        {"day": "tomorrow"},
        {"day": "2031-03-04T10:00:00Z"},
        {"day": 1930000000},
        {"day": "1999-12-31"},
        {"day": "9999-12-31"},
        {"version": 0},
        {"title": "smuggled"},
        {"due_at": DAY},
    ],
)
def test_only_a_version_and_a_plain_day_are_taken(body: dict[str, Any]) -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=RESCHEDULE)
        response = move(client, token, task, **body)
    assert response.status_code == 422, response.text
    assert stored(app, user_id, task.id).version == task.version


@pytest.mark.integration
def test_the_right_is_its_own_and_stops_at_the_owner() -> None:
    app = companion_app()
    user_id = owner(app)
    stranger = owner(app, "stranger")
    task = create_task(app, user_id, title=SECRET)
    with TestClient(app) as client:
        ticker = paired_token(client, app, user_id, scopes={"companion:tasks:complete"})
        writer = paired_token(client, app, user_id, scopes={"companion:work:write"})
        mover = paired_token(client, app, user_id, scopes=RESCHEDULE)
        foreign = paired_token(client, app, stranger, scopes=RESCHEDULE)
        for token in (ticker, writer):
            assert move(client, token, task).status_code == 403
        hidden = move(client, foreign, task)
        assert hidden.status_code == 404 and SECRET not in hidden.text
        # The right to move neither ticks nor reads.
        headers = bearer(mover) | {"Idempotency-Key": f"tick-{uuid4()}"}
        tick = client.post(
            f"/companion/v1/tasks/{task.id}/complete",
            headers=headers,
            json={"version": task.version},
        )
        assert tick.status_code == 403
        assert client.get(f"/companion/v1/tasks/{task.id}", headers=headers).status_code == 403
        no_key = client.post(
            path(task.id), headers=bearer(mover), json={"version": task.version, "day": DAY}
        )
        assert no_key.status_code in (400, 422)
        anonymous = client.post(path(task.id), json={"version": task.version, "day": DAY})
        assert anonymous.status_code == 401
    assert stored(app, user_id, task.id).version == task.version
