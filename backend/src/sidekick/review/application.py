"""The repetition use cases: what is up today, one card, an answer, and the owner's settings.

Reading needs `review:read` and changing `review:write`. What a card asks about belongs to the room
it came from, so a fact card is served only to an actor who also holds `library:read`. A card for a
contact's face is not served at all while contacts have no photos.

Only `answer` and `answer_batch` move a schedule, and only the owner's app and phone reach them.
There the owner can also change the latest answer on a card, on the day it was given: the new answer
takes the place of the old one, as if it had been given from the start.
Nothing here logs or audits a question, an answer or which card it was about beyond its id.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, time, timedelta, tzinfo
from enum import StrEnum
from typing import Any, Final
from uuid import UUID

from sidekick.review.domain.cards import (
    MAX_DURATION_MS,
    MAX_REVIEWS_PER_DAY_RANGE,
    NEW_PER_DAY_RANGE,
    Answer,
    AnswerChannel,
    CardSource,
    Correction,
    ReviewCard,
    ReviewSettings,
    default_settings,
)
from sidekick.review.domain.scheduling import Grade, Phase, select_day, start_of_next_day
from sidekick.review.persistence import FactFace, LatestAnswer, SqlReviewStore
from sidekick.shared.errors import (
    ConflictError,
    IdempotencyKeyReusedError,
    NotFoundError,
    ValidationError,
)
from sidekick.shared.observability import NoopTelemetryAdapter, TelemetryPort
from sidekick.shared.owner_day import day_start
from sidekick.shared.types import UNSET, Actor, Clock, TxSession, UnsetType, new_uuid7

READ_SCOPE: Final = "review:read"
WRITE_SCOPE: Final = "review:write"
LIBRARY_READ: Final = "library:read"

MAX_BATCH: Final = 50
MAX_CLIENT_ID_CHARS: Final = 64
CLOCK_AHEAD: Final = timedelta(minutes=5)
OLDEST_ANSWER: Final = timedelta(days=30)
CHANGE_GRACE: Final = timedelta(hours=2)
"""How long after midnight, by the server's clock, a change made the evening before may arrive. Long
enough for a phone that lost its connection; after it the day is closed whatever moment a request
gives, so its counts and schedules stay as they are."""


class ReviewOffError(ValidationError):
    """The owner has repetition switched off. The app offers to turn it on."""

    code = "review_off"
    safe_title = "Repetition is off"

    def __init__(self) -> None:
        super().__init__("repetition is off", reason="review_off")


class BatchOutcome(StrEnum):
    """What became of one answer. A duplicate is a success: the answer was there already. Under
    `conflict` its key came with another answer before, and under `not_changeable` the answer it
    corrects is no longer the latest on its card, or not of the same day."""

    OK = "ok"
    DUPLICATE = "duplicate"
    TOO_OLD = "too_old"
    CARD_GONE = "card_gone"
    CONFLICT = "conflict"
    NOT_CHANGEABLE = "not_changeable"


@dataclass(frozen=True, slots=True)
class NextCard:
    card_id: UUID
    kind: CardSource


@dataclass(frozen=True, slots=True)
class ReviewOverview:
    """Counts of the day and which card is next. Never what a card asks about."""

    settings: ReviewSettings
    due: int
    """Cards left to answer now: repeated ones first, then the day's new ones."""
    later_today: int
    """Cards that were just forgotten or learned and come back within the day."""
    new_available: int
    """How many of `due` are new."""
    done_today: int
    next: NextCard | None
    next_at: datetime | None
    """When the first of `later_today` is up, while nothing is up now."""


@dataclass(frozen=True, slots=True)
class CardFace:
    """One card with both sides, for the owner's app only."""

    card: ReviewCard
    fact: FactFace


@dataclass(frozen=True, slots=True)
class AnswerInput:
    """One answer. With `corrects`, the id of the answer it changes, `reviewed_at` is the moment of
    the change; the new answer counts at the moment of the one it replaces. The server's clock
    bounds the day that can still be changed, see `CHANGE_GRACE`."""

    card_id: UUID
    grade: Grade
    reviewed_at: datetime
    client_review_id: str
    duration_ms: int | None = None
    corrects: UUID | None = None


