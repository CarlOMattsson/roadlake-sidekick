"""Wiki pages, their revisions and the links between sources and pages, read and written
owner-filtered.

A page in the trash is invisible here; the trash itself is the lifecycle's. Titles and texts are
the owner's wiki, written from third-party sources; nothing here logs them.
"""

import re
from collections.abc import Collection, Iterable, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from sidekick.library.domain.naming import slugify, title_key
from sidekick.library.domain.records import Author, LibraryPage, TopicRef, TopicView
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.persistence.models import (
    LibraryItemPageRow,
    LibraryItemRow,
    LibraryPageRevisionRow,
    LibraryPageRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import new_uuid7

MAX_REVISIONS_KEPT = 20
"""How many versions of one page are kept; the oldest leave when a newer one is written."""

MAX_BACKLINK_SCAN = 200

_PAGE_TITLE_UNIQUE = "uq_library_pages_title_key"


def page_from_row(row: LibraryPageRow) -> LibraryPage:
    return LibraryPage(
        id=row.id,
        owner_id=row.owner_id,
        title=row.title,
        title_key=row.title_key,
        body_markdown=row.body_markdown,
        written_by=Author(row.written_by),
        revision=row.revision,
        vault_slug=row.vault_slug,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
        trashed_at=row.trashed_at,
    )


def new_page(
    owner_id: UUID, title: str, body_markdown: str, written_by: Author, now: datetime
) -> LibraryPage:
    """A page nobody has saved yet. An empty body makes it a topic."""

    return LibraryPage(
        id=new_uuid7(),
        owner_id=owner_id,
        title=title,
        title_key=title_key(title),
        body_markdown=body_markdown,
        written_by=written_by,
        revision=1,
        vault_slug=slugify(title),
        version=1,
        created_at=now,
        updated_at=now,
    )


def constraint_of(error: IntegrityError) -> str | None:
    """The name of the rule the database refused a write for."""

    return getattr(getattr(error.orig, "diag", None), "constraint_name", None)


def _apply(row: LibraryPageRow, page: LibraryPage) -> None:
    row.title = page.title
    row.title_key = page.title_key
    row.body_markdown = page.body_markdown
    row.written_by = page.written_by.value
    row.revision = page.revision
    row.vault_slug = page.vault_slug
    row.version = page.version
    row.updated_at = page.updated_at


def _page_row(session: Session, owner_id: UUID, page_id: UUID, *, lock: bool) -> LibraryPageRow:
    statement = select(LibraryPageRow).where(
        LibraryPageRow.id == page_id,
        LibraryPageRow.owner_id == owner_id,
        LibraryPageRow.trashed_at.is_(None),
    )
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    row = session.scalar(statement)
    if row is None:
        raise NotFoundError("library page not found")
    return row


class PageStore(StoreBase):
    @staticmethod
    def get_page(
        session: Session, owner_id: UUID, page_id: UUID, *, lock: bool = False
    ) -> LibraryPage:
        return page_from_row(_page_row(session, owner_id, page_id, lock=lock))

    @staticmethod
    def pages_by_title_key(
        session: Session, owner_id: UUID, keys: Iterable[str]
    ) -> dict[str, TopicRef]:
        """The live page each key names; a key without a page has no entry."""

        wanted = set(keys)
        if not wanted:
            return {}
        rows = session.execute(
            select(LibraryPageRow.title_key, LibraryPageRow.id, LibraryPageRow.title).where(
                LibraryPageRow.owner_id == owner_id,
                LibraryPageRow.trashed_at.is_(None),
                LibraryPageRow.title_key.in_(wanted),
            )
        )
        return {row.title_key: TopicRef(row.id, row.title) for row in rows}

    @staticmethod
    def insert_page(session: Session, page: LibraryPage) -> None:
        """Write a new page with its first revision; a title another live page has is refused."""

        row = LibraryPageRow(id=page.id, owner_id=page.owner_id, created_at=page.created_at)
        _apply(row, page)
        _flush_page(session, row)
        _add_revision(session, page)

    @staticmethod
    def save_page(session: Session, page: LibraryPage) -> None:
        """Write the next revision of a page the caller has locked."""

        row = _page_row(session, page.owner_id, page.id, lock=True)
        _apply_and_flush(session, row, page)
        _add_revision(session, page)
        session.execute(
            delete(LibraryPageRevisionRow)
            .where(
                LibraryPageRevisionRow.owner_id == page.owner_id,
                LibraryPageRevisionRow.page_id == page.id,
                LibraryPageRevisionRow.revision <= page.revision - MAX_REVISIONS_KEPT,
            )
            .execution_options(synchronize_session=False)
        )

    @staticmethod
    def list_revisions(
        session: Session, owner_id: UUID, page_id: UUID
    ) -> list[tuple[int, Author, datetime]]:
        """The kept revisions of a page, newest first: number, author and time."""

        rows = session.execute(
            select(
                LibraryPageRevisionRow.revision,
                LibraryPageRevisionRow.written_by,
                LibraryPageRevisionRow.created_at,
            )
            .where(
                LibraryPageRevisionRow.owner_id == owner_id,
                LibraryPageRevisionRow.page_id == page_id,
            )
            .order_by(LibraryPageRevisionRow.revision.desc())
            .limit(MAX_REVISIONS_KEPT)
        )
        return [(row.revision, Author(row.written_by), row.created_at) for row in rows]

    @staticmethod
    def revision_text(
        session: Session, owner_id: UUID, page_id: UUID, revision: int
    ) -> tuple[str, str]:
        """The title and the text of one kept revision."""

        row = session.execute(
            select(LibraryPageRevisionRow.title, LibraryPageRevisionRow.body_markdown).where(
                LibraryPageRevisionRow.owner_id == owner_id,
                LibraryPageRevisionRow.page_id == page_id,
                LibraryPageRevisionRow.revision == revision,
            )
        ).one_or_none()
        if row is None:
            raise NotFoundError("library page revision not found")
        return row.title, row.body_markdown

    @staticmethod
    def linking_pages(session: Session, owner_id: UUID, page: LibraryPage) -> list[LibraryPage]:
        """Live pages whose text has a `[[` followed by the title, in any spacing and case.

        The caller checks the link: this only narrows the pages it has to read.
        """

        words = (re.escape(word) for word in page.title.lower().split())
        opening = r"\[\[\s*" + r"\s+".join(words)
        rows = session.scalars(
            select(LibraryPageRow)
            .where(
                LibraryPageRow.owner_id == owner_id,
                LibraryPageRow.trashed_at.is_(None),
                LibraryPageRow.id != page.id,
                func.lower(LibraryPageRow.body_markdown).op("~")(opening),
            )
            .order_by(LibraryPageRow.title_key)
            .limit(MAX_BACKLINK_SCAN)
        )
        return [page_from_row(row) for row in rows]

    @staticmethod
    def ensure_topics(
        session: Session, owner_id: UUID, titles: Sequence[str], written_by: Author, now: datetime
    ) -> list[UUID]:
        """The page of each title, made with an empty text when there is none.

        A title another save made a moment ago is that save's page: it is read again after the
        clash instead of failing this save.
        """

        known = PageStore.pages_by_title_key(session, owner_id, map(title_key, titles))
        ids: list[UUID] = []
        for title in titles:
            found = known.get(title_key(title))
            if found is None:
                page = new_page(owner_id, title, "", written_by, now)
                try:
                    PageStore.insert_page(session, page)
                except ConflictError as clash:
                    # The failed insert ran in a savepoint, so the transaction is still usable.
                    found = PageStore.pages_by_title_key(session, owner_id, [page.title_key]).get(
                        page.title_key
                    )
                    if found is None:
                        raise clash from None
                else:
                    found = TopicRef(page.id, page.title)
                known[page.title_key] = found
            if found.id not in ids:
                ids.append(found.id)
        return ids

    @staticmethod
    def set_item_topics(
        session: Session, owner_id: UUID, item_id: UUID, page_ids: Collection[UUID]
    ) -> None:
        """Make `page_ids` the pages of the source, no more and no less."""

        current = set(
            session.scalars(
                select(LibraryItemPageRow.page_id).where(
                    LibraryItemPageRow.owner_id == owner_id, LibraryItemPageRow.item_id == item_id
                )
            )
        )
        dropped = current - set(page_ids)
        if dropped:
            session.execute(
                delete(LibraryItemPageRow)
                .where(
                    LibraryItemPageRow.owner_id == owner_id,
                    LibraryItemPageRow.item_id == item_id,
                    LibraryItemPageRow.page_id.in_(dropped),
                )
                .execution_options(synchronize_session=False)
            )
        for page_id in set(page_ids) - current:
            session.add(LibraryItemPageRow(item_id=item_id, page_id=page_id, owner_id=owner_id))
        session.flush()

    @staticmethod
    def add_page_items(
        session: Session, owner_id: UUID, page_id: UUID, item_ids: Collection[UUID]
    ) -> None:
        """Link live sources of the owner to the page; a source that is not theirs is refused."""

        wanted = set(item_ids)
        if not wanted:
            return
        found = set(
            session.scalars(
                select(LibraryItemRow.id).where(
                    LibraryItemRow.owner_id == owner_id,
                    LibraryItemRow.trashed_at.is_(None),
                    LibraryItemRow.id.in_(wanted),
                )
            )
        )
        if found != wanted:
            raise NotFoundError("library item not found")
        linked = set(
            session.scalars(
                select(LibraryItemPageRow.item_id).where(
                    LibraryItemPageRow.owner_id == owner_id, LibraryItemPageRow.page_id == page_id
                )
            )
        )
        for item_id in wanted - linked:
            session.add(LibraryItemPageRow(item_id=item_id, page_id=page_id, owner_id=owner_id))
        session.flush()

    @staticmethod
    def topics_of(
        session: Session, owner_id: UUID, item_ids: Collection[UUID]
    ) -> dict[UUID, tuple[TopicRef, ...]]:
        """The live pages of each source, by title."""

        if not item_ids:
            return {}
        rows = session.execute(
            select(LibraryItemPageRow.item_id, LibraryPageRow.id, LibraryPageRow.title)
            .join(LibraryPageRow, LibraryPageRow.id == LibraryItemPageRow.page_id)
            .where(
                LibraryItemPageRow.owner_id == owner_id,
                LibraryItemPageRow.item_id.in_(item_ids),
                LibraryPageRow.trashed_at.is_(None),
            )
            .order_by(LibraryPageRow.title_key)
        )
        topics: dict[UUID, tuple[TopicRef, ...]] = {}
        for row in rows:
            topics[row.item_id] = (*topics.get(row.item_id, ()), TopicRef(row.id, row.title))
        return topics

    @staticmethod
    def list_topics(
        session: Session, owner_id: UUID, *, limit: int, after: str | None
    ) -> list[TopicView]:
        """The owner's live pages by title, after the title key `after`."""

        items = (
            select(func.count())
            .select_from(LibraryItemPageRow)
            .join(LibraryItemRow, LibraryItemRow.id == LibraryItemPageRow.item_id)
            .where(
                LibraryItemPageRow.page_id == LibraryPageRow.id,
                LibraryItemPageRow.owner_id == owner_id,
                LibraryItemRow.trashed_at.is_(None),
            )
            .correlate(LibraryPageRow)
            .scalar_subquery()
        )
        statement = select(
            LibraryPageRow.id,
            LibraryPageRow.title,
            LibraryPageRow.title_key,
            items.label("items"),
            (LibraryPageRow.body_markdown != "").label("has_text"),
            LibraryPageRow.version,
            LibraryPageRow.updated_at,
        ).where(LibraryPageRow.owner_id == owner_id, LibraryPageRow.trashed_at.is_(None))
        if after is not None:
            statement = statement.where(LibraryPageRow.title_key > after)
        rows = session.execute(statement.order_by(LibraryPageRow.title_key).limit(limit))
        return [
            TopicView(
                id=row.id,
                title=row.title,
                title_key=row.title_key,
                items=row.items,
                has_text=row.has_text,
                version=row.version,
                updated_at=row.updated_at,
            )
            for row in rows
        ]


def _flush_page(session: Session, row: LibraryPageRow) -> None:
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError as error:
        raise _page_refusal(error) from None


def _apply_and_flush(session: Session, row: LibraryPageRow, page: LibraryPage) -> None:
    try:
        with session.begin_nested():
            _apply(row, page)
            session.flush()
    except IntegrityError as error:
        raise _page_refusal(error) from None


def _page_refusal(error: IntegrityError) -> Exception:
    if constraint_of(error) == _PAGE_TITLE_UNIQUE:
        return ConflictError("library page title taken", reason="library_page_exists")
    return error


def _add_revision(session: Session, page: LibraryPage) -> None:
    session.add(
        LibraryPageRevisionRow(
            id=new_uuid7(),
            owner_id=page.owner_id,
            page_id=page.id,
            revision=page.revision,
            title=page.title,
            body_markdown=page.body_markdown,
            written_by=page.written_by.value,
            created_at=page.updated_at,
        )
    )
    session.flush()
