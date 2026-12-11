"""The repetition tables, read and written owner-filtered.

Every statement names the owner, and a row of another owner answers as not found, so no id reveals
whether a row exists. The log is written once and never changed or deleted: the application role
has no UPDATE or DELETE on `review_log`, and this store has no operation that would try. An answer
the owner changed is replaced by a new row that names it (`supersedes`); every read and count here
leaves the replaced row out. A card's schedule is a cache of folding its log; `record_answer`
extends it when the answer is the newest and folds the whole log otherwise, with the card row
locked. Nothing here logs a card or a name.
"""

from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from sidekick.review.domain.cards import (
    Answer,
    AnswerOutcome,
    AnswerResult,
    CardSource,
    Correction,
    FoldReport,
    ReviewCard,
    ReviewSettings,
    new_card,
    with_state,
)
from sidekick.review.domain.scheduling import (
    CardState,
    Grade,
    LogEntry,
    Phase,
    ReviewConfig,
    apply_review,
    can_extend,
    fold,
)
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.persistence.models import (
    LibraryFactRow,
    LibraryItemRow,
    ReviewCardRow,
    ReviewLogRow,
    ReviewSettingsRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import new_uuid7, validate_limit

MAX_LIST_ROWS = 25_000
"""The most cards one list read returns; an owner's deck is never larger (the design's cap)."""

_CONTACT_UNIQUE = "uq_review_cards_contact"
_FACT_UNIQUE = "uq_review_cards_library_fact"
_SOURCE_FKS = {"fk_review_cards_contact_owner", "fk_review_cards_library_fact_owner"}


@dataclass(frozen=True, slots=True)
class FactFace:
    """What a fact card asks and answers, read from the fact itself."""

    prompt: str
    answer: str
    item_id: UUID | None
    source_title: str | None
    source_url: str | None


@dataclass(frozen=True, slots=True)
class LatestAnswer:
    """The answer the owner may still change, and the card it was given on."""

    answer_id: UUID
    card_id: UUID


def _settings_from_row(row: ReviewSettingsRow) -> ReviewSettings:
    return ReviewSettings(
        owner_id=row.owner_id,
        enabled=row.enabled,
        include_contacts=row.include_contacts,
        include_library=row.include_library,
        new_per_day=row.new_per_day,
        max_reviews_per_day=row.max_reviews_per_day,
        push_enabled=row.push_enabled,
        push_local_time=row.push_local_time,
        desired_retention=float(row.desired_retention),
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _apply_settings(row: ReviewSettingsRow, settings: ReviewSettings) -> None:
    row.enabled = settings.enabled
    row.include_contacts = settings.include_contacts
    row.include_library = settings.include_library
    row.new_per_day = settings.new_per_day
    row.max_reviews_per_day = settings.max_reviews_per_day
    row.push_enabled = settings.push_enabled
    row.push_local_time = settings.push_local_time
    row.desired_retention = Decimal(f"{settings.desired_retention:.2f}")
    row.version = settings.version
    row.updated_at = settings.updated_at


def _state_from_row(row: ReviewCardRow) -> CardState:
    return CardState(
        phase=Phase(row.fsrs_state),
        step=row.step,
        stability=row.stability,
        difficulty=row.difficulty,
        due_at=row.due_at,
        last_review_at=row.last_review_at,
        reps=row.reps,
        lapses=row.lapses,
    )


def _apply_state(row: ReviewCardRow, state: CardState) -> None:
    row.fsrs_state = state.phase.value
    row.step = state.step
    row.stability = state.stability
    row.difficulty = state.difficulty
    row.due_at = state.due_at
    row.last_review_at = state.last_review_at
    row.reps = state.reps
    row.lapses = state.lapses


def card_from_row(row: ReviewCardRow) -> ReviewCard:
    return ReviewCard(
        id=row.id,
        owner_id=row.owner_id,
        source_kind=CardSource(row.source_kind),
        contact_id=row.contact_id,
        library_fact_id=row.library_fact_id,
        state=_state_from_row(row),
        introduced_on=row.introduced_on,
        suspended_at=row.suspended_at,
        retired_at=row.retired_at,
        scheduler_version=row.scheduler_version,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _entry_from_row(row: ReviewLogRow) -> LogEntry:
    return LogEntry(entry_id=row.id, grade=Grade(row.rating), reviewed_at=row.reviewed_at)


def _constraint(error: IntegrityError) -> str | None:
    return getattr(getattr(error.orig, "diag", None), "constraint_name", None)


def _locked_card_row(session: Session, owner_id: UUID, card_id: UUID) -> ReviewCardRow:
    row = session.scalar(
        select(ReviewCardRow)
        .where(ReviewCardRow.id == card_id, ReviewCardRow.owner_id == owner_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise NotFoundError("card not found")
    return row


def _card_row_for_source(
    session: Session, owner_id: UUID, source_kind: CardSource, source_id: UUID
) -> ReviewCardRow | None:
    column = (
        ReviewCardRow.contact_id
        if source_kind is CardSource.CONTACT_FACE
        else ReviewCardRow.library_fact_id
    )
    return session.scalar(
        select(ReviewCardRow).where(ReviewCardRow.owner_id == owner_id, column == source_id)
    )


def _stands() -> ColumnElement[bool]:
    """Whether a log row still counts: no later row replaced it."""

    later = aliased(ReviewLogRow)
    return ~select(later.id).where(later.supersedes == ReviewLogRow.id).exists()


def _standing_rows(session: Session, owner_id: UUID, card_id: UUID) -> Sequence[ReviewLogRow]:
    """The answers of a card that count, in fold order."""

    return session.scalars(
        select(ReviewLogRow)
        .where(ReviewLogRow.owner_id == owner_id, ReviewLogRow.card_id == card_id, _stands())
        .order_by(ReviewLogRow.reviewed_at, ReviewLogRow.id)
    ).all()


def _log_entries(session: Session, owner_id: UUID, card_id: UUID) -> list[LogEntry]:
    return [_entry_from_row(row) for row in _standing_rows(session, owner_id, card_id)]


def _log_row(owner_id: UUID, card_id: UUID, answer: Answer) -> ReviewLogRow:
    return ReviewLogRow(
        id=answer.entry_id,
        owner_id=owner_id,
        card_id=card_id,
        rating=int(answer.grade),
        reviewed_at=answer.reviewed_at,
        received_at=answer.received_at,
        client_review_id=answer.client_review_id,
        channel=answer.channel.value,
        duration_ms=answer.duration_ms,
        clock_adjusted=answer.clock_adjusted,
    )


def _replayed(
    session: Session, owner_id: UUID, card_id: UUID, answer: Answer
) -> AnswerOutcome | None:
    """What the card's log says about the answer's key: None when it is new, else the same answer
    again, or another answer under a key that is taken. The caller holds the card's lock, so no
    answer with the key can come in between."""

    held = session.scalar(
        select(ReviewLogRow).where(
            ReviewLogRow.owner_id == owner_id,
            ReviewLogRow.card_id == card_id,
            ReviewLogRow.client_review_id == answer.client_review_id,
        )
    )
    if held is None:
        return None
    corrects = None if answer.corrects is None else answer.corrects.answer_id
    same = held.rating == int(answer.grade) and held.supersedes == corrects
    return AnswerOutcome.DUPLICATE if same else AnswerOutcome.CONFLICT


def _replacement_row(
    session: Session, owner_id: UUID, card_id: UUID, answer: Answer, correction: Correction
) -> ReviewLogRow | None:
    """The row that takes the place of the answer `correction` names, or None when that answer may
    no longer be changed. It keeps the moment of the answer it replaces and how long that took."""

    standing = _standing_rows(session, owner_id, card_id)
    if not standing or not correction.applies_to(_entry_from_row(standing[-1])):
        return None
    latest = standing[-1]
    row = _log_row(owner_id, card_id, answer)
    row.supersedes = latest.id
    row.reviewed_at = latest.reviewed_at
    row.clock_adjusted = latest.clock_adjusted
    row.duration_ms = latest.duration_ms
    return row


def _scheduled_state(
    session: Session, card: ReviewCard, entry: LogEntry, config: ReviewConfig
) -> CardState:
    """The state after `entry`: the cached one extended when the answer is the newest and the
    rules did not change, otherwise the fold of the whole log (which already holds the entry)."""

    if card.scheduler_version == config.scheduler_version and can_extend(card.state, entry):
        return apply_review(card.state, entry, config)
    return fold(_log_entries(session, card.owner_id, card.id), config)


class ReviewStore:
    """Settings, cards and the log of answers.

    The operations are static and owner-filtered; a store that adds the transaction boundary
    (`StoreBase`) is built on them.
    """

    @staticmethod
    def get_settings(session: Session, owner_id: UUID) -> ReviewSettings | None:
        """The owner's settings, or None when they never changed any (the defaults apply)."""

        row = session.get(ReviewSettingsRow, owner_id)
        return None if row is None else _settings_from_row(row)

    @staticmethod
    def save_settings(
        session: Session, settings: ReviewSettings, expected_version: int | None = None
    ) -> None:
        """Insert the settings, or update them when the stored version is `expected_version`."""

        row = session.scalar(
            select(ReviewSettingsRow)
            .where(ReviewSettingsRow.owner_id == settings.owner_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            row = ReviewSettingsRow(owner_id=settings.owner_id, created_at=settings.created_at)
            _apply_settings(row, settings)
            session.add(row)
            return
        if expected_version is not None and row.version != expected_version:
            raise ConflictError(
                "stale review settings version",
                reason="stale_version",
                current_version=row.version,
            )
        _apply_settings(row, settings)

    @staticmethod
    def get_card(
        session: Session, owner_id: UUID, card_id: UUID, *, lock: bool = False
    ) -> ReviewCard:
        statement = select(ReviewCardRow).where(
            ReviewCardRow.id == card_id, ReviewCardRow.owner_id == owner_id
        )
        if lock:
            statement = statement.with_for_update().execution_options(populate_existing=True)
        row = session.scalar(statement)
        if row is None:
            raise NotFoundError("card not found")
        return card_from_row(row)

    @staticmethod
    def lock_cards(
        session: Session, owner_id: UUID, card_ids: Collection[UUID]
    ) -> dict[UUID, ReviewCard]:
        """The owner's cards among `card_ids`, locked in one order so batches cannot deadlock."""

        rows = session.scalars(
            select(ReviewCardRow)
            .where(ReviewCardRow.owner_id == owner_id, ReviewCardRow.id.in_(card_ids))
            .order_by(ReviewCardRow.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return {row.id: card_from_row(row) for row in rows}

    @staticmethod
    def fact_face(session: Session, owner_id: UUID, fact_id: UUID) -> FactFace | None:
        """Both sides of a live fact whose source is live too, else None."""

        source = and_(
            LibraryItemRow.id == LibraryFactRow.item_id,
            LibraryItemRow.owner_id == LibraryFactRow.owner_id,
        )
        row = session.execute(
            select(
                LibraryFactRow.prompt,
                LibraryFactRow.answer,
                LibraryFactRow.item_id,
                func.coalesce(LibraryItemRow.title, LibraryFactRow.source_title).label("title"),
                LibraryFactRow.source_url,
            )
            .outerjoin(LibraryItemRow, source)
            .where(
                LibraryFactRow.id == fact_id,
                LibraryFactRow.owner_id == owner_id,
                LibraryFactRow.trashed_at.is_(None),
                or_(LibraryFactRow.item_id.is_(None), LibraryItemRow.trashed_at.is_(None)),
            )
        ).one_or_none()
        if row is None:
            return None
        return FactFace(row.prompt, row.answer, row.item_id, row.title, row.source_url)

    @staticmethod
    def card_for_source(
        session: Session, owner_id: UUID, source_kind: CardSource, source_id: UUID
    ) -> ReviewCard | None:
        row = _card_row_for_source(session, owner_id, source_kind, source_id)
        return None if row is None else card_from_row(row)

    @staticmethod
    def list_cards(
        session: Session,
        owner_id: UUID,
        *,
        in_play_only: bool = False,
        limit: int = MAX_LIST_ROWS,
        offset: int = 0,
    ) -> list[ReviewCard]:
        """The owner's cards in stable order; `in_play_only` leaves out suspended and retired."""

        statement = select(ReviewCardRow).where(ReviewCardRow.owner_id == owner_id)
        if in_play_only:
            statement = statement.where(
                ReviewCardRow.suspended_at.is_(None), ReviewCardRow.retired_at.is_(None)
            )
        rows = session.scalars(
            statement.order_by(ReviewCardRow.created_at, ReviewCardRow.id)
            .offset(offset)
            .limit(validate_limit(limit, maximum=MAX_LIST_ROWS))
        )
        return [card_from_row(row) for row in rows]

    @staticmethod
    def ensure_card(
        session: Session,
        owner_id: UUID,
        source_kind: CardSource,
        source_id: UUID,
        config: ReviewConfig,
        now: datetime,
    ) -> tuple[ReviewCard, bool]:
        """The card of a source, made when it has none. The flag says whether it was made.

        A source that is not the owner's (another owner's contact, or none) answers as not found.
        """

        existing = _card_row_for_source(session, owner_id, source_kind, source_id)
        if existing is not None:
            return card_from_row(existing), False
        card = new_card(new_uuid7(), owner_id, source_kind, source_id, config, now)
        try:
            with session.begin_nested():
                session.add(_card_row(card))
                session.flush()
        except IntegrityError as error:
            return _after_failed_card_insert(session, error, card)
        return card, True

    @staticmethod
    def set_suspended(
        session: Session, owner_id: UUID, card_id: UUID, suspended: bool, now: datetime
    ) -> ReviewCard:
        """Hide a card from the day's selection, or show it again. No change writes nothing."""

        row = _locked_card_row(session, owner_id, card_id)
        if (row.suspended_at is not None) != suspended:
            row.suspended_at = now if suspended else None
            _touch(row, now)
        return card_from_row(row)

    @staticmethod
    def set_retired(
        session: Session, owner_id: UUID, card_id: UUID, retired: bool, now: datetime
    ) -> ReviewCard:
        """Retire a card whose source is gone, or bring it back with its history."""

        row = _locked_card_row(session, owner_id, card_id)
        if (row.retired_at is not None) != retired:
            row.retired_at = now if retired else None
            _touch(row, now)
        return card_from_row(row)

    @staticmethod
    def log_entries(session: Session, owner_id: UUID, card_id: UUID) -> list[LogEntry]:
        """The answers of a card that count, in fold order: by `(reviewed_at, id)`."""

        ReviewStore.get_card(session, owner_id, card_id)
        return _log_entries(session, owner_id, card_id)

    @staticmethod
    def count_answers(session: Session, owner_id: UUID, since: datetime, until: datetime) -> int:
        """How many answers fall in `[since, until)`: the day's answers when the bounds are the
        owner's day. An answer that was changed counts once."""

        return (
            session.scalar(
                select(func.count())
                .select_from(ReviewLogRow)
                .where(
                    ReviewLogRow.owner_id == owner_id,
                    ReviewLogRow.reviewed_at >= since,
                    ReviewLogRow.reviewed_at < until,
                    _stands(),
                )
            )
            or 0
        )

    @staticmethod
    def latest_answer(
        session: Session, owner_id: UUID, since: datetime, until: datetime
    ) -> LatestAnswer | None:
        """The owner's latest answer in `[since, until)`, unless its card has left the review."""

        row = session.execute(
            select(ReviewLogRow.id, ReviewLogRow.card_id, ReviewCardRow.retired_at)
            .join(ReviewCardRow, ReviewCardRow.id == ReviewLogRow.card_id)
            .where(
                ReviewLogRow.owner_id == owner_id,
                ReviewLogRow.reviewed_at >= since,
                ReviewLogRow.reviewed_at < until,
                _stands(),
            )
            .order_by(ReviewLogRow.reviewed_at.desc(), ReviewLogRow.id.desc())
            .limit(1)
        ).one_or_none()
        if row is None or row.retired_at is not None:
            return None
        return LatestAnswer(answer_id=row.id, card_id=row.card_id)

    @staticmethod
    def count_introduced(session: Session, owner_id: UUID, day: date) -> int:
        """How many cards were first answered on `day`."""

        return (
            session.scalar(
                select(func.count())
                .select_from(ReviewCardRow)
                .where(ReviewCardRow.owner_id == owner_id, ReviewCardRow.introduced_on == day)
            )
            or 0
        )

    @staticmethod
    def record_answer(
        session: Session,
        owner_id: UUID,
        card_id: UUID,
        answer: Answer,
        config: ReviewConfig,
        now: datetime,
    ) -> AnswerResult:
        """Append the answer and bring the card's schedule up to date, in this transaction.

        The card row is locked first. An answer whose key the card already holds writes nothing and
        answers `duplicate`, or `conflict` when the key came with another answer. One that corrects
        the card's latest answer takes its place, and the card is folded again without the replaced
        one. The caller has applied the clock rules to `reviewed_at`.
        """

        row = _locked_card_row(session, owner_id, card_id)
        replayed = _replayed(session, owner_id, card_id, answer)
        if replayed is not None:
            return AnswerResult(replayed, card_from_row(row))
        if answer.corrects is None:
            session.add(_log_row(owner_id, card_id, answer))
            session.flush()
            state = _scheduled_state(session, card_from_row(row), answer.entry, config)
        else:
            replacement = _replacement_row(session, owner_id, card_id, answer, answer.corrects)
            if replacement is None:
                return AnswerResult(AnswerOutcome.NOT_CHANGEABLE, card_from_row(row))
            session.add(replacement)
            session.flush()
            state = fold(_log_entries(session, owner_id, card_id), config)
        _apply_state(row, state)
        row.scheduler_version = config.scheduler_version
        if row.introduced_on is None:
            row.introduced_on = answer.introduced_on
        _touch(row, now)
        return AnswerResult(AnswerOutcome.OK, card_from_row(row))

    @staticmethod
    def refold_card(
        session: Session, owner_id: UUID, card_id: UUID, config: ReviewConfig, now: datetime
    ) -> ReviewCard:
        """Recompute the card's schedule from its whole log under `config` and store it."""

        row = _locked_card_row(session, owner_id, card_id)
        card = card_from_row(row)
        state = fold(_log_entries(session, owner_id, card_id), config)
        if state != card.state or card.scheduler_version != config.scheduler_version:
            refolded = with_state(card, state, config, now)
            _apply_state(row, refolded.state)
            row.scheduler_version = refolded.scheduler_version
            _touch(row, now)
        return card_from_row(row)

    @staticmethod
    def verify_cards(session: Session, owner_id: UUID, config: ReviewConfig) -> FoldReport:
        """Fold every card's log and compare it with the schedule the card holds. Writes nothing.

        A card whose answers do not fold to its stored schedule (a log that was cut or changed, or
        a schedule that was) counts as mismatched. A card scheduled under other rules is stale.
        """

        entries = _owner_entries(session, owner_id)
        checked = mismatched = stale = 0
        for row in session.scalars(select(ReviewCardRow).where(ReviewCardRow.owner_id == owner_id)):
            if row.scheduler_version != config.scheduler_version:
                stale += 1
                continue
            checked += 1
            if fold(entries.get(row.id, ()), config) != _state_from_row(row):
                mismatched += 1
        return FoldReport(checked=checked, mismatched=mismatched, stale=stale)


class SqlReviewStore(ReviewStore, StoreBase):
    """The same operations with the transaction boundary, idempotency and the audit trail."""


def _owner_entries(session: Session, owner_id: UUID) -> Mapping[UUID, Sequence[LogEntry]]:
    entries: defaultdict[UUID, list[LogEntry]] = defaultdict(list)
    for row in session.scalars(
        select(ReviewLogRow).where(ReviewLogRow.owner_id == owner_id, _stands())
    ):
        entries[row.card_id].append(_entry_from_row(row))
    return entries


def _touch(row: ReviewCardRow, now: datetime) -> None:
    row.version += 1
    row.updated_at = now


def _card_row(card: ReviewCard) -> ReviewCardRow:
    row = ReviewCardRow(
        id=card.id,
        owner_id=card.owner_id,
        source_kind=card.source_kind.value,
        contact_id=card.contact_id,
        library_fact_id=card.library_fact_id,
        introduced_on=card.introduced_on,
        suspended_at=card.suspended_at,
        retired_at=card.retired_at,
        scheduler_version=card.scheduler_version,
        version=card.version,
        created_at=card.created_at,
        updated_at=card.updated_at,
    )
    _apply_state(row, card.state)
    return row


def _after_failed_card_insert(
    session: Session, error: IntegrityError, card: ReviewCard
) -> tuple[ReviewCard, bool]:
    """A card that was made at the same moment is returned; a source that is not the owner's is
    not found; any other failure is raised."""

    name = _constraint(error)
    if name in {_CONTACT_UNIQUE, _FACT_UNIQUE}:
        row = _card_row_for_source(session, card.owner_id, card.source_kind, card.source_id)
        if row is not None:
            return card_from_row(row), False
    if name in _SOURCE_FKS:
        raise NotFoundError("card source not found") from None
    raise error


__all__ = [
    "MAX_LIST_ROWS",
    "FactFace",
    "LatestAnswer",
    "ReviewStore",
    "SqlReviewStore",
    "card_from_row",
]
