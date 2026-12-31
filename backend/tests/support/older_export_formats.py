"""An owner export as an earlier format (4 to 19) wrote it, built from a current one."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from sidekick.owner_export.catalogue import (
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
    COLUMNS_ADDED_IN_FORMAT_14,
    COLUMNS_ADDED_IN_FORMAT_17,
    COLUMNS_ADDED_IN_FORMAT_18,
    COLUMNS_ADDED_IN_FORMAT_19,
    COLUMNS_ADDED_IN_FORMAT_20,
    COLUMNS_ADDED_IN_FORMAT_22,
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
    HEALTH_COLLECTIONS,
    RETIRED_COLLECTIONS,
    excluded_collections_for,
)
from sidekick.owner_export.document import export_checksum

BASELINE_HEAD = "100_schema_baseline_0_1_0"
DROP_AUTOMATION_HEAD = "106_drop_retired_automation_tables"
TAG_LINKS_HEAD = "107_contact_and_journal_entry_tags"
FORGOTTEN_FACTS_HEAD = "108_memory_forgotten_facts"


def _resealed(
    document: Mapping[str, Any], format_version: int, head: str, collections: Mapping[str, Any]
) -> dict[str, Any]:
    counts = {name: len(items) for name, items in collections.items()}
    result: dict[str, Any] = {
        **document,
        "format_version": format_version,
        "schema_head": head,
        "excluded": excluded_collections_for(head),
        "collections": dict(collections),
        "manifest": {"collection_counts": counts},
    }
    result["manifest"]["sha256"] = export_checksum(result)
    return result


HEAD_110 = "110_task_ambition"
HEAD_111 = "111_webhook_tokens"
HEAD_115 = "115_contact_slack_profile"
HEAD_124 = "124_journal_attachment_details"


def _without_columns(
    collections: Mapping[str, Any], columns: Mapping[str, frozenset[str]]
) -> dict[str, Any]:
    return {
        name: [
            {
                field: value
                for field, value in row.items()
                if field not in columns.get(name, frozenset())
            }
            for row in rows
        ]
        for name, rows in collections.items()
    }


def _format_21_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 22 added: a Task's `flexible`."""

    return _without_columns(document["collections"], COLUMNS_ADDED_IN_FORMAT_22)


def _format_20_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 21 added: the health data."""

    return {
        name: rows
        for name, rows in _format_21_collections(document).items()
        if name not in HEALTH_COLLECTIONS
    }


def _format_19_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what formats 20 and 21 added."""

    return _without_columns(_format_20_collections(document), COLUMNS_ADDED_IN_FORMAT_20)


def _format_18_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what formats 19 and 20 added: a reply's attachments and delivery
    mode, when an attempt was left as a draft, and the priorities choice of an automation."""

    return _without_columns(_format_19_collections(document), COLUMNS_ADDED_IN_FORMAT_19)


def _format_17_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what formats 18 and 19 added."""

    return _without_columns(_format_18_collections(document), COLUMNS_ADDED_IN_FORMAT_18)


def _format_16_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 17 added: where a reply goes, its approval and the
    attempts to send it."""

    return _without_columns(
        {
            name: rows
            for name, rows in _format_17_collections(document).items()
            if name not in COLLECTIONS_ADDED_IN_FORMAT_17
        },
        COLUMNS_ADDED_IN_FORMAT_17,
    )


def _format_15_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what formats 16 and 17 added: the reading library, and where a reply
    goes, its approval and the attempts to send it."""

    return {
        name: rows
        for name, rows in _format_16_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_16
    }


def _format_14_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 15 added: the priority board and the priorities."""

    return {
        name: rows
        for name, rows in _format_15_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_15
    }


def _format_13_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 14 added: the matters' source columns and the reviews."""

    return _without_columns(
        {
            name: rows
            for name, rows in _format_14_collections(document).items()
            if name not in COLLECTIONS_ADDED_IN_FORMAT_14
        },
        COLUMNS_ADDED_IN_FORMAT_14,
    )


def _format_12_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 13 added: the communication matters and drafts."""

    return {
        name: rows
        for name, rows in _format_13_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_13
    }


def _format_11_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 12 added: the ready conversations."""

    return {
        name: rows
        for name, rows in _format_12_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_12
    }


def _format_10_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 11 added: the repetition collections."""

    return {
        name: rows
        for name, rows in _format_11_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_11
    }


def _format_9_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 10 added: the photo collection."""

    return {
        name: rows
        for name, rows in _format_10_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_10
    }


def _format_8_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 9 added: the automation collections."""

    return {
        name: rows
        for name, rows in _format_9_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_9
    }


def _format_7_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without what format 8 added: the AI columns and the run collection."""

    return _without_columns(
        {
            name: rows
            for name, rows in _format_8_collections(document).items()
            if name not in COLLECTIONS_ADDED_IN_FORMAT_8
        },
        COLUMNS_ADDED_IN_FORMAT_8,
    )


def _format_6_collections(document: Mapping[str, Any]) -> dict[str, Any]:
    """The collections without the columns format 7 added (a Task's `last_reviewed_at`)."""

    return _without_columns(_format_7_collections(document), COLUMNS_ADDED_IN_FORMAT_7)


def _without_tag_links(document: Mapping[str, Any]) -> dict[str, Any]:
    return {
        name: rows
        for name, rows in _format_6_collections(document).items()
        if name not in COLLECTIONS_ADDED_IN_FORMAT_6
    }


