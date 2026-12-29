"""Optional reminders on a calmer day (ADR-018, section 10): the morning summary and the
repetition reminder are held, a due reminder (also a snoozed one) and a test are delivered. All with
a fixed clock in Stockholm."""

from __future__ import annotations

import logging
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from sidekick.api.app import create_app
from sidekick.companion.push_reminder_store import SqlReminderStore
from sidekick.companion.push_reminders import (
    ReminderScheduler,
    ReminderService,
    reminder_policy,
)
from sidekick.shared.persistence.models import PushOutboxRow, PushReminderRow, TaskRow
from sidekick.start.domain.pace import DayPace
from sidekick.start.persistence import SqlDayPaceStore
from sidekick.work.persistence.store import SqlWorkStore
from tests.db import database_factory
from tests.support.companion import bearer, create_task, owner
from tests.support.companion_push import factory_of, subscribed
from tests.support.library_rows import insert_fact
from tests.support.review_rows import insert_card, insert_settings
from tests.support.settings import make_settings

pytestmark = pytest.mark.integration

# Stockholm is UTC+1 on these days.
DAY = date(2026, 11, 9)
MORNING = datetime(2026, 11, 9, 7, 0, tzinfo=UTC)  # 08:00, the summary's time
EVENING = datetime(2026, 11, 9, 17, 0, tzinfo=UTC)  # 18:00, the repetition reminder's time
SECRET = "Hemlig uppgift 7Q"


class Clock:
    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def setup(**overrides: object) -> tuple[FastAPI, TestClient, UUID, str, UUID, Clock]:
    """An owner with a subscribed phone, a Task due at 14:00 and a card to repeat."""

    settings = make_settings().model_copy(
        update={"companion_enabled": True, "push_enabled": True, **overrides}
    )
    app = create_app(settings, database_factory())
    user_id = owner(app)
    client = TestClient(app)
    token, device = subscribed(client, app, user_id)
    clock = Clock(MORNING)
    app.state.container.reminders = ReminderService(
        SqlReminderStore(factory_of(app)), reminder_policy(settings), clock=clock
    )
    task = create_task(app, user_id, SECRET, due_at=datetime(2026, 11, 9, 13, 0, tzinfo=UTC))
    with factory_of(app).begin() as session:
        session.execute(
            update(TaskRow)
            .where(TaskRow.id == task.id)
            .values(priority="high", created_at=MORNING - timedelta(days=8))
        )
        connection = session.connection()
        insert_settings(connection, str(user_id), enabled=True)
        fact = insert_fact(connection, str(user_id), prompt=SECRET, answer=SECRET)
        insert_card(
            connection,
            str(user_id),
            library_fact_id=fact,
            fsrs_state="review",
            stability=4.0,
            difficulty=5.0,
            due_at=MORNING,
            last_review_at=MORNING - timedelta(days=4),
            reps=1,
        )
    return app, client, user_id, token, device, clock


def run(app: FastAPI, clock: Clock, at: datetime) -> int:
    clock.now = at
    return ReminderScheduler.from_settings(
        app.state.container.settings,
        SqlReminderStore(factory_of(app)),
        SqlWorkStore(factory_of(app)),
        clock=clock,
    ).run_once()


def choose(app: FastAPI, user_id: UUID, pace: DayPace, day: date = DAY) -> None:
    with factory_of(app).begin() as session:
        SqlDayPaceStore.write_pace(session, user_id, day, pace)


def queued(app: FastAPI) -> list[str]:
    """The dedup keys' prefixes and dates of every reminder, in the order they were made."""

    with factory_of(app)() as session:
        rows = session.scalars(
            select(PushReminderRow).order_by(PushReminderRow.created_at, PushReminderRow.id)
        )
        return [row.kind if row.kind in ("due", "test") else row.dedup_key for row in rows]


def pushes(app: FastAPI) -> list[PushOutboxRow]:
    with factory_of(app)() as session:
        return list(session.scalars(select(PushOutboxRow).where(PushOutboxRow.kind == "r")))


def pending(client: TestClient, token: str) -> dict[str, Any]:
    body: dict[str, Any] = client.get(
        "/companion/v1/reminders/pending", headers=bearer(token)
    ).json()
    return body


