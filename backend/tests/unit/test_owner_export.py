import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest

from sidekick.owner_export.catalogue import (
    ACCEPTED_SCHEMA_HEADS_BY_FORMAT,
    COLLECTIONS_ADDED_IN_FORMAT_6,
    COLLECTIONS_ADDED_IN_FORMAT_8,
    COLLECTIONS_ADDED_IN_FORMAT_9,
    COLLECTIONS_ADDED_IN_FORMAT_10,
    COLLECTIONS_ADDED_IN_FORMAT_11,
    COLLECTIONS_ADDED_IN_FORMAT_12,
    COLLECTIONS_ADDED_IN_FORMAT_13,
    COLLECTIONS_ADDED_IN_FORMAT_14,
    COLLECTIONS_ADDED_IN_FORMAT_15,
    COLLECTIONS_ADDED_IN_FORMAT_16,
    COLLECTIONS_ADDED_IN_FORMAT_17,
    COLUMNS_ADDED_IN_FORMAT_7,
    COLUMNS_ADDED_IN_FORMAT_8,
    EXCLUDED_COLLECTIONS,
    EXPORT_FORMAT_VERSION,
    EXPORT_SOURCES,
    FOLDED_CHAIN_HEADS,
    FORMAT_WITH_RETIRED_COLLECTIONS,
    FORMAT_WITHOUT_AI_STEPS,
    FORMAT_WITHOUT_ATTACHMENTS,
    FORMAT_WITHOUT_AUTOMATION_PRIORITIES,
    FORMAT_WITHOUT_AUTOMATIONS,
    FORMAT_WITHOUT_CHANGED_ANSWERS,
    FORMAT_WITHOUT_COMMUNICATION_SOURCES,
    FORMAT_WITHOUT_COMMUNICATIONS,
    FORMAT_WITHOUT_DELIVERIES,
    FORMAT_WITHOUT_FLEXIBLE,
    FORMAT_WITHOUT_HEALTH,
    FORMAT_WITHOUT_LIBRARY,
    FORMAT_WITHOUT_PHOTOS,
    FORMAT_WITHOUT_PRIORITIES,
    FORMAT_WITHOUT_READY_CONVERSATIONS,
    FORMAT_WITHOUT_REVIEW,
    FORMAT_WITHOUT_TAG_LINKS,
    FORMAT_WITHOUT_TASK_REVIEW,
    RETIRED_COLLECTIONS,
    SCHEMA_CHAIN,
    SCHEMA_HEAD,
    SOURCES_BY_NAME,
    ExportRefused,
    accepted_schema_heads,
    source_fields,
)
from sidekick.owner_export.document import build_export_document, export_checksum, verify_export
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService
from sidekick.owner_export.restore_plan import build_restore_plan, verify_restorable
from sidekick.owner_export.restore_remap import (
    POLYMORPHIC_SOURCE_NAMES,
    restore_id,
)
from sidekick.shared.persistence.models import (
    ActivityEntryRow,
    AiStepRunRow,
    ContactRow,
    DomainRow,
    StepRow,
    TaskRow,
    TaskStatusHistoryRow,
)
from sidekick.shared.types import Actor
from tests.support.older_export_formats import (
    BASELINE_HEAD,
    DROP_AUTOMATION_HEAD,
    FORGOTTEN_FACTS_HEAD,
    HEAD_110,
    HEAD_111,
    TAG_LINKS_HEAD,
    as_format_4,
    as_format_5,
    as_format_6,
    as_format_7,
)

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")
# Tables with a generated `search_vector` (0.1.0 baseline); it is derived, never exported.
SEARCH_VECTOR_COLLECTIONS = (
    "journal_sources",
    "journal_entries",
    "tasks",
    "projects",
    "contacts",
    "contact_aliases",
)


def empty_collections() -> dict[str, list[dict[str, object]]]:
    return {source.name: [] for source in EXPORT_SOURCES}


def test_empty_export_has_a_stable_manifest_and_verifies() -> None:
    document = build_export_document(
        OWNER_ID,
        empty_collections(),
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )

    result = verify_export(document)

    assert result.owner_id == OWNER_ID
    assert len(result.checksum) == 64
    assert result.collection_counts == {source.name: 0 for source in EXPORT_SOURCES}
    assert document["excluded"] == list(EXCLUDED_COLLECTIONS)


def test_verification_rejects_cross_owner_rows() -> None:
    collections = empty_collections()
    collections["domains"] = [
        {
            "id": str(OWNER_ID),
            "owner_id": str(UUID("00000000-0000-7000-8000-000000000002")),
            "name": "wrong owner",
            "description": None,
            "status": "active",
            "created_at": "2026-08-29T12:00:00+00:00",
            "updated_at": "2026-08-29T12:00:00+00:00",
            "version": 1,
            "review_cadence": None,
            "last_reviewed_at": None,
            "trashed_at": None,
            "accent": None,
        }
    ]
    document = build_export_document(
        OWNER_ID,
        collections,
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )

    with pytest.raises(ExportRefused, match="crosses the owner boundary"):
        verify_export(document)


def test_verification_rejects_tampered_manifest() -> None:
    document = build_export_document(
        OWNER_ID,
        empty_collections(),
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )
    document["manifest"]["sha256"] = "0" * 64  # type: ignore[index]

    with pytest.raises(ExportRefused, match="checksum mismatch"):
        verify_export(document)


def test_restore_plan_is_deterministic_and_does_not_mutate_export() -> None:
    domain_id = UUID("00000000-0000-7000-8000-000000000010")
    collections = empty_collections()
    collections["domains"] = [
        {
            "id": str(domain_id),
            "owner_id": str(OWNER_ID),
            "name": "Restore candidate",
            "description": None,
            "status": "active",
            "created_at": "2026-08-29T12:00:00+00:00",
            "updated_at": "2026-08-29T12:00:00+00:00",
            "version": 1,
            "review_cadence": None,
            "last_reviewed_at": None,
            "trashed_at": None,
            "accent": None,
        }
    ]
    document = build_export_document(
        OWNER_ID,
        collections,
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )
    before = repr(document)
    target_owner = UUID("00000000-0000-7000-8000-000000000002")

    first = build_restore_plan(document, target_owner)
    second = build_restore_plan(document, target_owner)

    assert first.status == "ready"
    assert first.as_dict() == second.as_dict()
    assert first.total_rows == 1
    assert first.remapped_id_count == 2
    assert first.unresolved_references == ()
    assert len(first.plan_checksum) == 64
    assert first.as_dict()["conflict_policy"] == "new_ids_only"
    assert repr(document) == before


