"""Identity remapping for a restore: the stable ids a restored record gets and the write order."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from typing import Any, cast
from uuid import UUID, uuid5

from sidekick.owner_export import restore_communications, restore_library, restore_priorities
from sidekick.owner_export.catalogue import (
    EXPORT_SOURCES,
    SOURCES_BY_NAME,
    TABLE_TO_SOURCE,
    ExportRefused,
    ExportSource,
)
from sidekick.owner_export.persistence import coerce_restore_value, is_derived_column
from sidekick.owner_export.restore_automations import apply_restore_rules as apply_automation_rules
from sidekick.owner_export.restore_review import in_writing_order

_RESTORE_NAMESPACE = UUID("8db7a0e3-4f84-5c6a-9f7d-3e40ab69d4b8")
POLYMORPHIC_SOURCE_NAMES = {
    "domain": "domains",
    "process": "processes",
    "project": "projects",
    "task": "tasks",
    "step": "steps",
    "action": "actions",
    "work_tag": "work_tags",
    "contact": "contacts",
    "journal_source": "journal_sources",
    "journal_entry": "journal_entries",
    # Every aggregate type the ledger writes today (ActivityLedger.append callers) is named here.
    "process_run": "process_runs",
    "shopping_list": "shopping_lists",
    "shopping_item": "shopping_items",
}
# Polymorphic references (``domain_events`` and ``activity_entries`` ``aggregate_id``) are
# append-only history, not foreign keys. The record they name may legitimately be gone: a Task,
# contact or step removed permanently from the trash keeps its events. Such a reference cannot
# resolve, so it is rewritten to the stable restore id the record would have had (the same id a
# live record of that kind gets), which keeps every reference to it equal and never carries a
# source id into the target owner. It must not block a restore, or a long-lived instance could
# never be backed up.
# Real foreign keys stay strict: they are resolved only through the catalogue.


def is_clearable_reference(source_name: str, field: str) -> bool:
    """True for a link that is set to NULL, not refused, when its record is not restored."""

    return restore_communications.is_clearable_link(
        source_name, field
    ) or restore_priorities.is_clearable_link(source_name, field)


def _referenced_tables(column: Any) -> set[str]:
    """The tables whose rows a reference to `column` points at.

    A composite foreign key (a child that names its parent and, with it, the grandparent) can end
    in a column that is itself a reference and not a key; the rows it points at are the ones that
    column points at in turn. A row that names another row of its own table with such a key (a
    changed answer and the one it replaces) shares the column with it, which adds no table.
    """

    if column.primary_key or column.name == "owner_id":
        return {column.table.name}
    return {
        name
        for foreign_key in column.foreign_keys
        if foreign_key.column is not column
        for name in _referenced_tables(foreign_key.column)
    }


def foreign_key_targets(source: ExportSource) -> dict[str, frozenset[str]]:
    targets: dict[str, set[str]] = {}
    for foreign_key in source.row_type.__table__.foreign_keys:
        for table in _referenced_tables(foreign_key.column):
            target = TABLE_TO_SOURCE.get(table)
            if target is not None:
                targets.setdefault(foreign_key.parent.name, set()).add(target)
    return {field: frozenset(values) for field, values in targets.items()}


def user_reference_fields(source: ExportSource) -> frozenset[str]:
    """Columns other than ``owner_id`` that point at a user (for example ``actor_id``)."""

    return frozenset(
        foreign_key.parent.name
        for foreign_key in source.row_type.__table__.foreign_keys
        if foreign_key.column.table.name == "users" and foreign_key.parent.name != "owner_id"
    )


def remap_user_reference(
    source: ExportSource,
    field: str,
    old_value: UUID,
    source_owner_id: UUID,
    target_owner_id: UUID,
) -> UUID | None:
    """Move the exporting owner to the target owner; any other user cannot exist in the target.

    A nullable reference to an unknown user becomes NULL (the same effect as deleting that user);
    a required one is reported as unresolved by the plan.
    """

    if old_value in {source_owner_id, target_owner_id}:
        return target_owner_id
    if source.row_type.__table__.columns[field].nullable:
        return None
    raise ExportRefused(f"unresolved restore reference {source.name}.{field}")


def restore_id(old_id: UUID, target_owner_id: UUID, source_name: str) -> UUID:
    """Create a stable target identity without reusing source primary keys."""

    return uuid5(
        _RESTORE_NAMESPACE,
        f"{target_owner_id}:{source_name}:{old_id}",
    )


def restore_lock_id(target_owner_id: UUID) -> int:
    return int.from_bytes(
        hashlib.sha256(b"sidekick:owner-restore:" + target_owner_id.bytes).digest()[:8],
        signed=True,
    )


def _polymorphic_type(row: Mapping[str, Any], field: str) -> str | None:
    type_value = row.get("entity_type") or row.get("target_entity_type")
    if field == "aggregate_id":
        type_value = row.get("aggregate_type")
    elif field == "applied_id":
        type_value = row.get("applied_kind")
    return type_value if isinstance(type_value, str) else None


def historical_reference_source(row: Mapping[str, Any], field: str) -> str | None:
    """The source name a polymorphic history reference is restored under, if it is one.

    A mapped type uses its source name; an unknown type uses its own label, so the id
    is still rewritten deterministically and per type. None when the row carries no type.
    """

    type_value = _polymorphic_type(row, field)
    if type_value is None:
        return None
    return POLYMORPHIC_SOURCE_NAMES.get(type_value) or type_value


def document_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The rows of every collection; one an older format lacks is empty."""

    collections = cast(Mapping[str, Any], document["collections"])
    return {name: collections.get(name, []) for name in SOURCES_BY_NAME}


