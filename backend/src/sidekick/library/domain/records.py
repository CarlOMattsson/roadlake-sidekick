"""The records of the library as the rest of the code sees them, free of any storage.

Texts that came from a web page (`body_markdown` of a source, `capture_text`, `summary`) are
third-party text: whoever hands them to a model labels them untrusted.
"""

from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sidekick.library.domain.reading import Reading

MAX_TITLE_CHARS = 200
MAX_SUMMARY_CHARS = 1200
MAX_PAGE_CHARS = 40_000
MAX_GUIDE_NOTE_CHARS = 4000
MAX_TOPICS_PER_ITEM = 10
READING_MINUTES_RANGE = (1, 600)


class Processing(StrEnum):
    UNPROCESSED = "unprocessed"
    PROCESSED = "processed"


class CapturedVia(StrEnum):
    CLAUDE = "claude"
    APP = "app"
    COMPANION = "companion"
    VAULT = "vault"


class Author(StrEnum):
    CLAUDE = "claude"
    YOU = "you"


class FactState(StrEnum):
    PROPOSED = "proposed"
    ACCEPTED = "accepted"
    REJECTED = "rejected"


class VaultRecordKind(StrEnum):
    ITEM = "item"
    PAGE = "page"
    INDEX = "index"
    GUIDE = "guide"


class VaultFileState(StrEnum):
    OK = "ok"
    EDITED_OUTSIDE = "edited_outside"
    ORPHAN = "orphan"


@dataclass(frozen=True, slots=True)
class LibrarySettings:
    """The owner's choices. The library and the vault mirror are off until turned on."""

    owner_id: UUID
    enabled: bool
    vault_mirror: bool
    guide_note: str | None
    version: int
    created_at: datetime
    updated_at: datetime


def default_settings(owner_id: UUID, now: datetime) -> LibrarySettings:
    """What an owner who never touched the settings has; nothing is stored until a change."""

    return LibrarySettings(
        owner_id=owner_id,
        enabled=False,
        vault_mirror=False,
        guide_note=None,
        version=1,
        created_at=now,
        updated_at=now,
    )


@dataclass(frozen=True, slots=True)
class LibraryItem:
    """One saved source. `capture_text` is there only while it waits to be processed."""

    id: UUID
    owner_id: UUID
    title: str
    url: str | None
    url_key: str | None
    source_domain: str | None
    capture_text: str | None
    import_sha: str | None
    body_markdown: str | None
    body_truncated: bool
    summary: str | None
    processing: Processing
    captured_via: CapturedVia
    reading: Reading
    reading_minutes: int | None
    vault_slug: str
    version: int
    created_at: datetime
    updated_at: datetime
    trashed_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class ItemHead:
    """A source without its texts: what a list shows."""

    id: UUID
    title: str
    url: str | None
    source_domain: str | None
    summary: str | None
    processing: Processing
    captured_via: CapturedVia
    reading: Reading
    reading_minutes: int | None
    version: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class TopicRef:
    """A wiki page named by a source as its topic."""

    id: UUID
    title: str


@dataclass(frozen=True, slots=True)
class ItemExtras:
    """What belongs to a source but is read from other tables."""

    topics: tuple[TopicRef, ...] = ()
    facts: int = 0
    facts_proposed: int = 0
    memorised: bool = False


@dataclass(frozen=True, slots=True)
class ItemView:
    """A source in a list, with its topics and what is remembered of it."""

    head: ItemHead
    extras: ItemExtras


@dataclass(frozen=True, slots=True)
class TopicView:
    """One wiki page as a topic: how many sources it has and whether anything is written on it."""

    id: UUID
    title: str
    title_key: str
    items: int
    has_text: bool
    version: int
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ItemHit:
    """A source that matched a search. `snippet` is a piece of third-party text."""

    view: ItemView
    snippet: str


@dataclass(frozen=True, slots=True)
class PageHit:
    """A wiki page that matched a search."""

    page: TopicRef
    snippet: str


@dataclass(frozen=True, slots=True)
class SearchHits:
    items: tuple[ItemHit, ...]
    pages: tuple[PageHit, ...]


@dataclass(frozen=True, slots=True)
class LibraryPage:
    """One wiki page. An empty body is a topic nobody has written about yet."""

    id: UUID
    owner_id: UUID
    title: str
    title_key: str
    body_markdown: str
    written_by: Author
    revision: int
    vault_slug: str
    version: int
    created_at: datetime
    updated_at: datetime
    trashed_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class LibraryFact:
    """One question and answer pair. Its text never changes after it was written."""

    id: UUID
    owner_id: UUID
    item_id: UUID | None
    proposal_id: UUID
    position: int
    prompt: str
    answer: str
    source_key: str | None
    source_url: str | None
    source_title: str | None
    state: FactState
    written_by: Author
    version: int
    created_at: datetime
    decided_at: datetime | None = None
    trashed_at: datetime | None = None


class ItemListView(StrEnum):
    """Which sources a list shows. `read_next` is the order to read in; the others are newest
    first."""

    READ_NEXT = "read_next"
    UNREAD = "unread"
    ALL = "all"
    UNPROCESSED = "unprocessed"


@dataclass(frozen=True, slots=True)
class ItemPosition:
    """The sort key of one listed source: the keyset a page continues after."""

    bucket: int
    moment: datetime
    id: UUID

    def to_token(self) -> str:
        return f"{self.bucket}|{self.moment.isoformat()}|{self.id}"

    @classmethod
    def from_token(cls, token: str) -> "ItemPosition":
        """Parse a token written by `to_token`; anything else is a ValueError."""

        bucket, moment, item_id = token.split("|")
        return cls(int(bucket), datetime.fromisoformat(moment), UUID(item_id))
