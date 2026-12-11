"""What the vault renderer, the mirror and the inbox import exchange. Plain values, no I/O."""

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from enum import StrEnum
from typing import Final
from uuid import UUID

from sidekick.library.domain.naming import vault_filename
from sidekick.library.domain.reading import ReadingState
from sidekick.library.domain.records import VaultFileState, VaultRecordKind
from sidekick.shared.errors.core import SidekickError
from sidekick.shared.locale import DEFAULT_LOCALE, AppLocale

MAX_FILE_BYTES: Final = 512 * 1024
"""The largest file the mirror writes, and the most it reads of one to compare it."""

ROOT_DIRECTORY: Final = "Sidekick"
SOURCES_DIRECTORY: Final = "Sources"
WIKI_DIRECTORY: Final = "Wiki"
INBOX_DIRECTORY: Final = "Inbox"
IMPORTED_DIRECTORY: Final = "Imported"
INDEX_FILE: Final = "Index.md"
GUIDE_FILE: Final = "Guide.md"


@dataclass(frozen=True, slots=True)
class VaultItem:
    """One saved source, without its body (bodies are read in batches)."""

    id: UUID
    slug: str
    title: str
    saved: date
    reading_state: ReadingState = ReadingState.ADDED
    read_next: bool = False
    source_url: str | None = None
    summary: str | None = None
    topic_ids: tuple[UUID, ...] = ()
    """The wiki pages this source belongs to."""
    processed: bool = True
    body_truncated: bool = False

    @property
    def file_name(self) -> str:
        return vault_filename(self.slug, self.id)


@dataclass(frozen=True, slots=True)
class VaultPage:
    """One wiki page, without its body."""

    id: UUID
    slug: str
    title: str
    saved: date

    @property
    def file_name(self) -> str:
        return vault_filename(self.slug, self.id)


@dataclass(frozen=True, slots=True)
class VaultSettings:
    locale: AppLocale = DEFAULT_LOCALE
    guide_note: str | None = None
    """The owner's own rules for how pages are written."""


@dataclass(frozen=True, slots=True)
class VaultLibrary:
    """Everything the projection shows, without the bodies: live records only, nothing trashed."""

    settings: VaultSettings = VaultSettings()
    items: tuple[VaultItem, ...] = ()
    pages: tuple[VaultPage, ...] = ()


ReadBodies = Callable[[VaultRecordKind, Sequence[UUID]], Mapping[UUID, str]]
"""The Markdown bodies of some records of one kind. A record without a body is left out."""


@dataclass(frozen=True, slots=True)
class VaultFile:
    """A rendered file. `path` is relative to the `Sidekick` folder and uses `/`."""

    path: str
    kind: VaultRecordKind
    record_id: UUID | None
    content: bytes
    sha: str
    """The value of `sidekick_sha` in the file."""


@dataclass(frozen=True, slots=True)
class ManifestEntry:
    """What the mirror knows of one file. Derived: it can be rebuilt from the files."""

    path: str
    kind: VaultRecordKind
    record_id: UUID | None
    sha: str
    """For an `ok` file its `sidekick_sha`, otherwise the hash Sidekick would have written."""
    written_at: datetime
    state: VaultFileState


@dataclass(frozen=True, slots=True)
class InboxClip:
    """One accepted inbox file. Nothing in it is trusted; `text` is never rendered."""

    content_sha: str
    """SHA-256 of the file's bytes: the same clip has the same value, so it is saved once."""
    title: str
    url: str | None
    text: str | None


class CaptureOutcome(StrEnum):
    CREATED = "created"
    ALREADY_SAVED = "already_saved"
    LIMIT_REACHED = "limit_reached"
    """The owner's daily number of captures is used up; the file stays in the inbox."""


class InboxRefusal(StrEnum):
    """Why a file stays in the inbox. Closed, so it is safe to log and to show."""

    NOT_REGULAR = "not_regular"
    HARD_LINK = "hard_link"
    TOO_LARGE = "too_large"
    NOT_UTF8 = "not_utf8"
    EMPTY = "empty"
    TEXT_TOO_LONG = "text_too_long"
    UNREADABLE = "unreadable"
    REJECTED = "rejected"
    """The library's own rules refused the capture."""
    TOO_MANY_FILES = "too_many_files"
    """The inbox holds more names than a pass lists. Counted once, for the names not looked at."""


class VaultRefusal(StrEnum):
    """Why a whole pass stopped. Closed, and never a path."""

    RUNS_AS_ROOT = "runs_as_root"
    NOT_ABSOLUTE = "not_absolute"
    ROOT_DIRECTORY = "root_directory"
    HOME_DIRECTORY = "home_directory"
    SYMLINK = "symlink"
    NOT_A_DIRECTORY = "not_a_directory"
    MISSING = "missing"
    NOT_OWNED = "not_owned"
    WORLD_WRITABLE = "world_writable"
    IO_ERROR = "io_error"
    SEVERAL_OWNERS = "several_owners"
    BAD_RECORD = "bad_record"
    """A record whose slug cannot be a file name, which only a hand-edited database holds."""


class VaultRefusedError(SidekickError):
    """The folder cannot be used as it is. The message is the closed code, never a path."""

    def __init__(self, refusal: VaultRefusal) -> None:
        super().__init__(refusal.value)
        self.refusal = refusal
