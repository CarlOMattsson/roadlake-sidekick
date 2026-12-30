"""What a run read is emptied 30 days after it was noted: by the worker, and what the readers of an
emptied datapoint then get."""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text

from sidekick.automations.application.suggestions import (
    DecisionItem,
    ItemError,
    ItemOutcome,
    UndoOutcome,
)
from sidekick.automations.domain.checking import check_item, proposal_view
from sidekick.automations.domain.suggestion import Decision, DecisionChannel, SuggestionState
from sidekick.automations.persistence import SqlAutomationStore
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore_plan import verify_restorable
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from sidekick.work import worker
from tests.support.automation_run_world import (
    START,
    World,
    approved_automation,
    make_world,
    ok,
    person,
    recorded,
    scalar,
    set_column,
    started,
    task_suggestion,
)
from tests.support.settings import make_settings

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

CANARY = "canary-source-text"
PAST = START + timedelta(days=31)


def _points(*names: str) -> list[dict[str, Any]]:
    """A mail sender for each name, each from a mail of its own; the first has the key `anna`."""

    return [
        person(
            name=f"{CANARY} {name}",
            source_label=f"{CANARY} label {name}",
            source_ref=f"<{name}@example.se>",
            key="anna" if number == 0 else name,
        )
        for number, name in enumerate(names)
    ]


async def _recorded(world: World, *names: str) -> tuple[dict[str, Any], list[str], str]:
    """A running run with a datapoint per name and one card resting on the first."""

    run = await started(world, await approved_automation(world))
    result = await recorded(world, run, datapoints=_points(*names), suggestions=[task_suggestion()])
    return run, [item["id"] for item in result["datapoints"]], result["suggestions"][0]["id"]


def _row(world: World, point_id: str) -> dict[str, Any]:
    with world.container.session_factory.begin() as session:
        statement = text("SELECT * FROM sidekick.automation_datapoints WHERE id = :id")
        return dict(session.execute(statement, {"id": UUID(point_id)}).mappings().one())


def _emptied(world: World, point_ids: Sequence[str]) -> list[bool]:
    rows = [_row(world, point_id) for point_id in point_ids]
    for row in rows:
        assert (row["fields"] is None) == (row["source_label"] is None) == bool(row["purged_at"])
    return [row["purged_at"] is not None for row in rows]


async def _work(monkeypatch: pytest.MonkeyPatch, at: datetime) -> None:
    """One whole iteration of the automation worker, with its clock at `at`."""

    monkeypatch.setattr(worker, "get_settings", make_settings)
    monkeypatch.setattr(worker, "utc_now", lambda: at)
    assert await worker.run_worker(once=True)


async def test_the_worker_empties_a_datapoint_at_its_date_and_keeps_what_identifies_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    _, [point], card = await _recorded(world, "anna")
    before = _row(world, point)

    await _work(monkeypatch, START + timedelta(days=30) - timedelta(seconds=1))
    assert _row(world, point) == before

    due = START + timedelta(days=30)
    await _work(monkeypatch, due)

    after = _row(world, point)
    assert (after["fields"], after["source_label"], after["purged_at"]) == (None, None, due)
    erased = {"fields", "source_label", "purged_at"}
    assert {key: value for key, value in after.items() if key not in erased} == {
        key: value for key, value in before.items() if key not in erased
    }
    with world.container.session_factory.begin() as session:
        held = session.execute(
            text("SELECT datapoint_ids FROM sidekick.automation_suggestions WHERE id = :id"),
            {"id": UUID(card)},
        ).scalar_one()
    assert held == [UUID(point)]


async def test_a_card_that_can_still_be_decided_keeps_what_it_rests_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    _, points, _ = await _recorded(world, "anna", "bo")
    # Both are older than the card, as if noted early in a run that stayed open.
    for point in points:
        set_column(world, "automation_datapoints", point, "purge_after", START + timedelta(days=1))

    await _work(monkeypatch, START + timedelta(days=14) - timedelta(seconds=1))
    assert _emptied(world, points) == [False, True]

    await _work(monkeypatch, START + timedelta(days=14))
    assert _emptied(world, points) == [True, True]


async def test_one_pass_is_bounded_takes_the_oldest_first_and_can_be_repeated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    _, points, _ = await _recorded(world, "anna", "bo", "cy")
    for age, point in enumerate(points):
        set_column(
            world, "automation_datapoints", point, "purge_after", START + timedelta(days=20 + age)
        )
    from sidekick.automations import retention

    store = SqlAutomationStore(world.container.session_factory)
    monkeypatch.setattr(retention, "PURGE_BATCH", 2)

    assert retention.purge(store, lambda: PAST).datapoints == 2
    assert _emptied(world, points) == [True, True, False]
    assert retention.purge(store, lambda: PAST).datapoints == 1
    assert retention.purge(store, lambda: PAST).datapoints == 0
    assert _row(world, points[0])["purged_at"] == PAST


