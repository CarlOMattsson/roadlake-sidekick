"""What a restore does with the reading library: sources, wiki pages, facts and their links.

A restore writes rows directly, so the library's rules that live in the tables' CHECKs and unique
indexes are checked on the document, and a file that was edited into one the database would refuse
in the middle of the write is refused with the plan instead: the reading state against its times,
the processing state against the two texts, a fact's state against `decided_at`, an address that is
http(s) with its key, a slug that is a slug, and the one untrashed source per address and page per
title key. A fact's `proposal_id` has no foreign key; it only groups the facts one proposal
wrote, so it is rewritten to one new id per group. A card that names a fact, a fact that names a
source, and a link or revision that names a source or page blocks the plan when the row is not in
the export, as the foreign key would. Refusals name a row position, never content.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sidekick.library.domain.naming import is_slug
from sidekick.owner_export.catalogue import ExportRefused

ITEM_SOURCE = "library_items"
PAGE_SOURCE = "library_pages"
REVISION_SOURCE = "library_page_revisions"
FACT_SOURCE = "library_facts"
PROPOSAL_NAME = "library_proposals"
CAPTURED_VIA = frozenset({"claude", "app", "companion", "vault"})
FACT_STATES = frozenset({"proposed", "accepted", "rejected"})
_URL_FIELDS = ("url", "url_key", "source_domain")


def is_proposal_field(source_name: str, field: str) -> bool:
    """True for the one id of the library that groups rows and has no foreign key."""

    return source_name == FACT_SOURCE and field == "proposal_id"


def _is_http_url(value: Any) -> bool:
    return isinstance(value, str) and value.startswith(("http://", "https://"))


def _refuse(source: str, position: int, what: str) -> ExportRefused:
    return ExportRefused(f"export has {what}: {source}[{position}]")


def _require_reading(position: int, row: Mapping[str, Any]) -> None:
    state, skimmed, read = row.get("reading_state"), row.get("skimmed_at"), row.get("read_at")
    consistent = (
        (state == "added" and skimmed is None and read is None)
        or (state == "skimmed" and skimmed is not None and read is None)
        or (state == "read" and read is not None)
    )
    if not consistent:
        raise _refuse(ITEM_SOURCE, position, "a source whose reading state and times disagree")
    if row.get("read_next") is not (row.get("read_next_at") is not None):
        raise _refuse(ITEM_SOURCE, position, "a source whose read-next mark and time disagree")


def _require_processing(position: int, row: Mapping[str, Any]) -> None:
    processing = row.get("processing")
    unprocessed = processing == "unprocessed" and row.get("body_markdown") is None
    processed = processing == "processed" and row.get("capture_text") is None
    if not (unprocessed or processed):
        raise _refuse(ITEM_SOURCE, position, "a source whose processing and texts disagree")


def _require_address(position: int, row: Mapping[str, Any]) -> None:
    present = [row.get(field) is not None for field in _URL_FIELDS]
    if any(present) and not all(present):
        raise _refuse(ITEM_SOURCE, position, "a source with a partial address")
    if all(present) and not _is_http_url(row["url"]):
        raise _refuse(ITEM_SOURCE, position, "a source whose address is not http(s)")


def _require_slug(source: str, position: int, row: Mapping[str, Any]) -> None:
    slug = row.get("vault_slug")
    if not isinstance(slug, str) or not is_slug(slug):
        raise _refuse(source, position, "an invalid vault slug")


def _require_unique(
    source: str,
    position: int,
    seen: set[Any],
    key: Any,
) -> None:
    if key in seen:
        raise _refuse(source, position, "a duplicate of a unique key")
    seen.add(key)


def require_consistent_items(items: list[Mapping[str, Any]]) -> None:
    """Refuse a source the table's CHECKs or unique indexes would refuse."""

    urls: set[Any] = set()
    imports: set[Any] = set()
    for position, row in enumerate(items):
        _require_reading(position, row)
        _require_processing(position, row)
        _require_address(position, row)
        _require_slug(ITEM_SOURCE, position, row)
        if row.get("captured_via") not in CAPTURED_VIA:
            raise _refuse(ITEM_SOURCE, position, "an invalid capture channel")
        if row.get("url_key") is not None and row.get("trashed_at") is None:
            _require_unique(ITEM_SOURCE, position, urls, row["url_key"])
        if row.get("import_sha") is not None:
            _require_unique(ITEM_SOURCE, position, imports, row["import_sha"])


def require_consistent_pages(
    pages: list[Mapping[str, Any]], revisions: list[Mapping[str, Any]]
) -> None:
    """Refuse a page or revision the table's CHECKs or unique indexes would refuse."""

    titles: set[Any] = set()
    for position, row in enumerate(pages):
        _require_slug(PAGE_SOURCE, position, row)
        if row.get("trashed_at") is None:
            _require_unique(PAGE_SOURCE, position, titles, row.get("title_key"))
    numbered: set[Any] = set()
    for position, row in enumerate(revisions):
        _require_unique(
            REVISION_SOURCE, position, numbered, (row.get("page_id"), row.get("revision"))
        )


def require_consistent_library(
    items: list[Mapping[str, Any]],
    pages: list[Mapping[str, Any]],
    revisions: list[Mapping[str, Any]],
    facts: list[Mapping[str, Any]],
) -> None:
    """Refuse a library document the database would refuse in the middle of the restore."""

    require_consistent_items(items)
    require_consistent_pages(pages, revisions)
    require_consistent_facts(facts)


def require_consistent_facts(facts: list[Mapping[str, Any]]) -> None:
    """Refuse a fact whose state disagrees with `decided_at` or whose address is not http(s)."""

    for position, row in enumerate(facts):
        state, decided = row.get("state"), row.get("decided_at")
        if state not in FACT_STATES or (state == "proposed") is not (decided is None):
            raise _refuse(FACT_SOURCE, position, "a fact whose state and decision time disagree")
        url, key = row.get("source_url"), row.get("source_key")
        if (url is None) is not (key is None) or (url is not None and not _is_http_url(url)):
            raise _refuse(FACT_SOURCE, position, "a fact with an invalid source address")
