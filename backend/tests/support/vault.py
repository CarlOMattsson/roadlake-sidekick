"""An in-memory library for the vault pass, and shorthand for its records."""

from collections.abc import Generator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from sidekick.library.vault.ports import ChangeMark
from sidekick.library.vault.records import (
    CaptureOutcome,
    InboxClip,
    ManifestEntry,
    VaultItem,
    VaultLibrary,
    VaultPage,
    VaultRecordKind,
)

OWNER = UUID("01900000-0000-7000-8000-0000000000aa")
SAVED = date(2026, 12, 1)


def record_id(number: int) -> UUID:
    return UUID(f"01900000-0000-7000-8000-{number:012x}")


def item(number: int = 1, **fields: Any) -> VaultItem:
    base = VaultItem(record_id(number), f"source-{number}", f"Source {number}", SAVED)
    return replace(base, **fields)


def page(number: int = 101, **fields: Any) -> VaultPage:
    base = VaultPage(record_id(number), f"page-{number}", f"Page {number}", SAVED)
    return replace(base, **fields)


class FakeVaultStore:
    """Holds what the real store would. `change` moves the change mark, as a write would."""

    def __init__(self, library: VaultLibrary | None = None) -> None:
        self.library = library or VaultLibrary()
        self.bodies: dict[UUID, str] = {}
        self.manifest: dict[str, ManifestEntry] = {}
        self.owners: list[UUID] = [OWNER]
        self.locked = False
        self.clips: dict[str, InboxClip] = {}
        self.capture_limit = 200
        self.changed_at = datetime.now(UTC) - timedelta(hours=1)
        self.library_reads = 0

    def change(self, library: VaultLibrary) -> None:
        self.library = library
        self.changed_at += timedelta(seconds=1)

    def mirrored_owners(self) -> Sequence[UUID]:
        return self.owners

    @contextmanager
    def exclusive(self, owner_id: UUID) -> Generator[bool]:
        assert owner_id == OWNER
        yield not self.locked

    def change_mark(self, owner_id: UUID) -> ChangeMark:
        return ChangeMark(self.changed_at, len(self.library.items) + len(self.library.pages))

    def read_library(self, owner_id: UUID) -> VaultLibrary:
        self.library_reads += 1
        return self.library

    def read_bodies(
        self, owner_id: UUID, kind: VaultRecordKind, record_ids: Sequence[UUID]
    ) -> Mapping[UUID, str]:
        return {found: self.bodies[found] for found in record_ids if found in self.bodies}

    def read_manifest(self, owner_id: UUID) -> Mapping[str, ManifestEntry]:
        return dict(self.manifest)

    def replace_manifest(self, owner_id: UUID, entries: Sequence[ManifestEntry]) -> None:
        self.manifest = {entry.path: entry for entry in entries}
        assert len(self.manifest) == len(entries), "a path was entered twice"

    def capture(self, owner_id: UUID, clip: InboxClip, correlation_id: str) -> CaptureOutcome:
        if clip.content_sha in self.clips:
            return CaptureOutcome.ALREADY_SAVED
        if len(self.clips) >= self.capture_limit:
            return CaptureOutcome.LIMIT_REACHED
        self.clips[clip.content_sha] = clip
        return CaptureOutcome.CREATED
