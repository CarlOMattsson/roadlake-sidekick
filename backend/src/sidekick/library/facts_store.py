"""Facts and the cards they become, read and written owner-filtered.

A fact becomes a card only in `accept_fact`, which only the owner's own decision reaches. A fact in
the trash, or whose source is, has a retired card: its answers are kept and it comes back with them.
Prompts and answers are never logged.
"""

from collections import defaultdict
from collections.abc import Collection, Sequence
from datetime import datetime
from typing import cast
from uuid import UUID

from sqlalchemy import ColumnElement, CursorResult, and_, delete, func, or_, select, update
from sqlalchemy.orm import Session

from sidekick.library.domain.records import Author, FactState, ItemExtras, LibraryFact
from sidekick.review.domain.cards import CardSource
from sidekick.review.domain.memory_state import is_memorised
from sidekick.review.domain.scheduling import ReviewConfig, SchedulableCard
from sidekick.review.persistence import ReviewStore, card_from_row
from sidekick.shared.errors import NotFoundError
from sidekick.shared.persistence.models import LibraryFactRow, LibraryItemRow, ReviewCardRow
from sidekick.shared.persistence.stores.base import StoreBase


def fact_from_row(row: LibraryFactRow) -> LibraryFact:
    return LibraryFact(
        id=row.id,
        owner_id=row.owner_id,
        item_id=row.item_id,
        proposal_id=row.proposal_id,
        position=row.position,
        prompt=row.prompt,
        answer=row.answer,
        source_key=row.source_key,
        source_url=row.source_url,
        source_title=row.source_title,
        state=FactState(row.state),
        written_by=Author(row.written_by),
        version=row.version,
        created_at=row.created_at,
        decided_at=row.decided_at,
        trashed_at=row.trashed_at,
    )


def _row_of(fact: LibraryFact) -> LibraryFactRow:
    return LibraryFactRow(
        id=fact.id,
        owner_id=fact.owner_id,
        item_id=fact.item_id,
        proposal_id=fact.proposal_id,
        position=fact.position,
        prompt=fact.prompt,
        answer=fact.answer,
        source_key=fact.source_key,
        source_url=fact.source_url,
        source_title=fact.source_title,
        state=fact.state.value,
        written_by=fact.written_by.value,
        version=fact.version,
        created_at=fact.created_at,
        decided_at=fact.decided_at,
    )