def test_restore_plan_rejects_invalid_export_before_any_preparation() -> None:
    with pytest.raises(ExportRefused, match="unsupported export format"):
        build_restore_plan({"format": "not-sidekick"}, OWNER_ID)


def domain_event_export(aggregate_type: str) -> dict[str, Any]:
    source = next(source for source in EXPORT_SOURCES if source.name == "domain_events")
    row: dict[str, Any] = {column.name: None for column in source.row_type.__table__.columns}
    row.update(
        {
            "id": "00000000-0000-7000-8000-000000000010",
            "owner_id": str(OWNER_ID),
            "aggregate_id": "00000000-0000-7000-8000-000000000011",
            "aggregate_type": aggregate_type,
        }
    )
    collections = empty_collections()
    collections[source.name] = [row]
    return build_export_document(
        OWNER_ID,
        collections,
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )


def test_a_real_foreign_key_that_does_not_resolve_still_blocks() -> None:
    """Only polymorphic history is tolerant; a foreign key into the export must resolve."""

    document = domain_event_export("task")
    document["collections"]["activity_entries"] = [
        {
            **{column.name: None for column in ActivityEntryRow.__table__.columns},
            "id": "00000000-0000-7000-8000-000000000020",
            "owner_id": str(OWNER_ID),
            "domain_event_id": "00000000-0000-7000-8000-0000000000ff",
            "aggregate_type": "task",
            "aggregate_id": "00000000-0000-7000-8000-000000000011",
        }
    ]
    document["manifest"]["collection_counts"]["activity_entries"] = 1
    document["manifest"]["sha256"] = export_checksum(document)

    plan = build_restore_plan(document, OWNER_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("activity_entries[0].domain_event_id",)


def test_a_required_user_reference_that_cannot_resolve_blocks_the_plan(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The refusal is counted as unresolved; it does not abort the plan."""

    document = domain_event_export("task")
    row = document["collections"]["domain_events"][0]
    row["actor_id"] = "00000000-0000-7000-8000-0000000000aa"
    document["manifest"]["sha256"] = export_checksum(document)

    def refuse(*_args: object) -> None:
        raise ExportRefused("unresolved restore reference domain_events.actor_id")

    monkeypatch.setattr("sidekick.owner_export.restore_plan.remap_user_reference", refuse)

    plan = build_restore_plan(document, OWNER_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("domain_events[0].actor_id",)


def test_a_restore_order_cycle_blocks_the_plan_instead_of_raising(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def refuse(_collections: object) -> None:
        raise ExportRefused("restore order has a cycle")

    monkeypatch.setattr("sidekick.owner_export.restore_plan.restore_source_order", refuse)

    plan = build_restore_plan(domain_event_export("task"), OWNER_ID)

    assert plan.status == "blocked"
    assert "restore order has a cycle" in plan.unresolved_references


def _restored_aggregate_id(aggregate_type: str, target_owner: UUID) -> UUID:
    document = domain_event_export(aggregate_type)
    plan = build_restore_plan(document, target_owner)
    assert plan.status == "ready"
    store = FakeRestoreStore()
    OwnerRestoreService(store).restore(
        document, target_owner_id=target_owner, expected_plan_checksum=plan.plan_checksum
    )
    return store.session.added[0].aggregate_id  # type: ignore[attr-defined,no-any-return]


# Every aggregate type with a mapping, and one nothing knows: the record is gone in each case
# (the export has no row of it), and none may stop a backup or a restore.
HISTORY_AGGREGATE_TYPES = (
    *sorted(POLYMORPHIC_SOURCE_NAMES),
    "unknown_future_kind",
)


@pytest.mark.parametrize("aggregate_type", HISTORY_AGGREGATE_TYPES)
def test_a_history_reference_to_a_removed_record_is_stable_and_never_blocks(
    aggregate_type: str,
) -> None:
    target_owner = UUID("00000000-0000-7000-8000-000000000002")
    old_id = UUID("00000000-0000-7000-8000-000000000011")

    document = domain_event_export(aggregate_type)
    assert build_restore_plan(document, target_owner).status == "ready"
    assert verify_restorable(document).owner_id == OWNER_ID
    restored = _restored_aggregate_id(aggregate_type, target_owner)

    assert restored != old_id
    assert restored == _restored_aggregate_id(aggregate_type, target_owner)
    source = POLYMORPHIC_SOURCE_NAMES.get(aggregate_type) or aggregate_type
    # The id a live record of that kind would have got, so references stay consistent.
    assert restored == restore_id(old_id, target_owner, source)


def test_every_aggregate_type_the_ledger_writes_has_a_mapping() -> None:
    from sidekick.activity.application.service import ACTIVITY_AGGREGATE_SCOPES

    # The run records of the retired automation engine have no export source any more; their ledger
    # type stays readable and is restored under its own label like any unmapped type.
    written = {"task", "process_run", *ACTIVITY_AGGREGATE_SCOPES} - {"automation_run"}
    assert written <= set(POLYMORPHIC_SOURCE_NAMES)
    assert set(POLYMORPHIC_SOURCE_NAMES.values()) <= {source.name for source in EXPORT_SOURCES}


class FakeRestoreSession:
    def __init__(self) -> None:
        self.added: list[object] = []
        self.scalar_calls = 0

    def scalar(self, _query: object) -> object | None:
        self.scalar_calls += 1
        return None

    def execute(self, _query: object) -> None:
        return None

    def add(self, row: object) -> None:
        self.added.append(row)

    def flush(self) -> None:
        return None


class FakeRestoreStore:
    def __init__(self) -> None:
        self.session = FakeRestoreSession()
        self.audit: list[dict[str, object]] = []

    def transaction(self, operation: object) -> object:
        return operation(self.session)  # type: ignore[operator]

    def owner_exists(self, session: object, owner_id: UUID) -> bool:
        return True

    def append_audit(self, session: object, **fields: object) -> None:
        self.audit.append(fields)


def test_restore_service_writes_only_after_the_reviewed_plan_matches() -> None:
    domain_id = UUID("00000000-0000-7000-8000-000000000010")
    collections = empty_collections()
    collections["domains"] = [
        {
            "id": str(domain_id),
            "owner_id": str(OWNER_ID),
            "name": "Restore candidate",
            "description": None,
            "status": "active",
            "created_at": "2026-08-29T12:00:00+00:00",
            "updated_at": "2026-08-29T12:00:00+00:00",
            "version": 1,
            "review_cadence": None,
            "last_reviewed_at": None,
            "trashed_at": None,
            "accent": None,
        }
    ]
    document = build_export_document(
        OWNER_ID,
        collections,
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )
    target_owner = UUID("00000000-0000-7000-8000-000000000002")
    plan = build_restore_plan(document, target_owner)
    store = FakeRestoreStore()

    result = OwnerRestoreService(store).restore(
        document,
        target_owner_id=target_owner,
        expected_plan_checksum=plan.plan_checksum,
    )

    assert result.imported_rows == 1
    assert len(store.session.added) == 1
    restored = store.session.added[0]
    assert restored.owner_id == target_owner  # type: ignore[attr-defined]
    assert restored.id != domain_id  # type: ignore[attr-defined]
    assert store.audit[0]["event"] == "owner.restore"


def test_restore_service_refuses_a_changed_plan_before_opening_transaction() -> None:
    document = build_export_document(
        OWNER_ID,
        empty_collections(),
        exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC),
    )
    store = FakeRestoreStore()

    with pytest.raises(ExportRefused, match="plan checksum mismatch"):
        OwnerRestoreService(store).restore(
            document,
            target_owner_id=OWNER_ID,
            expected_plan_checksum="0" * 64,
        )

    assert store.session.scalar_calls == 0


DOMAIN_ROW = {
    "id": "00000000-0000-7000-8000-000000000010",
    "owner_id": str(OWNER_ID),
    "name": "Legacy domain",
    "description": None,
    "status": "active",
    "created_at": "2026-08-29T12:00:00+00:00",
    "updated_at": "2026-08-29T12:00:00+00:00",
    "version": 1,
    "review_cadence": None,
    "last_reviewed_at": None,
    "trashed_at": None,
}


def reseal(document: dict[str, Any]) -> dict[str, Any]:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)
    return document


def test_current_export_is_format_seventeen_at_the_chain_head() -> None:
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    assert document["format_version"] == EXPORT_FORMAT_VERSION
    assert document["schema_head"] == SCHEMA_HEAD
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_6
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_8
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_9
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_10
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_11
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_12
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_13
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_14
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_15
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_16
    assert set(document["collections"]) >= COLLECTIONS_ADDED_IN_FORMAT_17
    assert "external_references" in document["collections"]
    assert "task_external_references" in document["collections"]
    assert "memory_settings" in document["collections"]
    assert "chat_conversations" not in document["collections"]
    assert not RETIRED_COLLECTIONS & set(document["collections"])
    assert "chat_memory_documents_derived_metadata" not in document["excluded"]


def test_schema_head_is_the_last_migration() -> None:
    migrations = sorted(
        path.stem
        for path in (Path(__file__).resolve().parents[3] / "migrations").glob(
            "[0-9][0-9][0-9]_*.py"
        )
    )
    assert migrations[-1] == SCHEMA_HEAD


def test_the_schema_chain_lists_every_migration_file() -> None:
    files = sorted(
        path.stem
        for path in (Path(__file__).resolve().parents[3] / "migrations").glob(
            "[0-9][0-9][0-9]_*.py"
        )
    )
    assert [migration for migration, _ in SCHEMA_CHAIN] == files


def _current_document() -> dict[str, Any]:
    return build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )


@pytest.mark.parametrize("head", sorted(FOLDED_CHAIN_HEADS | {BASELINE_HEAD}))
def test_a_format_4_export_from_the_baseline_or_the_folded_chain_is_still_accepted(
    head: str,
) -> None:
    """Format 4 was written at the baseline or at a head of the chain the baseline folded in
    (the owner's installation carries 105). It differs from the current format only by four empty
    collections of the retired automation engine, which are ignored."""

    assert head in ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITH_RETIRED_COLLECTIONS]
    assert head not in ACCEPTED_SCHEMA_HEADS_BY_FORMAT[EXPORT_FORMAT_VERSION]

    verification = verify_export(as_format_4(_current_document(), head))

    assert verification.owner_id == OWNER_ID
    # The ignored collections are not part of what a reader sees.
    assert verification.collection_counts == {source.name: 0 for source in EXPORT_SOURCES}


def test_the_head_is_the_newest_migration_and_each_format_keeps_its_heads() -> None:
    """Migrations 112 and 115 add exported columns before format 8 is first released, so format 8
    was written at 115 or later; migration 116 adds the automation tables, which format 9 exports,
    and migrations 117 and 124 (the photo metadata and its details) add a table that format 10
    exports, migration 121 adds the repetition tables, which format 11 exports, and migration 123
    adds the ready conversations, which format 12 exports, and migration 125 adds the communication
    matters and drafts, which format 13 exports. A format 8 export written at 115 to 124 is read, a
    format 9 export written at 116 to 124, a format 10 export at 124, a format 11 export at 121 or
    124, a format 12 export at 123 or 124, a format 13 export at 125 or 126, a format 14 export at
    127, a format 15 export at 128, a format 16 export at 129, 130 or 131 (migration 129 adds the
    reading library; 130 and 131 leave the exported tables alone), a format 17 export at 132
    (migration 132 adds the destination and approval of a draft and the attempts to send it) and
    format 18 is written at 133 to 136 (migration 133 adds the answer that a changed answer
    replaces), format 19 at 137 (the attachments and delivery mode of a reply) and format 20 at 138
    (whether an automation's runs are given the priorities). Format 20 is also written at 139
    (today's pace is never exported), and format 21 at 140 (the health data), at 141, which only
    indexes the audit events, at 142, whose triage tables are never exported, and at 143, which
    widens the table of credentials, which is never exported either. Format 22 is written at 144
    (whether a Task is flexible).
    Format 7 was written at 110 (no release stopped at 109) or at 111, which adds a credential
    table that is never exported; migration 108 left the export alone, so format 6 was written at
    107 or 108."""

    photo_details = "124_journal_attachment_details"
    # Migration 126 widens a provider list and leaves every exported table alone, so format 13
    # is read at 125 and at 126.
    assert SCHEMA_HEAD == "145_web_open_view"
    # Migration 144 adds a Task's flexibility, an exported column; 145 adds what the browser
    # workspace has open, which is never exported.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[EXPORT_FORMAT_VERSION] == {
        "144_task_flexible",
        SCHEMA_HEAD,
    }
    # Migration 140 adds the health collections; 139 added today's pace, which is never exported.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_FLEXIBLE] == {
        "140_health_data",
        "141_audit_communication_turn_index",
        "142_triage_runs",
        "143_web_sessions",
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_HEALTH] == {
        "138_automation_reads_priorities",
        "139_day_pace",
    }
    # Migration 138 adds the priorities choice of an automation, an exported column.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_AUTOMATION_PRIORITIES] == {
        "137_communication_attachments"
    }
    # Migrations 134, 135 and 136 add columns that are never exported, so format 18 is read at
    # 133, 134, 135 and 136.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_ATTACHMENTS] == {
        "133_review_log_supersedes",
        "134_step_status_before_completion",
        "135_draft_approval_withdrawn",
        "136_draft_withdrawn_recipients",
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_CHANGED_ANSWERS] == {
        "132_communication_deliveries"
    }
    # Migration 131 adds the pairing window and its requests, which are never exported.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_DELIVERIES] == {
        "129_library",
        "130_push_review_reminders",
        "131_companion_pairing_requests",
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_LIBRARY] == {"128_priorities"}
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_PRIORITIES] == {
        "127_communications_sources"
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_COMMUNICATION_SOURCES] == {
        "125_communications",
        "126_external_reference_slack_microsoft",
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_COMMUNICATIONS] == {
        "123_ready_conversations",
        photo_details,
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_READY_CONVERSATIONS] == {
        "121_review",
        photo_details,
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_PHOTOS] == {
        "116_automations",
        "117_journal_attachments",
        photo_details,
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_REVIEW] == {photo_details}
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_AUTOMATIONS] == {
        "115_contact_slack_profile",
        "116_automations",
        "117_journal_attachments",
        photo_details,
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_AI_STEPS] == {HEAD_110, HEAD_111}
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_TASK_REVIEW] == {
        TAG_LINKS_HEAD,
        FORGOTTEN_FACTS_HEAD,
    }


def _document_with_one_task() -> dict[str, Any]:
    collections = empty_collections()
    task = {field: None for field in source_fields(SOURCES_BY_NAME["tasks"])}
    collections["tasks"] = [{**task, "owner_id": str(OWNER_ID)}]
    return build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("due_at", "2026-12-01T10:00:00+00:00"),
        ("attention_requested", True),
        ("follow_up_at", "2026-12-01T10:00:00+00:00"),
    ],
)
def test_an_export_with_a_dated_or_flagged_ambition_is_refused_by_the_plan(
    field: str, value: object
) -> None:
    """A restore writes rows directly, so the domain rule that an ambition has no dates or flag is
    checked on the document; the refusal names the row and field, not its content."""

    document = _document_with_one_task()
    row = document["collections"]["tasks"][0]
    row["ambition_since"] = "2026-11-01T10:00:00+00:00"
    row[field] = value
    document = reseal(document)

    with pytest.raises(ExportRefused, match=rf"tasks\[0\]: {field}$"):
        build_restore_plan(document, OWNER_ID)
    with pytest.raises(ExportRefused, match="ambition"):
        verify_restorable(document)


def test_an_undated_ambition_in_an_export_is_planned() -> None:
    document = _document_with_one_task()
    row = document["collections"]["tasks"][0]
    row["ambition_since"] = "2026-11-01T10:00:00+00:00"
    row["attention_requested"] = False

    assert build_restore_plan(reseal(document), OWNER_ID).status == "ready"


@pytest.mark.parametrize("head", [TAG_LINKS_HEAD, FORGOTTEN_FACTS_HEAD])
def test_a_format_6_export_is_still_accepted_without_the_task_review_column(head: str) -> None:
    document = as_format_6(_document_with_one_task(), head)

    assert "last_reviewed_at" not in document["collections"]["tasks"][0]
    assert verify_export(document).collection_counts["tasks"] == 1


def test_the_task_review_and_ambition_columns_belong_to_format_7_only() -> None:
    """A format 7 Task row must carry both columns; a format 6 one must carry neither."""

    assert {"tasks": frozenset({"last_reviewed_at", "ambition_since"})} == COLUMNS_ADDED_IN_FORMAT_7
    current = _document_with_one_task()
    assert {"last_reviewed_at", "ambition_since"} <= set(current["collections"]["tasks"][0])
    without = as_format_6(current)
    with pytest.raises(ExportRefused, match="unexpected row shape"):
        verify_export(
            reseal({**without, "format_version": FORMAT_WITHOUT_AI_STEPS, "schema_head": HEAD_111})
        )
    with_column = {**without, "collections": as_format_7(current)["collections"]}
    with pytest.raises(ExportRefused, match="unexpected row shape"):
        verify_export(reseal(with_column))


def test_a_format_5_export_from_migration_106_is_still_accepted_without_tag_links() -> None:
    """Format 5 was written at migration 106, before Contacts and Journal entries had tags. It
    differs from the current format only by the two tag link collections, which restore empty."""

    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_TAG_LINKS] == {DROP_AUTOMATION_HEAD}
    document = as_format_5(_current_document())
    assert not COLLECTIONS_ADDED_IN_FORMAT_6 & set(document["collections"])

    verification = verify_export(document)

    assert verification.owner_id == OWNER_ID
    assert verification.collection_counts == {source.name: 0 for source in EXPORT_SOURCES}


def test_the_forgotten_statements_and_their_salt_are_not_exported_yet_and_say_so() -> None:
    """Migration 108's tables and salt stay local until the next export format carries them. They
    are named in the exclusion catalogue, so the absence is stated and not silent."""

    assert "forget_salt" not in source_fields(SOURCES_BY_NAME["memory_settings"])
    assert not {name for name in SOURCES_BY_NAME if name.startswith("memory_forgotten")}
    assert {"memory_forgotten_facts", "memory_forgotten_units"} <= set(EXCLUDED_COLLECTIONS)
    assert _current_document()["excluded"] == list(EXCLUDED_COLLECTIONS)


def test_an_export_from_migration_107_lists_the_exclusions_it_was_written_with() -> None:
    """Format 6 was written at 107 with the shorter exclusion catalogue and is still accepted."""

    old = as_format_6(_current_document(), TAG_LINKS_HEAD)

    assert "memory_forgotten_facts" not in old["excluded"]
    assert verify_export(old).owner_id == OWNER_ID
    # The catalogue must match the head: the new one at 107, or the old one at 108, is refused.
    with pytest.raises(ExportRefused, match="exclusion catalogue"):
        verify_export(reseal({**old, "excluded": list(EXCLUDED_COLLECTIONS)}))
    current = _current_document()
    with pytest.raises(ExportRefused, match="exclusion catalogue"):
        verify_export(reseal({**current, "excluded": old["excluded"]}))


def test_a_format_5_export_cannot_carry_a_tag_link_collection() -> None:
    document = as_format_5(_current_document())
    document["collections"]["contact_tags"] = []
    document["manifest"]["collection_counts"]["contact_tags"] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_6))
def test_a_current_export_must_carry_every_tag_link_collection(name: str) -> None:
    document = _current_document()
    del document["collections"][name]
    del document["manifest"]["collection_counts"][name]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


@pytest.mark.parametrize("name", sorted(RETIRED_COLLECTIONS))
def test_a_format_4_export_with_a_row_in_a_retired_collection_is_refused(name: str) -> None:
    document = as_format_4(_current_document(), retired_rows={name: [{"owner_id": str(OWNER_ID)}]})

    with pytest.raises(ExportRefused, match=f"collection {name} of a retired feature"):
        verify_export(document)


def test_a_format_4_export_must_carry_every_retired_collection() -> None:
    document = as_format_4(_current_document())
    del document["collections"]["assistant_automation_runs"]
    del document["manifest"]["collection_counts"]["assistant_automation_runs"]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


def test_a_current_export_cannot_carry_a_retired_collection() -> None:
    document = _current_document()
    document["collections"]["assistant_automation_runs"] = []
    document["manifest"]["collection_counts"]["assistant_automation_runs"] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


def test_the_head_of_one_format_is_not_accepted_for_the_other() -> None:
    new_with_old_head = {**_current_document(), "schema_head": BASELINE_HEAD}
    old_with_new_head = as_format_4(_current_document(), SCHEMA_HEAD)

    for document in (new_with_old_head, old_with_new_head):
        with pytest.raises(ExportRefused, match="unsupported schema head"):
            verify_export(reseal(document))


def test_a_real_format_change_ends_compatibility_with_older_heads() -> None:
    chain = (("100_a", False), ("101_index", True), ("102_new_column", False), ("103_index", True))

    assert accepted_schema_heads(chain) == {"102_new_column", "103_index"}
    assert accepted_schema_heads(chain[:2]) == {"100_a", "101_index"}


@pytest.mark.parametrize(
    "head", ["055_app_reads_migration_head", "101_future", "100_schema_baseline", "", None, 7]
)
def test_any_other_schema_head_is_refused(head: object) -> None:
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    document["schema_head"] = head

    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export(reseal(document))


def test_an_export_written_before_the_baseline_is_refused() -> None:
    """Formats 1 to 3 (the retired chain) are no longer readable; only formats 4 to 9 are."""

    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    document["format_version"] = 3
    document["schema_head"] = "055_app_reads_migration_head"
    document["collections"]["chat_conversations"] = []
    document["manifest"]["collection_counts"]["chat_conversations"] = 0

    with pytest.raises(ExportRefused, match="unsupported export version"):
        verify_export(reseal(document))


def test_a_current_export_cannot_carry_a_collection_the_catalogue_lacks() -> None:
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    document["collections"]["chat_conversations"] = []
    document["manifest"]["collection_counts"]["chat_conversations"] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


CONTACT_ROW_040 = {
    "id": "00000000-0000-7000-8000-00000000c001",
    "owner_id": str(OWNER_ID),
    "display_name": "Anna",
    "display_name_key": "anna",
    "context_note": None,
    "email": None,
    "email_key": None,
    "phone": None,
    "phone_key": None,
    "created_at": "2026-08-29T12:00:00+00:00",
    "updated_at": "2026-08-29T12:00:00+00:00",
    "archived_at": None,
    "archived": False,
    "version": 1,
    "trashed_at": None,
}


def test_a_current_export_carries_the_profile_columns() -> None:
    collections = empty_collections()
    collections["contacts"] = [
        {
            **CONTACT_ROW_040,
            "relationship": "syster",
            "organization": None,
            "role": None,
            "address": None,
            "slack": "https://acme.slack.com/team/U01ABC23DEF",
        }
    ]
    document = build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )

    assert verify_export(document).collection_counts["contacts"] == 1
    assert document["collections"]["contacts"][0]["relationship"] == "syster"
    assert (
        document["collections"]["contacts"][0]["slack"] == "https://acme.slack.com/team/U01ABC23DEF"
    )


@pytest.mark.parametrize("version", [0, 1, 3, 23, "17", True, None, [17]])
def test_a_format_version_that_the_head_never_wrote_is_refused(version: object) -> None:
    current = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    current["format_version"] = version

    with pytest.raises(ExportRefused, match="unsupported export version"):
        verify_export(reseal(current))


def test_a_current_export_missing_a_current_collection_is_refused() -> None:
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    del document["collections"]["external_references"]
    del document["manifest"]["collection_counts"]["external_references"]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


MEMORY_SETTINGS_ROW = {
    "owner_id": str(OWNER_ID),
    "journal": True,
    "contacts": False,
    "projects": False,
    "tasks": True,
    "paused": False,
    "version": 2,
    "created_at": "2026-08-29T12:00:00+00:00",
    "updated_at": "2026-08-29T12:00:00+00:00",
}


def test_a_current_export_carries_memory_settings_and_excludes_the_memory_tables() -> None:
    collections = empty_collections()
    collections["memory_settings"] = [dict(MEMORY_SETTINGS_ROW)]
    document = build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )

    assert verify_export(document).collection_counts["memory_settings"] == 1
    assert document["collections"]["memory_settings"] == [MEMORY_SETTINGS_ROW]
    assert {"memory_sources", "memory_usage_daily"}.isdisjoint(document["collections"])
    assert {
        "memory_sources_derived_metadata",
        "memory_usage_daily_derived_counters",
        "hindsight_memory_bank_content",
    } <= set(document["excluded"])


def test_pairings_and_token_purpose_never_travel_with_an_export() -> None:
    from sidekick.shared.persistence.models import PersonalAccessTokenRow

    exported_tables = {source.row_type.__table__.name for source in EXPORT_SOURCES}
    assert not {name for name in exported_tables if name.startswith("companion_pairing")}
    assert "instance_license" not in exported_tables
    assert PersonalAccessTokenRow.__table__.name not in exported_tables
    assert "personal_access_tokens" in EXCLUDED_COLLECTIONS
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    assert not {name for name in document["collections"] if name.startswith("companion_pairing")}
    assert "instance_license" not in document["collections"]


def test_a_current_export_without_memory_settings_is_refused() -> None:
    document = build_export_document(
        OWNER_ID, empty_collections(), exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    del document["collections"]["memory_settings"]
    del document["manifest"]["collection_counts"]["memory_settings"]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


class FakeExportStore:
    """Returns ORM instances per row type, like the owner-scoped export query would."""

    def __init__(self, rows: dict[type[Any], list[Any]]) -> None:
        self._rows = rows

    def snapshot_transaction(self, operation: object) -> object:
        return operation(object())  # type: ignore[operator]

    def export_owner_rows(self, _session: object, *, owner_id: UUID, row_type: type[Any]) -> list:
        return self._rows.get(row_type, [])


def test_export_omits_generated_search_vectors_and_verifies() -> None:
    rows: dict[type[Any], list[Any]] = {}
    for source in EXPORT_SOURCES:
        if source.name in SEARCH_VECTOR_COLLECTIONS:
            rows[source.row_type] = [
                source.row_type(id=UUID("00000000-0000-7000-8000-0000000000a1"), owner_id=OWNER_ID)
            ]

    document = OwnerExportService(FakeExportStore(rows)).export(
        Actor(user_id=OWNER_ID, scopes=frozenset())
    )

    for name in SEARCH_VECTOR_COLLECTIONS:
        (row,) = document["collections"][name]
        assert "search_vector" not in row
    assert verify_export(document).collection_counts["contacts"] == 1


def test_restore_of_an_export_without_search_vectors_writes_plain_columns_only() -> None:
    contact_id = UUID("00000000-0000-7000-8000-0000000000c1")
    rows: dict[type[Any], list[Any]] = {
        ContactRow: [
            ContactRow(
                id=contact_id,
                owner_id=OWNER_ID,
                display_name="Klas Ekdahl",
                display_name_key="klas ekdahl",
                archived=False,
                version=1,
            )
        ]
    }
    document = OwnerExportService(FakeExportStore(rows)).export(
        Actor(user_id=OWNER_ID, scopes=frozenset())
    )
    target_owner = UUID("00000000-0000-7000-8000-000000000002")
    plan = build_restore_plan(document, target_owner)
    store = FakeRestoreStore()

    result = OwnerRestoreService(store).restore(
        document, target_owner_id=target_owner, expected_plan_checksum=plan.plan_checksum
    )

    assert result.imported_rows == 1
    restored = store.session.added[0]
    assert isinstance(restored, ContactRow)
    assert restored.display_name == "Klas Ekdahl"
    assert restored.owner_id == target_owner
    assert restored.search_vector is None


def domain_export_with_accent(accent: object) -> dict[str, Any]:
    """A current-head export whose single domain row carries the given accent value."""

    collections = empty_collections()
    collections["domains"] = [{**DOMAIN_ROW, "accent": accent}]
    document = build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )
    return reseal(document)


def test_a_current_export_with_a_forged_domain_accent_is_refused() -> None:
    document = domain_export_with_accent("neon")

    with pytest.raises(ExportRefused, match="invalid domain accent") as error:
        verify_export(document)

    # The error must not echo the rejected value back.
    assert "neon" not in str(error.value)


def test_a_domain_accent_from_the_current_head_verifies_plans_and_restores() -> None:
    document = domain_export_with_accent("green")
    target_owner = UUID("00000000-0000-7000-8000-000000000002")

    assert verify_export(document).collection_counts["domains"] == 1
    plan = build_restore_plan(document, target_owner)
    assert plan.status == "ready"
    store = FakeRestoreStore()

    result = OwnerRestoreService(store).restore(
        document, target_owner_id=target_owner, expected_plan_checksum=plan.plan_checksum
    )

    assert result.imported_rows == 1
    restored = store.session.added[0]
    assert isinstance(restored, DomainRow)
    assert restored.accent == "green"
    assert restored.owner_id == target_owner


class RecordingSession:
    def __init__(self) -> None:
        self.statements: list[str] = []

    def execute(self, statement: object) -> None:
        self.statements.append(str(statement))


def test_snapshot_transaction_sets_repeatable_read_before_anything_else() -> None:
    from sidekick.shared.persistence.stores.base import StoreBase

    session = RecordingSession()

    class Factory:
        def begin(self) -> "Factory":
            return self

        def __enter__(self) -> RecordingSession:
            return session

        def __exit__(self, *_exc: object) -> None:
            return None

    store = StoreBase(Factory())  # type: ignore[arg-type]

    assert store.snapshot_transaction(lambda s: s.statements.copy()) == [
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY DEFERRABLE"
    ]


def test_verify_restorable_accepts_a_closed_export_and_names_only_positions_when_it_refuses() -> (
    None
):
    assert verify_restorable(domain_event_export("unknown_future_kind")).owner_id == OWNER_ID

    document = domain_event_export("task")
    document["collections"]["task_status_history"] = [
        {
            **{column.name: None for column in TaskStatusHistoryRow.__table__.columns},
            "id": "00000000-0000-7000-8000-000000000030",
            "owner_id": str(OWNER_ID),
            "task_id": "00000000-0000-7000-8000-0000000000fe",
        }
    ]
    document["manifest"]["collection_counts"]["task_status_history"] = 1
    document["manifest"]["sha256"] = export_checksum(document)
    with pytest.raises(ExportRefused) as refused:
        verify_restorable(document)
    assert str(refused.value) == "export has unresolved references: task_status_history[0].task_id"


STEP_ID = UUID("00000000-0000-7000-8000-0000000000b1")
TASK_ID = UUID("00000000-0000-7000-8000-0000000000a1")
RUN_ID = UUID("00000000-0000-7000-8000-0000000000d1")
TARGET_OWNER = UUID("00000000-0000-7000-8000-000000000002")
SECRET = "the-owner-private-result-text"
AI_SPEC = {"spec_version": 1, "goal": "Summarise the notes"}
AI_TASK_FIELDS = frozenset(COLUMNS_ADDED_IN_FORMAT_8["tasks"])
PLAN_DIGEST = "a" * 64
MOMENT = datetime(2026, 11, 1, 10, 0, tzinfo=UTC)


def _ai_rows(*, run_state: str = "to_review") -> dict[type[Any], list[Any]]:
    """A Task with an approved AI plan, an AI Step and one run holding the owner's text."""

    return {
        TaskRow: [
            TaskRow(
                id=TASK_ID,
                owner_id=OWNER_ID,
                ai_possible_since=MOMENT,
                ai_plan_digest=PLAN_DIGEST,
                ai_plan_approved_at=MOMENT,
                ai_task_cap_microusd=2_000_000,
            )
        ],
        StepRow: [
            StepRow(
                id=STEP_ID,
                owner_id=OWNER_ID,
                task_id=TASK_ID,
                performer="ai",
                ai_spec=AI_SPEC,
            )
        ],
        AiStepRunRow: [
            AiStepRunRow(
                id=RUN_ID,
                owner_id=OWNER_ID,
                task_id=TASK_ID,
                step_id=STEP_ID,
                attempt=1,
                runner="server",
                state=run_state,
                plan_digest=PLAN_DIGEST,
                lease_until=MOMENT,
                result_text=SECRET,
                question="Which one?",
                answer="The first.",
                feedback="Shorter, please.",
            )
        ],
    }


def _ai_export(*, run_state: str = "to_review") -> dict[str, Any]:
    return OwnerExportService(FakeExportStore(_ai_rows(run_state=run_state))).export(
        Actor(user_id=OWNER_ID, scopes=frozenset())
    )


def _restored(document: dict[str, Any]) -> dict[type[Any], Any]:
    plan = build_restore_plan(document, TARGET_OWNER)
    store = FakeRestoreStore()
    OwnerRestoreService(store).restore(
        document, target_owner_id=TARGET_OWNER, expected_plan_checksum=plan.plan_checksum
    )
    written = store.session.added
    kinds = [type(row) for row in written]
    if AiStepRunRow in kinds:
        assert kinds.index(AiStepRunRow) > max(kinds.index(TaskRow), kinds.index(StepRow))
    return {type(row): row for row in written}


def test_the_ai_collection_follows_the_steps_and_tasks_it_refers_to() -> None:
    names = [source.name for source in EXPORT_SOURCES]

    assert names.index("ai_step_runs") > max(names.index("steps"), names.index("tasks"))
    assert {"performer", "ai_spec"} <= set(source_fields(SOURCES_BY_NAME["steps"]))
    assert set(source_fields(SOURCES_BY_NAME["tasks"])) >= AI_TASK_FIELDS


def test_an_export_with_ai_fields_round_trips_with_remapped_references() -> None:
    document = _ai_export(run_state="to_review")

    assert verify_restorable(document).owner_id == OWNER_ID
    task_row = document["collections"]["tasks"][0]
    assert task_row["ai_plan_digest"] == PLAN_DIGEST
    assert task_row["ai_task_cap_microusd"] == 2_000_000
    assert document["collections"]["steps"][0]["performer"] == "ai"
    assert document["collections"]["steps"][0]["ai_spec"] == AI_SPEC

    restored = _restored(document)
    task, step, run = restored[TaskRow], restored[StepRow], restored[AiStepRunRow]
    assert task.id == restore_id(TASK_ID, TARGET_OWNER, "tasks") != TASK_ID
    assert step.id == restore_id(STEP_ID, TARGET_OWNER, "steps")
    assert run.id == restore_id(RUN_ID, TARGET_OWNER, "ai_step_runs")
    assert (run.owner_id, run.task_id, run.step_id) == (TARGET_OWNER, task.id, step.id)
    assert step.task_id == task.id
    # What the owner wrote, and the performer and instruction, come back as they were.
    assert (run.result_text, run.question, run.answer, run.feedback) == (
        SECRET,
        "Which one?",
        "The first.",
        "Shorter, please.",
    )
    assert (step.performer, step.ai_spec) == ("ai", AI_SPEC)
    assert task.ai_possible_since == MOMENT
    assert run.state == "to_review"


def test_an_approved_ai_plan_is_not_restored_but_the_ai_mark_is() -> None:
    document = _ai_export()
    plan = build_restore_plan(document, TARGET_OWNER)

    task = _restored(document)[TaskRow]

    assert task.ai_plan_digest is None
    assert task.ai_plan_approved_at is None
    assert task.ai_task_cap_microusd is None
    assert task.ai_possible_since == MOMENT
    assert any("approved AI plan" in warning for warning in plan.warnings)


@pytest.mark.parametrize("state", ["queued", "running"])
def test_a_run_in_progress_is_restored_as_cancelled_without_a_lease(state: str) -> None:
    document = _ai_export(run_state=state)

    run = _restored(document)[AiStepRunRow]

    assert run.state == "cancelled"
    assert run.lease_until is None
    assert run.result_text == SECRET
    # The document itself is not changed by planning or restoring it.
    assert document["collections"]["ai_step_runs"][0]["state"] == state


@pytest.mark.parametrize("state", ["to_review", "needs_input", "failed", "accepted", "cancelled"])
def test_a_run_that_is_not_in_progress_keeps_its_state(state: str) -> None:
    assert _restored(_ai_export(run_state=state))[AiStepRunRow].state == state


@pytest.mark.parametrize("head", [HEAD_110, HEAD_111])
def test_a_format_7_export_is_still_read_and_restores_without_ai_data(head: str) -> None:
    current = _ai_export()
    document = as_format_7(current, head)

    assert "ai_step_runs" not in document["collections"]
    assert not AI_TASK_FIELDS & set(document["collections"]["tasks"][0])
    assert not {"performer", "ai_spec"} & set(document["collections"]["steps"][0])
    verification = verify_export(document)
    assert verification.collection_counts["ai_step_runs"] == 0
    assert verification.collection_counts["tasks"] == 1

    restored = _restored(document)

    assert AiStepRunRow not in restored
    assert restored[TaskRow].ai_plan_digest is None
    assert restored[StepRow].ai_spec is None


def test_a_format_7_export_cannot_carry_the_ai_collection_or_columns() -> None:
    with_collection = as_format_7(_ai_export())
    with_collection["collections"]["ai_step_runs"] = []
    with_collection["manifest"]["collection_counts"]["ai_step_runs"] = 0
    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(with_collection))

    with_column = as_format_7(_ai_export())
    with_column["collections"]["steps"][0]["performer"] = "owner"
    with pytest.raises(ExportRefused, match="unexpected row shape"):
        verify_export(reseal(with_column))


def test_a_current_export_must_carry_the_ai_columns_and_collection() -> None:
    document = _ai_export()
    del document["collections"]["tasks"][0]["ai_plan_digest"]
    with pytest.raises(ExportRefused, match="unexpected row shape"):
        verify_export(reseal(document))

    document = _ai_export()
    del document["collections"]["ai_step_runs"]
    del document["manifest"]["collection_counts"]["ai_step_runs"]
    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(reseal(document))


def _document_with_one_step(**fields: object) -> dict[str, Any]:
    collections = empty_collections()
    step = {field: None for field in source_fields(SOURCES_BY_NAME["steps"])}
    collections["steps"] = [{**step, "owner_id": str(OWNER_ID), "performer": "owner", **fields}]
    return build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 8, 29, 12, 0, tzinfo=UTC)
    )


@pytest.mark.parametrize(
    "fields",
    [
        {"performer": "ai", "ai_spec": None},
        {"performer": "owner", "ai_spec": {"goal": SECRET}},
        {"performer": "robot", "ai_spec": None},
        {"performer": None, "ai_spec": None},
        {"performer": 7, "ai_spec": {"goal": SECRET}},
    ],
)
def test_a_step_whose_performer_and_instruction_disagree_is_refused_without_its_content(
    fields: dict[str, object],
) -> None:
    document = _document_with_one_step(**fields)

    for refuse in (
        lambda: build_restore_plan(document, OWNER_ID),
        lambda: verify_restorable(document),
    ):
        with pytest.raises(ExportRefused, match=r"steps\[0\]: performer") as refused:
            refuse()
        assert SECRET not in str(refused.value)
        assert "robot" not in str(refused.value)


@pytest.mark.parametrize(
    "spec",
    [
        {"spec_version": 1, "goal": SECRET, "effects": "send"},
        {"spec_version": 1, "goal": SECRET, "unknown_field": True},
        {"spec_version": 2, "goal": SECRET},
        {"spec_version": 1, "goal": ""},
        {"spec_version": 1, "goal": SECRET, "capabilities": ["code"], "runner": "server"},
        "not an object",
    ],
)
def test_a_step_with_an_invalid_ai_spec_is_refused_without_its_content(spec: object) -> None:
    document = _document_with_one_step(performer="ai", ai_spec=spec)

    for refuse in (
        lambda: build_restore_plan(document, OWNER_ID),
        lambda: verify_restorable(document),
    ):
        with pytest.raises(ExportRefused, match=r"invalid AI spec: steps\[0\]: ai_spec") as refused:
            refuse()
        assert SECRET not in str(refused.value)


def test_a_consistent_ai_step_is_planned() -> None:
    document = _document_with_one_step(performer="ai", ai_spec=AI_SPEC)

    assert build_restore_plan(document, OWNER_ID).status == "ready"
    assert build_restore_plan(_document_with_one_step(), OWNER_ID).status == "ready"


def test_the_owners_ai_text_never_reaches_the_plan_or_a_refusal() -> None:
    document = _ai_export()
    plan = build_restore_plan(document, TARGET_OWNER)

    assert SECRET not in json.dumps(plan.as_dict())

    document["collections"]["ai_step_runs"][0]["step_id"] = "00000000-0000-7000-8000-0000000000ee"
    with pytest.raises(ExportRefused) as refused:
        verify_restorable(reseal(document))
    assert SECRET not in str(refused.value)
    assert str(refused.value) == "export has unresolved references: ai_step_runs[0].step_id"
