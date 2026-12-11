"""The library use cases: settings, sources, wiki pages and facts to remember."""

from dataclasses import dataclass

from sidekick.library.application.common import LibrarySettingsService
from sidekick.library.application.facts import (
    FactDecision,
    FactProposal,
    FactSource,
    FactView,
    LibraryFactService,
)
from sidekick.library.application.items import (
    ItemDetail,
    ItemList,
    LibraryItemService,
    SavedItem,
    SourceInput,
    TextPage,
)
from sidekick.library.application.pages import LibraryPageService, PageDetail
from sidekick.library.application.vault_export import LibraryVaultExport
from sidekick.library.vault.ports import VaultStore


@dataclass(frozen=True, slots=True)
class LibraryServices:
    """The services of the reading library over one store."""

    settings: LibrarySettingsService
    items: LibraryItemService
    pages: LibraryPageService
    facts: LibraryFactService
    vault_export: LibraryVaultExport
    vault: VaultStore
    """What the worker mirrors to a folder."""


__all__ = [
    "FactDecision",
    "FactProposal",
    "FactSource",
    "FactView",
    "ItemDetail",
    "ItemList",
    "LibraryFactService",
    "LibraryItemService",
    "LibraryPageService",
    "LibraryServices",
    "LibrarySettingsService",
    "LibraryVaultExport",
    "PageDetail",
    "SavedItem",
    "SourceInput",
    "TextPage",
]
