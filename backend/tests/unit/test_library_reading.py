"""The owner's reading states move both ways, each with its own times."""

from datetime import UTC, datetime, timedelta

import pytest
from hypothesis import given
from hypothesis import strategies as st

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.reading import (
    Reading,
    ReadingState,
    ReadingTimes,
    with_read_next,
    with_restored_times,
    with_state,
)

NOW = datetime(2026, 12, 11, 9, tzinfo=UTC)
LATER = NOW + timedelta(hours=1)


def test_a_new_source_is_added_and_not_next() -> None:
    assert Reading() == Reading(ReadingState.ADDED, None, None, None)
    assert not Reading().read_next


def test_each_state_keeps_the_time_it_was_reached() -> None:
    skimmed = with_state(Reading(), ReadingState.SKIMMED, NOW)
    read = with_state(skimmed, ReadingState.READ, LATER)

    assert skimmed == Reading(ReadingState.SKIMMED, skimmed_at=NOW)
    assert read == Reading(ReadingState.READ, skimmed_at=NOW, read_at=LATER)
    assert with_state(read, ReadingState.READ, LATER + timedelta(days=1)) is read


def test_a_step_back_clears_the_times_that_no_longer_hold() -> None:
    read = Reading(ReadingState.READ, skimmed_at=NOW, read_at=LATER)

    assert with_state(read, ReadingState.SKIMMED, LATER) == Reading(
        ReadingState.SKIMMED, skimmed_at=NOW
    )
    assert with_state(read, ReadingState.ADDED, LATER) == Reading()


def test_read_next_keeps_its_place_and_ends_when_the_source_is_read() -> None:
    queued = with_read_next(Reading(), True, NOW)

    assert queued.read_next_at == NOW
    assert with_read_next(queued, True, LATER) is queued
    assert with_read_next(queued, False, LATER) == Reading()
    assert with_state(queued, ReadingState.SKIMMED, LATER).read_next
    assert not with_state(queued, ReadingState.READ, LATER).read_next


@given(st.lists(st.sampled_from(ReadingState), max_size=8))
def test_any_order_of_states_gives_consistent_times(states: list[ReadingState]) -> None:
    reading = Reading()
    for step, state in enumerate(states):
        reading = with_state(reading, state, NOW + timedelta(minutes=step))
        assert reading.state is state


@pytest.mark.parametrize(
    ("state", "skimmed_at", "read_at"),
    [
        (ReadingState.READ, NOW, None),
        (ReadingState.SKIMMED, None, None),
        (ReadingState.ADDED, None, NOW),
        (ReadingState.SKIMMED, NOW, NOW),
    ],
)
def test_times_that_disagree_with_the_state_are_refused(
    state: ReadingState, skimmed_at: datetime | None, read_at: datetime | None
) -> None:
    with pytest.raises(LibraryRefusedError):
        Reading(state, skimmed_at, read_at)


EARLIER = NOW - timedelta(days=3)


def test_an_undo_of_read_gives_back_the_skim_and_the_place_in_read_next() -> None:
    before = Reading(ReadingState.SKIMMED, skimmed_at=EARLIER, read_next_at=EARLIER)
    read = with_state(before, ReadingState.READ, NOW)
    assert read.read_next_at is None

    back = with_state(read, ReadingState.SKIMMED, LATER)
    back = with_read_next(back, True, LATER)
    assert back.read_next_at == LATER
    restored = with_restored_times(
        back, ReadingTimes(skimmed_at=EARLIER, read_next_at=EARLIER), LATER
    )

    assert restored == before


def test_an_undo_of_a_step_back_gives_back_the_skim() -> None:
    before = Reading(ReadingState.READ, skimmed_at=EARLIER, read_at=EARLIER)
    stepped = with_state(before, ReadingState.ADDED, NOW)
    again = with_state(stepped, ReadingState.READ, LATER)

    restored = with_restored_times(again, ReadingTimes(skimmed_at=EARLIER), LATER)

    assert restored == Reading(ReadingState.READ, skimmed_at=EARLIER, read_at=LATER)


def test_nothing_to_restore_changes_nothing() -> None:
    reading = Reading(ReadingState.SKIMMED, skimmed_at=NOW)

    assert with_restored_times(reading, ReadingTimes(), LATER) is reading


@pytest.mark.parametrize(
    ("reading", "restored", "refusal"),
    [
        (
            Reading(),
            ReadingTimes(read_next_at=LATER + timedelta(seconds=1)),
            "restored_time_in_future",
        ),
        (
            Reading(ReadingState.SKIMMED, skimmed_at=NOW),
            ReadingTimes(skimmed_at=LATER + timedelta(seconds=1)),
            "restored_time_in_future",
        ),
        (Reading(), ReadingTimes(read_next_at=EARLIER), "restored_time_without_state"),
        (Reading(), ReadingTimes(skimmed_at=EARLIER), "reading_times_inconsistent"),
        (
            Reading(ReadingState.READ, read_at=EARLIER),
            ReadingTimes(skimmed_at=NOW),
            "restored_time_out_of_order",
        ),
    ],
)
def test_an_undo_cannot_claim_a_time_that_does_not_fit(
    reading: Reading, restored: ReadingTimes, refusal: str
) -> None:
    with pytest.raises(LibraryRefusedError) as raised:
        with_restored_times(reading, restored, LATER)

    assert raised.value.refusal == refusal
