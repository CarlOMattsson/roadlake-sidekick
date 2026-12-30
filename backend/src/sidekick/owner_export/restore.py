"""Applying a reviewed restore into an empty owner scope, atomically."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from dataclasses import field as dataclass_field
from typing import Any
from uuid import UUID

from sidekick.health.application.restore import HealthRestore
from sidekick.health.domain.guard import GuardState
from sidekick.owner_export.catalogue import EXPORT_SOURCES, HEALTH_COLLECTIONS, ExportRefused
from sidekick.owner_export.persistence import (
    lock_memory_settings,
    lock_restore_scope,
    owner_has_rows,
)
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.owner_export.restore_remap import (
    document_collections,
    remapped_restore_rows,
    restore_lock_id,
    restore_source_order,
)
from sidekick.owner_export.restore_review import refold_report
from sidekick.review.domain.cards import FoldReport
from sidekick.shared.observability import NoopTelemetryAdapter, TelemetryPort
from sidekick.shared.persistence.models import MemorySettingsRow
from sidekick.shared.types import TxSession


def _is_untouched_memory_default(row: MemorySettingsRow) -> bool:
    """True for the row AuthService writes at provisioning, when the owner has not changed it.

    Four domains on, not paused, version 1. Any other values or a later version is the owner's
    own choice, and restore refuses to overwrite it.
    """

    return (row.journal, row.contacts, row.projects, row.tasks, row.paused, row.version) == (
        True,
        True,
        True,
        True,
        False,
        1,
    )


@dataclass(frozen=True, slots=True)
class RestoreResult:
    source_checksum: str
    plan_checksum: str
    target_owner_id: UUID
    imported_rows: int
    refold: FoldReport | None = None
    """Set when the restore was asked to fold every card's answers again and compare."""
    health_dropped: Mapping[str, int] = dataclass_field(default_factory=dict[str, int])
    """Health rows of the document that were not restored: expired, or deleted since."""


class OwnerRestoreService:
    """Apply one reviewed restore into an empty owner scope atomically."""

    def __init__(
        self,
        store: Any,
        telemetry: TelemetryPort | None = None,
        *,
        health: HealthRestore | None = None,
    ) -> None:
        self._store = store
        self._telemetry = telemetry or NoopTelemetryAdapter()
        self._health = health

    def restore(
        self,
        document: Mapping[str, Any],
        *,
        target_owner_id: UUID,
        expected_plan_checksum: str,
        refold: bool = False,
        health_guard_copy: GuardState | None = None,
    ) -> RestoreResult:
        """Restore the document. With `refold`, every card's answers are folded again after the
        write and the cards whose stored schedule differs are counted; the rows are kept either
        way, so a tampered or truncated log is reported, not silently repaired.

        Health rows are held until the owner answers, and rows deleted since the copy was made
        are dropped; `health_guard_copy` is the sealed record that came with a backup."""

        plan = build_restore_plan(document, target_owner_id)
        if plan.status != "ready":
            raise ExportRefused("restore plan is blocked")
        if plan.conflict_policy != "new_ids_only":
            raise ExportRefused("unsupported restore conflict policy")
        if plan.plan_checksum != expected_plan_checksum:
            raise ExportRefused("restore plan checksum mismatch")
        remapped = remapped_restore_rows(document, target_owner_id)
        has_health = any(remapped[name] for name in HEALTH_COLLECTIONS)
        if has_health and self._health is None:
            raise ExportRefused("this restore cannot hold health data")
        source_owner_id = UUID(str(document["owner_id"]))

        def write(session: TxSession) -> RestoreResult:
            lock_restore_scope(session, restore_lock_id(target_owner_id))
            if not self._store.owner_exists(session, target_owner_id):
                raise ExportRefused("target owner does not exist")
            settings_row = _require_empty_target(session, target_owner_id)
            imported_rows = _write_rows(session, document, remapped, settings_row)
            dropped: dict[str, int] = {}
            if has_health and self._health is not None:
                dropped = self._health.apply(
                    session,
                    source_owner_id=source_owner_id,
                    target_owner_id=target_owner_id,
                    copied=health_guard_copy,
                )
            report = refold_report(session, target_owner_id) if refold else None
            self._store.append_audit(
                session,
                actor_id=target_owner_id,
                event="owner.restore",
                outcome="success",
                target_type="owner",
                target_id=target_owner_id,
                correlation_id=plan.plan_checksum,
            )
            return RestoreResult(
                source_checksum=plan.source_checksum,
                plan_checksum=plan.plan_checksum,
                target_owner_id=target_owner_id,
                imported_rows=imported_rows - sum(dropped.values()),
                refold=report,
                health_dropped=dropped,
            )

        try:
            result = self._store.transaction(write)
            if has_health and self._health is not None:
                self._health.written()
        except Exception:
            self._telemetry.count(
                "sidekick.owner_export",
                {"owner_export.operation": "restore", "outcome": "failure"},
            )
            raise
        self._telemetry.count(
            "sidekick.owner_export",
            {
                "owner_export.operation": "restore",
                "outcome": "success",
                "owner_export.row_count": str(result.imported_rows),
            },
        )
        return result


def _require_empty_target(session: TxSession, target_owner_id: UUID) -> MemorySettingsRow | None:
    """Refuse a target that holds content; returns its default settings row, if it has one.

    The settings row AuthService writes at provisioning is not content. An untouched default row
    is overwritten by the document's row; any other settings row refuses.
    """

    settings_row = lock_memory_settings(session, target_owner_id)
    if settings_row is not None and not _is_untouched_memory_default(settings_row):
        raise ExportRefused("target owner must be empty before restore")
    for source in EXPORT_SOURCES:
        if source.row_type is MemorySettingsRow:
            continue
        if owner_has_rows(session, source.row_type, target_owner_id):
            raise ExportRefused("target owner must be empty before restore")
    return settings_row


def _write_rows(
    session: TxSession,
    document: Mapping[str, Any],
    remapped: Mapping[str, list[dict[str, Any]]],
    settings_row: MemorySettingsRow | None,
) -> int:
    written = 0
    for source in restore_source_order(document_collections(document)):
        for row in remapped[source.name]:
            if source.row_type is MemorySettingsRow and settings_row is not None:
                # The app role may not delete the default row, so it is overwritten.
                for column, value in row.items():
                    setattr(settings_row, column, value)
            else:
                session.add(source.row_type(**row))
            written += 1
        session.flush()
    return written
