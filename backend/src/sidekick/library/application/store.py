"""What the library use cases need of their store. `SqlLibraryStore` is the one that does it."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Sequence
from datetime import datetime
from typing import Protocol
from uuid import UUID

from sidekick.library.domain.records import (
    Author,
    FactState,
    ItemListView,
    ItemPosition,
    ItemView,
    LibraryFact,
    LibraryItem,
    LibraryPage,
    LibrarySettings,
    SearchHits,
    TopicRef,
    TopicView,
)
from sidekick.shared.types import AuditingStore, IdempotentStore, TransactionalStore, TxSession


class LibraryStore(TransactionalStore, IdempotentStore, AuditingStore, Protocol):
    """Every read and write names the owner and runs in the caller's transaction."""

    def get_settings(self, session: TxSession, owner_id: UUID) -> LibrarySettings | None:
        """The owner's settings, or None when they never changed any (the defaults apply)."""
        ...

    def save_settings(
        self, session: TxSession, settings: LibrarySettings, expected_version: int | None = None
    ) -> None:
        """Insert the settings, or update them when the stored version is `expected_version`."""
        ...

    def insert_item(self, session: TxSession, item: LibraryItem) -> bool:
        """Write a new source; False when a live source already has its address."""
        ...

    def save_item(self, session: TxSession, item: LibraryItem) -> None:
        """Write a source the caller read with a lock in this transaction."""
        ...

    def get_item(
        self, session: TxSession, owner_id: UUID, item_id: UUID, *, lock: bool = False
    ) -> LibraryItem: ...

    def item_by_url_key(
        self, session: TxSession, owner_id: UUID, url_key: str, *, lock: bool = False
    ) -> LibraryItem | None:
        """The live source with this address."""
        ...

    def has_import(self, session: TxSession, owner_id: UUID, import_sha: str) -> bool:
        """Whether a source, in the trash or not, came from the file with this hash."""
        ...

    def count_captures_since(self, session: TxSession, owner_id: UUID, since: datetime) -> int:
        """How many sources were saved since `since`, in the trash or not."""
        ...

    def list_items(
        self,
        session: TxSession,
        owner_id: UUID,
        view: ItemListView,
        *,
        topic_id: UUID | None,
        limit: int,
        after: ItemPosition | None,
    ) -> list[tuple[ItemPosition, ItemView]]:
        """Live sources of a view in its order, after `after`, each with its position.

        `read_next` holds everything not yet read: what the owner marked as next first, in the
        order they marked it, then sources on a topic the top priorities name, then the oldest."""
        ...

    def count_items(
        self, session: TxSession, owner_id: UUID, view: ItemListView, *, topic_id: UUID | None
    ) -> int:
        """How many live sources a view holds in all."""
        ...

    def page_items(
        self, session: TxSession, owner_id: UUID, page_id: UUID, *, limit: int
    ) -> list[ItemView]:
        """The sources linked to a page, newest first."""
        ...

    def view_of(self, session: TxSession, owner_id: UUID, item_id: UUID) -> ItemView: ...

    def search(
        self, session: TxSession, owner_id: UUID, terms: Sequence[str], *, limit: int
    ) -> SearchHits:
        """Sources and pages that match every term by prefix, or whose title is close, best first.

        `limit` holds for the two together. `terms` are letters and digits only
        (`sidekick.search.domain.parse_query`), so no text of the caller becomes query syntax."""
        ...

    def get_page(
        self, session: TxSession, owner_id: UUID, page_id: UUID, *, lock: bool = False
    ) -> LibraryPage: ...

    def pages_by_title_key(
        self, session: TxSession, owner_id: UUID, keys: Iterable[str]
    ) -> dict[str, TopicRef]:
        """The live page each key names; a key without a page has no entry."""
        ...

    def insert_page(self, session: TxSession, page: LibraryPage) -> None:
        """Write a new page with its first revision; a title another live page has is refused."""
        ...

    def save_page(self, session: TxSession, page: LibraryPage) -> None:
        """Write the next revision of a page the caller has locked."""
        ...

    def list_revisions(
        self, session: TxSession, owner_id: UUID, page_id: UUID
    ) -> list[tuple[int, Author, datetime]]:
        """The kept revisions of a page, newest first: number, author and time."""
        ...

    def revision_text(
        self, session: TxSession, owner_id: UUID, page_id: UUID, revision: int
    ) -> tuple[str, str]:
        """The title and the text of one kept revision."""
        ...

    def linking_pages(
        self, session: TxSession, owner_id: UUID, page: LibraryPage
    ) -> list[LibraryPage]:
        """Live pages whose text has a `[[` followed by the title, in any spacing and case.

        The caller checks the link: this only narrows the pages it has to read."""
        ...

    def ensure_topics(
        self,
        session: TxSession,
        owner_id: UUID,
        titles: Sequence[str],
        written_by: Author,
        now: datetime,
    ) -> list[UUID]:
        """The page of each title, made with an empty text when there is none."""
        ...

    def set_item_topics(
        self, session: TxSession, owner_id: UUID, item_id: UUID, page_ids: Collection[UUID]
    ) -> None:
        """Make `page_ids` the pages of the source, no more and no less."""
        ...

    def add_page_items(
        self, session: TxSession, owner_id: UUID, page_id: UUID, item_ids: Collection[UUID]
    ) -> None:
        """Link live sources of the owner to the page; a source that is not theirs is refused."""
        ...

    def list_topics(
        self, session: TxSession, owner_id: UUID, *, limit: int, after: str | None
    ) -> list[TopicView]:
        """The owner's live pages by title, after the title key `after`."""
        ...

    def insert_facts(self, session: TxSession, facts: Sequence[LibraryFact]) -> None: ...

    def get_fact(
        self, session: TxSession, owner_id: UUID, fact_id: UUID, *, lock: bool = False
    ) -> LibraryFact:
        """One fact, in the trash or not."""
        ...

    def get_facts(
        self, session: TxSession, owner_id: UUID, fact_ids: Sequence[UUID]
    ) -> list[LibraryFact]:
        """The facts in the order asked for; one that is gone is left out."""
        ...

    def list_facts(
        self,
        session: TxSession,
        owner_id: UUID,
        *,
        state: FactState | None,
        item_id: UUID | None,
        proposal_id: UUID | None,
        limit: int,
        after: tuple[datetime, int, UUID] | None,
    ) -> list[LibraryFact]:
        """Live facts, newest proposal first and each proposal in its own order."""
        ...

    def cards_of(
        self, session: TxSession, owner_id: UUID, fact_ids: Collection[UUID]
    ) -> dict[UUID, tuple[UUID, bool]]:
        """The card of each fact that has one, and whether the owner suspended it."""
        ...

    def count_proposed_since(self, session: TxSession, owner_id: UUID, since: datetime) -> int:
        """How many facts were proposed since `since`, whatever became of them."""
        ...

    def live_prompts(
        self, session: TxSession, owner_id: UUID, *, item_id: UUID | None, source_key: str | None
    ) -> set[str]:
        """The prompts of the owner's facts not in the trash that share a source."""
        ...

    def count_cards_in_play(self, session: TxSession, owner_id: UUID) -> int:
        """How many of the owner's cards are neither suspended nor retired."""
        ...

    def count_accepted(self, session: TxSession, owner_id: UUID, source: LibraryFact) -> int:
        """How many live accepted facts share the source of `source`; 0 when it names none."""
        ...

    def accept_fact(self, session: TxSession, owner_id: UUID, fact_id: UUID, now: datetime) -> None:
        """Accept a proposed fact and make its card, in this transaction. The only way to a card."""
        ...

    def reject_fact(
        self, session: TxSession, owner_id: UUID, fact_id: UUID, now: datetime
    ) -> None: ...

    def set_fact_trashed(
        self, session: TxSession, owner_id: UUID, fact_id: UUID, trashed: bool, now: datetime
    ) -> None:
        """Put a fact in the trash and retire its card, or bring both back.

        The card stays retired while the source of the fact is in the trash."""
        ...

    def adopt_facts(self, session: TxSession, owner_id: UUID, item_id: UUID) -> None:
        """Give the source the facts that were proposed from its address before it was saved."""
        ...

    def prune_undecided(self, session: TxSession, owner_id: UUID, before: datetime) -> int:
        """Erase proposals nobody accepted that are older than `before`; they were drafts."""
        ...
