"""Communication rows and the plain values they stand for.

A stored word this build does not know reads as a safe fallback, so one bad row never breaks a
list. A draft is always built with the pointer it answers, which its digest covers. Nothing here
logs text.
"""

import logging
from dataclasses import asdict
from enum import StrEnum
from typing import Any, cast
from uuid import UUID

from sqlalchemy import Select, and_, select

from sidekick.communications.domain import (
    Attention,
    DeliveryMode,
    Draft,
    DraftState,
    Editor,
    Item,
    ItemState,
    ReplyTarget,
    Resolution,
    Responsibility,
    SourceKind,
)
from sidekick.communications.domain.attachments import Attachment, AttachmentChange
from sidekick.communications.domain.withdrawal import (
    WITHDRAWN_FIELDS,
    RecipientChange,
    WithdrawnField,
)
from sidekick.references.persistence import ExternalReferenceRow
from sidekick.shared.persistence.models import CommunicationDraftRow, CommunicationItemRow

LOGGER = logging.getLogger("sidekick.communications.persistence")


def _mode[Mode: StrEnum](kind: type[Mode], value: str, fallback: Mode, row_id: UUID) -> Mode:
    """The mode a stored value names. The columns hold plain text, so a value a later or earlier
    build wrote may be unknown here: it reads as `fallback` and one bad row never breaks a list.
    Only the row's id is logged, never its text."""

    try:
        return kind(value)
    except ValueError:
        LOGGER.warning(
            "communication row holds an unknown value",
            extra={"communication_row_id": str(row_id), "communication_mode": kind.__name__},
        )
        return fallback


def item_from_row(row: CommunicationItemRow) -> Item:
    return Item(
        id=row.id,
        owner_id=row.owner_id,
        title=row.title,
        note=row.note,
        attention=_mode(Attention, row.attention, Attention.UNKNOWN, row.id),
        responsibility=_mode(Responsibility, row.responsibility, Responsibility.UNKNOWN, row.id),
        state=_mode(ItemState, row.state, ItemState.OPEN, row.id),
        deferred_until=row.deferred_until,
        resolved_at=row.resolved_at,
        follow_up_on=row.follow_up_on,
        contact_id=row.contact_id,
        project_id=row.project_id,
        task_id=row.task_id,
        created_by=cast("Editor", row.created_by),
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
        changed_at=row.changed_at,
        trashed_at=row.trashed_at,
        source_kind=_mode(SourceKind, row.source_kind, SourceKind.OTHER, row.id),
        account_label=row.account_label,
        source_reference_id=row.source_reference_id,
        last_checked_at=row.last_checked_at,
        review_id=row.review_id,
        resolution=(
            None
            if row.resolution is None
            else _mode(Resolution, row.resolution, Resolution.OTHER, row.id)
        ),
    )


def _withdrawn_fields(stored: list[str] | None) -> tuple[WithdrawnField, ...]:
    """The stored parts in the domain's order; a name a later build wrote is left out."""

    kept = set(stored or ())
    return tuple(part for part in WITHDRAWN_FIELDS if part in kept)


def _withdrawn_recipients(stored: dict[str, list[str]] | None) -> RecipientChange | None:
    """The stored lists; a value without both reads as no trace."""

    if stored is None or "added" not in stored or "removed" not in stored:
        return None
    return RecipientChange(added=tuple(stored["added"]), removed=tuple(stored["removed"]))


def reply_target_of(row: ExternalReferenceRow | None) -> ReplyTarget | None:
    if row is None:
        return None
    return ReplyTarget(
        reference_id=row.id,
        kind=row.kind,
        provider=row.provider,
        account_ref=row.account_ref,
        external_id=row.external_id,
        instance_ref=row.instance_ref,
        url=row.url,
    )


def _attachments(stored: list[dict[str, Any]] | None) -> tuple[Attachment, ...]:
    return tuple(
        Attachment(
            file_name=one["file_name"],
            media_type=one["media_type"],
            size_bytes=one["size_bytes"],
            sha256=one.get("sha256"),
        )
        for one in stored or ()
    )


def _withdrawn_attachments(
    stored: dict[str, list[dict[str, Any]]] | None,
) -> AttachmentChange | None:
    if stored is None or "added" not in stored or "removed" not in stored:
        return None
    return AttachmentChange(
        added=_attachments(stored["added"]), removed=_attachments(stored["removed"])
    )


