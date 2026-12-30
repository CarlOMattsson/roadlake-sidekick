"""The priority board, the priorities and their links (format 15): the collections, the ids a
restore rewrites, the successor pointer between priorities, the links that are dropped when their
record is not in the export, the refusal of two priorities in one slot and of inconsistent links,
the older formats that have none, and that no plan or refusal repeats what the owner wrote."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from sidekick.owner_export.catalogue import (
    ACCEPTED_SCHEMA_HEADS_BY_FORMAT,
    COLLECTIONS_ADDED_IN_FORMAT_15,
    EXPORT_FORMAT_VERSION,
    EXPORT_SOURCES,
    FORMAT_WITHOUT_ATTACHMENTS,
    FORMAT_WITHOUT_AUTOMATION_PRIORITIES,
    FORMAT_WITHOUT_DELIVERIES,
    FORMAT_WITHOUT_LIBRARY,
    FORMAT_WITHOUT_PRIORITIES,
    SCHEMA_HEAD,
    SOURCES_BY_NAME,
    ExportRefused,
    source_fields,
)
from sidekick.owner_export.document import build_export_document, export_checksum, verify_export
from sidekick.owner_export.restore_plan import build_restore_plan, verify_restorable
from sidekick.owner_export.restore_remap import remapped_restore_rows, restore_source_order
from tests.support.older_export_formats import (
    as_format_9,
    as_format_12,
    as_format_13,
    as_format_14,
)

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")
TARGET_ID = UUID("00000000-0000-7000-8000-0000000000aa")
DOMAIN_ID = UUID("00000000-0000-7000-8000-000000000011")
PROJECT_ID = UUID("00000000-0000-7000-8000-000000000012")
PROCESS_ID = UUID("00000000-0000-7000-8000-000000000013")
CONTACT_ID = UUID("00000000-0000-7000-8000-000000000014")
TASK_ID = UUID("00000000-0000-7000-8000-000000000015")
FIRST_ID = UUID("00000000-0000-7000-8000-000000000041")
SECOND_ID = UUID("00000000-0000-7000-8000-000000000042")
THIRD_ID = UUID("00000000-0000-7000-8000-000000000043")
STAMP = "2026-12-01T09:00:00+00:00"
LATER = "2026-12-01T10:00:00+00:00"
TITLE = "Finish the move"
NOTE = "SECRET-NOTE about the landlord"
INTERPRETATION = "SECRET-READING of the entry"
RECORD_IDS = {
    "domain_id": ("domains", DOMAIN_ID),
    "project_id": ("projects", PROJECT_ID),
    "process_id": ("processes", PROCESS_ID),
    "contact_id": ("contacts", CONTACT_ID),
    "task_id": ("tasks", TASK_ID),
}


def _blank(collection: str, record_id: UUID) -> dict[str, object]:
    """A row of `collection` with only its id and owner set: enough for a link to resolve."""

    row: dict[str, object] = {field: None for field in source_fields(SOURCES_BY_NAME[collection])}
    return {**row, "id": str(record_id), "owner_id": str(OWNER_ID)}


def _board(**overrides: object) -> dict[str, object]:
    return {
        "owner_id": str(OWNER_ID),
        "version": 7,
        "reviewed_at": LATER,
        "created_at": STAMP,
        "updated_at": LATER,
        **overrides,
    }


def _priority(**overrides: object) -> dict[str, object]:
    return {
        "id": str(FIRST_ID),
        "owner_id": str(OWNER_ID),
        "tier": "top",
        "position": 1,
        "title": TITLE,
        "note": NOTE,
        "interpretation": INTERPRETATION,
        "written_by": "you",
        "active_from": STAMP,
        "active_until": None,
        "ended_reason": None,
        "succeeded_by": None,
        **overrides,
    }


def _link(
    priority_id: UUID = FIRST_ID,
    position: int = 1,
    field: str = "domain_id",
    record_id: UUID = DOMAIN_ID,
    status: str = "unverified",
    **overrides: object,
) -> dict[str, object]:
    """A link row of a priority: it names exactly one record, in the column `field`."""

    row: dict[str, object] = {
        "priority_id": str(priority_id),
        "position": position,
        "owner_id": str(OWNER_ID),
        "domain_id": None,
        "project_id": None,
        "process_id": None,
        "contact_id": None,
        "task_id": None,
        "status": status,
    }
    row[field] = str(record_id)
    return {**row, **overrides}


def _closed(**overrides: object) -> dict[str, object]:
    """A priority whose period ended: it was moved to another tier and succeeded by the second."""

    values: dict[str, object] = {
        "id": str(THIRD_ID),
        "active_until": LATER,
        "ended_reason": "moved",
        "succeeded_by": str(SECOND_ID),
        **overrides,
    }
    return _priority(**values)


def _reseal(document: dict[str, Any]) -> dict[str, Any]:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)
    return document


def _document(
    boards: list[dict[str, object]] | None = None,
    priorities: list[dict[str, object]] | None = None,
    links: list[dict[str, object]] | None = None,
    **others: list[dict[str, object]],
) -> dict[str, Any]:
    collections: dict[str, list[Any]] = {s.name: [] for s in EXPORT_SOURCES}
    collections["priority_boards"] = [_board()] if boards is None else boards
    collections["priorities"] = [_priority()] if priorities is None else priorities
    collections["priority_links"] = [] if links is None else links
    collections.update(others)
    return build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    )


def test_the_export_carries_the_board_the_priorities_and_the_links_of_format_15() -> None:
    assert {"priority_boards", "priorities", "priority_links"} == COLLECTIONS_ADDED_IN_FORMAT_15
    assert FORMAT_WITHOUT_PRIORITIES == 14
    names = [source.name for source in EXPORT_SOURCES]
    assert (
        names.index("priority_boards") < names.index("priorities") < names.index("priority_links")
    )

    document = _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])

    assert document["format_version"] == EXPORT_FORMAT_VERSION
    counts = verify_export(document).collection_counts
    assert (counts["priority_boards"], counts["priorities"], counts["priority_links"]) == (1, 1, 1)
    verify_restorable(document)


def test_the_catalogue_lists_the_three_tables_by_name_and_redacts_nothing() -> None:
    for name in ("priority_boards", "priorities", "priority_links"):
        assert SOURCES_BY_NAME[name].row_type.__table__.name == name
        assert not SOURCES_BY_NAME[name].redacted_fields


def test_a_priority_row_has_no_link_columns_and_carries_the_interpretation() -> None:
    fields = set(source_fields(SOURCES_BY_NAME["priorities"]))

    assert "interpretation" in fields
    assert not fields & set(RECORD_IDS)
    assert set(source_fields(SOURCES_BY_NAME["priority_links"])) == {
        "priority_id",
        "position",
        "owner_id",
        "status",
        *RECORD_IDS,
    }


def test_the_head_and_the_heads_each_format_keeps() -> None:
    assert SCHEMA_HEAD == "142_triage_runs"
    # Migration 140 adds the health collections, which format 21 exports.
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[EXPORT_FORMAT_VERSION] == {
        "140_health_data",
        "141_audit_communication_turn_index",
        SCHEMA_HEAD,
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


def test_the_links_come_after_the_priorities_and_the_records_they_name() -> None:
    document = _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])

    order = [source.name for source in restore_source_order(document["collections"])]

    assert (
        order.index("priority_boards") < order.index("priorities") < order.index("priority_links")
    )
    assert order.index("domains") < order.index("priority_links")


def test_a_restore_rewrites_the_owner_and_the_ids_and_keeps_the_position_and_the_stamps() -> None:
    document = _document(
        priorities=[
            _priority(),
            _priority(id=str(SECOND_ID), tier="important", position=2, title="Learn Swedish"),
            _closed(),
        ]
    )

    rows = remapped_restore_rows(document, TARGET_ID)

    [board] = rows["priority_boards"]
    assert board["owner_id"] == TARGET_ID
    assert board["version"] == 7
    assert board["reviewed_at"] == datetime.fromisoformat(LATER)
    first, second, closed = rows["priorities"]
    assert {first["id"], second["id"], closed["id"]}.isdisjoint({FIRST_ID, SECOND_ID, THIRD_ID})
    assert len({first["id"], second["id"], closed["id"]}) == 3
    assert all(row["owner_id"] == TARGET_ID for row in rows["priorities"])
    assert (first["tier"], first["position"], first["title"], first["note"]) == (
        "top",
        1,
        TITLE,
        NOTE,
    )
    assert (second["tier"], second["position"]) == ("important", 2)
    assert first["active_until"] is None
    assert first["active_from"] == datetime.fromisoformat(STAMP)


def test_the_successor_of_a_closed_priority_is_the_restored_id_of_that_priority() -> None:
    document = _document(
        priorities=[_priority(id=str(SECOND_ID), tier="important", position=1), _closed()]
    )

    rows = remapped_restore_rows(document, TARGET_ID)

    [second, closed] = rows["priorities"]
    assert closed["succeeded_by"] == second["id"]
    assert closed["succeeded_by"] != SECOND_ID
    assert (closed["ended_reason"], closed["active_until"]) == (
        "moved",
        datetime.fromisoformat(LATER),
    )
    assert second["succeeded_by"] is None


def test_a_successor_that_is_not_in_the_export_blocks_the_plan() -> None:
    document = _document(priorities=[_closed()])

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("priorities[0].succeeded_by",)
    with pytest.raises(ExportRefused, match=r"priorities\[0\]\.succeeded_by"):
        verify_restorable(document)


def test_the_links_of_a_priority_follow_the_restored_records_and_keep_position_and_status() -> None:
    document = _document(
        priorities=[_priority(), _priority(id=str(SECOND_ID), tier="important")],
        links=[
            _link(FIRST_ID, 1, "domain_id", DOMAIN_ID, "verified"),
            _link(FIRST_ID, 2, "project_id", PROJECT_ID),
            _link(FIRST_ID, 3, "process_id", PROCESS_ID, "verified"),
            _link(SECOND_ID, 1, "contact_id", CONTACT_ID),
            _link(SECOND_ID, 2, "task_id", TASK_ID),
        ],
        domains=[_blank("domains", DOMAIN_ID)],
        projects=[_blank("projects", PROJECT_ID)],
        processes=[_blank("processes", PROCESS_ID)],
        contacts=[_blank("contacts", CONTACT_ID)],
        tasks=[_blank("tasks", TASK_ID)],
    )

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready", plan.unresolved_references
    assert not any("link(s)" in warning for warning in plan.warnings)
    first, second = rows["priorities"]
    assert first["interpretation"] == INTERPRETATION
    links = rows["priority_links"]
    assert [(link["priority_id"], link["position"], link["status"]) for link in links] == [
        (first["id"], 1, "verified"),
        (first["id"], 2, "unverified"),
        (first["id"], 3, "verified"),
        (second["id"], 1, "unverified"),
        (second["id"], 2, "unverified"),
    ]
    assert first["id"] != FIRST_ID
    assert all(link["owner_id"] == TARGET_ID for link in links)
    for link, (field, (collection, old_id)) in zip(links, RECORD_IDS.items(), strict=True):
        [target] = rows[collection]
        assert link[field] == target["id"] != old_id
        assert [name for name in RECORD_IDS if link[name] is not None] == [field]


@pytest.mark.parametrize("field", list(RECORD_IDS))
def test_a_link_to_a_record_that_is_not_in_the_export_is_dropped_and_the_priority_stays(
    field: str,
) -> None:
    document = _document(
        links=[
            _link(FIRST_ID, 1, field, CONTACT_ID),
            _link(FIRST_ID, 2, "domain_id", DOMAIN_ID, "verified"),
        ],
        domains=[_blank("domains", DOMAIN_ID)],
    )
    kept_field = "domain_id"

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready", plan.unresolved_references
    assert any(warning.startswith("1 priority link(s)") for warning in plan.warnings)
    [priority] = rows["priorities"]
    assert (priority["title"], priority["tier"], priority["position"]) == (TITLE, "top", 1)
    [link] = rows["priority_links"]
    assert (link["position"], link["status"], link[kept_field]) == (
        2,
        "verified",
        rows["domains"][0]["id"],
    )
    verify_restorable(document)


def test_a_link_to_a_record_that_is_not_in_the_export_leaves_no_link_row() -> None:
    document = _document(links=[_link(FIRST_ID, 1, "contact_id", CONTACT_ID)])

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "ready"
    assert remapped_restore_rows(document, TARGET_ID)["priority_links"] == []


def test_a_link_to_a_priority_that_is_not_in_the_export_blocks_the_plan() -> None:
    document = _document(
        links=[_link(SECOND_ID, 1, "domain_id", DOMAIN_ID)],
        domains=[_blank("domains", DOMAIN_ID)],
    )

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("priority_links[0].priority_id",)
    with pytest.raises(ExportRefused, match=r"priority_links\[0\]\.priority_id"):
        verify_restorable(document)


def test_two_links_in_one_position_of_a_priority_are_refused_by_row_position() -> None:
    document = _document(
        links=[
            _link(FIRST_ID, 1, "domain_id", DOMAIN_ID),
            _link(FIRST_ID, 1, "project_id", PROJECT_ID),
        ],
        domains=[_blank("domains", DOMAIN_ID)],
        projects=[_blank("projects", PROJECT_ID)],
    )

    with pytest.raises(ExportRefused, match=r"priority_links\[1\]"):
        build_restore_plan(document, TARGET_ID)


def test_more_than_three_links_of_a_priority_are_refused_by_row_position() -> None:
    document = _document(
        links=[
            *(_link(FIRST_ID, number) for number in (1, 2, 3)),
            _link(FIRST_ID, 3),
        ],
        domains=[_blank("domains", DOMAIN_ID)],
    )

    with pytest.raises(ExportRefused, match=r"more than three links: priority_links\[3\]"):
        build_restore_plan(document, TARGET_ID)


def test_the_links_of_two_priorities_may_share_a_position() -> None:
    document = _document(
        priorities=[_priority(), _priority(id=str(SECOND_ID), tier="important")],
        links=[_link(FIRST_ID, 1), _link(SECOND_ID, 1)],
        domains=[_blank("domains", DOMAIN_ID)],
    )

    assert build_restore_plan(document, TARGET_ID).status == "ready"


@pytest.mark.parametrize(
    "bad",
    [
        {"position": 0},
        {"position": 4},
        {"position": True},
        {"status": "confirmed"},
        {"project_id": str(PROJECT_ID)},
        {"domain_id": None},
    ],
)
def test_a_link_the_database_would_refuse_is_refused_by_row_position(
    bad: dict[str, object],
) -> None:
    document = _document(
        links=[{**_link(), **bad}],
        domains=[_blank("domains", DOMAIN_ID)],
        projects=[_blank("projects", PROJECT_ID)],
    )

    with pytest.raises(ExportRefused, match=r"priority_links\[0\]"):
        build_restore_plan(document, TARGET_ID)


def test_the_plan_and_a_refusal_hold_counts_and_positions_and_never_what_the_owner_wrote() -> None:
    plan = build_restore_plan(_document(links=[_link()]), TARGET_ID)
    assert any("priority link(s)" in warning for warning in plan.warnings)
    for secret in (NOTE, TITLE, INTERPRETATION):
        assert secret not in str(plan.as_dict())

    duplicate = _document(priorities=[_priority(), _priority(id=str(SECOND_ID))])
    with pytest.raises(ExportRefused) as refused:
        build_restore_plan(duplicate, TARGET_ID)
    for secret in (NOTE, TITLE, INTERPRETATION):
        assert secret not in str(refused.value)


def test_two_priorities_in_force_in_one_slot_are_refused_by_position() -> None:
    document = _document(priorities=[_priority(), _priority(id=str(SECOND_ID))])

    with pytest.raises(ExportRefused, match=r"priorities\[1\]"):
        build_restore_plan(document, TARGET_ID)


def test_a_closed_priority_may_sit_beside_the_one_in_force_in_the_same_slot() -> None:
    document = _document(
        priorities=[
            _closed(succeeded_by=str(FIRST_ID)),
            _priority(),
            _priority(
                id=str(UUID(int=THIRD_ID.int + 1)),
                active_until=LATER,
                ended_reason="removed",
            ),
        ]
    )

    assert build_restore_plan(document, TARGET_ID).status == "ready"


def test_priorities_without_a_board_row_or_with_two_are_refused() -> None:
    with pytest.raises(ExportRefused, match="without a priority board row"):
        build_restore_plan(_document(boards=[]), TARGET_ID)
    with pytest.raises(ExportRefused, match="more than one priority board row"):
        build_restore_plan(_document(boards=[_board(), _board()]), TARGET_ID)


def test_a_board_without_priorities_restores() -> None:
    document = _document(priorities=[])

    assert build_restore_plan(document, TARGET_ID).status == "ready"
    assert len(remapped_restore_rows(document, TARGET_ID)["priority_boards"]) == 1


def test_the_formats_before_have_no_priorities_and_restore_without_them() -> None:
    def current() -> dict[str, Any]:
        return _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])

    for older, version in (
        (as_format_14(current()), 14),
        (as_format_13(current()), 13),
        (as_format_12(current()), 12),
        (as_format_9(current()), 9),
    ):
        assert older["format_version"] == version
        assert not COLLECTIONS_ADDED_IN_FORMAT_15 & set(older["collections"])
        verify_export(older)
        assert build_restore_plan(older, TARGET_ID).status == "ready"
        rows = remapped_restore_rows(older, TARGET_ID)
        assert all(rows[name] == [] for name in COLLECTIONS_ADDED_IN_FORMAT_15)


def test_a_format_14_export_is_read_only_at_its_own_head() -> None:
    verify_export(as_format_14(_document(), "127_communications_sources"))
    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export(as_format_14(_document(), "128_priorities"))
    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export({**_document(), "schema_head": "127_communications_sources"})


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_15))
def test_a_current_export_must_carry_each_collection(name: str) -> None:
    document = _document()
    del document["collections"][name]
    del document["manifest"]["collection_counts"][name]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(document))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_15))
def test_an_older_export_cannot_carry_the_collections(name: str) -> None:
    older = as_format_14(_document())
    older["collections"][name] = []
    older["manifest"]["collection_counts"][name] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(older))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_15))
def test_a_row_of_another_owner_is_refused(name: str) -> None:
    document = _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])
    document["collections"][name][0]["owner_id"] = str(TARGET_ID)

    with pytest.raises(ExportRefused, match="crosses the owner boundary"):
        verify_export(_reseal(document))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_15))
def test_a_row_with_a_missing_or_extra_field_is_refused(name: str) -> None:
    dropped = {"priority_boards": "version", "priorities": "title", "priority_links": "status"}
    missing = _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])
    del missing["collections"][name][0][dropped[name]]
    extra = _document(links=[_link()], domains=[_blank("domains", DOMAIN_ID)])
    extra["collections"][name][0]["unexpected"] = 1

    for document in (missing, extra):
        with pytest.raises(ExportRefused, match="unexpected row shape"):
            verify_export(_reseal(document))