async def test_every_reader_answers_after_the_text_is_gone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    run, [point], card = await _recorded(world, "anna")
    await _work(monkeypatch, PAST)
    reader = world.claude_no_run

    detail = await ok(world, reader, "get_suggestion", suggestion_id=card)
    assert detail["suggestion"]["source_label"] is None
    [shown] = detail["suggestion"]["datapoints"]
    assert (shown["id"], shown["fields"], shown["source_label"]) == (point, None, None)
    listed = await ok(world, reader, "list_suggestions")
    assert all(item["source_label"] is None for item in listed["items"])
    await ok(world, reader, "get_automation_report")

    store = SqlAutomationStore(world.container.session_factory)
    owner = world.claude.user_id

    def checked(session: Any) -> dict[str, Any]:
        points = {p.id: p for p in store.list_run_datapoints(session, owner, UUID(run["id"]))}
        return proposal_view(check_item(store.get_suggestion(session, owner, UUID(card)), points))

    assert store.transaction(checked)["datapoints"] == [{"kind": "person", "source": "mail"}]
    document = OwnerExportService(StoreBase(world.container.session_factory)).export(
        Actor(owner, frozenset())
    )
    verify_restorable(document)


async def test_an_emptied_datapoint_cannot_carry_a_new_proposal(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    run, [point], _ = await _recorded(world, "anna")
    await _work(monkeypatch, PAST)

    result = await recorded(
        world,
        run,
        suggestions=[task_suggestion("Pay the invoice", datapoint_refs=[point])],
    )

    assert result["suggestions"] == []
    assert [item["code"] for item in result["rejected"]] == ["datapoint_not_in_run"]


async def test_the_purge_logs_a_count_and_no_text(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    world = make_world()
    await _recorded(world, "anna", "bo")
    store = SqlAutomationStore(world.container.session_factory)
    monkeypatch.setattr(worker, "utc_now", lambda: PAST)
    logger = logging.getLogger("sidekick")
    logger.addHandler(caplog.handler)
    try:
        with caplog.at_level(logging.DEBUG, "sidekick"):
            worker.tend_automations(store)
            worker.tend_automations(store)
    finally:
        logger.removeHandler(caplog.handler)

    [record] = [r for r in caplog.records if r.getMessage() == "automation texts purged"]
    assert (record.automation_datapoints_purged, record.automation_suggestions_purged) == (2, 0)
    assert CANARY not in str([vars(r) for r in caplog.records])


# --- the text of suggestions ---------------------------------------------------------------------

CARDS = ("applied", "dismissed", "undone", "waiting")
DAY = timedelta(days=1)


def _card_row(world: World, card_id: str) -> dict[str, Any]:
    with world.container.session_factory.begin() as session:
        statement = text("SELECT * FROM sidekick.automation_suggestions WHERE id = :id")
        return dict(session.execute(statement, {"id": UUID(card_id)}).mappings().one())


def _purged(world: World, cards: dict[str, str]) -> set[str]:
    found: set[str] = set()
    for name, card_id in cards.items():
        row = _card_row(world, card_id)
        texts = (row["payload"], row["proposed_payload"], row["rationale"])
        if row["payload_purged_at"] is None:
            assert None not in texts
        else:
            assert texts == (None, None, None)
            found.add(name)
    return found


def _proposals() -> list[dict[str, Any]]:
    return [task_suggestion(f"{CANARY} {name}", rationale=f"{CANARY} why {name}") for name in CARDS]


def _decide(world: World, card_id: str, decision: Decision) -> ItemOutcome:
    """The owner decides in the app, through the use case the app's tool calls."""

    version = _card_row(world, card_id)["version"]
    [outcome] = world.container.automation_suggestions.decide(
        world.app,
        [DecisionItem(UUID(card_id), version, decision)],
        channel=DecisionChannel.APP,
        session_id=None,
        idempotency_key=f"retention-{card_id}-{decision.value}-{version}",
        correlation_id=None,
    )
    return outcome


def _undo(world: World, card_id: str) -> UndoOutcome:
    version = _card_row(world, card_id)["version"]
    return world.container.automation_suggestions.undo(
        world.app,
        UUID(card_id),
        expected_version=version,
        idempotency_key=f"retention-undo-{card_id}-{version}",
    )


async def _decided_cards() -> tuple[World, dict[str, Any], dict[str, str]]:
    """One card of each fate. All are decided at START, one is undone ten days later, and one is
    left to run out."""

    world = make_world()
    world.container.automation_suggestions.clock = world.clock
    run = await started(world, await approved_automation(world))
    result = await recorded(world, run, datapoints=_points("anna"), suggestions=_proposals())
    cards = dict(zip(CARDS, (item["id"] for item in result["suggestions"]), strict=True))
    decisions = {"applied": Decision.APPROVE, "dismissed": Decision.DISMISS}
    decisions["undone"] = Decision.APPROVE
    for name, decision in decisions.items():
        assert _decide(world, cards[name], decision).error is None
    world.clock.advance(10 * DAY)
    _undo(world, cards["undone"])
    return world, run, cards


async def test_the_text_of_a_card_goes_30_days_after_its_decision_or_expiry(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    world, _, cards = await _decided_cards()
    before = _card_row(world, cards["applied"])
    # A card whose check never finished has run out like any other that nobody decided.
    set_column(world, "automation_suggestions", cards["waiting"], "state", "received")
    second = timedelta(seconds=1)

    await _work(monkeypatch, START + 30 * DAY - second)
    assert _purged(world, cards) == set()
    await _work(monkeypatch, START + 30 * DAY)
    assert _purged(world, cards) == {"applied", "dismissed"}
    # Undone on day 10, so it goes on day 40; the waiting card ran out on day 14 and goes on 44.
    await _work(monkeypatch, START + 40 * DAY - second)
    assert _purged(world, cards) == {"applied", "dismissed"}
    await _work(monkeypatch, START + 40 * DAY)
    assert _purged(world, cards) == {"applied", "dismissed", "undone"}
    await _work(monkeypatch, START + 44 * DAY - second)
    assert "waiting" not in _purged(world, cards)
    await _work(monkeypatch, START + 44 * DAY)
    assert _purged(world, cards) == set(CARDS)

    logged = [r for r in caplog.records if r.getMessage() == "automation texts purged"]
    assert sum(r.automation_suggestions_purged for r in logged) == len(CARDS)
    assert CANARY not in caplog.text
    after = _card_row(world, cards["applied"])
    erased = {"payload", "proposed_payload", "rationale", "payload_purged_at"}
    assert {key: value for key, value in after.items() if key not in erased} == {
        key: value for key, value in before.items() if key not in erased
    }


async def test_undo_dedupe_the_lists_and_the_report_work_without_the_text(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world, run, cards = await _decided_cards()
    world.clock.advance(40 * DAY)
    await _work(monkeypatch, START + 50 * DAY)
    assert _purged(world, cards) == set(CARDS)

    refused = _decide(world, cards["waiting"], Decision.APPROVE)
    assert refused.error is ItemError.EXPIRED
    undone = _undo(world, cards["applied"]).suggestion
    assert (undone.state, undone.applied_id is not None) == (SuggestionState.UNDONE, True)
    trashed = scalar(
        world, "SELECT trashed_at FROM sidekick.tasks WHERE id = :id", id=undone.applied_id
    )
    assert trashed is not None
    detail = await ok(world, world.claude_no_run, "get_suggestion", suggestion_id=cards["applied"])
    shown = detail["suggestion"]
    assert (shown["summary"], shown["rationale"], shown["payload"]) == ("Create task", "", {})
    listed = await ok(world, world.claude_no_run, "list_suggestions", state="dismissed")
    assert [item["id"] for item in listed["items"]] == [cards["dismissed"]]
    await ok(world, world.claude_no_run, "get_automation_report")
    # The same proposals from the same source are still known, so none comes back.
    again = await recorded(world, run, datapoints=_points("anna"), suggestions=_proposals())
    assert (again["suggestions"], again["already_known"]) == ([], len(CARDS))
    verify_restorable(
        OwnerExportService(StoreBase(world.container.session_factory)).export(
            Actor(world.claude.user_id, frozenset())
        )
    )


async def test_a_write_from_before_the_purge_brings_no_text_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world, _, cards = await _decided_cards()
    store = SqlAutomationStore(world.container.session_factory)
    owner = world.claude.user_id
    held = store.transaction(
        lambda session: store.get_suggestion(session, owner, UUID(cards["applied"]))
    )
    await _work(monkeypatch, START + 30 * DAY)

    store.transaction(lambda session: store.save_suggestion(session, held, PAST))

    assert "applied" in _purged(world, cards)


async def test_the_texts_of_cards_are_erased_a_batch_at_a_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from sidekick.automations import retention

    world, _, cards = await _decided_cards()
    store = SqlAutomationStore(world.container.session_factory)
    monkeypatch.setattr(retention, "PURGE_BATCH", 3)
    later = START + 50 * DAY

    assert retention.purge(store, lambda: later).suggestions == 3
    assert retention.purge(store, lambda: later).suggestions == 1
    assert retention.purge(store, lambda: later).suggestions == 0
    assert _purged(world, cards) == set(CARDS)
