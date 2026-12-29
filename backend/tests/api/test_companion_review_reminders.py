"""The daily repetition reminder (ADR-005; D-078): `ReminderScheduler` queues at most one `review`
reminder per owner and day, from the owner's chosen time and outside the quiet hours, while cards
are due and fewer answers were given than cards are due; the phone reads only the count. All with a
fixed clock. Nothing a card asks about reaches a reminder, the outbox or a log record."""

from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from sidekick.api.app import create_app
from sidekick.companion.push_reminder_store import SqlReminderStore
from sidekick.companion.push_reminders import (
    ReminderScheduler,
    ReminderService,
    reminder_policy,
)
from sidekick.shared.persistence.models import PushOutboxRow, PushReminderRow
from sidekick.work.persistence.store import SqlWorkStore
from tests.db import database_factory
from tests.support.companion import bearer, owner
from tests.support.companion_push import ENDPOINT, factory_of, subscribed
from tests.support.library_rows import insert_fact
from tests.support.review_rows import insert_card, insert_log, insert_settings
from tests.support.settings import make_settings

POLICY = reminder_policy(make_settings())
SECRET = "Hemlig kortfråga 7Q"
# 18:00 in Stockholm (UTC+1): the default time of the reminder.
EVENING = datetime(2026, 11, 9, 17, 0, tzinfo=UTC)
EARLIER_TODAY = datetime(2026, 11, 9, 8, 0, tzinfo=UTC)
TOMORROW = datetime(2026, 11, 10, 8, 0, tzinfo=UTC)


class Clock:
    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def scheduler(app: FastAPI, clock: Clock, store: SqlReminderStore | None = None) -> Any:
    return ReminderScheduler.from_settings(
        app.state.container.settings,
        store or SqlReminderStore(factory_of(app)),
        SqlWorkStore(factory_of(app)),
        clock=clock,
    )


def setup(
    clock: Clock | None = None, *, settings: dict[str, Any] | None = None
) -> tuple[FastAPI, TestClient, UUID, str, Clock]:
    """An app with a subscribed phone and an owner who turned repetition on (`settings` changes
    that row; None writes no row at all)."""

    app = create_app(
        make_settings().model_copy(update={"companion_enabled": True, "push_enabled": True}),
        database_factory(),
    )
    user_id = owner(app)
    client = TestClient(app)
    token, _device = subscribed(client, app, user_id)
    clock = clock or Clock(EVENING)
    container = app.state.container
    container.reminders = ReminderService(SqlReminderStore(factory_of(app)), POLICY, clock=clock)
    if settings is not None:
        with factory_of(app).begin() as session:
            insert_settings(session.connection(), str(user_id), **{"enabled": True, **settings})
    return app, client, user_id, token, clock


def add_cards(
    app: FastAPI,
    user_id: UUID,
    count: int,
    due_at: datetime | None = EARLIER_TODAY,
    **overrides: Any,
) -> list[str]:
    """`count` answered cards due at `due_at`; each asks about a fact whose text is secret."""

    ids = []
    with factory_of(app).begin() as session:
        connection = session.connection()
        for _ in range(count):
            fact = insert_fact(connection, str(user_id), prompt=SECRET, answer=SECRET)
            values = {
                "library_fact_id": fact,
                "fsrs_state": "review",
                "stability": 4.0,
                "difficulty": 5.0,
                "due_at": due_at,
                "last_review_at": due_at and due_at - timedelta(days=4),
                "reps": 1,
                **overrides,
            }
            ids.append(insert_card(connection, str(user_id), **values))
    return ids


def answer(app: FastAPI, user_id: UUID, card_id: str, at: datetime = EARLIER_TODAY) -> None:
    with factory_of(app).begin() as session:
        insert_log(session.connection(), str(user_id), card_id, reviewed_at=at)


def review_reminders(app: FastAPI) -> list[PushReminderRow]:
    with factory_of(app)() as session:
        return list(
            session.scalars(
                select(PushReminderRow)
                .where(PushReminderRow.kind == "review")
                .order_by(PushReminderRow.created_at, PushReminderRow.id)
            )
        )


def outbox_pushes(app: FastAPI) -> list[PushOutboxRow]:
    with factory_of(app)() as session:
        return list(session.scalars(select(PushOutboxRow).where(PushOutboxRow.kind == "r")))