def uuid_or_none(value: Any) -> UUID | None:
    if not isinstance(value, str):
        return None
    try:
        return UUID(value)
    except ValueError:
        return None


def restore_source_order(
    collections: Mapping[str, Any] | None = None,
) -> tuple[ExportSource, ...]:
    """Order populated collections after their exported FK dependencies."""

    dependencies = {
        source.name: {
            target
            for targets in foreign_key_targets(source).values()
            for target in targets
            if target != source.name
        }
        for source in EXPORT_SOURCES
    }
    if collections is not None:
        active = {
            source.name for source in EXPORT_SOURCES if cast(list[Any], collections[source.name])
        }
        dependencies = {
            name: targets & active for name, targets in dependencies.items() if name in active
        }
    ordered: list[ExportSource] = []
    remaining = set(dependencies)
    while remaining:
        ready = sorted(name for name in remaining if not (dependencies[name] & remaining))
        if not ready:
            raise ExportRefused("restore collection dependencies contain a cycle")
        ordered.extend(SOURCES_BY_NAME[name] for name in ready)
        remaining.difference_update(ready)
    return tuple(ordered)


def restore_identity_map(
    document: Mapping[str, Any], target_owner_id: UUID
) -> dict[tuple[str, UUID], UUID]:
    collections = document_collections(document)
    identity_map: dict[tuple[str, UUID], UUID] = {}
    for source in EXPORT_SOURCES:
        for row in cast(list[Mapping[str, Any]], collections[source.name]):
            old_id = uuid_or_none(row.get("id"))
            if old_id is not None:
                identity_map[(source.name, old_id)] = restore_id(
                    old_id, target_owner_id, source.name
                )
    return identity_map


def _remap_restore_value(
    source: ExportSource,
    row: Mapping[str, Any],
    field: str,
    value: Any,
    identity_map: Mapping[tuple[str, UUID], UUID],
    source_owner_id: UUID,
    target_owner_id: UUID,
) -> Any:
    if value is None or not isinstance(value, str):
        return value
    try:
        old_value = UUID(value)
    except ValueError:
        return value
    if field == "owner_id":
        return target_owner_id
    if field in user_reference_fields(source):
        return remap_user_reference(source, field, old_value, source_owner_id, target_owner_id)
    targets = foreign_key_targets(source).get(field)
    if field == "id" or restore_priorities.is_successor_field(source.name, field):
        # A priority's `succeeded_by` has no foreign key but names another priority of the owner.
        targets = frozenset({source.name})
    elif not targets:
        if restore_library.is_proposal_field(source.name, field):
            # Groups the facts of one proposal; no foreign key, so one new id per group.
            return restore_id(old_value, target_owner_id, restore_library.PROPOSAL_NAME)
        historical_source = historical_reference_source(row, field)
        if historical_source is not None:
            # The same id a live record of that kind gets, so references stay consistent.
            return restore_id(old_value, target_owner_id, historical_source)
    if not targets:
        # Not a reference (a client's idempotency key may look like an id): kept exactly as written.
        return value
    for target in targets:
        mapped = identity_map.get((target, old_value))
        if mapped is not None:
            return mapped
    if is_clearable_reference(source.name, field):
        # The record is not in the export: the link is cleared, as the database does on erase.
        return None
    raise ExportRefused(f"unresolved restore reference {source.name}.{field}")


# Run states that mean work is in progress; a restored run in one of them is cancelled, since no
# worker of the new instance holds it.
ACTIVE_AI_RUN_STATES = frozenset({"queued", "running"})
# The plan approval and its spending cap belong to the instance the owner approved them on.
AI_PLAN_APPROVAL_FIELDS = ("ai_plan_digest", "ai_plan_approved_at", "ai_task_cap_microusd")


def _apply_restore_rules(remapped: dict[str, list[dict[str, Any]]], target_owner_id: UUID) -> None:
    """Drop what a restored record must not carry over from the instance it was exported from.

    A Task's approved AI plan is not restored: the owner approves again on the new instance, as the
    consent was given for a specific one. A run that was queued or running is restored as cancelled
    with no lease. The AI mark, each Step's performer and instruction, and every run's text stay.
    """

    for task in remapped["tasks"]:
        for field in AI_PLAN_APPROVAL_FIELDS:
            task[field] = None
    for run in remapped["ai_step_runs"]:
        if run.get("state") in ACTIVE_AI_RUN_STATES:
            run["state"] = "cancelled"
            run["lease_until"] = None
    # A priority link whose record was not restored has no record left: its row is not written.
    remapped["priority_links"] = restore_priorities.without_cleared_links(
        remapped["priority_links"]
    )
    remapped["review_log"] = in_writing_order(remapped["review_log"])
    restore_communications.apply_restore_rules(remapped)
    apply_automation_rules(remapped, lambda old_id, name: restore_id(old_id, target_owner_id, name))


def remapped_restore_rows(
    document: Mapping[str, Any], target_owner_id: UUID
) -> dict[str, list[dict[str, Any]]]:
    collections = document_collections(document)
    identity_map = restore_identity_map(document, target_owner_id)
    source_owner_id = UUID(str(document["owner_id"]))
    remapped: dict[str, list[dict[str, Any]]] = {}
    for source in EXPORT_SOURCES:
        rows = cast(list[Mapping[str, Any]], collections[source.name])
        remapped[source.name] = [
            {
                field: coerce_restore_value(
                    source.row_type.__table__.columns[field],
                    _remap_restore_value(
                        source,
                        row,
                        field,
                        value,
                        identity_map,
                        source_owner_id,
                        target_owner_id,
                    ),
                )
                for field, value in row.items()
                if not is_derived_column(source.row_type.__table__.columns[field])
            }
            for row in rows
        ]
    _apply_restore_rules(remapped, target_owner_id)
    return remapped
