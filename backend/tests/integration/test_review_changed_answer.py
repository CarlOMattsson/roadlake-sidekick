"""The owner changes the latest answer on a card, against PostgreSQL: the schedule and the counts
are what they would have been had that grade been given from the start; the log keeps both rows."""

from __future__ import annotations

from datetime import datetime, timedelta
from threading import Barrier, Thread
from uuid import UUID, uuid4

import pytest

from sidekick.lifecycle.domain import RecordKind
from sidekick.review.application import AnsweredBatch, AnswerInput, BatchOutcome
from sidekick.review.domain.cards import AnswerChannel
from sidekick.review.domain.memory_state import is_mature
from sidekick.review.domain.scheduling import Grade, Phase
from sidekick.review.persistence import ReviewStore
from sidekick.shared.errors import (
    ConflictError,
    IdempotencyKeyReusedError,
    NotFoundError,
    PermissionDeniedError,
)
from sidekick.shared.types import Actor
from tests.support.library_service import ZONE, World, make_world, next_key

pytestmark = pytest.mark.integration


def new_cards(world: World, count: int) -> list[UUID]:
    item_id = world.save(f"https://example.com/{uuid4().hex}", body="Text").view.head.id
    facts = world.propose(*[(f"Q{number}?", "A") for number in range(count)], item_id=item_id)
    return [world.card_of(view) for view in world.accept(*facts)]


def send(
    world: World,
    card_id: UUID,
    grade: Grade,
    *,
    corrects: UUID | None = None,
    key: str = "",
    at: datetime | None = None,
    actor: Actor | None = None,
) -> AnsweredBatch:
    """One answer, or with `corrects` a change of one."""

    moment = at or world.clock.now()
    given = AnswerInput(card_id, grade, moment, key or next_key("answer"), corrects=corrects)
    return world.container.review.answer(actor or world.actor, given, AnswerChannel.APP)


def outcome_of(world: World, card_id: UUID, grade: Grade, corrects: UUID) -> BatchOutcome:
    """What becomes of a change that the phone sends."""

    given = AnswerInput(card_id, grade, world.clock.now(), next_key("phone"), corrects=corrects)
    batch = world.container.review.answer_batch(world.actor, [given], AnswerChannel.COMPANION)
    return batch.outcomes[0]


def latest_id(batch: AnsweredBatch) -> UUID:
    assert batch.latest is not None
    return batch.latest.answer_id


def test_a_changed_answer_gives_the_schedule_of_the_right_grade_from_the_start() -> None:
    world = make_world()
    slipped, right = new_cards(world, 2)
    for card_id in (slipped, right):
        send(world, card_id, Grade.GOOD)
    world.clock.advance(days=4)
    moment = world.clock.now()
    wrong = send(world, slipped, Grade.AGAIN, at=moment)
    send(world, right, Grade.GOOD, at=moment)
    assert world.card(slipped).state.phase is Phase.RELEARNING
    world.clock.advance(hours=3)

    changed = send(world, slipped, Grade.GOOD, corrects=latest_id(wrong))

    assert world.card(slipped).state == world.card(right).state
    assert world.card(slipped).introduced_on == world.card(right).introduced_on
    assert changed.latest is not None and changed.latest.answer_id != latest_id(wrong)
    # It counts once, at the moment of the answer it replaced, and the log keeps both rows.
    assert changed.overview.done_today == 2 and world.count("review_log") == 5
    # What comes next is folded from the right answer too, and a check of every log agrees.
    world.clock.advance(days=12)
    for card_id in (slipped, right):
        send(world, card_id, Grade.GOOD)
    assert world.card(slipped).state == world.card(right).state
    config = changed.overview.settings.config
    report = world.container.review.store.transaction(
        lambda session: ReviewStore.verify_cards(session, world.owner, config)
    )
    assert (report.checked, report.mismatched, report.stale) == (2, 0, 0)


def test_an_answer_can_be_changed_twice_in_a_row_and_only_the_last_one_counts() -> None:
    world = make_world()
    untouched, card_id = new_cards(world, 2)
    moment = world.clock.now()
    send(world, untouched, Grade.GOOD, at=moment)
    first = send(world, card_id, Grade.GOOD, at=moment)
    world.clock.advance(minutes=1)

    second = send(world, card_id, Grade.AGAIN, corrects=latest_id(first))
    forgotten = world.card(card_id)
    third = send(world, card_id, Grade.GOOD, corrects=latest_id(second))

    assert forgotten.state.phase is Phase.LEARNING and forgotten.state.reps == 1
    assert world.card(card_id).state == world.card(untouched).state
    assert third.overview.done_today == 2 and third.overview.new_available == 0
    # An answer that was replaced is no longer one to change.
    with pytest.raises(ConflictError) as settled:
        send(world, card_id, Grade.AGAIN, corrects=latest_id(first))
    assert settled.value.reason == "answer_not_changeable"