@pytest.mark.integration
def test_a_review_reminder_is_queued_at_the_owners_time_with_the_count_only() -> None:
    app, client, user_id, token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 3)
        add_cards(app, user_id, 2, due_at=TOMORROW)

        clock.now = EVENING - timedelta(seconds=1)
        assert scheduler(app, clock).run_once() == 0
        clock.now = EVENING
        assert scheduler(app, clock).run_once() == 1

        [reminder] = review_reminders(app)
        assert (reminder.dedup_key, reminder.review_due) == ("r:2026-11-09", 3)
        assert reminder.payload_title is None and reminder.task_id is None
        assert reminder.summary_today is None and reminder.due_at is None
        assert [push.dedup_key for push in outbox_pushes(app)] == [str(reminder.id)]

        pending = client.get("/companion/v1/reminders/pending", headers=bearer(token)).json()
        assert pending["items"] == [
            {
                "id": str(reminder.id),
                "kind": "review",
                "title": "",
                "task_id": None,
                "due_at": None,
                "version": None,
                "review_due": 3,
            }
        ]
        assert pending["summary"] is None
        ack = client.post(
            "/companion/v1/reminders/ack", json={"ids": [str(reminder.id)]}, headers=bearer(token)
        )
        assert ack.status_code == 204


@pytest.mark.integration
def test_there_is_one_review_reminder_a_day_and_a_new_one_the_next_day() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 2)
        service = scheduler(app, clock)
        assert service.run_once() == 1
        clock.now = EVENING + timedelta(hours=2, minutes=59)  # 20:59, before the quiet hours
        assert service.run_once() == 0
        clock.now = EVENING + timedelta(days=1)
        assert service.run_once() == 1
        assert [row.dedup_key for row in review_reminders(app)] == ["r:2026-11-09", "r:2026-11-10"]


@pytest.mark.integration
def test_two_schedulers_at_once_queue_one_reminder_and_one_push_per_subscription() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 2)
        services = [scheduler(app, clock) for _ in range(4)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            created = sum(pool.map(lambda service: service.run_once(), services))
        assert created == 1
        assert len(review_reminders(app)) == 1 and len(outbox_pushes(app)) == 1


class _BlindStore(SqlReminderStore):
    """A store that never sees an earlier reminder: two workers that both looked before either
    wrote. Only the database's unique key then keeps the day to one."""

    def reminder_exists(self, user_id: UUID, dedup_key: str) -> bool:
        return False


@pytest.mark.integration
def test_the_database_keeps_the_day_to_one_reminder_when_the_check_races() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 2)
        blind = _BlindStore(factory_of(app))
        assert scheduler(app, clock, blind).run_once() == 1
        assert scheduler(app, clock, blind).run_once() == 0
        assert len(review_reminders(app)) == 1 and len(outbox_pushes(app)) == 1


@pytest.mark.integration
@pytest.mark.parametrize(
    "settings",
    [None, {"enabled": False}, {"push_enabled": False}],
    ids=["no settings row", "repetition off", "push off"],
)
def test_no_reminder_unless_repetition_and_its_push_are_on(settings: dict[str, Any] | None) -> None:
    app, client, user_id, _token, clock = setup(settings=settings)
    with client:
        add_cards(app, user_id, 2)
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []


@pytest.mark.integration
def test_no_reminder_when_the_owner_left_the_library_out_of_repetition() -> None:
    # The app counts 0 cards with include_library off; the phone must not announce any.
    app, client, user_id, _token, clock = setup(settings={"include_library": False})
    with client:
        add_cards(app, user_id, 2)
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []


@pytest.mark.integration
def test_no_reminder_without_an_active_subscription() -> None:
    app, client, user_id, token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 2)
        client.delete("/companion/v1/push/subscription", headers=bearer(token))
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []


@pytest.mark.integration
def test_the_reminder_waits_for_the_end_of_the_quiet_hours() -> None:
    # 06:00 local is inside the quiet hours (21:00-07:00), so the reminder comes at 07:00.
    app, client, user_id, _token, clock = setup(settings={"push_local_time": time(6, 0)})
    with client:
        add_cards(app, user_id, 2, due_at=datetime(2026, 11, 9, 1, 0, tzinfo=UTC))
        clock.now = datetime(2026, 11, 9, 5, 30, tzinfo=UTC)  # 06:30 local
        assert scheduler(app, clock).run_once() == 0
        clock.now = datetime(2026, 11, 9, 6, 0, tzinfo=UTC)  # 07:00 local
        assert scheduler(app, clock).run_once() == 1


@pytest.mark.integration
def test_a_time_of_day_inside_the_quiet_hours_gets_no_reminder_that_day() -> None:
    app, client, user_id, _token, clock = setup(settings={"push_local_time": time(21, 30)})
    with client:
        add_cards(app, user_id, 2)
        clock.now = datetime(2026, 11, 9, 21, 0, tzinfo=UTC)  # 22:00 local
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []


