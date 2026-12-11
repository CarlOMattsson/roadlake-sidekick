"""Bringing the folder in line with the library without ever touching the owner's own work.

A file is Sidekick's to replace or remove only when its `sidekick_sha` still matches the rest of it.
The proof is in the file, not in the manifest, so a lost manifest, a restored database or a folder
that came from another machine changes nothing: files that match are taken over as they are.
"""

import hashlib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Final
from uuid import UUID

from sidekick.library.domain.naming import is_vault_filename
from sidekick.library.vault.folder import Directory, FoundFile, NotReadableError, VaultFolder
from sidekick.library.vault.front_matter import intact_sha, read_scalars, split
from sidekick.library.vault.records import (
    GUIDE_FILE,
    INDEX_FILE,
    MAX_FILE_BYTES,
    SOURCES_DIRECTORY,
    WIKI_DIRECTORY,
    ManifestEntry,
    VaultFile,
    VaultFileState,
    VaultRecordKind,
)

MAX_CHANGES_PER_PASS: Final = 500


@dataclass(slots=True)
class MirrorResult:
    entries: list[ManifestEntry] = field(default_factory=list[ManifestEntry])
    written: int = 0
    removed: int = 0
    deferred: int = 0
    """Changes left for the next pass: over the limit, or the file changed while it was judged."""
    too_large: int = 0

    def count(self, state: VaultFileState) -> int:
        return sum(entry.state is state for entry in self.entries)


class _Mirror:
    def __init__(
        self,
        folder: VaultFolder,
        manifest: Mapping[str, ManifestEntry],
        now: datetime,
        max_changes: int,
    ) -> None:
        self._directories = {
            "": folder.root,
            SOURCES_DIRECTORY: folder.sources,
            WIKI_DIRECTORY: folder.wiki,
        }
        self._manifest = manifest
        self._now = now
        self._left = max_changes
        self._live: set[str] = set()
        self.result = MirrorResult()

    def project(self, file: VaultFile) -> None:
        """Write `file` unless it is there already or the owner has changed what is there."""

        directory, name = self._place(file.path)
        self._live.add(file.path)
        try:
            found = directory.read(name, MAX_FILE_BYTES)
        except NotReadableError:
            # Not a regular file, or too large to be one that Sidekick wrote.
            self._record(file, VaultFileState.EDITED_OUTSIDE, self._now)
            return
        if found is not None:
            modified = datetime.fromtimestamp(found.modified_at, UTC)
            if found.content == file.content:
                self._record(file, VaultFileState.OK, modified)
                return
            if intact_sha(found.content) is None:
                self._record(file, VaultFileState.EDITED_OUTSIDE, modified)
                return
        if len(file.content) > MAX_FILE_BYTES:
            self.result.too_large += 1
            self._keep(file.path)
        elif self._may_change() and directory.write(
            name, file.content, found.signature if found is not None else None
        ):
            self.result.written += 1
            self._enter(
                file.path, file.kind, file.record_id, file.sha, self._now, VaultFileState.OK
            )
        else:
            self.result.deferred += 1
            self._keep(file.path)

    def _place(self, path: str) -> tuple[Directory, str]:
        """Where a rendered file goes. The last check of a path before anything is written to it."""

        if path in (INDEX_FILE, GUIDE_FILE):
            return self._directories[""], path
        parent, _, name = path.rpartition("/")
        if parent not in (SOURCES_DIRECTORY, WIKI_DIRECTORY) or not is_vault_filename(name):
            raise ValueError("a vault path is outside the layout")
        return self._directories[parent], name

    def remove_stale(self) -> None:
        """Remove the files of records that are gone, and mark the ones the owner has changed."""

        for parent, kind in (
            (SOURCES_DIRECTORY, VaultRecordKind.ITEM),
            (WIKI_DIRECTORY, VaultRecordKind.PAGE),
        ):
            directory = self._directories[parent]
            for name, _ in directory.entries():
                path = f"{parent}/{name}"
                if path not in self._live and is_vault_filename(name):
                    self._judge_stale(directory, name, path, kind)

    def _judge_stale(
        self, directory: Directory, name: str, path: str, kind: VaultRecordKind
    ) -> None:
        try:
            found = directory.read(name, MAX_FILE_BYTES)
        except NotReadableError:
            self._keep(path, VaultFileState.ORPHAN)
            return
        if found is None:
            return
        record_id = _record_of(found, name, kind)
        if record_id is not None and intact_sha(found.content) is not None:
            if self._may_change() and directory.remove(name, found.signature):
                self.result.removed += 1
            else:
                self.result.deferred += 1
                self._keep(path)
        elif path in self._manifest:
            self._keep(path, VaultFileState.ORPHAN)
        elif record_id is not None:
            modified = datetime.fromtimestamp(found.modified_at, UTC)
            digest = hashlib.sha256(found.content).hexdigest()
            self._enter(path, kind, record_id, digest, modified, VaultFileState.ORPHAN)

    def _may_change(self) -> bool:
        if self._left <= 0:
            return False
        self._left -= 1
        return True

    def _record(self, file: VaultFile, state: VaultFileState, seen: datetime) -> None:
        known = self._manifest.get(file.path)
        written_at = known.written_at if known is not None else seen
        self._enter(file.path, file.kind, file.record_id, file.sha, written_at, state)

    def _keep(self, path: str, state: VaultFileState | None = None) -> None:
        """Carry over what the manifest said; a file it never named is left out."""

        known = self._manifest.get(path)
        if known is not None:
            self._enter(
                path,
                known.kind,
                known.record_id,
                known.sha,
                known.written_at,
                state or known.state,
            )

    def _enter(
        self,
        path: str,
        kind: VaultRecordKind,
        record_id: UUID | None,
        sha: str,
        written_at: datetime,
        state: VaultFileState,
    ) -> None:
        self.result.entries.append(ManifestEntry(path, kind, record_id, sha, written_at, state))


def mirror(
    folder: VaultFolder,
    files: Iterable[VaultFile],
    manifest: Mapping[str, ManifestEntry],
    now: datetime,
    max_changes: int = MAX_CHANGES_PER_PASS,
) -> MirrorResult:
    """One pass over the folder. The result's entries are the whole new manifest.

    `files` must be everything the library renders to: a file that is missing from it counts as
    the file of a record that is gone.
    """

    work = _Mirror(folder, manifest, now, max_changes)
    for directory in (folder.root, folder.sources, folder.wiki):
        directory.remove_stale_temporaries(now.timestamp())
    for file in files:
        work.project(file)
    work.remove_stale()
    if work.result.written or work.result.removed:
        for directory in (folder.sources, folder.wiki, folder.root):
            directory.sync()
    return work.result


def _record_of(found: FoundFile, name: str, kind: VaultRecordKind) -> UUID | None:
    """The record a file says it was written from, when that agrees with its name and place."""

    lines, _ = split(found.content.decode("utf-8", errors="replace"))
    values = read_scalars(lines, ("sidekick_id", "sidekick_kind"))
    try:
        record_id = UUID(values.get("sidekick_id", ""))
    except ValueError:
        return None
    if values.get("sidekick_kind") != kind.value or name[-11:-3] != record_id.hex[-8:]:
        return None
    return record_id