def test_a_lost_reply_sent_again_writes_nothing_twice_and_another_grade_is_a_conflict() -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    first = send(world, card_id, Grade.AGAIN, key="answer-1")
    changed = send(world, card_id, Grade.GOOD, corrects=latest_id(first), key="change-1")
    after = world.card(card_id)

    again = send(world, card_id, Grade.GOOD, corrects=latest_id(first), key="change-1")
    late = send(world, card_id, Grade.AGAIN, key="answer-1")

    assert again.outcomes == late.outcomes == (BatchOutcome.DUPLICATE,)
    assert again.latest == late.latest == changed.latest
    for grade, corrects, key in (
        (Grade.GOOD, None, "answer-1"),
        (Grade.AGAIN, latest_id(changed), "answer-1"),
        (Grade.AGAIN, latest_id(first), "change-1"),
        (Grade.GOOD, None, "change-1"),
    ):
        with pytest.raises(IdempotencyKeyReusedError):
            send(world, card_id, grade, corrects=corrects, key=key)
    assert world.card(card_id) == after and world.count("review_log") == 2


def test_two_devices_that_change_the_same_answer_at_once_replace_it_once() -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    answered = latest_id(send(world, card_id, Grade.GOOD))
    barrier = Barrier(2)
    outcomes: list[BatchOutcome] = []

    def change() -> None:
        barrier.wait()
        outcomes.append(outcome_of(world, card_id, Grade.AGAIN, answered))

    threads = [Thread(target=change) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert sorted(outcomes) == [BatchOutcome.NOT_CHANGEABLE, BatchOutcome.OK]
    assert world.count("review_log") == 2 and world.card(card_id).state.reps == 1


def test_a_later_answer_from_another_device_settles_the_one_before_it() -> None:
    world = make_world()
    card_id, other = new_cards(world, 2)
    first = latest_id(send(world, card_id, Grade.AGAIN))
    world.clock.advance(minutes=10)
    second = latest_id(send(world, card_id, Grade.GOOD))

    assert outcome_of(world, card_id, Grade.GOOD, first) is BatchOutcome.NOT_CHANGEABLE
    # The answer of another card, and one that does not exist, are refused alike.
    assert outcome_of(world, other, Grade.GOOD, second) is BatchOutcome.NOT_CHANGEABLE
    assert outcome_of(world, card_id, Grade.GOOD, uuid4()) is BatchOutcome.NOT_CHANGEABLE
    assert outcome_of(world, card_id, Grade.AGAIN, second) is BatchOutcome.OK


def test_the_answer_of_a_card_in_the_trash_can_be_changed_when_the_card_is_back() -> None:
    world = make_world()
    item_id = world.save("https://example.com/slip", body="Text").view.head.id
    card_id = world.card_of(world.accept(*world.propose(("Q?", "A"), item_id=item_id))[0])
    answered = latest_id(send(world, card_id, Grade.AGAIN, key="answer-1"))
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))

    with pytest.raises(NotFoundError):
        send(world, card_id, Grade.GOOD, corrects=answered)
    given = AnswerInput(card_id, Grade.GOOD, world.clock.now(), next_key(), corrects=answered)
    gone = world.container.review.answer_batch(world.actor, [given], AnswerChannel.APP)
    assert gone.outcomes == (BatchOutcome.CARD_GONE,) and gone.latest is None

    world.restore(RecordKind.LIBRARY_ITEM, item_id, trashed.version)
    assert outcome_of(world, card_id, Grade.GOOD, answered) is BatchOutcome.OK


@pytest.mark.parametrize(
    ("answered", "changed", "outcome"),
    [
        # Midnight is the owner's, an hour before the UTC day ends.
        ("2026-12-02T23:58", "2026-12-02T23:59", BatchOutcome.OK),
        ("2026-12-02T23:58", "2026-12-03T00:01", BatchOutcome.NOT_CHANGEABLE),
        ("2026-12-03T00:30", "2026-12-03T01:30", BatchOutcome.OK),
        # The day the clocks go forward has 23 hours and the day they go back 25.
        ("2027-03-28T00:05", "2027-03-28T23:55", BatchOutcome.OK),
        ("2027-03-28T00:05", "2027-03-29T00:01", BatchOutcome.NOT_CHANGEABLE),
        ("2027-10-31T00:05", "2027-10-31T23:55", BatchOutcome.OK),
        ("2027-10-31T00:05", "2027-11-01T00:01", BatchOutcome.NOT_CHANGEABLE),
    ],
)
def test_an_answer_can_be_changed_for_the_rest_of_the_owners_day(
    answered: str, changed: str, outcome: BatchOutcome
) -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    world.clock.current = datetime.fromisoformat(answered).replace(tzinfo=ZONE)
    answer_id = latest_id(send(world, card_id, Grade.AGAIN))
    world.clock.current = datetime.fromisoformat(changed).replace(tzinfo=ZONE)

    assert outcome_of(world, card_id, Grade.GOOD, answer_id) is outcome


