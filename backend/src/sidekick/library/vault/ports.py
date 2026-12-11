"""What the vault pass needs from storage, and nothing more."""

from collections.abc import Mapping, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from sidekick.library.vault.records import (
    CaptureOutcome,
    InboxClip,
    ManifestEntry,
    VaultLibrary,
    VaultRecordKind,
)


@dataclass(frozen=True, slots=True)
class ChangeMark:
    """Where an owner's library is right now. Two equal marks mean that nothing has changed.

    `changed_at` is the latest change of a setting, an item or a page, or None when there is none.
    `records` counts the live records and their links, so that an erased record and a new link,
    which leave no time behind, show too.
    """

    changed_at: datetime | None
    records: int


class VaultStore(Protocol):
    """Every method but the first is bound to one owner and never answers with another's data."""

    def mirrored_owners(self) -> Sequence[UUID]:
        """The active owners who turned on both the library and the mirror."""
        ...

    def exclusive(self, owner_id: UUID) -> AbstractContextManager[bool]:
        """An advisory lock for the whole pass. Yields False when another worker holds it."""
        ...

    def change_mark(self, owner_id: UUID) -> ChangeMark: ...

    def read_library(self, owner_id: UUID) -> VaultLibrary:
        """The live (not trashed) records, in a stable order: newest source first."""
        ...

    def read_bodies(
        self, owner_id: UUID, kind: VaultRecordKind, record_ids: Sequence[UUID]
    ) -> Mapping[UUID, str]: ...

    def read_manifest(self, owner_id: UUID) -> Mapping[str, ManifestEntry]: ...

    def replace_manifest(self, owner_id: UUID, entries: Sequence[ManifestEntry]) -> None: ...

    def capture(self, owner_id: UUID, clip: InboxClip, correlation_id: str) -> CaptureOutcome:
        """Save a clip as an unprocessed source, `captured_via` the vault.

        Durable when it returns, and idempotent on `clip.content_sha`: the same clip is saved once.
        A clip whose address is already in the library is `ALREADY_SAVED`. Raises
        `LibraryRefusedError` for a clip the library does not accept.
        """
        ...