def as_format_21(document: Mapping[str, Any], head: str = "142_triage_runs") -> dict[str, Any]:
    """The document without a Task's flexibility of format 22, stamped with `head` and sealed
    again."""

    return _resealed(document, FORMAT_WITHOUT_FLEXIBLE, head, _format_21_collections(document))


def as_format_20(document: Mapping[str, Any], head: str = "139_day_pace") -> dict[str, Any]:
    """The document without the health data of format 21, stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_HEALTH, head, _format_20_collections(document))


def as_format_19(
    document: Mapping[str, Any], head: str = "137_communication_attachments"
) -> dict[str, Any]:
    """The document without the priorities choice of format 20, stamped with `head` and sealed
    again."""

    return _resealed(
        document, FORMAT_WITHOUT_AUTOMATION_PRIORITIES, head, _format_19_collections(document)
    )


def as_format_18(
    document: Mapping[str, Any], head: str = "136_draft_withdrawn_recipients"
) -> dict[str, Any]:
    """The document without the attachments of format 19, stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_ATTACHMENTS, head, _format_18_collections(document))


def as_format_17(
    document: Mapping[str, Any], head: str = "132_communication_deliveries"
) -> dict[str, Any]:
    """The document without the replaced answers of format 18, stamped with `head` and sealed
    again."""

    return _resealed(
        document, FORMAT_WITHOUT_CHANGED_ANSWERS, head, _format_17_collections(document)
    )


def as_format_16(
    document: Mapping[str, Any], head: str = "131_companion_pairing_requests"
) -> dict[str, Any]:
    """The document without the deliveries of format 17, stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_DELIVERIES, head, _format_16_collections(document))


def as_format_15(document: Mapping[str, Any], head: str = "128_priorities") -> dict[str, Any]:
    """The document without the library collections of format 16 and the deliveries of format 17,
    stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_LIBRARY, head, _format_15_collections(document))


def as_format_14(
    document: Mapping[str, Any], head: str = "127_communications_sources"
) -> dict[str, Any]:
    """The document without the priority collections of format 15, stamped with `head` and sealed
    again."""

    return _resealed(document, FORMAT_WITHOUT_PRIORITIES, head, _format_14_collections(document))


def as_format_13(document: Mapping[str, Any], head: str = "125_communications") -> dict[str, Any]:
    """The document without the source columns of matters and the reviews of format 14, stamped
    with `head` and sealed again."""

    return _resealed(
        document, FORMAT_WITHOUT_COMMUNICATION_SOURCES, head, _format_13_collections(document)
    )


def as_format_12(document: Mapping[str, Any], head: str = HEAD_124) -> dict[str, Any]:
    """The document without the communication collections of format 13, stamped with `head` and
    sealed again."""

    return _resealed(
        document, FORMAT_WITHOUT_COMMUNICATIONS, head, _format_12_collections(document)
    )


def as_format_11(document: Mapping[str, Any], head: str = HEAD_124) -> dict[str, Any]:
    """The document without the ready conversations of format 12, stamped with `head` and sealed
    again."""

    return _resealed(
        document, FORMAT_WITHOUT_READY_CONVERSATIONS, head, _format_11_collections(document)
    )


def as_format_10(document: Mapping[str, Any], head: str = HEAD_124) -> dict[str, Any]:
    """The document without the repetition collections of format 11, stamped with `head` and
    sealed again."""

    return _resealed(document, FORMAT_WITHOUT_REVIEW, head, _format_10_collections(document))


def as_format_9(document: Mapping[str, Any], head: str = HEAD_124) -> dict[str, Any]:
    """The document without the photo collection of format 10 and the repetition collections of
    format 11, stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_PHOTOS, head, _format_9_collections(document))


def as_format_8(document: Mapping[str, Any], head: str = HEAD_115) -> dict[str, Any]:
    """The document without the automation collections of format 9 (and what came after), stamped
    with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_AUTOMATIONS, head, _format_8_collections(document))


def as_format_7(document: Mapping[str, Any], head: str = HEAD_111) -> dict[str, Any]:
    """The document without the AI columns and runs of format 8, stamped with `head` and sealed
    again."""

    return _resealed(document, FORMAT_WITHOUT_AI_STEPS, head, _format_7_collections(document))


def as_format_6(document: Mapping[str, Any], head: str = FORGOTTEN_FACTS_HEAD) -> dict[str, Any]:
    """The document without the review column of Tasks, stamped with `head` and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_TASK_REVIEW, head, _format_6_collections(document))


def as_format_5(document: Mapping[str, Any], head: str = DROP_AUTOMATION_HEAD) -> dict[str, Any]:
    """The document without the tag links of Contacts and Journal entries, stamped with `head`
    and sealed again."""

    return _resealed(document, FORMAT_WITHOUT_TAG_LINKS, head, _without_tag_links(document))


def as_format_4(
    document: Mapping[str, Any],
    head: str = BASELINE_HEAD,
    retired_rows: Mapping[str, list[Any]] | None = None,
) -> dict[str, Any]:
    """The document with the four retired collections, stamped with `head` and sealed again.

    `retired_rows` puts rows into some of the retired collections (they are empty otherwise).
    """

    rows = retired_rows or {}
    collections = {
        **_without_tag_links(document),
        **{name: list(rows.get(name, [])) for name in RETIRED_COLLECTIONS},
    }
    return _resealed(document, FORMAT_WITH_RETIRED_COLLECTIONS, head, collections)