def test_a_change_made_before_midnight_that_arrives_after_it_still_counts() -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    world.clock.current = datetime(2026, 12, 2, 23, 57, tzinfo=ZONE)
    answer_id = latest_id(send(world, card_id, Grade.AGAIN))
    made = world.clock.now() + timedelta(minutes=1)
    world.clock.advance(minutes=10)

    batch = send(world, card_id, Grade.GOOD, corrects=answer_id, at=made)

    # The answer is yesterday's: today has none, and none to change.
    assert batch.overview.done_today == 0 and batch.latest is None
    assert world.card(card_id).introduced_on == made.date()
    assert world.card(card_id).state.phase is Phase.REVIEW


@pytest.mark.parametrize(
    ("arrives", "outcome"),
    [
        ("2026-12-03T01:59", BatchOutcome.OK),
        ("2026-12-03T02:00", BatchOutcome.NOT_CHANGEABLE),
        ("2026-12-03T12:00", BatchOutcome.NOT_CHANGEABLE),
        ("2026-12-07T00:30", BatchOutcome.NOT_CHANGEABLE),
    ],
)
def test_a_request_dated_back_does_not_reopen_a_day_that_is_over(
    arrives: str, outcome: BatchOutcome
) -> None:
    """The server's clock closes a day, whatever moment the request gives for the change."""

    world = make_world()
    (card_id,) = new_cards(world, 1)
    world.clock.current = datetime(2026, 12, 2, 23, 57, tzinfo=ZONE)
    answer_id = latest_id(send(world, card_id, Grade.AGAIN))
    made = world.clock.now() + timedelta(minutes=1)
    before = world.card(card_id)
    world.clock.current = datetime.fromisoformat(arrives).replace(tzinfo=ZONE)

    given = AnswerInput(card_id, Grade.GOOD, made, "change-1", corrects=answer_id)
    batch = world.container.review.answer_batch(world.actor, [given], AnswerChannel.COMPANION)

    assert batch.outcomes == (outcome,)
    if outcome is BatchOutcome.NOT_CHANGEABLE:
        assert world.card(card_id) == before and world.count("review_log") == 1
        return
    # A lost reply to a change that was written is still told so when the day is closed.
    world.clock.advance(hours=12)
    again = world.container.review.answer_batch(world.actor, [given], AnswerChannel.COMPANION)
    assert again.outcomes == (BatchOutcome.DUPLICATE,) and world.count("review_log") == 2


def test_a_slip_does_not_cost_a_memorised_card_its_state() -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    world.mature(card_id)
    due = world.card(card_id).state.due_at
    assert due is not None
    world.clock.current = due
    slip = send(world, card_id, Grade.AGAIN)
    assert not is_mature(world.card(card_id).schedulable())

    send(world, card_id, Grade.GOOD, corrects=latest_id(slip))

    assert is_mature(world.card(card_id).schedulable())
    assert world.card(card_id).state.lapses == 0


def test_a_changed_answer_takes_one_place_under_the_limit_of_the_day() -> None:
    world = make_world()
    cards = new_cards(world, 10)
    for card_id in cards:
        send(world, card_id, Grade.GOOD)
    world.clock.advance(days=30)
    world.container.review.update_settings(
        world.actor, idempotency_key=next_key(), max_reviews_per_day=10
    )
    answered = send(world, cards[0], Grade.AGAIN)

    changed = send(world, cards[0], Grade.GOOD, corrects=latest_id(answered))

    assert (answered.overview.due, answered.overview.done_today) == (9, 1)
    assert (changed.overview.due, changed.overview.done_today) == (9, 1)


def test_only_the_owner_with_the_right_to_write_changes_an_answer() -> None:
    world = make_world()
    (card_id,) = new_cards(world, 1)
    answer_id = latest_id(send(world, card_id, Grade.AGAIN))
    reader = world.actor_with("review:read", "library:read")

    with pytest.raises(PermissionDeniedError):
        send(world, card_id, Grade.GOOD, corrects=answer_id, actor=reader)
    with pytest.raises(NotFoundError):
        send(world, card_id, Grade.GOOD, corrects=answer_id, actor=world.stranger_actor)
    assert world.count("review_log") == 1
