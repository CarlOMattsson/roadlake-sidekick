"""The closed records of repetition, shared by the MCP tools and the companion API.

`ReviewOutput` holds counts and an opaque card id, so it is safe for a model to see. The text of a
card is only in `ReviewCardOutput`, and the answer that may be changed only in the reply to an
answer; only the owner's app and phone read those.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from sidekick.review.application import AnsweredBatch, CardFace, ReviewOverview
from sidekick.review.domain.cards import CardSource, ReviewCard
from sidekick.structured.base import Output

CardKindName = Literal["contact", "fact"]

_KIND_NAMES: dict[CardSource, CardKindName] = {
    CardSource.CONTACT_FACE: "contact",
    CardSource.LIBRARY_FACT: "fact",
}


class NextCardRecord(Output):
    card_id: UUID
    kind: CardKindName


class ReviewSettingsRecord(Output):
    enabled: bool
    include_library: bool
    new_per_day: int
    max_reviews_per_day: int
    push_enabled: bool
    push_local_time: str = Field(description="HH:MM in the owner's time zone.")
    version: int


class ReviewOutput(Output):
    """The day's repetition as counts. What the cards ask about is only shown in the app."""

    due: int = Field(description="Cards left to answer now, new ones too.")
    later_today: int = Field(description="Cards that come back within the day.")
    new_available: int = Field(description="How many of due are new.")
    done_today: int
    next: NextCardRecord | None = None
    next_at: datetime | None = None
    settings: ReviewSettingsRecord


class LastAnswerRecord(Output):
    answer_id: UUID
    card_id: UUID


class AnswerOutput(ReviewOutput):
    """The day after one answer, and the answer the owner may still change."""

    last_answer: LastAnswerRecord | None = Field(
        default=None, description="The latest answer of the day; send its answer_id as corrects."
    )


class CardFrontRecord(Output):
    text: str


class CardBackRecord(Output):
    title: str
    meta: str | None = Field(default=None, description="Where it is from.")


class ReviewCardOutput(Output):
    """Both sides of a card, plain text. For the app only."""

    card_id: UUID
    kind: CardKindName
    front: CardFrontRecord
    back: CardBackRecord
    source_item_id: UUID | None = None
    source_url: str | None = None
    suspended: bool
    version: int


class CardStateOutput(Output):
    card_id: UUID
    suspended: bool
    version: int


class AnsweredOutput(Output):
    """What became of each answer, in the order they were sent, and the day after them."""

    outcomes: list[Literal["ok", "duplicate", "too_old", "card_gone", "conflict", "not_changeable"]]
    review: AnswerOutput


def review_output(overview: ReviewOverview) -> ReviewOutput:
    settings = overview.settings
    upcoming = overview.next
    return ReviewOutput(
        due=overview.due,
        later_today=overview.later_today,
        new_available=overview.new_available,
        done_today=overview.done_today,
        next=(
            None
            if upcoming is None
            else NextCardRecord(card_id=upcoming.card_id, kind=_KIND_NAMES[upcoming.kind])
        ),
        next_at=overview.next_at,
        settings=ReviewSettingsRecord(
            enabled=settings.enabled,
            include_library=settings.include_library,
            new_per_day=settings.new_per_day,
            max_reviews_per_day=settings.max_reviews_per_day,
            push_enabled=settings.push_enabled,
            push_local_time=f"{settings.push_local_time:%H:%M}",
            version=settings.version,
        ),
    )


def card_output(face: CardFace) -> ReviewCardOutput:
    card, fact = face.card, face.fact
    return ReviewCardOutput(
        card_id=card.id,
        kind=_KIND_NAMES[card.source_kind],
        front=CardFrontRecord(text=fact.prompt),
        back=CardBackRecord(title=fact.answer, meta=fact.source_title),
        source_item_id=fact.item_id,
        source_url=fact.source_url,
        suspended=card.suspended_at is not None,
        version=card.version,
    )


def card_state_output(card: ReviewCard) -> CardStateOutput:
    return CardStateOutput(
        card_id=card.id, suspended=card.suspended_at is not None, version=card.version
    )


def answer_output(batch: AnsweredBatch) -> AnswerOutput:
    latest = batch.latest
    return AnswerOutput(
        **dict(review_output(batch.overview)),
        last_answer=(
            None
            if latest is None
            else LastAnswerRecord(answer_id=latest.answer_id, card_id=latest.card_id)
        ),
    )


def answered_output(batch: AnsweredBatch) -> AnsweredOutput:
    return AnsweredOutput(
        outcomes=[outcome.value for outcome in batch.outcomes],
        review=answer_output(batch),
    )