@dataclass(frozen=True, slots=True)
class AnsweredBatch:
    outcomes: tuple[BatchOutcome, ...]
    """One for each answer, in the order they were sent."""
    overview: ReviewOverview
    latest: LatestAnswer | None
    """The owner's latest answer of the day, which may still be changed."""


def client_id_of(key: str) -> str:
    """The key of an answer as the log stores it: the key itself, or its digest when longer."""

    return key if len(key) <= MAX_CLIENT_ID_CHARS else hashlib.sha256(key.encode()).hexdigest()


class ReviewService:
    def __init__(
        self,
        store: SqlReviewStore,
        clock: Clock,
        zone: tzinfo,
        telemetry: TelemetryPort | None = None,
    ) -> None:
        self.store = store
        self.clock = clock
        self.zone = zone
        self.telemetry = telemetry or NoopTelemetryAdapter()

    # --- reading --------------------------------------------------------------------------

    def get_review(self, actor: Actor) -> ReviewOverview:
        """What is up today. Counts only the cards the caller may open; zeros while off."""

        actor.require(READ_SCOPE)
        return self.store.transaction(lambda session: self._overview(session, actor))

    def open_review(self, actor: Actor) -> ReviewOverview:
        """As `get_review`, refused while repetition is off, so the app can offer it."""

        overview = self.get_review(actor)
        if not overview.settings.enabled:
            raise ReviewOffError
        return overview

    def get_card(self, actor: Actor, card_id: UUID) -> CardFace:
        """Both sides of one card."""

        actor.require(READ_SCOPE)
        actor.require(LIBRARY_READ)

        def operation(session: TxSession) -> CardFace:
            card = self.store.get_card(session, actor.user_id, card_id)
            fact = (
                None
                if card.library_fact_id is None or card.retired_at is not None
                else self.store.fact_face(session, actor.user_id, card.library_fact_id)
            )
            if fact is None:
                raise NotFoundError("card not found")
            return CardFace(card, fact)

        return self.store.transaction(operation)

    def _settings(self, session: TxSession, owner_id: UUID) -> ReviewSettings:
        return self.store.get_settings(session, owner_id) or default_settings(
            owner_id, self.clock.now()
        )

    def _overview(self, session: TxSession, actor: Actor) -> ReviewOverview:
        now = self.clock.now()
        settings = self._settings(session, actor.user_id)
        serves_facts = settings.serves_library_cards and LIBRARY_READ in actor.scopes
        done_today = self.store.count_answers(
            session, actor.user_id, day_start(now, self.zone), start_of_next_day(now, self.zone)
        )
        if not serves_facts:
            return ReviewOverview(settings, 0, 0, 0, done_today, None, None)
        cards = {
            card.id: card
            for card in self.store.list_cards(session, actor.user_id, in_play_only=True)
            if card.source_kind is CardSource.LIBRARY_FACT
        }
        today = select_day(
            [card.schedulable() for card in cards.values()],
            now=now,
            zone=self.zone,
            new_per_day=settings.new_per_day,
            max_reviews_per_day=settings.max_reviews_per_day,
            answered_today=done_today,
            introduced_today=self.store.count_introduced(
                session, actor.user_id, now.astimezone(self.zone).date()
            ),
        )
        # A day's repetition is up from the morning; a ten-minute step waits for its time.
        ready = [card_id for card_id in today.due if _is_up(cards[card_id], now)]
        waiting = [card_id for card_id in today.due if not _is_up(cards[card_id], now)]
        queue = [*ready, *today.new]
        return ReviewOverview(
            settings=settings,
            due=len(queue),
            later_today=len(waiting),
            new_available=len(today.new),
            done_today=done_today,
            next=NextCard(queue[0], cards[queue[0]].source_kind) if queue else None,
            next_at=cards[waiting[0]].state.due_at if waiting and not queue else None,
        )

    # --- answering ------------------------------------------------------------------------

    def answer(self, actor: Actor, answer: AnswerInput, channel: AnswerChannel) -> AnsweredBatch:
        """Grade one card, or change its latest answer. The same answer under the same key again
        writes nothing and answers the same; another answer under that key is a conflict."""

        batch = self.answer_batch(actor, [answer], channel)
        outcome = batch.outcomes[0]
        if outcome is BatchOutcome.CARD_GONE:
            raise NotFoundError("card not found")
        if outcome is BatchOutcome.TOO_OLD:
            raise ValidationError("the answer is too old", reason="answer_too_old")
        if outcome is BatchOutcome.CONFLICT:
            raise IdempotencyKeyReusedError
        if outcome is BatchOutcome.NOT_CHANGEABLE:
            raise ConflictError("the answer is settled", reason="answer_not_changeable")
        return batch

    def answer_batch(
        self, actor: Actor, answers: Sequence[AnswerInput], channel: AnswerChannel
    ) -> AnsweredBatch:
        """Write up to 50 answers in the order they were given, whatever order they came in.

        Each has its own outcome, and one that cannot be written never stops the others.
        """

        actor.require(WRITE_SCOPE)
        actor.require(READ_SCOPE)
        if not 1 <= len(answers) <= MAX_BATCH:
            raise ValidationError(f"a batch holds 1 to {MAX_BATCH} answers")
        for row in answers:
            # The domain refuses these as a programming error; here they are the caller's.
            if not row.client_review_id:
                raise ValidationError("an answer needs a key")
            if row.duration_ms is not None and not 0 <= row.duration_ms <= MAX_DURATION_MS:
                raise ValidationError("an answer takes 0 to 600000 ms")

        def operation(session: TxSession) -> AnsweredBatch:
            now = self.clock.now()
            owner_id = actor.user_id
            config = self._settings(session, owner_id).config
            cards = self.store.lock_cards(session, owner_id, {row.card_id for row in answers})
            outcomes: dict[int, BatchOutcome] = {}
            by_time = sorted(enumerate(answers), key=lambda row: (row[1].reviewed_at, row[0]))
            for index, given in by_time:
                card = cards.get(given.card_id)
                if card is None or card.retired_at is not None:
                    outcomes[index] = BatchOutcome.CARD_GONE
                elif given.reviewed_at < now - OLDEST_ANSWER:
                    outcomes[index] = BatchOutcome.TOO_OLD
                else:
                    written = self.store.record_answer(
                        session,
                        owner_id,
                        card.id,
                        self._entry(given, card, channel, now),
                        config,
                        now,
                    )
                    outcomes[index] = BatchOutcome(written.outcome.value)
                self.telemetry.count("sidekick.review.answers", {"outcome": outcomes[index].value})
            return AnsweredBatch(
                tuple(outcomes[index] for index in range(len(answers))),
                self._overview(session, actor),
                self.store.latest_answer(
                    session, owner_id, day_start(now, self.zone), start_of_next_day(now, self.zone)
                ),
            )

        return self.store.transaction(operation)

    def _entry(
        self, given: AnswerInput, card: ReviewCard, channel: AnswerChannel, now: datetime
    ) -> Answer:
        """The answer with its time held between the card's creation and now."""

        reviewed_at = given.reviewed_at.astimezone(UTC)
        if reviewed_at > now + CLOCK_AHEAD:
            reviewed_at = now
        reviewed_at = max(reviewed_at, card.created_at)
        return Answer(
            entry_id=new_uuid7(),
            grade=given.grade,
            reviewed_at=reviewed_at,
            received_at=now,
            # A key longer than the log holds is told apart by its digest, as `client_id_of` says.
            client_review_id=client_id_of(given.client_review_id),
            channel=channel,
            introduced_on=reviewed_at.astimezone(self.zone).date(),
            duration_ms=given.duration_ms,
            clock_adjusted=reviewed_at != given.reviewed_at,
            corrects=(
                None
                if given.corrects is None
                else Correction(
                    given.corrects,
                    since=max(
                        day_start(reviewed_at, self.zone),
                        day_start(now.astimezone(UTC) - CHANGE_GRACE, self.zone),
                    ),
                    until=start_of_next_day(reviewed_at, self.zone),
                )
            ),
        )

    # --- the owner's choices --------------------------------------------------------------

    def update_settings(
        self,
        actor: Actor,
        *,
        idempotency_key: str,
        expected_version: int | None = None,
        enabled: bool | UnsetType = UNSET,
        include_library: bool | UnsetType = UNSET,
        new_per_day: int | UnsetType = UNSET,
        max_reviews_per_day: int | UnsetType = UNSET,
        push_enabled: bool | UnsetType = UNSET,
        push_local_time: time | UnsetType = UNSET,
        correlation_id: str | None = None,
    ) -> ReviewOverview:
        """Change what was sent. Turning repetition off keeps every card and answer."""

        actor.require(WRITE_SCOPE)
        actor.require(READ_SCOPE)
        _require_range("new_per_day", new_per_day, NEW_PER_DAY_RANGE)
        _require_range("max_reviews_per_day", max_reviews_per_day, MAX_REVIEWS_PER_DAY_RANGE)
        sent: dict[str, bool | int | time | UnsetType] = {
            "enabled": enabled,
            "include_library": include_library,
            "new_per_day": new_per_day,
            "max_reviews_per_day": max_reviews_per_day,
            "push_enabled": push_enabled,
            "push_local_time": push_local_time,
        }
        changes: dict[str, Any] = {
            name: value for name, value in sent.items() if not isinstance(value, UnsetType)
        }

        def execute(session: TxSession) -> dict[str, Any]:
            current = self._settings(session, actor.user_id)
            updated = replace(current, **changes)
            if updated != current:
                self.store.save_settings(
                    session,
                    replace(updated, version=current.version + 1, updated_at=self.clock.now()),
                    expected_version or current.version,
                )
                self._audit(
                    session, actor, "review.settings_updated", actor.user_id, correlation_id
                )
            return {}

        def operation(session: TxSession) -> ReviewOverview:
            self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="update_review_settings",
                key=idempotency_key,
                payload={**changes, "expected_version": expected_version},
                execute=lambda: execute(session),
                replay=lambda result: result,
            )
            return self._overview(session, actor)

        return self.store.transaction(operation)

    def set_suspended(
        self,
        actor: Actor,
        card_id: UUID,
        *,
        suspended: bool,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> ReviewCard:
        """Leave a card out of the day, or take it up again. Its answers are kept."""

        actor.require(WRITE_SCOPE)
        actor.require(READ_SCOPE)

        def execute(session: TxSession) -> dict[str, Any]:
            before = self.store.get_card(session, actor.user_id, card_id, lock=True)
            after = self.store.set_suspended(
                session, actor.user_id, card_id, suspended, self.clock.now()
            )
            if after.version != before.version:
                event = "review_card.suspended" if suspended else "review_card.resumed"
                self._audit(session, actor, event, card_id, correlation_id)
            return {}

        def operation(session: TxSession) -> ReviewCard:
            self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="suspend_review_card",
                key=idempotency_key,
                payload={"card_id": str(card_id), "suspended": suspended},
                execute=lambda: execute(session),
                replay=lambda result: result,
            )
            return self.store.get_card(session, actor.user_id, card_id)

        return self.store.transaction(operation)

    def _audit(
        self,
        session: TxSession,
        actor: Actor,
        event: str,
        target_id: UUID,
        correlation_id: str | None,
    ) -> None:
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=event,
            outcome="success",
            target_type="review_card" if event.startswith("review_card") else "review_settings",
            target_id=target_id,
            correlation_id=correlation_id,
        )


def _is_up(card: ReviewCard, now: datetime) -> bool:
    """Whether a card that is due today is up now."""

    due_at = card.state.due_at
    return card.state.phase is Phase.REVIEW or due_at is None or due_at <= now


def _require_range(name: str, value: int | UnsetType, bounds: tuple[int, int]) -> None:
    low, high = bounds
    if not isinstance(value, UnsetType) and not low <= value <= high:
        raise ValidationError(f"{name} must be between {low} and {high}")
