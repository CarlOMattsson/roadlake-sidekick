"""What a restore does with communication matters and their drafts.

A matter links to a contact, a project and a task, and points at the external reference of its
source and at the review that last checked it, all optional. The database clears such a link when
the record it names is erased, so a link whose record is not in the export is cleared on restore
too (the matter stays) instead of blocking the whole restore. A draft must name a matter
that is in the export. The table allows one open draft per matter; a document with two would be
refused by the database in the middle of the restore, so it is refused with the plan instead. The
refusal names the row position, never content.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from uuid import UUID

from sidekick.owner_export.catalogue import ExportRefused

ITEM_SOURCE = "communication_items"
# The links of a matter that are cleared when their record is not in the export, with the
# collection each one points into.
CLEARABLE_LINKS: dict[str, str] = {
    "contact_id": "contacts",
    "project_id": "projects",
    "task_id": "tasks",
    "source_reference_id": "external_references",
    "review_id": "communication_reviews",
}


def is_clearable_link(source_name: str, field: str) -> bool:
    """True for a field of a matter that is set to NULL when the record it names is not restored."""

    return source_name == ITEM_SOURCE and field in CLEARABLE_LINKS


def _uuid_or_none(value: Any) -> UUID | None:
    if not isinstance(value, str):
        return None
    try:
        return UUID(value)
    except ValueError:
        return None


def cleared_link_count(
    items: list[Mapping[str, Any]], identity_map: Mapping[tuple[str, UUID], UUID]
) -> int:
    """How many links of the matters name a record that is not in the export."""

    cleared = 0
    for row in items:
        for field, target in CLEARABLE_LINKS.items():
            old_value = _uuid_or_none(row.get(field))
            if old_value is not None and (target, old_value) not in identity_map:
                cleared += 1
    return cleared


def require_one_open_draft_per_matter(drafts: list[Mapping[str, Any]]) -> None:
    """Refuse a document with two open drafts (no `closed_at`) for the same matter."""

    open_for: set[str] = set()
    for position, row in enumerate(drafts):
        if row.get("closed_at") is not None:
            continue
        item_id = row.get("item_id")
        if not isinstance(item_id, str):
            continue
        if item_id in open_for:
            raise ExportRefused(
                "export has a matter with more than one open draft: "
                f"communication_drafts[{position}]"
            )
        open_for.add(item_id)


def cleared_link_warning(count: int) -> tuple[str, ...]:
    """The plan warning for cleared links; it holds a count, never content."""

    if not count:
        return ()
    return (
        f"{count} link(s) from a communication matter to a record that is not in the export "
        "are cleared.",
    )
