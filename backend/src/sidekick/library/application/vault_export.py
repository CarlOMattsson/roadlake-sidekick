"""The owner's library as the files of the vault, for a download from the app."""

from __future__ import annotations

from functools import partial
from typing import Final

from sidekick.library.application.common import READ_SCOPE, LibraryUseCases
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.vault.ports import VaultStore
from sidekick.library.vault.render import VaultRenderer, vault_zip
from sidekick.shared.types import Actor

MAX_EXPORT_BYTES: Final = 10 * 1024 * 1024
"""The largest zip one reply carries. A bigger library is mirrored to a folder instead."""


class LibraryVaultExport:
    """Renders the same files as the folder mirror, which is why it needs no folder."""

    def __init__(self, library: LibraryUseCases, vault: VaultStore) -> None:
        self.library = library
        self.vault = vault

    def export(self, actor: Actor) -> bytes:
        """The live sources and pages as a zip. Refused while the library is off."""

        actor.require(READ_SCOPE)
        owner_id = actor.user_id
        self.library.read(actor, lambda _session: None)  # refuses while the library is off
        renderer = VaultRenderer(
            self.vault.read_library(owner_id), self.vault.read_manifest(owner_id)
        )
        files = renderer.files(partial(self.vault.read_bodies, owner_id))
        archive = vault_zip(files)
        if len(archive) > MAX_EXPORT_BYTES:
            raise LibraryRefusedError("export_too_large")
        return archive