@pytest.mark.integration
def test_no_reminder_when_no_card_is_due_today() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        assert scheduler(app, clock).run_once() == 0
        add_cards(app, user_id, 1, due_at=TOMORROW)  # due after today ends
        add_cards(app, user_id, 1, suspended_at=EARLIER_TODAY)
        add_cards(app, user_id, 1, retired_at=EARLIER_TODAY)
        add_cards(
            app,
            user_id,
            1,
            fsrs_state="new",
            due_at=None,
            stability=None,
            difficulty=None,
            last_review_at=None,
            reps=0,
        )
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []


@pytest.mark.integration
def test_another_owners_cards_are_not_counted() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        other = owner(app, "other")
        add_cards(app, other, 5)
        add_cards(app, user_id, 1)
        assert scheduler(app, clock).run_once() == 1
        [reminder] = review_reminders(app)
        assert (reminder.user_id, reminder.review_due) == (user_id, 1)


@pytest.mark.integration
def test_no_reminder_once_as_many_cards_were_answered_as_are_due() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        due = add_cards(app, user_id, 2)
        for card in due:
            answer(app, user_id, card)
        assert scheduler(app, clock).run_once() == 0
        assert review_reminders(app) == []

        add_cards(app, user_id, 1)  # three due, two answered: one more to go
        assert scheduler(app, clock).run_once() == 1
        assert [row.review_due for row in review_reminders(app)] == [3]


@pytest.mark.integration
def test_an_answer_of_yesterday_does_not_count_today() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        [card] = add_cards(app, user_id, 1)
        answer(app, user_id, card, at=datetime(2026, 11, 8, 22, 59, tzinfo=UTC))  # 23:59 local
        assert scheduler(app, clock).run_once() == 1


@pytest.mark.integration
def test_the_count_follows_the_day_limit_of_the_owner() -> None:
    app, client, user_id, _token, clock = setup(settings={"max_reviews_per_day": 10})
    with client:
        add_cards(app, user_id, 12)
        assert scheduler(app, clock).run_once() == 1
        assert [row.review_due for row in review_reminders(app)] == [10]


@pytest.mark.integration
def test_the_day_ends_at_the_owners_midnight_not_at_utc_midnight() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        add_cards(app, user_id, 1, due_at=datetime(2026, 11, 9, 22, 30, tzinfo=UTC))  # 23:30 local
        add_cards(app, user_id, 1, due_at=datetime(2026, 11, 9, 23, 30, tzinfo=UTC))  # 00:30 local
        assert scheduler(app, clock).run_once() == 1
        assert [row.review_due for row in review_reminders(app)] == [1]


@pytest.mark.integration
def test_an_answer_just_after_the_owners_midnight_counts_for_that_day() -> None:
    app, client, user_id, _token, clock = setup(settings={})
    with client:
        [card] = add_cards(app, user_id, 1)
        answer(app, user_id, card, at=datetime(2026, 11, 8, 23, 30, tzinfo=UTC))  # 00:30 local
        assert scheduler(app, clock).run_once() == 0


@pytest.mark.integration
def test_nothing_a_card_asks_about_reaches_the_reminder_the_outbox_or_a_log(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app, client, user_id, token, clock = setup(settings={})
    sidekick_logger = logging.getLogger("sidekick")
    sidekick_logger.addHandler(caplog.handler)
    with client, caplog.at_level(logging.DEBUG), caplog.at_level(logging.DEBUG, "sidekick"):
        add_cards(app, user_id, 2)
        assert scheduler(app, clock).run_once() == 1
        pending = client.get("/companion/v1/reminders/pending", headers=bearer(token))
    sidekick_logger.removeHandler(caplog.handler)
    assert "Hemlig" not in pending.text
    with factory_of(app)() as session:
        stored = json.dumps(
            [
                dict(row)
                for query in (
                    text("SELECT * FROM sidekick.push_outbox"),
                    text("SELECT * FROM sidekick.push_reminders"),
                )
                for row in session.execute(query).mappings()
            ],
            default=str,
        )
    assert "Hemlig" not in stored and ENDPOINT not in stored
    assert [r for r in caplog.records if r.name.startswith("sidekick.companion")]
    for record in caplog.records:
        rendered = json.dumps(
            [record.getMessage(), repr(record.args), record.exc_text, record.__dict__], default=str
        )
        assert "Hemlig" not in rendered
