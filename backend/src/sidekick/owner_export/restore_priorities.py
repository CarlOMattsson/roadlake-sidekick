"""What a restore does with the priority board, the priorities (in force or in the history) and
their links.

A priority links to an area, a project, a process or a contact through up to three rows of
`priority_links`. The database removes such a row when the record it names is erased, so a link
whose record is not in the export is dropped on restore too (the row is not written and the
priority stays as free text) instead of blocking the whole restore. A link row whose priority is not
in the export blocks the plan, as the foreign key would. `succeeded_by` names another priority of
the same owner and has no foreign key; it is rewritten to the restored id of that priority, and a
successor that is not in the export blocks the plan. The table allows one row in force per owner,
tier and position, and a priority holds one link per position 1 to 3; a document that breaks either
would be refused by the database in the middle of the restore, so it is refused with the plan
instead, and so is a priority without its board row. Refusals name a row position, never content.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from uuid import UUID

from sidekick.owner_export.catalogue import ExportRefused

BOARD_SOURCE = "priority_boards"
PRIORITY_SOURCE = "priorities"
LINK_SOURCE = "priority_links"
MAX_LINKS_PER_PRIORITY = 3
LINK_STATUSES = frozenset({"unverified", "verified"})
# The record columns of a link, with the collection each one points into. A link row names exactly
# one record; when that record is not in the export the whole row is dropped.
LINK_RECORD_FIELDS: dict[str, str] = {
    "domain_id": "domains",
    "project_id": "projects",
    "process_id": "processes",
    "contact_id": "contacts",
    "task_id": "tasks",
}


def is_clearable_link(source_name: str, field: str) -> bool:
    """True for a record column of a link that is cleared (and its row dropped) when its record is
    not restored."""

    return source_name == LINK_SOURCE and field in LINK_RECORD_FIELDS


def is_successor_field(source_name: str, field: str) -> bool:
    """True for the one reference between priorities (it has no foreign key)."""

    return source_name == PRIORITY_SOURCE and field == "succeeded_by"


def _uuid_or_none(value: Any) -> UUID | None:
    if not isinstance(value, str):
        return None
    try:
        return UUID(value)
    except ValueError:
        return None


def dropped_link_count(
    links: list[Mapping[str, Any]], identity_map: Mapping[tuple[str, UUID], UUID]
) -> int:
    """How many link rows name a record that is not in the export."""

    dropped = 0
    for row in links:
        for field, target in LINK_RECORD_FIELDS.items():
            old_value = _uuid_or_none(row.get(field))
            if old_value is not None and (target, old_value) not in identity_map:
                dropped += 1
    return dropped


def dropped_link_warning(count: int) -> tuple[str, ...]:
    """The plan warning for dropped links; it holds a count, never content."""

    if not count:
        return ()
    return (
        f"{count} priority link(s) to a record that is not in the export are dropped; "
        "those priorities become free text.",
    )


def without_cleared_links(links: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The remapped link rows that still name a record; a row whose record was not restored (the
    remap cleared its column) is not written."""

    return [row for row in links if any(row.get(field) is not None for field in LINK_RECORD_FIELDS)]


def require_consistent_priorities(
    boards: list[Mapping[str, Any]],
    priorities: list[Mapping[str, Any]],
    links: list[Mapping[str, Any]],
) -> None:
    """Refuse a document the database would refuse in the middle of the restore.

    There is at most one board row (it is keyed by the owner), every priority needs it, and at most
    one priority is in force (no `active_until`) for a tier and position. A link row names exactly
    one record, has a known status and a position 1 to 3, and a priority has at most three links,
    one for each position.
    """

    if len(boards) > 1:
        raise ExportRefused("export has more than one priority board row")
    if priorities and not boards:
        raise ExportRefused("export has priorities without a priority board row")
    in_force: set[tuple[Any, Any]] = set()
    for position, row in enumerate(priorities):
        if row.get("active_until") is not None:
            continue
        slot = (row.get("tier"), row.get("position"))
        if slot in in_force:
            raise ExportRefused(
                f"export has two priorities in force in one slot: priorities[{position}]"
            )
        in_force.add(slot)
    _require_consistent_links(links)


def _require_consistent_links(links: list[Mapping[str, Any]]) -> None:
    per_priority: dict[Any, set[Any]] = {}
    for position, row in enumerate(links):
        taken = per_priority.setdefault(row.get("priority_id"), set())
        if len(taken) >= MAX_LINKS_PER_PRIORITY:
            raise ExportRefused(
                f"export has a priority with more than three links: {LINK_SOURCE}[{position}]"
            )
        slot = row.get("position")
        if isinstance(slot, bool) or slot not in (1, 2, 3):
            raise ExportRefused(f"export has an invalid link position: {LINK_SOURCE}[{position}]")
        if slot in taken:
            raise ExportRefused(
                f"export has two links in one position of a priority: {LINK_SOURCE}[{position}]"
            )
        taken.add(slot)
        if sum(row.get(field) is not None for field in LINK_RECORD_FIELDS) != 1:
            raise ExportRefused(
                "export has a link that does not name exactly one record: "
                f"{LINK_SOURCE}[{position}]"
            )
        if row.get("status") not in LINK_STATUSES:
            raise ExportRefused(f"export has an invalid link status: {LINK_SOURCE}[{position}]")
