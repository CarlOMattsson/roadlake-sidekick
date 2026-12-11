"""A source is memorised when every card in play is mature, and it can fall back."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from sidekick.review.domain.memory_state import MATURE_STABILITY_DAYS, is_memorised
from sidekick.review.domain.scheduling import (
    NEW_CARD,
    CardState,
    Grade,
    LogEntry,
    Phase,
    ReviewConfig,
    SchedulableCard,
    fold,
)

NOW = datetime(2026, 12, 11, 9, tzinfo=UTC)


def _state(phase: Phase = Phase.REVIEW, stability: float = MATURE_STABILITY_DAYS) -> CardState:
    return CardState(
        phase=phase, stability=stability, difficulty=5.0, due_at=NOW, last_review_at=NOW, reps=3
    )


def _card(
    state: CardState | None = None, *, suspended: bool = False, retired: bool = False
) -> SchedulableCard:
    return SchedulableCard(uuid4(), state or _state(), NOW, suspended, retired)


def test_all_mature_cards_make_it_memorised() -> None:
    assert is_memorised([_card(), _card(_state(stability=90.0))])


@pytest.mark.parametrize(
    "held_back",
    [
        _state(stability=MATURE_STABILITY_DAYS - 0.01),
        _state(Phase.LEARNING, 40.0),
        _state(Phase.RELEARNING, 40.0),
        NEW_CARD,
    ],
)
def test_one_card_that_is_not_mature_holds_it_back(held_back: CardState) -> None:
    assert not is_memorised([_card(), _card(held_back)])


def test_a_source_without_cards_is_not_memorised() -> None:
    assert not is_memorised([])


def test_suspended_and_retired_cards_neither_help_nor_hinder() -> None:
    out = [_card(NEW_CARD, suspended=True), _card(NEW_CARD, retired=True)]

    assert is_memorised([_card(), *out])
    assert not is_memorised(out)
    assert not is_memorised([_card(suspended=True)])


def test_forgetting_takes_it_back() -> None:
    answers: list[LogEntry] = []
    moment = NOW
    config = ReviewConfig()
    state = NEW_CARD
    while not is_memorised([_card(state)]):
        answers.append(LogEntry(uuid4(), Grade.GOOD, moment))
        state = fold(answers, config)
        assert state.due_at is not None
        moment = max(state.due_at, moment + timedelta(minutes=1))
        assert len(answers) < 12

    answers.append(LogEntry(uuid4(), Grade.AGAIN, moment))

    assert not is_memorised([_card(fold(answers, config))])
