"""Repetition against PostgreSQL: the day's overview, answers, caps, suspending and the settings."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from sidekick.contacts.application.models import CreateContactCommand
from sidekick.lifecycle.domain import RecordKind
from sidekick.review.application import (
    MAX_CLIENT_ID_CHARS,
    AnswerInput,
    BatchOutcome,
    ReviewOverview,
    client_id_of,
)
from sidekick.review.domain.cards import AnswerChannel, CardSource
from sidekick.review.domain.scheduling import Grade, Phase
from sidekick.shared.errors import (
    ConflictError,
    IdempotencyKeyReusedError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from tests.support.library_service import NOON, World, make_world, next_key
from tests.support.review_rows import insert_card

pytestmark = pytest.mark.integration


def cards_of(world: World, count: int, *, label: str = "Q") -> list[UUID]:
    """`count` new cards, made by accepting as many facts of one source."""

    item_id = world.save(f"https://example.com/{uuid4().hex}", body="Text").view.head.id
    ids: list[UUID] = []
    for start in range(0, count, 10):
        size = min(10, count - start)
        facts = world.propose(
            *[(f"{label}{start + n}?", "A") for n in range(size)], item_id=item_id
        )
        ids += [world.card_of(view) for view in world.accept(*facts)]
    return ids


def overview(world: World, actor: Any = None) -> ReviewOverview:
    return world.container.review.get_review(actor or world.actor)


def given(card_id: UUID, grade: Grade, at: datetime, key: str | None = None) -> AnswerInput:
    return AnswerInput(card_id, grade, at, key or next_key("answer"))


def batch(world: World, *answers: AnswerInput) -> tuple[BatchOutcome, ...]:
    return world.container.review.answer_batch(
        world.actor, list(answers), AnswerChannel.APP
    ).outcomes


def log_of(world: World, card_id: UUID) -> list[Any]:
    statement = text(
        "SELECT reviewed_at, clock_adjusted, channel FROM sidekick.review_log "
        "WHERE card_id = :card ORDER BY reviewed_at"
    )
    with world.container.session_factory.begin() as session:
        return list(session.execute(statement, {"card": card_id}).all())


# --- the overview ---------------------------------------------------------------------


def test_repetition_is_off_until_the_owner_turns_it_on() -> None:
    world = make_world(review=False)
    cards = cards_of(world, 2)
    off = overview(world)
    assert off.settings.enabled is False
    assert (off.due, off.later_today, off.new_available, off.done_today) == (0, 0, 0, 0)
    assert off.next is None and off.next_at is None
    world.container.review.update_settings(world.actor, idempotency_key=next_key(), enabled=True)
    on = overview(world)
    assert (on.new_available, on.due, on.later_today) == (2, 2, 0)
    assert (
        on.next is not None
        and on.next.card_id == min(cards)
        and on.next.kind is CardSource.LIBRARY_FACT
    )
    # Answers are kept while it is off, and the counts of the day stay honest.
    world.answer(cards[0])
    world.container.review.update_settings(world.actor, idempotency_key=next_key(), enabled=False)
    again = overview(world)
    assert again.done_today == 1 and again.new_available == 0 and again.next is None


def test_a_forgotten_card_waits_ten_minutes_and_then_comes_back() -> None:
    world = make_world()
    (card_id,) = cards_of(world, 1)
    world.answer(card_id, Grade.AGAIN)
    waiting = overview(world)
    assert (waiting.due, waiting.later_today, waiting.new_available) == (0, 1, 0)
    assert waiting.next is None and waiting.done_today == 1
    assert waiting.next_at == world.clock.now() + timedelta(minutes=10)
    assert world.card(card_id).state.phase is Phase.LEARNING
    world.clock.advance(minutes=9)
    assert overview(world).next is None
    world.clock.advance(minutes=1)
    ready = overview(world)
    assert (ready.due, ready.later_today, ready.next_at) == (1, 0, None)
    assert ready.next is not None and ready.next.card_id == card_id


def test_good_moves_a_card_on_and_again_brings_it_back() -> None:
    world = make_world()
    (card_id,) = cards_of(world, 1)
    world.answer(card_id, Grade.GOOD)
    first = world.card(card_id)
    assert first.state.reps == 1 and first.state.phase is not Phase.NEW
    assert first.introduced_on == NOON.date() and first.version == 2
    world.clock.advance(days=3)
    world.answer(card_id, Grade.GOOD)
    second = world.card(card_id)
    assert second.state.phase is Phase.REVIEW and second.introduced_on == first.introduced_on
    assert (second.state.stability or 0) > (first.state.stability or 0)
    world.clock.advance(days=40)
    world.answer(card_id, Grade.AGAIN)
    forgotten = world.card(card_id)
    assert forgotten.state.lapses == 1 and forgotten.state.phase is Phase.RELEARNING
    assert [row.channel for row in log_of(world, card_id)] == ["app"] * 3


def test_the_same_key_writes_nothing_twice() -> None:
    world = make_world()
    cards = cards_of(world, 2)
    answer = given(cards[0], Grade.GOOD, world.clock.now(), "phone-1")
    assert batch(world, answer) == (BatchOutcome.OK,)
    before = world.card(cards[0])
    assert batch(world, answer, given(cards[1], Grade.GOOD, world.clock.now(), "phone-1")) == (
        BatchOutcome.DUPLICATE,
        BatchOutcome.OK,
    )
    assert world.card(cards[0]) == before and len(log_of(world, cards[0])) == 1
    assert overview(world).done_today == 2
    again = world.container.review.answer(world.actor, answer, AnswerChannel.APP)
    assert again.overview.done_today == 2
    long_key = "k" * 200
    assert len(client_id_of(long_key)) == MAX_CLIENT_ID_CHARS and client_id_of("short") == "short"
    assert client_id_of(client_id_of(long_key)) == client_id_of(long_key)
    # A key longer than the log holds is told apart by its digest, not refused by the database.
    twice = given(cards[0], Grade.GOOD, world.clock.now(), long_key)
    assert batch(world, twice) == (BatchOutcome.OK,)
    assert batch(world, twice) == (BatchOutcome.DUPLICATE,)
    now = world.clock.now()
    for bad in (
        AnswerInput(cards[0], Grade.GOOD, now, ""),
        AnswerInput(cards[0], Grade.GOOD, now, "k1", duration_ms=-1),
        AnswerInput(cards[0], Grade.GOOD, now, "k2", duration_ms=600_001),
    ):
        with pytest.raises(ValidationError):
            batch(world, bad)


def test_a_time_from_a_wrong_clock_is_held_between_the_card_and_now() -> None:
    world = make_world()
    cards = cards_of(world, 3)
    world.clock.advance(hours=1)
    now = world.clock.now()
    future, near, early = (
        now + timedelta(minutes=10),
        now + timedelta(minutes=3),
        NOON - timedelta(hours=2),
    )
    assert (
        batch(
            world,
            given(cards[0], Grade.GOOD, future),
            given(cards[1], Grade.GOOD, near),
            given(cards[2], Grade.GOOD, early),
        )
        == (BatchOutcome.OK,) * 3
    )
    (clamped,), (kept,), (raised,) = (log_of(world, card_id) for card_id in cards)
    assert (clamped.reviewed_at, clamped.clock_adjusted) == (now, True)
    assert (kept.reviewed_at, kept.clock_adjusted) == (near, False)
    assert (raised.reviewed_at, raised.clock_adjusted) == (NOON, True)


def test_an_answer_older_than_30_days_or_for_a_card_that_is_gone_is_told_apart() -> None:
    world = make_world()
    mine, other = cards_of(world, 2)
    theirs = cards_of(_stranger_world(world), 1)[0]
    world.clock.advance(days=40)
    now = world.clock.now()
    outcomes = batch(
        world,
        given(mine, Grade.GOOD, now - timedelta(days=31)),
        given(uuid4(), Grade.GOOD, now),
        given(theirs, Grade.GOOD, now),
        given(other, Grade.GOOD, now - timedelta(days=29)),
    )
    assert outcomes == (
        BatchOutcome.TOO_OLD,
        BatchOutcome.CARD_GONE,
        BatchOutcome.CARD_GONE,
        BatchOutcome.OK,
    )
    assert log_of(world, mine) == [] and len(log_of(world, other)) == 1
    with pytest.raises(ValidationError) as old:
        world.container.review.answer(
            world.actor, given(mine, Grade.GOOD, now - timedelta(days=31)), AnswerChannel.APP
        )
    assert old.value.reason == "answer_too_old"
    for card_id in (uuid4(), theirs):
        with pytest.raises(NotFoundError):
            world.container.review.answer(
                world.actor, given(card_id, Grade.GOOD, now), AnswerChannel.APP
            )
    for size in (0, 51):
        with pytest.raises(ValidationError):
            batch(world, *[given(mine, Grade.GOOD, now)] * size)


def _stranger_world(world: World) -> World:
    """The stranger of `world` as the owner of a world of their own."""

    return World(
        world.container,
        world.stranger,
        world.owner,
        world.clock,
        world.stranger_actor,
        world.actor,
    )


def test_a_batch_in_any_order_gives_the_schedule_of_the_same_answers_in_order() -> None:
    world = make_world()
    in_order, shuffled = cards_of(world, 2)
    world.clock.advance(days=10)
    plan = [(Grade.AGAIN, 0), (Grade.GOOD, 1), (Grade.GOOD, 3), (Grade.HARD, 7)]
    for grade, day in plan:
        world.answer(in_order, grade, at=NOON + timedelta(days=day, hours=1))
    answers = [
        given(shuffled, grade, NOON + timedelta(days=day, hours=1), f"k{day}")
        for grade, day in plan
    ]
    outcomes = batch(world, answers[2], answers[0], answers[3], answers[1])
    assert outcomes == (BatchOutcome.OK,) * 4
    assert world.card(shuffled).state == world.card(in_order).state
    assert [row.reviewed_at for row in log_of(world, shuffled)] == [
        row.reviewed_at for row in log_of(world, in_order)
    ]


def test_each_answer_of_a_batch_has_its_own_outcome() -> None:
    world = make_world()
    cards = cards_of(world, 3)
    now = world.clock.now()
    first = given(cards[0], Grade.GOOD, now, "dup")
    assert batch(world, first) == (BatchOutcome.OK,)
    result = world.container.review.answer_batch(
        world.actor,
        [
            given(cards[1], Grade.GOOD, now),
            given(uuid4(), Grade.GOOD, now),
            first,
            given(cards[2], Grade.GOOD, now - timedelta(days=60)),
            given(cards[2], Grade.EASY, now),
        ],
        AnswerChannel.COMPANION,
    )
    assert result.outcomes == (
        BatchOutcome.OK,
        BatchOutcome.CARD_GONE,
        BatchOutcome.DUPLICATE,
        BatchOutcome.TOO_OLD,
        BatchOutcome.OK,
    )
    assert result.overview.done_today == 3
    assert [row.channel for row in log_of(world, cards[1])] == ["companion"]


# --- caps, suspending and the settings ----------------------------------------------


def test_the_day_holds_at_most_the_new_and_the_review_limits_the_owner_set() -> None:
    world = make_world()
    review = world.container.review
    cards = cards_of(world, 12)
    review.update_settings(world.actor, idempotency_key=next_key(), new_per_day=2)
    assert overview(world).new_available == 2
    world.answer(cards[0])
    assert overview(world).new_available == 1
    review.update_settings(world.actor, idempotency_key=next_key(), new_per_day=50)
    for card_id in cards[1:]:
        world.answer(card_id)
    world.clock.advance(days=30)
    review.update_settings(world.actor, idempotency_key=next_key(), max_reviews_per_day=10)
    assert (overview(world).due, overview(world).done_today) == (10, 0)
    for card_id in cards[:3]:
        world.answer(card_id)
    assert (overview(world).due, overview(world).done_today) == (7, 3)
    review.update_settings(world.actor, idempotency_key=next_key(), max_reviews_per_day=1000)
    assert overview(world).due == 9


def test_a_suspended_card_leaves_the_day_and_comes_back_with_its_answers() -> None:
    world = make_world()
    review = world.container.review
    first, second = cards_of(world, 2)
    world.answer(first)
    suspended = review.set_suspended(world.actor, first, suspended=True, idempotency_key="sus-1")
    assert suspended.suspended_at == world.clock.now() and suspended.version == 3
    assert (
        review.set_suspended(world.actor, first, suspended=True, idempotency_key="sus-1")
        == suspended
    )
    assert (
        review.set_suspended(world.actor, first, suspended=True, idempotency_key="sus-2")
        == suspended
    )
    world.clock.advance(days=30)
    assert (overview(world).due, overview(world).new_available) == (1, 1)
    assert review.get_card(world.actor, first).card.suspended_at is not None
    resumed = review.set_suspended(world.actor, first, suspended=False, idempotency_key="sus-3")
    assert resumed.suspended_at is None and resumed.state.reps == 1
    assert overview(world).due == 2 and overview(world).next is not None
    with pytest.raises(IdempotencyKeyReusedError):
        review.set_suspended(world.actor, first, suspended=False, idempotency_key="sus-1")
    with pytest.raises(NotFoundError):
        review.set_suspended(
            world.stranger_actor, second, suspended=True, idempotency_key=next_key()
        )
    with pytest.raises(NotFoundError):
        review.set_suspended(world.actor, uuid4(), suspended=True, idempotency_key=next_key())


def test_settings_are_checked_versioned_and_replayed() -> None:
    world = make_world(review=False)
    review = world.container.review
    for name, value in (
        ("new_per_day", 51),
        ("new_per_day", -1),
        ("max_reviews_per_day", 9),
        ("max_reviews_per_day", 1001),
    ):
        with pytest.raises(ValidationError):
            review.update_settings(world.actor, idempotency_key=next_key(), **{name: value})
    first = review.update_settings(
        world.actor, idempotency_key="r1", enabled=True, push_enabled=False, new_per_day=5
    )
    assert (first.settings.enabled, first.settings.push_enabled, first.settings.new_per_day) == (
        True,
        False,
        5,
    )
    version = first.settings.version
    assert (
        review.update_settings(
            world.actor, idempotency_key="r1", enabled=True, push_enabled=False, new_per_day=5
        ).settings.version
        == version
    )
    assert (
        review.update_settings(world.actor, idempotency_key="r2", new_per_day=5).settings.version
        == version
    )
    with pytest.raises(ConflictError) as stale:
        review.update_settings(world.actor, idempotency_key="r3", expected_version=1, new_per_day=6)
    assert stale.value.reason == "stale_version" and stale.value.current_version == version
    with pytest.raises(IdempotencyKeyReusedError):
        review.update_settings(world.actor, idempotency_key="r1", new_per_day=9)
    assert (
        review.update_settings(
            world.actor, idempotency_key="r4", expected_version=version, new_per_day=6
        ).settings.version
        == version + 1
    )
    assert overview(world, world.stranger_actor).settings.new_per_day == 10


# --- what a card may show -----------------------------------------------------------


def test_the_cards_of_the_library_are_served_only_to_a_reader_of_the_library() -> None:
    world = make_world()
    (card_id,) = cards_of(world, 1)
    blind = world.actor_with("review:read", "review:write")
    seen = overview(world, blind)
    assert (seen.new_available, seen.due, seen.next) == (0, 0, None)
    with pytest.raises(PermissionDeniedError):
        world.container.review.get_card(blind, card_id)
    face = world.container.review.get_card(world.actor, card_id)
    assert (face.fact.prompt, face.card.id) == ("Q0?", card_id)
    assert overview(world).new_available == 1
    world.container.review.update_settings(
        world.actor, idempotency_key=next_key(), include_library=False
    )
    assert overview(world).next is None
    for who in (world.actor_with("library:read"), world.actor_with()):
        with pytest.raises(PermissionDeniedError):
            overview(world, who)
    with pytest.raises(PermissionDeniedError):
        batch_as = world.actor_with("review:read")
        world.container.review.answer_batch(
            batch_as, [given(card_id, Grade.GOOD, NOON)], AnswerChannel.APP
        )
    with pytest.raises(PermissionDeniedError):
        world.container.review.update_settings(
            world.actor_with("review:read"), idempotency_key=next_key(), enabled=False
        )
    with pytest.raises(NotFoundError):
        world.container.review.get_card(world.stranger_actor, card_id)


def test_a_card_whose_fact_or_source_is_gone_is_neither_counted_nor_shown() -> None:
    world = make_world()
    item_id = world.save("https://example.com/gone", body="Text").view.head.id
    fact = world.accept(*world.propose(("Q?", "A"), item_id=item_id))[0]
    card_id = world.card_of(fact)
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))
    assert overview(world).new_available == 0
    assert batch(world, given(card_id, Grade.GOOD, world.clock.now())) == (BatchOutcome.CARD_GONE,)
    with pytest.raises(NotFoundError):
        world.container.review.get_card(world.actor, card_id)
    world.restore(RecordKind.LIBRARY_ITEM, item_id, trashed.version)
    assert overview(world).new_available == 1
    assert batch(world, given(card_id, Grade.GOOD, world.clock.now())) == (BatchOutcome.OK,)


def test_a_card_for_a_contacts_face_is_never_served() -> None:
    world = make_world()
    (fact_card,) = cards_of(world, 1)
    contact = world.container.contacts.create(
        world.actor_with("contacts:read", "contacts:write"),
        CreateContactCommand(display_name="Face"),
        next_key(),
    )
    with world.container.session_factory.begin() as session:
        face_card = insert_card(
            session.connection(),
            str(world.owner),
            source_kind="contact_face",
            library_fact_id=None,
            contact_id=str(contact.id),
        )
    seen = overview(world)
    assert seen.new_available == 1 and seen.next is not None and seen.next.card_id == fact_card
    with pytest.raises(NotFoundError):
        world.container.review.get_card(world.actor, UUID(face_card))
    world.answer(fact_card)
    assert overview(world).next is None