def _locked_fact(session: Session, owner_id: UUID, fact_id: UUID) -> LibraryFactRow:
    row = session.scalar(
        select(LibraryFactRow)
        .where(LibraryFactRow.id == fact_id, LibraryFactRow.owner_id == owner_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise NotFoundError("library fact not found")
    return row


def _source_is_live() -> ColumnElement[bool]:
    """A fact whose source, when it has one, is not in the trash."""

    return or_(
        LibraryFactRow.item_id.is_(None),
        select(LibraryItemRow.id)
        .where(
            LibraryItemRow.id == LibraryFactRow.item_id,
            LibraryItemRow.owner_id == LibraryFactRow.owner_id,
            LibraryItemRow.trashed_at.is_(None),
        )
        .exists(),
    )


def _after(created_at: datetime, position: int, fact_id: UUID) -> ColumnElement[bool]:
    """Rows that sort after the position in (created_at desc, position, id)."""

    return or_(
        LibraryFactRow.created_at < created_at,
        and_(
            LibraryFactRow.created_at == created_at,
            or_(
                LibraryFactRow.position > position,
                and_(LibraryFactRow.position == position, LibraryFactRow.id > fact_id),
            ),
        ),
    )


def _retire_card(
    session: Session, owner_id: UUID, fact_id: UUID, retired: bool, now: datetime
) -> None:
    card = ReviewStore.card_for_source(session, owner_id, CardSource.LIBRARY_FACT, fact_id)
    if card is not None:
        ReviewStore.set_retired(session, owner_id, card.id, retired, now)


class FactStore(StoreBase):
    @staticmethod
    def insert_facts(session: Session, facts: Sequence[LibraryFact]) -> None:
        session.add_all(_row_of(fact) for fact in facts)
        session.flush()

    @staticmethod
    def get_fact(
        session: Session, owner_id: UUID, fact_id: UUID, *, lock: bool = False
    ) -> LibraryFact:
        """One fact, in the trash or not."""

        if lock:
            return fact_from_row(_locked_fact(session, owner_id, fact_id))
        found = FactStore.get_facts(session, owner_id, [fact_id])
        if not found:
            raise NotFoundError("library fact not found")
        return found[0]

    @staticmethod
    def get_facts(session: Session, owner_id: UUID, fact_ids: Sequence[UUID]) -> list[LibraryFact]:
        """The facts in the order asked for; one that is gone is left out."""

        rows = session.scalars(
            select(LibraryFactRow).where(
                LibraryFactRow.owner_id == owner_id, LibraryFactRow.id.in_(fact_ids)
            )
        )
        found = {row.id: fact_from_row(row) for row in rows}
        return [found[fact_id] for fact_id in fact_ids if fact_id in found]

    @staticmethod
    def list_facts(
        session: Session,
        owner_id: UUID,
        *,
        state: FactState | None,
        item_id: UUID | None,
        proposal_id: UUID | None,
        limit: int,
        after: tuple[datetime, int, UUID] | None,
    ) -> list[LibraryFact]:
        """Live facts, newest proposal first and each proposal in its own order."""

        conditions = [
            LibraryFactRow.owner_id == owner_id,
            LibraryFactRow.trashed_at.is_(None),
            _source_is_live(),
        ]
        if state is not None:
            conditions.append(LibraryFactRow.state == state.value)
        if item_id is not None:
            conditions.append(LibraryFactRow.item_id == item_id)
        if proposal_id is not None:
            conditions.append(LibraryFactRow.proposal_id == proposal_id)
        if after is not None:
            conditions.append(_after(*after))
        rows = session.scalars(
            select(LibraryFactRow)
            .where(*conditions)
            .order_by(LibraryFactRow.created_at.desc(), LibraryFactRow.position, LibraryFactRow.id)
            .limit(limit)
        )
        return [fact_from_row(row) for row in rows]

    @staticmethod
    def cards_of(
        session: Session, owner_id: UUID, fact_ids: Collection[UUID]
    ) -> dict[UUID, tuple[UUID, bool]]:
        """The card of each fact that has one, and whether the owner suspended it."""

        rows = session.execute(
            select(
                ReviewCardRow.library_fact_id, ReviewCardRow.id, ReviewCardRow.suspended_at
            ).where(ReviewCardRow.owner_id == owner_id, ReviewCardRow.library_fact_id.in_(fact_ids))
        )
        return {row.library_fact_id: (row.id, row.suspended_at is not None) for row in rows}

    @staticmethod
    def live_prompts(
        session: Session, owner_id: UUID, *, item_id: UUID | None, source_key: str | None
    ) -> set[str]:
        """The prompts of the owner's facts that are not in the trash, in any state, and share a
        source: by address when there is one, else by saved source, else none."""

        if source_key is not None:
            same_source = LibraryFactRow.source_key == source_key
        elif item_id is not None:
            same_source = LibraryFactRow.item_id == item_id
        else:
            same_source = and_(
                LibraryFactRow.source_key.is_(None), LibraryFactRow.item_id.is_(None)
            )
        return set(
            session.scalars(
                select(LibraryFactRow.prompt).where(
                    LibraryFactRow.owner_id == owner_id,
                    LibraryFactRow.trashed_at.is_(None),
                    same_source,
                )
            )
        )

    @staticmethod
    def count_proposed_since(session: Session, owner_id: UUID, since: datetime) -> int:
        """How many facts were proposed since `since`, whatever became of them."""

        counted = select(func.count()).select_from(LibraryFactRow)
        return (
            session.scalar(
                counted.where(
                    LibraryFactRow.owner_id == owner_id, LibraryFactRow.created_at >= since
                )
            )
            or 0
        )

    @staticmethod
    def count_cards_in_play(session: Session, owner_id: UUID) -> int:
        return (
            session.scalar(
                select(func.count())
                .select_from(ReviewCardRow)
                .where(
                    ReviewCardRow.owner_id == owner_id,
                    ReviewCardRow.suspended_at.is_(None),
                    ReviewCardRow.retired_at.is_(None),
                )
            )
            or 0
        )

    @staticmethod
    def count_accepted(session: Session, owner_id: UUID, source: LibraryFact) -> int:
        """How many live accepted facts share the source of `source`; 0 when it names none."""

        if source.item_id is not None:
            same = LibraryFactRow.item_id == source.item_id
        elif source.source_key is not None:
            same = LibraryFactRow.source_key == source.source_key
        else:
            return 0
        counted = select(func.count()).select_from(LibraryFactRow)
        return (
            session.scalar(
                counted.where(
                    LibraryFactRow.owner_id == owner_id,
                    LibraryFactRow.state == FactState.ACCEPTED.value,
                    LibraryFactRow.trashed_at.is_(None),
                    same,
                )
            )
            or 0
        )

    @staticmethod
    def accept_fact(session: Session, owner_id: UUID, fact_id: UUID, now: datetime) -> None:
        """Accept a proposed fact and make its card, in this transaction. The only way to a card."""

        row = _locked_fact(session, owner_id, fact_id)
        row.state = FactState.ACCEPTED.value
        row.decided_at = now
        row.version += 1
        session.flush()
        settings = ReviewStore.get_settings(session, owner_id)
        config = ReviewConfig() if settings is None else settings.config
        ReviewStore.ensure_card(session, owner_id, CardSource.LIBRARY_FACT, fact_id, config, now)

    @staticmethod
    def reject_fact(session: Session, owner_id: UUID, fact_id: UUID, now: datetime) -> None:
        row = _locked_fact(session, owner_id, fact_id)
        row.state = FactState.REJECTED.value
        row.decided_at = now
        row.version += 1
        session.flush()

    @staticmethod
    def set_fact_trashed(
        session: Session, owner_id: UUID, fact_id: UUID, trashed: bool, now: datetime
    ) -> None:
        """Put a fact in the trash and retire its card, or bring both back.

        The card stays retired while the source of the fact is in the trash.
        """

        row = _locked_fact(session, owner_id, fact_id)
        row.trashed_at = now if trashed else None
        row.version += 1
        session.flush()
        live = session.scalar(
            select(_source_is_live()).where(
                LibraryFactRow.id == fact_id, LibraryFactRow.owner_id == owner_id
            )
        )
        _retire_card(session, owner_id, fact_id, trashed or not live, now)

    @staticmethod
    def follow_item(
        session: Session, owner_id: UUID, item_id: UUID, trashed: bool, now: datetime
    ) -> None:
        """Retire the cards of a source that went to the trash, or bring them back with it.

        A fact the owner put in the trash on its own keeps its card retired.
        """

        if not trashed:
            FactStore.adopt_facts(session, owner_id, item_id)
        fact_ids = session.scalars(
            select(LibraryFactRow.id).where(
                LibraryFactRow.owner_id == owner_id,
                LibraryFactRow.item_id == item_id,
                LibraryFactRow.state == FactState.ACCEPTED.value,
                LibraryFactRow.trashed_at.is_(None),
            )
        ).all()
        for fact_id in fact_ids:
            _retire_card(session, owner_id, fact_id, trashed, now)

    @staticmethod
    def adopt_facts(session: Session, owner_id: UUID, item_id: UUID) -> None:
        """Give the source the facts that were proposed from its address before it was saved."""

        url_key = session.scalar(
            select(LibraryItemRow.url_key).where(
                LibraryItemRow.id == item_id, LibraryItemRow.owner_id == owner_id
            )
        )
        if url_key is None:
            return
        session.execute(
            update(LibraryFactRow)
            .where(
                LibraryFactRow.owner_id == owner_id,
                LibraryFactRow.item_id.is_(None),
                LibraryFactRow.source_key == url_key,
            )
            .values(item_id=item_id)
            .execution_options(synchronize_session=False)
        )

    @staticmethod
    def prune_undecided(session: Session, owner_id: UUID, before: datetime) -> int:
        """Erase proposals nobody accepted that are older than `before`; they were drafts."""

        outcome = session.execute(
            delete(LibraryFactRow)
            .where(
                LibraryFactRow.owner_id == owner_id,
                LibraryFactRow.state.in_([FactState.PROPOSED.value, FactState.REJECTED.value]),
                LibraryFactRow.created_at < before,
            )
            .execution_options(synchronize_session=False)
        )
        return cast("CursorResult[object]", outcome).rowcount

    @staticmethod
    def memory_of(
        session: Session, owner_id: UUID, item_ids: Collection[UUID]
    ) -> dict[UUID, ItemExtras]:
        """How many facts each source has and whether it is memorised, without its topics."""

        if not item_ids:
            return {}
        accepted: defaultdict[UUID, int] = defaultdict(int)
        proposed: defaultdict[UUID, int] = defaultdict(int)
        cards: defaultdict[UUID, list[SchedulableCard]] = defaultdict(list)
        card_of_fact = and_(
            ReviewCardRow.library_fact_id == LibraryFactRow.id,
            ReviewCardRow.owner_id == LibraryFactRow.owner_id,
        )
        rows = session.execute(
            select(LibraryFactRow, ReviewCardRow)
            .outerjoin(ReviewCardRow, card_of_fact)
            .where(
                LibraryFactRow.owner_id == owner_id,
                LibraryFactRow.trashed_at.is_(None),
                LibraryFactRow.item_id.in_(item_ids),
                LibraryFactRow.state != FactState.REJECTED.value,
            )
        )
        for fact, card in rows.tuples():
            item_id = cast(UUID, fact.item_id)
            if fact.state == FactState.PROPOSED.value:
                proposed[item_id] += 1
                continue
            accepted[item_id] += 1
            # The outer join gives no card for a fact without one, which the types do not say.
            found = cast("ReviewCardRow | None", card)
            if found is not None:
                cards[item_id].append(card_from_row(found).schedulable())
        return {
            item_id: ItemExtras(
                facts=accepted[item_id],
                facts_proposed=proposed[item_id],
                memorised=is_memorised(cards[item_id]),
            )
            for item_id in {*accepted, *proposed}
        }
