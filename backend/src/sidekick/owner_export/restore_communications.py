"""What a restore does with communication matters, their drafts and the attempts to send them.

A matter links to a contact, a project and a task, and points at the external reference of its
source and at the review that last checked it, all optional; a draft points at the message it
answers and an attempt at the message that was sent. The database clears such a link when
the record it names is erased, so a link whose record is not in the export is cleared on restore
too (the row stays) instead of blocking the whole restore. A draft must name a matter, and an
attempt a draft, that is in the export. The table allows one open draft per matter and one live
attempt per draft; a document with two would be refused by the database in the middle of the
restore, so it is refused with the plan instead. The refusal names the row position, never content.

An approval is not restored: the owner gave it on the instance that was going to send, and two
instances must not send on that one approval. A delivery that was under way has nobody left who
will report it, so its outcome is unknown, which never leads to a second attempt on its own.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast
from uuid import UUID

from sidekick.communications.delivery import ATTEMPT_TIMEOUT, DeliveryError, Outcome
from sidekick.communications.domain import UNAPPROVED_STATES, DraftState
from sidekick.communications.domain.attachments import Attachment, names_are_seen
from sidekick.owner_export.catalogue import ExportRefused

DRAFT_SOURCE = "communication_drafts"
DELIVERY_SOURCE = "communication_deliveries"
# The links that are cleared when their record is not in the export, by collection, with the
# collection each one points into.
CLEARABLE_LINKS: dict[str, dict[str, str]] = {
    "communication_items": {
        "contact_id": "contacts",
        "project_id": "projects",
        "task_id": "tasks",
        "source_reference_id": "external_references",
        "review_id": "communication_reviews",
    },
    DRAFT_SOURCE: {"reply_reference_id": "external_references"},
    DELIVERY_SOURCE: {"message_reference_id": "external_references"},
}
_OUTCOMES = frozenset(outcome.value for outcome in Outcome)
_DRAFTABLE = frozenset({Outcome.DRAFTED.value, Outcome.SENT.value, Outcome.FAILED.value})
_APPROVED_STATES = frozenset(state.value for state in DraftState if state not in UNAPPROVED_STATES)


def is_clearable_link(source_name: str, field: str) -> bool:
    """True for a field that is set to NULL when the record it names is not restored."""

    return field in CLEARABLE_LINKS.get(source_name, {})


def _uuid_or_none(value: Any) -> UUID | None:
    if not isinstance(value, str):
        return None
    try:
        return UUID(value)
    except ValueError:
        return None


def cleared_link_count(
    collections: Mapping[str, Any], identity_map: Mapping[tuple[str, UUID], UUID]
) -> int:
    """How many links of the matters, drafts and attempts name a record that is not in the
    export."""

    cleared = 0
    for source_name, links in CLEARABLE_LINKS.items():
        for row in cast(list[Mapping[str, Any]], collections[source_name]):
            for field, target in links.items():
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


def _readable_attachments(value: Any) -> bool:
    """Whether a draft's attachments are what the use cases would have stored."""

    if not isinstance(value, list):
        return False
    found: list[Attachment] = []
    for one in cast(list[Any], value):
        if not isinstance(one, Mapping):
            return False
        entry = cast(Mapping[str, Any], one)
        name, media, size, sha256 = (
            entry.get(key) for key in ("file_name", "media_type", "size_bytes", "sha256")
        )
        if set(entry) != {"file_name", "media_type", "size_bytes", "sha256"} or not (
            isinstance(name, str)
            and isinstance(media, str)
            and type(size) is int
            and (sha256 is None or isinstance(sha256, str))
        ):
            return False
        found.append(Attachment(name, media, size, sha256))
    return names_are_seen(tuple(found))


def require_consistent_deliveries(
    drafts: list[Mapping[str, Any]], deliveries: list[Mapping[str, Any]]
) -> None:
    """Refuse a draft whose approval does not fit its state, an attempt whose outcome is not one,
    and a draft with two attempts that are not known to have failed."""

    for position, row in enumerate(drafts):
        # A format without the column restores none.
        if not _readable_attachments(row.get("attachments", [])):
            raise ExportRefused(
                f"export has a draft with an invalid attachment: {DRAFT_SOURCE}[{position}]"
            )
        approved = row.get("approved_at") is not None
        if approved is not (row.get("state") in _APPROVED_STATES):
            raise ExportRefused(
                f"export has a draft whose state and approval disagree: {DRAFT_SOURCE}[{position}]"
            )
    live_for: set[Any] = set()
    for position, row in enumerate(deliveries):
        outcome = row.get("outcome")
        if outcome not in _OUTCOMES or (outcome == Outcome.PENDING) is not (
            row.get("outcome_at") is None
        ):
            raise ExportRefused(
                f"export has an attempt with an invalid outcome: {DELIVERY_SOURCE}[{position}]"
            )
        # A format without the column restores none.
        drafted = row.get("drafted_at") is not None
        if (outcome == Outcome.DRAFTED and not drafted) or (drafted and outcome not in _DRAFTABLE):
            raise ExportRefused(
                f"export has an attempt with an invalid outcome: {DELIVERY_SOURCE}[{position}]"
            )
        if outcome == Outcome.FAILED:
            continue
        if row.get("draft_id") in live_for:
            raise ExportRefused(
                f"export has a draft with more than one live attempt: {DELIVERY_SOURCE}[{position}]"
            )
        live_for.add(row.get("draft_id"))


def cleared_link_warning(count: int) -> tuple[str, ...]:
    """The plan warning for cleared links; it holds a count, never content."""

    if not count:
        return ()
    return (
        f"{count} link(s) from a communication matter to a record that is not in the export "
        "are cleared.",
    )


def delivery_warnings(drafts: list[Mapping[str, Any]]) -> tuple[str, ...]:
    """What a restore leaves out of approvals and deliveries; counts only, never content."""

    found: list[str] = []
    approved = sum(1 for row in drafts if row.get("state") == DraftState.APPROVED)
    if approved:
        found.append(
            f"{approved} approved reply draft(s) are not restored as approved; approve them again "
            "on the new instance."
        )
    pending = sum(1 for row in drafts if row.get("state") == DraftState.DELIVERY_PENDING)
    if pending:
        found.append(
            f"{pending} reply draft(s) that were being sent are restored with an unknown outcome; "
            "check the source."
        )
    return tuple(found)


def apply_restore_rules(remapped: Mapping[str, list[dict[str, Any]]]) -> None:
    """Take the approvals away and settle the deliveries that were under way as unknown."""

    for draft in remapped[DRAFT_SOURCE]:
        if draft.get("state") == DraftState.APPROVED:
            draft["state"] = DraftState.READY_FOR_REVIEW.value
            draft["approved_digest"] = None
            draft["approved_at"] = None
        elif draft.get("state") == DraftState.DELIVERY_PENDING:
            draft["state"] = DraftState.DELIVERY_UNKNOWN.value
    for delivery in remapped[DELIVERY_SOURCE]:
        if delivery.get("outcome") == Outcome.PENDING:
            delivery["outcome"] = Outcome.UNKNOWN.value
            delivery["outcome_at"] = delivery["started_at"] + ATTEMPT_TIMEOUT
            delivery["error_code"] = DeliveryError.TIMEOUT.value