def draft_from_row(row: CommunicationDraftRow, target: ExternalReferenceRow | None) -> Draft:
    """The draft with the pointer it answers, which the caller read in the same statement."""

    return Draft(
        id=row.id,
        owner_id=row.owner_id,
        item_id=row.item_id,
        body=row.body,
        destination_label=row.destination_label,
        state=_mode(DraftState, row.state, DraftState.EDITING, row.id),
        last_edited_by=cast("Editor", row.last_edited_by),
        closed_at=row.closed_at,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
        provider=(
            None
            if row.provider is None
            else _mode(SourceKind, row.provider, SourceKind.OTHER, row.id)
        ),
        account_label=row.account_label,
        recipients=tuple(row.recipients),
        subject=row.subject,
        reply_target=reply_target_of(target),
        approved_digest=row.approved_digest,
        approved_at=row.approved_at,
        body_purged_at=row.body_purged_at,
        approval_withdrawn_at=row.approval_withdrawn_at,
        approval_withdrawn_fields=_withdrawn_fields(row.approval_withdrawn_fields),
        approval_withdrawn_recipients=_withdrawn_recipients(row.approval_withdrawn_recipients),
        # An unknown mode reads as the one that permits less.
        delivery_mode=_mode(DeliveryMode, row.delivery_mode, DeliveryMode.PROVIDER_DRAFT, row.id),
        attachments=_attachments(row.attachments),
        approval_withdrawn_attachments=_withdrawn_attachments(row.approval_withdrawn_attachments),
    )


def select_drafts() -> Select[CommunicationDraftRow, ExternalReferenceRow]:
    """Every read of a draft starts here: the row with the pointer it answers, if it has one."""

    return select(CommunicationDraftRow, ExternalReferenceRow).outerjoin(
        ExternalReferenceRow,
        and_(
            ExternalReferenceRow.id == CommunicationDraftRow.reply_reference_id,
            ExternalReferenceRow.owner_id == CommunicationDraftRow.owner_id,
        ),
    )


def locked(
    statement: Select[CommunicationDraftRow, ExternalReferenceRow],
) -> Select[CommunicationDraftRow, ExternalReferenceRow]:
    """The draft rows locked and read afresh, so a decision never rests on what was read before
    the lock was held. The pointer is not locked: it is read once, with the row."""

    return statement.with_for_update(of=CommunicationDraftRow).execution_options(
        populate_existing=True
    )


def apply_item(row: CommunicationItemRow, item: Item) -> None:
    row.title = item.title
    row.note = item.note
    row.attention = item.attention.value
    row.responsibility = item.responsibility.value
    row.state = item.state.value
    row.deferred_until = item.deferred_until
    row.resolved_at = item.resolved_at
    row.follow_up_on = item.follow_up_on
    row.contact_id = item.contact_id
    row.project_id = item.project_id
    row.task_id = item.task_id
    row.version = item.version
    row.updated_at = item.updated_at
    row.changed_at = item.changed_at
    row.source_kind = item.source_kind.value
    row.account_label = item.account_label
    row.source_reference_id = item.source_reference_id
    row.last_checked_at = item.last_checked_at
    row.review_id = item.review_id
    row.resolution = None if item.resolution is None else item.resolution.value


def apply_draft(row: CommunicationDraftRow, draft: Draft) -> None:
    row.body = draft.body
    row.destination_label = draft.destination_label
    row.state = draft.state.value
    row.last_edited_by = draft.last_edited_by
    row.closed_at = draft.closed_at
    row.version = draft.version
    row.updated_at = draft.updated_at
    row.provider = None if draft.provider is None else draft.provider.value
    row.account_label = draft.account_label
    row.recipients = list(draft.recipients)
    row.subject = draft.subject
    row.reply_reference_id = None if draft.reply_target is None else draft.reply_target.reference_id
    row.approved_digest = draft.approved_digest
    row.approved_at = draft.approved_at
    row.body_purged_at = draft.body_purged_at
    row.approval_withdrawn_at = draft.approval_withdrawn_at
    row.approval_withdrawn_fields = (
        list(draft.approval_withdrawn_fields) if draft.approval_withdrawn_fields else None
    )
    change = draft.approval_withdrawn_recipients
    row.approval_withdrawn_recipients = (
        None if change is None else {"added": list(change.added), "removed": list(change.removed)}
    )
    row.delivery_mode = draft.delivery_mode.value
    row.attachments = [asdict(one) for one in draft.attachments]
    files = draft.approval_withdrawn_attachments
    row.approval_withdrawn_attachments = (
        None
        if files is None
        else {
            "added": [asdict(one) for one in files.added],
            "removed": [asdict(one) for one in files.removed],
        }
    )
