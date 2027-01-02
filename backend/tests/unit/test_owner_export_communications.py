"""Communication matters and drafts in the owner export (from format 13) and the source columns and
reviews of format 14: the collections, the ids a restore rewrites, the links that are cleared when
their record is not in the export, the refusal of two open drafts for one matter, the older formats
that have none, and the temporary source text, which is never exported."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from sidekick.owner_export.catalogue import (
    COLLECTIONS_ADDED_IN_FORMAT_13,
    COLLECTIONS_ADDED_IN_FORMAT_14,
    COLUMNS_ADDED_IN_FORMAT_14,
    EXCLUDED_COLLECTIONS,
    EXPORT_FORMAT_VERSION,
    EXPORT_SOURCES,
    FORMAT_WITHOUT_COMMUNICATION_SOURCES,
    FORMAT_WITHOUT_COMMUNICATIONS,
    SOURCES_BY_NAME,
    TABLE_TO_SOURCE,
    ExportRefused,
    excluded_collections_for,
    source_fields,
)
from sidekick.owner_export.document import build_export_document, export_checksum, verify_export
from sidekick.owner_export.restore_plan import build_restore_plan, verify_restorable
from sidekick.owner_export.restore_remap import remapped_restore_rows, restore_source_order
from sidekick.shared.persistence.models import CommunicationSourceContextRow
from tests.support.older_export_formats import (
    as_format_9,
    as_format_11,
    as_format_12,
    as_format_13,
    as_format_16,
    as_format_18,
)

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")
TARGET_ID = UUID("00000000-0000-7000-8000-0000000000aa")
CONTACT_ID = UUID("00000000-0000-7000-8000-000000000011")
PROJECT_ID = UUID("00000000-0000-7000-8000-000000000012")
TASK_ID = UUID("00000000-0000-7000-8000-000000000013")
REFERENCE_ID = UUID("00000000-0000-7000-8000-000000000014")
REVIEW_ID = UUID("00000000-0000-7000-8000-000000000061")
DELIVERY_ID = UUID("00000000-0000-7000-8000-000000000071")
DIGEST = "a" * 64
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
        "source_kind": "manual",
        "account_label": None,
        "source_reference_id": None,
        "last_checked_at": None,
        "review_id": None,
        "resolution": None,
        **overrides,
    }


def _review(**overrides: object) -> dict[str, object]:
    return {
        "id": str(REVIEW_ID),
        "owner_id": str(OWNER_ID),
        "source_kind": "slack",
        "account_label": "Slack work",
        "started_at": STAMP,
        "window_from": "2026-11-24T09:00:00+00:00",
        "window_to": STAMP,
        "scope_note": "Direct messages and two channels",
        "not_accessed_note": "One private channel was out of reach",
        "item_count": 3,
        **overrides,
    }


def _sourced_item(**overrides: object) -> dict[str, object]:
    return _item(
        source_kind="slack",
        account_label="Slack work",
        source_reference_id=str(REFERENCE_ID),
        last_checked_at=STAMP,
        review_id=str(REVIEW_ID),
        **overrides,
    )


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
        "provider": None,
        "account_label": None,
        "recipients": [],
        "subject": None,
        "reply_reference_id": None,
        "approved_digest": None,
        "approved_at": None,
        "body_purged_at": None,
        "delivery_mode": "send",
        "attachments": [],
        **overrides,
    }


def _approved_draft(state: str, **overrides: object) -> dict[str, object]:
    return _draft(
        state=state,
        provider="gmail",
        recipients=["landlord@example.test"],
        approved_digest=DIGEST,
        approved_at=STAMP,
        **overrides,
    )


def _delivery(**overrides: object) -> dict[str, object]:
    return {
        "id": str(DELIVERY_ID),
        "owner_id": str(OWNER_ID),
        "draft_id": str(DRAFT_ID),
        "digest": DIGEST,
        "client_id": "client-1",
        "started_at": STAMP,
        "outcome": "pending",
        "outcome_at": None,
        "evidence": None,
        "message_reference_id": None,
        "error_code": None,
        "drafted_at": None,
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
    assert {"communication_items", "communication_drafts"} == COLLECTIONS_ADDED_IN_FORMAT_13
    assert FORMAT_WITHOUT_COMMUNICATIONS == 12
    names = [source.name for source in EXPORT_SOURCES]
    assert names.index("communication_items") < names.index("communication_drafts")

    document = _document()

    assert document["format_version"] == EXPORT_FORMAT_VERSION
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
        (as_format_13(_document()), 13),
        (as_format_12(_document()), 12),
        (as_format_11(_document()), 11),
        (as_format_9(_document()), 9),
    ):
        assert older["format_version"] == version
        assert not COLLECTIONS_ADDED_IN_FORMAT_14 & set(older["collections"])
        verify_export(older)
        assert build_restore_plan(older, TARGET_ID).status == "ready"
        rows = remapped_restore_rows(older, TARGET_ID)
        assert rows["communication_reviews"] == []
        if version <= 12:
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


def test_the_source_columns_and_the_review_collection_are_what_format_14_added() -> None:
    names = [source.name for source in EXPORT_SOURCES]
    assert FORMAT_WITHOUT_COMMUNICATION_SOURCES == 13
    assert {"communication_reviews"} == COLLECTIONS_ADDED_IN_FORMAT_14
    assert {
        "communication_items": {
            "source_kind",
            "account_label",
            "source_reference_id",
            "last_checked_at",
            "review_id",
            "resolution",
        }
    } == COLUMNS_ADDED_IN_FORMAT_14
    added = COLUMNS_ADDED_IN_FORMAT_14["communication_items"]
    assert set(source_fields(SOURCES_BY_NAME["communication_items"])) >= added
    # A matter points at its review and at its reference, so both are written first.
    assert names.index("external_references") < names.index("communication_items")
    assert names.index("communication_reviews") < names.index("communication_items")


def test_a_format_13_export_is_read_with_its_matters_as_manual_ones_and_no_reviews() -> None:
    older = as_format_13(_document(items=[_sourced_item()], communication_reviews=[_review()]))

    assert older["format_version"] == 13
    assert "communication_reviews" not in older["collections"]
    assert "source_kind" not in older["collections"]["communication_items"][0]
    verify_export(older)
    plan = build_restore_plan(older, TARGET_ID)
    rows = remapped_restore_rows(older, TARGET_ID)

    assert plan.status == "ready", plan.unresolved_references
    assert "source_kind" not in rows["communication_items"][0]
    assert rows["communication_reviews"] == []


def test_a_format_13_export_is_read_only_at_its_own_head() -> None:
    verify_export(as_format_13(_document(), "125_communications"))
    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export(as_format_13(_document(), "127_communications_sources"))


def test_a_current_export_must_carry_every_source_column_of_a_matter() -> None:
    document = _document()
    del document["collections"]["communication_items"][0]["review_id"]

    with pytest.raises(ExportRefused, match="unexpected row shape"):
        verify_export(_reseal(document))


def test_the_pointer_and_the_review_of_a_matter_follow_the_restored_records() -> None:
    document = _document(
        items=[_sourced_item()],
        communication_reviews=[_review()],
        external_references=[_blank("external_references", REFERENCE_ID)],
    )

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready", plan.unresolved_references
    assert not any("cleared" in warning for warning in plan.warnings)
    [item] = rows["communication_items"]
    [review] = rows["communication_reviews"]
    [reference] = rows["external_references"]
    assert item["source_reference_id"] == reference["id"] != REFERENCE_ID
    assert item["review_id"] == review["id"] != REVIEW_ID
    assert review["owner_id"] == TARGET_ID
    assert (item["source_kind"], item["account_label"]) == ("slack", "Slack work")
    assert (review["scope_note"], review["item_count"]) == ("Direct messages and two channels", 3)
    order = [source.name for source in restore_source_order(document["collections"])]
    assert order.index("communication_reviews") < order.index("communication_items")
    assert order.index("external_references") < order.index("communication_items")
    verify_restorable(document)


def test_a_pointer_or_review_that_is_not_in_the_export_is_cleared_and_counted_not_blocking() -> (
    None
):
    document = _document(items=[_sourced_item(task_id=str(TASK_ID))])

    plan = build_restore_plan(document, TARGET_ID)
    [item] = remapped_restore_rows(document, TARGET_ID)["communication_items"]

    assert plan.status == "ready", plan.unresolved_references
    assert (item["source_reference_id"], item["review_id"], item["task_id"]) == (None, None, None)
    # The matter keeps where it lives and when it was checked; only the pointer and review go.
    assert (item["source_kind"], item["account_label"]) == ("slack", "Slack work")
    assert item["last_checked_at"] == datetime.fromisoformat(STAMP)
    assert any(warning.startswith("3 link(s)") for warning in plan.warnings)
    assert "Slack work" not in str(plan.as_dict())
    verify_restorable(document)


def test_the_plan_counts_the_reviews_and_holds_none_of_their_notes() -> None:
    plan = build_restore_plan(_document(communication_reviews=[_review()]), TARGET_ID)

    counts = {c.name: c.row_count for c in plan.collections}
    assert counts["communication_reviews"] == 1
    assert "Direct messages" not in str(plan.as_dict())
    assert "out of reach" not in str(plan.as_dict())


def test_a_review_of_another_owner_is_refused() -> None:
    document = _document(communication_reviews=[_review()])
    document["collections"]["communication_reviews"][0]["owner_id"] = str(TARGET_ID)

    with pytest.raises(ExportRefused, match="crosses the owner boundary"):
        verify_export(_reseal(document))


def test_the_temporary_source_text_is_excluded_and_never_a_source() -> None:
    table = CommunicationSourceContextRow.__table__.name
    assert table == "communication_source_context"
    assert table in EXCLUDED_COLLECTIONS
    assert table not in SOURCES_BY_NAME
    assert table not in TABLE_TO_SOURCE
    assert CommunicationSourceContextRow not in {s.row_type for s in EXPORT_SOURCES}
    assert table in _document()["excluded"]


# What a document lists when its head names none of the later additions. A new exclusion must be
# entered in `EXCLUDED_ADDED_AT_HEAD`, or older exports stop verifying, so this list never grows.
_ALWAYS_EXCLUDED = [
    "users_and_password_hashes",
    "sessions_and_csrf_digests",
    "personal_access_tokens",
    "idempotency_operations",
    "audit_events_without_owner_scope",
    "process_run_outbox_worker_state",
    "memory_sources_derived_metadata",
    "memory_usage_daily_derived_counters",
    "hindsight_memory_bank_content",
]


def test_a_document_lists_the_exclusions_that_existed_at_its_head() -> None:
    assert "communication_source_context" in excluded_collections_for("127_communications_sources")
    for head in (
        "125_communications",
        "124_journal_attachment_details",
        "108_memory_forgotten_facts",
    ):
        assert "communication_source_context" not in excluded_collections_for(head)
    assert "memory_forgotten_facts" in excluded_collections_for("125_communications")
    assert "memory_forgotten_facts" not in excluded_collections_for(
        "107_contact_and_journal_entry_tags"
    )
    assert "web_open_views" in excluded_collections_for("145_web_open_view")
    assert "web_open_views" not in excluded_collections_for("144_task_flexible")
    assert excluded_collections_for("not-a-head") == _ALWAYS_EXCLUDED


# --- the destination, the approval and the attempts (format 17) -----------------------------


def test_a_format_16_export_is_read_without_destinations_approvals_or_attempts() -> None:
    older = as_format_16(_document())

    assert "communication_deliveries" not in older["collections"]
    assert "recipients" not in older["collections"]["communication_drafts"][0]
    verify_export(older)
    assert build_restore_plan(older, TARGET_ID).status == "ready"
    rows = remapped_restore_rows(older, TARGET_ID)
    assert rows["communication_deliveries"] == []
    assert rows["communication_drafts"][0]["state"] == "editing"


def test_a_current_export_must_carry_the_attempts() -> None:
    document = _document()
    del document["collections"]["communication_deliveries"]
    del document["manifest"]["collection_counts"]["communication_deliveries"]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(document))


def test_an_approval_is_never_restored() -> None:
    """Two instances must not send on one approval."""

    document = _document(drafts=[_approved_draft("approved")])

    plan = build_restore_plan(document, TARGET_ID)
    [draft] = remapped_restore_rows(document, TARGET_ID)["communication_drafts"]

    assert plan.status == "ready"
    assert "1 approved reply draft(s) are not restored as approved" in str(plan.as_dict())
    assert (draft["state"], draft["approved_digest"], draft["approved_at"]) == (
        "ready_for_review",
        None,
        None,
    )
    assert draft["recipients"] == ["landlord@example.test"]


def test_a_delivery_that_was_under_way_is_restored_with_an_unknown_outcome() -> None:
    document = _document(
        drafts=[_approved_draft("delivery_pending")], communication_deliveries=[_delivery()]
    )

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready"
    assert "1 reply draft(s) that were being sent" in str(plan.as_dict())
    [draft], [attempt] = rows["communication_drafts"], rows["communication_deliveries"]
    assert (draft["state"], draft["approved_digest"]) == ("delivery_unknown", DIGEST)
    assert (attempt["outcome"], attempt["error_code"]) == ("unknown", "timeout")
    assert attempt["outcome_at"] == datetime(2026, 12, 1, 9, 10, tzinfo=UTC)
    assert attempt["draft_id"] == draft["id"] != DRAFT_ID
    assert attempt["owner_id"] == TARGET_ID


def test_a_sent_reply_keeps_its_outcome_and_the_pointers_follow_their_references() -> None:
    document = _document(
        drafts=[
            _approved_draft("sent", closed_at=STAMP, reply_reference_id=str(REFERENCE_ID)),
        ],
        communication_deliveries=[
            _delivery(
                outcome="sent",
                outcome_at=STAMP,
                evidence="source_verified",
                message_reference_id=str(REFERENCE_ID),
            )
        ],
        external_references=[_blank("external_references", REFERENCE_ID)],
    )

    assert build_restore_plan(document, TARGET_ID).status == "ready"
    rows = remapped_restore_rows(document, TARGET_ID)

    [reference] = rows["external_references"]
    [draft], [attempt] = rows["communication_drafts"], rows["communication_deliveries"]
    assert draft["state"] == "sent"
    assert (attempt["outcome"], attempt["evidence"]) == ("sent", "source_verified")
    assert draft["reply_reference_id"] == attempt["message_reference_id"] == reference["id"]


def test_a_pointer_of_a_draft_or_an_attempt_that_is_not_in_the_export_is_cleared() -> None:
    document = _document(
        drafts=[_approved_draft("sent", closed_at=STAMP, reply_reference_id=str(REFERENCE_ID))],
        communication_deliveries=[
            _delivery(
                outcome="sent",
                outcome_at=STAMP,
                evidence="agent_reported",
                message_reference_id=str(REFERENCE_ID),
            )
        ],
    )

    plan = build_restore_plan(document, TARGET_ID)
    rows = remapped_restore_rows(document, TARGET_ID)

    assert plan.status == "ready"
    assert "2 link(s) from a communication matter" in str(plan.as_dict())
    assert rows["communication_drafts"][0]["reply_reference_id"] is None
    assert rows["communication_deliveries"][0]["message_reference_id"] is None


def test_an_attempt_without_its_draft_blocks_the_plan() -> None:
    document = _document(drafts=[], communication_deliveries=[_delivery()])

    assert build_restore_plan(document, TARGET_ID).status != "ready"


@pytest.mark.parametrize(
    ("drafts", "deliveries", "position"),
    [
        ([_draft(state="approved")], [], "communication_drafts[0]"),
        ([_approved_draft("editing")], [], "communication_drafts[0]"),
        ([_approved_draft("sent")], [_delivery(outcome="sent")], "communication_deliveries[0]"),
        ([_approved_draft("sent")], [_delivery(outcome="lost")], "communication_deliveries[0]"),
        (
            [_approved_draft("delivery_pending")],
            [
                _delivery(outcome="unknown", outcome_at=STAMP),
                _delivery(id="00000000-0000-7000-8000-000000000072"),
            ],
            "communication_deliveries[1]",
        ),
    ],
    ids=["no approval", "approval in editing", "no outcome time", "unknown word", "two live"],
)
def test_inconsistent_deliveries_are_refused_by_position_and_never_by_content(
    drafts: list[dict[str, object]], deliveries: list[dict[str, object]], position: str
) -> None:
    document = _document(drafts=drafts, communication_deliveries=deliveries)

    with pytest.raises(ExportRefused) as refused:
        build_restore_plan(document, TARGET_ID)

    assert position in str(refused.value)
    for secret in (BODY, DIGEST, "landlord@example.test"):
        assert secret not in str(refused.value)


def test_the_plan_holds_no_recipient_and_no_digest() -> None:
    document = _document(
        drafts=[_approved_draft("delivery_pending")], communication_deliveries=[_delivery()]
    )

    shown = str(build_restore_plan(document, TARGET_ID).as_dict())

    for secret in (BODY, "landlord@example.test"):
        assert secret not in shown


FILE: dict[str, object] = {
    "file_name": "page.html",
    "media_type": "text/html",
    "size_bytes": 6_900_000,
    "sha256": None,
}


def test_the_files_and_the_delivery_mode_are_exported_and_restored() -> None:
    draft = _draft(provider="gmail", delivery_mode="provider_draft", attachments=[FILE])

    rows = remapped_restore_rows(_document(drafts=[draft]), TARGET_ID)

    [restored] = rows["communication_drafts"]
    assert (restored["delivery_mode"], restored["attachments"]) == ("provider_draft", [FILE])


def test_a_format_18_export_restores_without_files_and_to_be_sent() -> None:
    older = as_format_18(_document())

    assert "attachments" not in older["collections"]["communication_drafts"][0]
    verify_restorable(older)
    [restored] = remapped_restore_rows(older, TARGET_ID)["communication_drafts"]
    assert restored.get("attachments", []) == []
    assert restored.get("delivery_mode", "send") == "send"


@pytest.mark.parametrize(
    "stored",
    [
        {},
        [{"file_name": "../x", "media_type": "a/b", "size_bytes": 1, "sha256": None}],
        [{**FILE, "extra": 1}],
        [{**FILE, "size_bytes": True}],
    ],
)
def test_an_invalid_attachment_is_refused_by_position_and_never_by_content(stored: object) -> None:
    document = _document(drafts=[_draft(provider="gmail", attachments=stored)])

    with pytest.raises(ExportRefused) as refused:
        verify_restorable(document)

    assert "communication_drafts[0]" in str(refused.value)
    assert "page.html" not in str(refused.value) and "../x" not in str(refused.value)
