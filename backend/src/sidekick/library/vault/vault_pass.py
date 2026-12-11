"""The pass that the automation worker runs: import the inbox, then mirror the library.

The folder belongs to one person, so the pass serves one owner. When two owners have turned the
mirror on it does nothing: one would read the other's library, and a clip would have no owner.

The logs carry counts and closed codes. Never a title, an address, a text, a file name or a path.
"""

import logging
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Final
from uuid import UUID, uuid4

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.vault.folder import VaultFolder, open_vault
from sidekick.library.vault.inbox import InboxImporter, InboxResult
from sidekick.library.vault.mirror import MirrorResult, mirror
from sidekick.library.vault.ports import ChangeMark, VaultStore
from sidekick.library.vault.records import (
    CaptureOutcome,
    InboxClip,
    VaultFileState,
    VaultRecordKind,
    VaultRefusal,
    VaultRefusedError,
)
from sidekick.library.vault.render import VaultRenderer
from sidekick.shared.types import utc_now

LOGGER = logging.getLogger("sidekick.library.vault")

QUIET_PERIOD: Final = timedelta(seconds=60)
"""How long the library must have been still before it is written out."""
FULL_CHECK_SECONDS: Final = 900
"""How often the files are compared although the library is unchanged, to see the owner's edits."""


@dataclass(slots=True)
class _Progress:
    """What the last passes left for the next one. Lost at a restart, which only costs a check."""

    owner_id: UUID
    inbox: InboxImporter
    mirrored: ChangeMark | None = None
    next_check: float = 0.0


def _no_beat() -> None:
    return None


class VaultPass:
    def __init__(
        self,
        vault: Path,
        store: VaultStore,
        *,
        clock: Callable[[], datetime] = utc_now,
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        self._vault = vault
        self._store = store
        self._clock = clock
        self._monotonic = monotonic
        self._progress: _Progress | None = None
        self._last_refusal: VaultRefusal | None = None
        self._last_inbox: tuple[dict[str, int], bool] = ({}, False)

    def check(self) -> None:
        """Say at start whether the configured directory can be used. Writes nothing."""

        try:
            open_vault(self._vault).close()
        except VaultRefusedError as refused:
            self._log_refusal(refused.refusal)
        except OSError:
            self._log_refusal(VaultRefusal.IO_ERROR)

    def run(self, beat: Callable[[], None] = _no_beat) -> VaultRefusal | None:
        """One pass; the reason when the folder could not be used.

        `beat` is called between batches, so a large library does not make the worker look stuck.
        """

        refusal: VaultRefusal | None = None
        try:
            self._run(beat)
        except VaultRefusedError as refused:
            refusal = refused.refusal
        except OSError:
            # A full disk, a lost mount, a permission: the message would name a path.
            refusal = VaultRefusal.IO_ERROR
        except LibraryRefusedError:
            refusal = VaultRefusal.BAD_RECORD
        if refusal is not None:
            self._log_refusal(refusal)
        self._last_refusal = refusal
        return refusal

    def _run(self, beat: Callable[[], None]) -> None:
        owners = self._store.mirrored_owners()
        if not owners:
            return
        if len(owners) > 1:
            raise VaultRefusedError(VaultRefusal.SEVERAL_OWNERS)
        owner_id = owners[0]
        with self._store.exclusive(owner_id) as alone:
            if not alone:
                return
            if self._progress is None or self._progress.owner_id != owner_id:
                self._progress = _Progress(owner_id, InboxImporter())
            with VaultFolder.open(self._vault) as folder:
                self._import_inbox(folder, self._progress, beat)
                self._mirror(folder, self._progress, beat)

    def _import_inbox(
        self, folder: VaultFolder, progress: _Progress, beat: Callable[[], None]
    ) -> None:
        correlation_id = str(uuid4())

        def capture(clip: InboxClip) -> CaptureOutcome:
            beat()
            return self._store.capture(progress.owner_id, clip, correlation_id)

        result = progress.inbox.run(
            folder.inbox, folder.imported, capture, self._clock().timestamp()
        )
        self._log_inbox(result, correlation_id)

    def _mirror(self, folder: VaultFolder, progress: _Progress, beat: Callable[[], None]) -> None:
        now = self._clock()
        mark = self._store.change_mark(progress.owner_id)
        if mark == progress.mirrored and self._monotonic() < progress.next_check:
            return
        if mark.changed_at is not None and now - mark.changed_at < QUIET_PERIOD:
            return

        def read_bodies(kind: VaultRecordKind, record_ids: Sequence[UUID]) -> Mapping[UUID, str]:
            beat()
            return self._store.read_bodies(progress.owner_id, kind, record_ids)

        # The mark was read first, so a change made from here on is seen by the next pass.
        manifest = self._store.read_manifest(progress.owner_id)
        renderer = VaultRenderer(self._store.read_library(progress.owner_id), manifest)
        result = mirror(folder, renderer.files(read_bodies), manifest, now)
        self._store.replace_manifest(progress.owner_id, result.entries)
        progress.mirrored = None if result.deferred else mark
        progress.next_check = self._monotonic() + FULL_CHECK_SECONDS
        self._log_mirror(result)

    # --- logs ------------------------------------------------------------------------------------

    def _log_refusal(self, refusal: VaultRefusal) -> None:
        """Once per reason, not every half minute. The code is in the message for the operator."""

        if refusal is not self._last_refusal:
            LOGGER.error(
                "library vault not used: %s", refusal.value, extra={"category": refusal.value}
            )
        self._last_refusal = refusal

    def _log_inbox(self, result: InboxResult, correlation_id: str) -> None:
        """When something was saved, or when what stays in the inbox is not what it was."""

        refused = {refusal.value: count for refusal, count in sorted(result.refused.items())}
        staying = (refused, result.limit_reached)
        saved = result.created + result.already_saved
        if not saved and staying == self._last_inbox:
            return
        self._last_inbox = staying
        LOGGER.info(
            "library inbox read: saved=%d refused=%s",
            saved,
            ",".join(f"{category}:{count}" for category, count in refused.items()) or "0",
            extra={
                "correlation_id": correlation_id,
                "inbox_created": result.created,
                "inbox_already_saved": result.already_saved,
                "inbox_waiting": result.waiting,
                "inbox_limit_reached": result.limit_reached,
                "inbox_refused": refused,
            },
        )

    def _log_mirror(self, result: MirrorResult) -> None:
        if not (result.written or result.removed or result.deferred or result.too_large):
            return
        LOGGER.info(
            "library vault mirrored",
            extra={
                "vault_written": result.written,
                "vault_removed": result.removed,
                "vault_deferred": result.deferred,
                "vault_too_large": result.too_large,
                "vault_edited_outside": result.count(VaultFileState.EDITED_OUTSIDE),
                "vault_orphans": result.count(VaultFileState.ORPHAN),
            },
        )
