"""Communication matters and drafts in the owner export (from format 13): the collections, the ids
a restore rewrites, the links that are cleared when their record is not in the export, the refusal
of two open drafts for one matter, and the older formats that have none."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from sidekick.owner_export.catalogue import (
    COLLECTIONS_ADDED_IN_FORMAT_13,
    EXPORT_FORMAT_VERSION,
    EXPORT_SOURCES,
    FORMAT_WITHOUT_COMMUNICATIONS,
    SOURCES_BY_NAME,
    ExportRefused,
    source_fields,
)
from sidekick.owner_export.document import build_export_document, export_checksum, verify_export
from sidekick.owner_export.restore_plan import build_restore_plan, verify_restorable
from sidekick.owner_export.restore_remap import remapped_restore_rows, restore_source_order
from tests.support.older_export_formats import as_format_9, as_format_11, as_format_12

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")
TARGET_ID = UUID("00000000-0000-7000-8000-0000000000aa")
CONTACT_ID = UUID("00000000-0000-7000-8000-000000000011")
PROJECT_ID = UUID("00000000-0000-7000-8000-000000000012")
TASK_ID = UUID("00000000-0000-7000-8000-000000000013")
ITEM_ID = UUID("00000000-0000-7000-8000-000000000041")
DRAFT_ID = UUID("00000000-0000-7000-8000-000000000051")
STAMP = "2026-12-01T09:00:00+00:00"
TITLE = "Answer the landlord about the deposit"
BODY = "Thanks, I will transfer the deposit on Friday."


def _blank(collection: str, record_id: UUID) -> dict[str, object]:
    """A row of `collection` with only its id and owner set: enough for a link to resolve."""

    row: dict[str, object] = {field: None for field in source_fields(SOURCES_BY_NAME[collection])}
    return {**row, "id": str(record_id), "owner_id": str(OWNER_ID)}


def _item(**overrides: object) -> dict[str, object]:
    return {
        "id": str(ITEM_ID),
        "owner_id": str(OWNER_ID),
        "title": TITLE,
        "note": "Waiting on the landlord's figures.",
        "attention": "owner",
        "responsibility": "owner",
        "state": "open",
        "deferred_until": None,
        "resolved_at": None,
        "follow_up_on": "2026-12-05",
        "contact_id": None,
        "project_id": None,
        "task_id": None,
        "created_by": "owner",
        "version": 4,
        "created_at": STAMP,
        "updated_at": STAMP,
        "changed_at": STAMP,
        "trashed_at": None,
        **overrides,
    }


def _draft(**overrides: object) -> dict[str, object]:
    return {
        "id": str(DRAFT_ID),
        "owner_id": str(OWNER_ID),
        "item_id": str(ITEM_ID),
        "body": BODY,
        "destination_label": "Email to the landlord",
        "state": "editing",
        "last_edited_by": "assistant",
        "closed_at": None,
        "version": 2,
        "created_at": STAMP,
        "updated_at": STAMP,
        **overrides,
    }


def _reseal(document: dict[str, Any]) -> dict[str, Any]:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)
    return document


def _document(
    items: list[dict[str, object]] | None = None,
    drafts: list[dict[str, object]] | None = None,
    **others: list[dict[str, object]],
) -> dict[str, Any]:
    collections: dict[str, list[Any]] = {s.name: [] for s in EXPORT_SOURCES}
    collections["communication_items"] = [_item()] if items is None else items
    collections["communication_drafts"] = [_draft()] if drafts is None else drafts
    collections.update(others)
    return build_export_document(
        OWNER_ID, collections, exported_at=datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    )


def test_the_export_carries_the_matters_and_drafts_of_format_13() -> None:
    assert EXPORT_FORMAT_VERSION == 13
    assert {"communication_items", "communication_drafts"} == COLLECTIONS_ADDED_IN_FORMAT_13
    assert FORMAT_WITHOUT_COMMUNICATIONS == 12
    names = [source.name for source in EXPORT_SOURCES]
    assert names.index("communication_items") < names.index("communication_drafts")

    document = _document()

    assert document["format_version"] == 13
    counts = verify_export(document).collection_counts
    assert (counts["communication_items"], counts["communication_drafts"]) == (1, 1)
    verify_restorable(document)


def test_a_restore_rewrites_the_ids_and_keeps_the_version_and_the_change_stamp() -> None:
    rows = remapped_restore_rows(_document(), TARGET_ID)

    [item] = rows["communication_items"]
    [draft] = rows["communication_drafts"]
    assert item["id"] != ITEM_ID
    assert item["owner_id"] == TARGET_ID
    assert (item["title"], item["version"], item["trashed_at"]) == (TITLE, 4, None)
    assert item["changed_at"] == datetime.fromisoformat(STAMP)
    assert draft["id"] != DRAFT_ID
    assert draft["owner_id"] == TARGET_ID
    assert draft["item_id"] == item["id"]
    assert (draft["body"], draft["version"]) == (BODY, 2)


def test_a_trashed_matter_is_exported_and_restored_with_its_trash_stamp() -> None:
    trashed = "2026-11-30T08:00:00+00:00"
    document = _document(items=[_item(trashed_at=trashed)])

    verify_restorable(document)
    [item] = remapped_restore_rows(document, TARGET_ID)["communication_items"]

    assert item["trashed_at"] == datetime.fromisoformat(trashed)


def test_the_links_of_a_matter_follow_the_restored_contact_project_and_task() -> None:
    document = _document(
        items=[_item(contact_id=str(CONTACT_ID), project_id=str(PROJECT_ID), task_id=str(TASK_ID))],
        contacts=[_blank("contacts", CONTACT_ID)],
        projects=[_blank("projects", PROJECT_ID)],
        tasks=[_blank("tasks", TASK_ID)],
    )

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready"
    assert not any("cleared" in warning for warning in plan.warnings)
    [item] = rows["communication_items"]
    assert item["contact_id"] == rows["contacts"][0]["id"] != CONTACT_ID
    assert item["project_id"] == rows["projects"][0]["id"] != PROJECT_ID
    assert item["task_id"] == rows["tasks"][0]["id"] != TASK_ID


def test_the_matters_are_written_after_what_they_link_to_and_the_drafts_after_the_matters() -> None:
    document = _document(
        items=[_item(contact_id=str(CONTACT_ID), project_id=str(PROJECT_ID), task_id=str(TASK_ID))],
        contacts=[_blank("contacts", CONTACT_ID)],
        projects=[_blank("projects", PROJECT_ID)],
        tasks=[_blank("tasks", TASK_ID)],
    )

    order = [source.name for source in restore_source_order(document["collections"])]

    for before in ("contacts", "projects", "tasks"):
        assert order.index(before) < order.index("communication_items")
    assert order.index("communication_items") < order.index("communication_drafts")


def test_a_link_to_a_record_that_is_not_in_the_export_is_cleared_and_counted_not_blocking() -> None:
    document = _document(items=[_item(task_id=str(TASK_ID), contact_id=str(CONTACT_ID))])

    plan = build_restore_plan(document, TARGET_ID)
    [item] = remapped_restore_rows(document, TARGET_ID)["communication_items"]

    assert plan.status == "ready", plan.unresolved_references
    assert item["task_id"] is None
    assert item["contact_id"] is None
    assert item["project_id"] is None
    assert any(warning.startswith("2 link(s)") for warning in plan.warnings)
    assert TITLE not in str(plan.as_dict())
    verify_restorable(document)


def test_a_draft_of_a_matter_that_is_not_in_the_export_still_blocks_the_plan() -> None:
    document = _document(items=[])

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("communication_drafts[0].item_id",)


def test_the_plan_counts_the_collections_and_holds_none_of_the_text() -> None:
    plan = build_restore_plan(_document(), TARGET_ID)

    counts = {c.name: c.row_count for c in plan.collections}
    assert (counts["communication_items"], counts["communication_drafts"]) == (1, 1)
    assert TITLE not in str(plan.as_dict())
    assert BODY not in str(plan.as_dict())


def test_two_open_drafts_for_one_matter_are_refused_by_position_and_never_by_content() -> None:
    second = _draft(id=str(UUID(int=DRAFT_ID.int + 1)), body="SECRET-BODY")
    document = _document(drafts=[_draft(), second])

    with pytest.raises(ExportRefused, match=r"communication_drafts\[1\]") as refused:
        build_restore_plan(document, TARGET_ID)

    assert "SECRET-BODY" not in str(refused.value)


def test_a_closed_draft_may_sit_beside_the_open_one() -> None:
    closed = _draft(id=str(UUID(int=DRAFT_ID.int + 1)), closed_at=STAMP, state="cancelled")
    document = _document(drafts=[closed, _draft()])

    assert build_restore_plan(document, TARGET_ID).status == "ready"


def test_the_formats_before_have_no_matters_and_restore_without_them() -> None:
    for older, version in (
        (as_format_12(_document()), 12),
        (as_format_11(_document()), 11),
        (as_format_9(_document()), 9),
    ):
        assert older["format_version"] == version
        assert not COLLECTIONS_ADDED_IN_FORMAT_13 & set(older["collections"])
        verify_export(older)
        assert build_restore_plan(older, TARGET_ID).status == "ready"
        rows = remapped_restore_rows(older, TARGET_ID)
        assert all(rows[name] == [] for name in COLLECTIONS_ADDED_IN_FORMAT_13)


@pytest.mark.parametrize("head", ["123_ready_conversations", "124_journal_attachment_details"])
def test_a_format_12_export_is_read_at_either_of_its_heads(head: str) -> None:
    verify_export(as_format_12(_document(), head))


def test_a_format_12_export_is_not_read_at_the_new_head() -> None:
    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export(as_format_12(_document(), "125_communications"))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_13))
def test_a_current_export_must_carry_each_collection(name: str) -> None:
    document = _document()
    del document["collections"][name]
    del document["manifest"]["collection_counts"][name]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(document))


def test_an_older_export_cannot_carry_the_collections() -> None:
    older = as_format_12(_document())
    older["collections"]["communication_items"] = []
    older["manifest"]["collection_counts"]["communication_items"] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(older))


@pytest.mark.parametrize("name", ["communication_items", "communication_drafts"])
def test_a_row_of_another_owner_is_refused(name: str) -> None:
    document = _document()
    document["collections"][name][0]["owner_id"] = str(TARGET_ID)

    with pytest.raises(ExportRefused, match="crosses the owner boundary"):
        verify_export(_reseal(document))


def test_the_catalogue_lists_both_tables_by_name() -> None:
    assert SOURCES_BY_NAME["communication_items"].row_type.__table__.name == "communication_items"
    assert SOURCES_BY_NAME["communication_drafts"].row_type.__table__.name == "communication_drafts"
