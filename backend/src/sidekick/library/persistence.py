"""The owner's reading library: settings, saved sources and search, read and written owner-filtered.

Every statement names the owner, and a row of another owner answers as not found, so no id reveals
whether a row exists. A source in the trash is invisible here; the trash itself is the lifecycle's.
Titles, addresses and texts are the owner's reading and third-party text; nothing here logs them.
Pages and facts have their own stores (`pages_store`, `facts_store`), which `LibraryStore` joins.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    ColumnElement,
    Select,
    String,
    and_,
    case,
    exists,
    func,
    literal,
    literal_column,
    or_,
    select,
    tuple_,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, defer

from sidekick.library.domain.naming import title_key
from sidekick.library.domain.reading import Reading, ReadingState
from sidekick.library.domain.records import (
    CapturedVia,
    ItemExtras,
    ItemHead,
    ItemHit,
    ItemListView,
    ItemPosition,
    ItemView,
    LibraryItem,
    LibrarySettings,
    PageHit,
    Processing,
    SearchHits,
    TopicRef,
)
from sidekick.library.facts_store import FactStore
from sidekick.library.pages_store import PageStore, constraint_of
from sidekick.priorities.domain import Tier, effective_status
from sidekick.priorities.persistence import SqlPriorityStore
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.persistence.models import (
    LibraryItemPageRow,
    LibraryItemRow,
    LibraryPageRow,
    LibrarySettingsRow,
)

MAX_SNIPPET_CHARS = 200

_URL_UNIQUE = "uq_library_items_url_key"
_SIMPLE = literal_column("'simple'::regconfig", String())
_HEADLINE = literal_column(
    '\'MaxFragments=1, MaxWords=30, MinWords=10, StartSel="", StopSel=""\'', String()
)


def _reading(row: LibraryItemRow) -> Reading:
    return Reading(
        state=ReadingState(row.reading_state),
        skimmed_at=row.skimmed_at,
        read_at=row.read_at,
        read_next_at=row.read_next_at,
    )


def item_from_row(row: LibraryItemRow) -> LibraryItem:
    return LibraryItem(
        id=row.id,
        owner_id=row.owner_id,
        title=row.title,
        url=row.url,
        url_key=row.url_key,
        source_domain=row.source_domain,
        capture_text=row.capture_text,
        import_sha=row.import_sha,
        body_markdown=row.body_markdown,
        body_truncated=row.body_truncated,
        summary=row.summary,
        processing=Processing(row.processing),
        captured_via=CapturedVia(row.captured_via),
        reading=_reading(row),
        reading_minutes=row.reading_minutes,
        vault_slug=row.vault_slug,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
        trashed_at=row.trashed_at,
    )


def head_from_row(row: LibraryItemRow) -> ItemHead:
    """What a list shows of the row. Reads neither of its texts."""

    return ItemHead(
        id=row.id,
        title=row.title,
        url=row.url,
        source_domain=row.source_domain,
        summary=row.summary,
        processing=Processing(row.processing),
        captured_via=CapturedVia(row.captured_via),
        reading=_reading(row),
        reading_minutes=row.reading_minutes,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _apply_item(row: LibraryItemRow, item: LibraryItem) -> None:
    row.title = item.title
    row.url = item.url
    row.url_key = item.url_key
    row.source_domain = item.source_domain
    row.capture_text = item.capture_text
    row.import_sha = item.import_sha
    row.body_markdown = item.body_markdown
    row.body_truncated = item.body_truncated
    row.summary = item.summary
    row.processing = item.processing.value
    row.captured_via = item.captured_via.value
    row.reading_state = item.reading.state.value
    row.skimmed_at = item.reading.skimmed_at
    row.read_at = item.reading.read_at
    row.read_next = item.reading.read_next
    row.read_next_at = item.reading.read_next_at
    row.reading_minutes = item.reading_minutes
    row.vault_slug = item.vault_slug
    row.version = item.version
    row.updated_at = item.updated_at


def _settings_from_row(row: LibrarySettingsRow) -> LibrarySettings:
    return LibrarySettings(
        owner_id=row.owner_id,
        enabled=row.enabled,
        vault_mirror=row.vault_mirror,
        guide_note=row.guide_note,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _live_items(owner_id: UUID) -> Select[LibraryItemRow]:
    return (
        select(LibraryItemRow)
        .where(LibraryItemRow.owner_id == owner_id, LibraryItemRow.trashed_at.is_(None))
        .options(
            defer(LibraryItemRow.capture_text, raiseload=True),
            defer(LibraryItemRow.body_markdown, raiseload=True),
            defer(LibraryItemRow.search_vector, raiseload=True),
        )
    )


def _has_topic(owner_id: UUID, keys: Collection[str]) -> ColumnElement[bool]:
    """A source with a live page whose title key is one of `keys`."""

    return exists().where(
        LibraryItemPageRow.item_id == LibraryItemRow.id,
        LibraryItemPageRow.owner_id == owner_id,
        LibraryPageRow.id == LibraryItemPageRow.page_id,
        LibraryPageRow.trashed_at.is_(None),
        LibraryPageRow.title_key.in_(keys),
    )


def _in_view(
    statement: Select[LibraryItemRow], owner_id: UUID, view: ItemListView, topic_id: UUID | None
) -> Select[LibraryItemRow]:
    """`statement` narrowed to the sources of a view, and to one topic when it is named."""

    if view is ItemListView.UNPROCESSED:
        statement = statement.where(LibraryItemRow.processing == Processing.UNPROCESSED.value)
    elif view is not ItemListView.ALL:
        statement = statement.where(LibraryItemRow.reading_state != ReadingState.READ.value)
    if topic_id is None:
        return statement
    return statement.where(
        exists().where(
            LibraryItemPageRow.item_id == LibraryItemRow.id,
            LibraryItemPageRow.owner_id == owner_id,
            LibraryItemPageRow.page_id == topic_id,
        )
    )


class SqlLibraryStore(PageStore, FactStore):
    # --- settings -------------------------------------------------------------------------

    @staticmethod
    def get_settings(session: Session, owner_id: UUID) -> LibrarySettings | None:
        """The owner's settings, or None when they never changed any (the defaults apply)."""

        row = session.get(LibrarySettingsRow, owner_id)
        return None if row is None else _settings_from_row(row)

    @staticmethod
    def save_settings(
        session: Session, settings: LibrarySettings, expected_version: int | None = None
    ) -> None:
        """Insert the settings, or update them when the stored version is `expected_version`."""

        row = session.scalar(
            select(LibrarySettingsRow)
            .where(LibrarySettingsRow.owner_id == settings.owner_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            row = LibrarySettingsRow(owner_id=settings.owner_id, created_at=settings.created_at)
            session.add(row)
        elif expected_version is not None and row.version != expected_version:
            raise ConflictError(
                "stale library settings version",
                reason="stale_version",
                current_version=row.version,
            )
        row.enabled = settings.enabled
        row.vault_mirror = settings.vault_mirror
        row.guide_note = settings.guide_note
        row.version = settings.version
        row.updated_at = settings.updated_at
        session.flush()

    # --- sources --------------------------------------------------------------------------

    @staticmethod
    def insert_item(session: Session, item: LibraryItem) -> bool:
        """Write a new source; False when a live source already has its address."""

        row = LibraryItemRow(id=item.id, owner_id=item.owner_id, created_at=item.created_at)
        _apply_item(row, item)
        try:
            with session.begin_nested():
                session.add(row)
                session.flush()
        except IntegrityError as error:
            if constraint_of(error) == _URL_UNIQUE:
                return False
            raise
        return True

    @staticmethod
    def save_item(session: Session, item: LibraryItem) -> None:
        """Write a source the caller read with a lock in this transaction."""

        _apply_item(_item_row(session, item.owner_id, item.id, lock=True), item)
        session.flush()

    @staticmethod
    def get_item(
        session: Session, owner_id: UUID, item_id: UUID, *, lock: bool = False
    ) -> LibraryItem:
        return item_from_row(_item_row(session, owner_id, item_id, lock=lock))

    @staticmethod
    def item_by_url_key(
        session: Session, owner_id: UUID, url_key: str, *, lock: bool = False
    ) -> LibraryItem | None:
        """The live source with this address."""

        statement = select(LibraryItemRow).where(
            LibraryItemRow.owner_id == owner_id,
            LibraryItemRow.url_key == url_key,
            LibraryItemRow.trashed_at.is_(None),
        )
        if lock:
            statement = statement.with_for_update().execution_options(populate_existing=True)
        row = session.scalar(statement)
        return None if row is None else item_from_row(row)

    @staticmethod
    def has_import(session: Session, owner_id: UUID, import_sha: str) -> bool:
        """Whether a source, in the trash or not, came from the file with this hash."""

        found = select(LibraryItemRow.id).where(
            LibraryItemRow.owner_id == owner_id, LibraryItemRow.import_sha == import_sha
        )
        return session.scalar(found.limit(1)) is not None

    @staticmethod
    def count_captures_since(session: Session, owner_id: UUID, since: datetime) -> int:
        """How many sources were saved since `since`, in the trash or not."""

        counted = select(func.count()).select_from(LibraryItemRow)
        return (
            session.scalar(
                counted.where(
                    LibraryItemRow.owner_id == owner_id, LibraryItemRow.created_at >= since
                )
            )
            or 0
        )

    @staticmethod
    def top_topic_keys(session: Session, owner_id: UUID) -> set[str]:
        """The title keys the owner's top priorities name: their titles, and the names of the
        records they are confirmed to be about."""

        top = SqlPriorityStore.read_board(session, owner_id).tier(Tier.TOP)
        info = SqlPriorityStore.link_info(
            session, owner_id, [link.ref for row in top for link in row.links]
        )
        names = [row.title for row in top]
        for row in top:
            for link in row.links:
                known = info.get(link.ref)
                if (
                    known is not None
                    and known.label is not None
                    and effective_status(link, live=not known.inactive) == "verified"
                ):
                    names.append(known.label)
        return {title_key(name) for name in names}

    @staticmethod
    def list_items(
        session: Session,
        owner_id: UUID,
        view: ItemListView,
        *,
        topic_id: UUID | None,
        limit: int,
        after: ItemPosition | None,
    ) -> list[tuple[ItemPosition, ItemView]]:
        """Live sources of a view in its order, after `after`, each with its position.

        `read_next` holds everything not yet read: what the owner marked as next first, in the
        order they marked it, then sources on a topic the top priorities name, then the oldest.
        """

        statement = _in_view(_live_items(owner_id), owner_id, view, topic_id)
        bucket: ColumnElement[int] = literal(0)
        moment: ColumnElement[Any] = LibraryItemRow.created_at.expression
        if view is ItemListView.READ_NEXT:
            keys = SqlLibraryStore.top_topic_keys(session, owner_id)
            bucket = case(
                (LibraryItemRow.read_next, 0),
                *([(_has_topic(owner_id, keys), 1)] if keys else []),
                else_=2,
            )
            moment = func.coalesce(LibraryItemRow.read_next_at, LibraryItemRow.created_at)
        order = tuple_(bucket, moment, LibraryItemRow.id)
        ascending = view is ItemListView.READ_NEXT
        if after is not None:
            edge = tuple_(literal(after.bucket), literal(after.moment), literal(after.id))
            statement = statement.where(order > edge if ascending else order < edge)
        sorting = [bucket, moment, LibraryItemRow.id.expression]
        rows = session.execute(
            statement.add_columns(bucket.label("bucket"), moment.label("moment"))
            .order_by(*(key if ascending else key.desc() for key in sorting))
            .limit(limit)
        ).all()
        extras = SqlLibraryStore.extras_of(session, owner_id, [row[0].id for row in rows])
        return [
            (
                ItemPosition(row.bucket, row.moment, row[0].id),
                ItemView(head_from_row(row[0]), extras[row[0].id]),
            )
            for row in rows
        ]

    @staticmethod
    def count_items(
        session: Session, owner_id: UUID, view: ItemListView, *, topic_id: UUID | None
    ) -> int:
        """How many live sources a view holds in all."""

        counted = _in_view(_live_items(owner_id), owner_id, view, topic_id).with_only_columns(
            func.count()
        )
        return session.scalar(counted) or 0

    @staticmethod
    def page_items(
        session: Session, owner_id: UUID, page_id: UUID, *, limit: int
    ) -> list[ItemView]:
        """The sources linked to a page, newest first."""

        listed = SqlLibraryStore.list_items(
            session, owner_id, ItemListView.ALL, topic_id=page_id, limit=limit, after=None
        )
        return [view for _, view in listed]

    @staticmethod
    def views_of(session: Session, owner_id: UUID, item_ids: Sequence[UUID]) -> list[ItemView]:
        """The live sources among `item_ids`, in that order."""

        if not item_ids:
            return []
        rows = session.scalars(_live_items(owner_id).where(LibraryItemRow.id.in_(item_ids)))
        heads = {row.id: head_from_row(row) for row in rows}
        extras = SqlLibraryStore.extras_of(session, owner_id, list(heads))
        return [ItemView(heads[key], extras[key]) for key in item_ids if key in heads]

    @staticmethod
    def view_of(session: Session, owner_id: UUID, item_id: UUID) -> ItemView:
        found = SqlLibraryStore.views_of(session, owner_id, [item_id])
        if not found:
            raise NotFoundError("library item not found")
        return found[0]

    @staticmethod
    def extras_of(
        session: Session, owner_id: UUID, item_ids: Collection[UUID]
    ) -> dict[UUID, ItemExtras]:
        """Topics, facts and whether it is memorised, for each of `item_ids`."""

        memory = SqlLibraryStore.memory_of(session, owner_id, item_ids)
        topics = SqlLibraryStore.topics_of(session, owner_id, item_ids)
        return {
            item_id: replace(memory.get(item_id, ItemExtras()), topics=topics.get(item_id, ()))
            for item_id in item_ids
        }

    # --- search ---------------------------------------------------------------------------

    @staticmethod
    def search(session: Session, owner_id: UUID, terms: Sequence[str], *, limit: int) -> SearchHits:
        """Sources and pages that match every term by prefix, or whose title is close, best first.

        `limit` holds for the two together. `terms` are letters and digits only
        (`sidekick.search.domain.parse_query`), so no text of the caller becomes query syntax.
        """

        if not terms or not all(term.isalnum() for term in terms):
            raise ValueError("search terms must contain only letters and digits")
        item_text = func.concat_ws(" ", LibraryItemRow.summary, LibraryItemRow.body_markdown)
        items = _matches(session, LibraryItemRow, item_text, owner_id, terms, limit)
        pages = _matches(
            session, LibraryPageRow, LibraryPageRow.body_markdown, owner_id, terms, limit
        )
        ranked = sorted([*items, *pages], key=lambda hit: (-hit.score, str(hit.id)))
        del ranked[limit:]
        views = {
            view.head.id: view
            for view in SqlLibraryStore.views_of(
                session, owner_id, [hit.id for hit in ranked if hit in items]
            )
        }
        return SearchHits(
            items=tuple(ItemHit(views[hit.id], hit.snippet) for hit in ranked if hit.id in views),
            pages=tuple(
                PageHit(TopicRef(hit.id, hit.title), hit.snippet) for hit in ranked if hit in pages
            ),
        )


@dataclass(frozen=True, slots=True)
class _Match:
    id: UUID
    title: str
    snippet: str
    score: float


def _matches(
    session: Session,
    row_type: type[LibraryItemRow] | type[LibraryPageRow],
    text: Any,
    owner_id: UUID,
    terms: Sequence[str],
    limit: int,
) -> list[_Match]:
    """The best live rows of one table, by full-text prefix or by a close title."""

    tsquery = func.to_tsquery(_SIMPLE, " & ".join(f"{term}:*" for term in terms))
    plain = " ".join(terms)
    vector, title = row_type.search_vector, row_type.title
    score = func.ts_rank(vector, tsquery) + func.similarity(title, plain)
    rows = session.execute(
        select(
            row_type.id,
            title,
            func.ts_headline(_SIMPLE, text, tsquery, _HEADLINE).label("snippet"),
            score.label("score"),
        )
        .where(
            row_type.owner_id == owner_id,
            row_type.trashed_at.is_(None),
            or_(vector.op("@@")(tsquery), title.op("%")(plain)),
        )
        .order_by(score.desc(), row_type.id)
        .limit(limit)
    )
    return [
        _Match(
            row.id,
            row.title,
            " ".join(str(row.snippet or "").split())[:MAX_SNIPPET_CHARS],
            float(row.score),
        )
        for row in rows
    ]


def _item_row(session: Session, owner_id: UUID, item_id: UUID, *, lock: bool) -> LibraryItemRow:
    statement = select(LibraryItemRow).where(
        and_(
            LibraryItemRow.id == item_id,
            LibraryItemRow.owner_id == owner_id,
            LibraryItemRow.trashed_at.is_(None),
        )
    )
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    row = session.scalar(statement)
    if row is None:
        raise NotFoundError("library item not found")
    return row