def test_a_calmer_day_holds_the_optional_reminders_and_delivers_the_others(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app, client, user_id, token, device, clock = setup()
    caplog.set_level(logging.DEBUG)
    choose(app, user_id, "calmer")
    with client:
        assert run(app, clock, MORNING) == 0
        assert run(app, clock, datetime(2026, 11, 9, 12, 45, tzinfo=UTC)) == 1  # the due one
        app.state.container.reminders.queue_test(user_id, device)
        assert run(app, clock, EVENING) == 0

        assert queued(app) == ["due", "test"]
        assert len(pushes(app)) == 2
        body = pending(client, token)
        assert body["summary"] is None
        [due] = [item for item in body["items"] if item["kind"] == "due"]
        assert due["title"] == SECRET

        # Put off: the same reminder is pushed again, also on a calmer day.
        response = client.post(
            f"/companion/v1/reminders/{due['id']}/snooze",
            headers=bearer(token),
            json={"scheduled_for": due["scheduled_for"], "pressed_at": clock.now.isoformat()},
        )
        assert response.status_code == 200, response.text
        later = [push for push in pushes(app) if push.dedup_key == due["id"]]
        assert [push.next_attempt_at for push in later] == [clock.now + timedelta(minutes=15)]

    assert "calmer" not in caplog.text


@pytest.mark.parametrize("pace", [None, "usual", "extra"])
def test_without_the_calmer_choice_everything_is_delivered(pace: DayPace | None) -> None:
    app, client, user_id, _token, _device, clock = setup()
    if pace:
        choose(app, user_id, pace)
    with client:
        run(app, clock, MORNING)
        run(app, clock, EVENING)

        assert queued(app) == ["s:2026-11-09", "r:2026-11-09"]
        assert len(pushes(app)) == 2


def test_the_next_day_is_ordinary_and_gets_no_reminders_from_the_held_one() -> None:
    app, client, user_id, _token, _device, clock = setup()
    choose(app, user_id, "calmer")
    with client:
        run(app, clock, MORNING)
        run(app, clock, EVENING)
        run(app, clock, MORNING + timedelta(days=1))
        run(app, clock, EVENING + timedelta(days=1))

        assert queued(app) == ["s:2026-11-10", "r:2026-11-10"]


def test_the_day_is_the_owners_and_not_utcs() -> None:
    # No quiet hours and a summary from midnight, to reach the hour where the two days differ.
    app, client, user_id, _token, _device, clock = setup(
        push_summary_time=time(0, 0), push_quiet_start=time(0, 0), push_quiet_end=time(0, 0)
    )
    choose(app, user_id, "calmer", DAY + timedelta(days=1))
    with client:
        # 00:30 on the 10th in Stockholm.
        at = datetime(2026, 11, 9, 23, 30, tzinfo=UTC)
        assert run(app, clock, at) == 0

        choose(app, user_id, "usual", DAY + timedelta(days=1))
        assert run(app, clock, at) == 1
        assert queued(app) == ["s:2026-11-10"]


def test_a_changed_pace_delivers_from_then_on() -> None:
    app, client, user_id, _token, _device, clock = setup()
    choose(app, user_id, "calmer")
    with client:
        run(app, clock, MORNING)
        assert queued(app) == []

        choose(app, user_id, "usual")
        run(app, clock, MORNING + timedelta(minutes=10))
        assert queued(app) == ["s:2026-11-09"]

        choose(app, user_id, "calmer")
        run(app, clock, EVENING)
        assert queued(app) == ["s:2026-11-09"]

        choose(app, user_id, "usual")
        run(app, clock, EVENING + timedelta(hours=1))
        assert queued(app) == ["s:2026-11-09", "r:2026-11-09"]


def test_a_failed_read_of_the_day_delivers_as_usual(monkeypatch: pytest.MonkeyPatch) -> None:
    app, client, user_id, _token, _device, clock = setup()
    choose(app, user_id, "calmer")

    def fail(*_args: object) -> None:
        raise RuntimeError("read failed")

    monkeypatch.setattr(SqlDayPaceStore, "read_pace", fail)
    with client:
        run(app, clock, MORNING)

        assert queued(app) == ["s:2026-11-09"]
