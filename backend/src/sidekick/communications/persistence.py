"""Communication matters and drafts, read and written owner-filtered.

Every statement names the owner, and a row of another owner answers as not found, so no id reveals
whether a row exists. A matter in the trash is invisible here unless a read asks for it by name
(`include_trashed`); the trash itself is the lifecycle's. A draft follows its matter and is erased
with it by the foreign key. `title`, `note`, `body`, `destination_label`, `recipients` and
`subject` are text the owner and Claude write; nothing here logs them.

A draft is always read together with the pointer it answers (`Draft.reply_target`), because the
digest an approval is bound to covers what that pointer names now.
"""

import logging
from collections.abc import Collection, Iterable
from datetime import date, datetime
from enum import StrEnum
from typing import cast
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, delete, exists, func, not_, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from sidekick.communications.context_store import ContextStore
from sidekick.communications.delivery import (
    ATTEMPT_TIMEOUT,
    SENT_TEXT_TTL,
    approval_is_valid,
)
from sidekick.communications.delivery_store import DeliveryStore
from sidekick.communications.domain import (
    MAX_LIVE_ITEMS,
    WITHDRAWN_FIELDS,
    Attention,
    Draft,
    DraftState,
    Editor,
    Item,
    ItemState,
    LinkNames,
    RecipientChange,
    ReplyTarget,
    Resolution,
    Responsibility,
    SourceKind,
    WithdrawnField,
)
from sidekick.priorities.domain import Tier
from sidekick.priorities.persistence import PriorityTierLookup
from sidekick.references.persistence import ExternalReferenceRow
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.observability import TelemetryPort
from sidekick.shared.persistence.models import (
    CommunicationDeliveryRow,
    CommunicationDraftRow,
    CommunicationItemRow,
    ContactRow,
    ProjectRow,
    TaskRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import paginate

LOGGER = logging.getLogger("sidekick.communications.persistence")

_ITEM_PRIMARY_KEY = "communication_items_pkey"
_DRAFT_PRIMARY_KEY = "communication_drafts_pkey"
_OPEN_DRAFT_INDEX = "uq_communication_drafts_open_item"
_REPLY_REFERENCE = "fk_communication_drafts_reply_reference_owner"
_APPROVAL_GUARD = "trg_communication_drafts_guard_approval"
_LINK_CONSTRAINTS = frozenset(
    {
        "fk_communication_items_contact_owner",
        "fk_communication_items_project_owner",
        "fk_communication_items_task_owner",
        "fk_communication_items_source_reference_owner",
    }
)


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


def _reply_target(row: ExternalReferenceRow | None) -> ReplyTarget | None:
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
        reply_target=_reply_target(target),
        approved_digest=row.approved_digest,
        approved_at=row.approved_at,
        body_purged_at=row.body_purged_at,
        approval_withdrawn_at=row.approval_withdrawn_at,
        approval_withdrawn_fields=_withdrawn_fields(row.approval_withdrawn_fields),
        approval_withdrawn_recipients=_withdrawn_recipients(row.approval_withdrawn_recipients),
    )


def _select_drafts() -> Select[CommunicationDraftRow, ExternalReferenceRow]:
    """Every read of a draft starts here: the row with the pointer it answers, if it has one."""

    return select(CommunicationDraftRow, ExternalReferenceRow).outerjoin(
        ExternalReferenceRow,
        and_(
            ExternalReferenceRow.id == CommunicationDraftRow.reply_reference_id,
            ExternalReferenceRow.owner_id == CommunicationDraftRow.owner_id,
        ),
    )


def _locked(
    statement: Select[CommunicationDraftRow, ExternalReferenceRow],
) -> Select[CommunicationDraftRow, ExternalReferenceRow]:
    """The draft rows locked and read afresh, so a decision never rests on what was read before
    the lock was held. The pointer is not locked: it is read once, with the row."""

    return statement.with_for_update(of=CommunicationDraftRow).execution_options(
        populate_existing=True
    )


def _apply_item(row: CommunicationItemRow, item: Item) -> None:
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


def _apply_draft(row: CommunicationDraftRow, draft: Draft) -> None:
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


def _constraint_of(error: IntegrityError) -> str | None:
    diag = getattr(error.orig, "diag", None)
    return getattr(diag, "constraint_name", None)


def _state_clause(states: Collection[ItemState], now: datetime) -> ColumnElement[bool]:
    """Rows in any of the states a reader sees: a deferred row whose time has passed is open."""

    clauses: list[ColumnElement[bool]] = []
    if ItemState.OPEN in states:
        clauses.append(
            or_(
                CommunicationItemRow.state == ItemState.OPEN.value,
                and_(
                    CommunicationItemRow.state == ItemState.DEFERRED.value,
                    CommunicationItemRow.deferred_until <= now,
                ),
            )
        )
    if ItemState.DEFERRED in states:
        clauses.append(
            and_(
                CommunicationItemRow.state == ItemState.DEFERRED.value,
                CommunicationItemRow.deferred_until > now,
            )
        )
    if ItemState.RESOLVED in states:
        clauses.append(CommunicationItemRow.state == ItemState.RESOLVED.value)
    return or_(*clauses)


def _draft_state_clause(
    state: DraftState, lapsed: Collection[UUID], now: datetime
) -> ColumnElement[bool]:
    """Drafts in the state a reader sees (`effective_draft_state`), given the ids whose stored
    approval holds no longer."""

    stored = CommunicationDraftRow.state == state.value
    if state is DraftState.READY_FOR_REVIEW:
        return or_(stored, CommunicationDraftRow.id.in_(lapsed))
    if state is DraftState.APPROVED:
        return and_(stored, CommunicationDraftRow.id.not_in(lapsed))
    overdue = CommunicationDraftRow.updated_at <= now - ATTEMPT_TIMEOUT
    if state is DraftState.DELIVERY_PENDING:
        return and_(stored, not_(overdue))
    if state is DraftState.DELIVERY_UNKNOWN:
        waiting = CommunicationDraftRow.state == DraftState.DELIVERY_PENDING.value
        return or_(stored, and_(waiting, overdue))
    return stored


class CommunicationStore(ContextStore, DeliveryStore):
    """Matters and drafts, with the source context and reviews of `ContextStore` and the attempts of
    `DeliveryStore`. The operations are static and owner-filtered; `SqlCommunicationStore` adds the
    transaction boundary, idempotency and audit of `StoreBase`."""

    @staticmethod
    def get_item(
        session: Session,
        owner_id: UUID,
        item_id: UUID,
        *,
        lock: bool = False,
        include_trashed: bool = False,
    ) -> Item:
        statement = select(CommunicationItemRow).where(
            CommunicationItemRow.id == item_id, CommunicationItemRow.owner_id == owner_id
        )
        if not include_trashed:
            statement = statement.where(CommunicationItemRow.trashed_at.is_(None))
        row = session.scalar(statement.with_for_update() if lock else statement)
        if row is None:
            raise NotFoundError("communication matter not found")
        return item_from_row(row)

    @staticmethod
    def count_live_items(session: Session, owner_id: UUID) -> int:
        """Matters that are neither resolved nor in the trash: what the owner's cap counts."""

        return (
            session.scalar(
                select(func.count())
                .select_from(CommunicationItemRow)
                .where(
                    CommunicationItemRow.owner_id == owner_id,
                    CommunicationItemRow.trashed_at.is_(None),
                    CommunicationItemRow.state != ItemState.RESOLVED.value,
                )
            )
            or 0
        )

    @staticmethod
    def save_item(session: Session, item: Item, expected_version: int | None = None) -> None:
        """Insert the matter, or update it when the stored version is `expected_version`."""

        row = session.scalar(
            select(CommunicationItemRow)
            .where(
                CommunicationItemRow.id == item.id,
                CommunicationItemRow.owner_id == item.owner_id,
            )
            .with_for_update()
        )
        if row is None:
            row = CommunicationItemRow(
                id=item.id,
                owner_id=item.owner_id,
                created_by=item.created_by,
                created_at=item.created_at,
            )
            _apply_item(row, item)
            CommunicationStore.flush_row(session, row)
            return
        if expected_version is not None and row.version != expected_version:
            raise ConflictError(
                "stale communication matter version",
                reason="stale_version",
                current_version=row.version,
            )
        _apply_item(row, item)
        CommunicationStore.flush_row(session, row)

    @staticmethod
    def flush_row(session: Session, row: object) -> None:
        try:
            with session.begin_nested():
                session.add(row)
                session.flush()
        except IntegrityError as error:
            name = _constraint_of(error)
            if name == _ITEM_PRIMARY_KEY:
                # An id another owner holds answers as a missing row, like any lookup.
                raise NotFoundError("communication matter not found") from None
            if name in _LINK_CONSTRAINTS:
                # A record of another owner is a missing one, so a link cannot probe what exists.
                raise NotFoundError("linked contact, project or task not found") from None
            # The driver's message quotes the failing row, the title and the note with it.
            raise ValidationError("the matter breaks a rule of its table") from None

    @staticmethod
    def ensure_links(
        session: Session,
        owner_id: UUID,
        contact_id: UUID | None,
        project_id: UUID | None,
        task_id: UUID | None,
    ) -> None:
        """Each given link names one of the owner's own records, else it is as good as missing."""

        for model, link in ((ContactRow, contact_id), (ProjectRow, project_id), (TaskRow, task_id)):
            if link is None:
                continue
            found = session.scalar(
                select(model.id).where(
                    model.id == link, model.owner_id == owner_id, model.trashed_at.is_(None)
                )
            )
            if found is None:
                raise NotFoundError("linked contact, project or task not found")

    @staticmethod
    def link_names(
        session: Session,
        owner_id: UUID,
        contact_ids: Collection[UUID],
        project_ids: Collection[UUID],
        task_ids: Collection[UUID],
    ) -> LinkNames:
        """The titles of the owner's live records among the ids; a trashed one has none."""

        contacts = (
            {
                row.id: row.display_name
                for row in session.execute(
                    select(ContactRow.id, ContactRow.display_name).where(
                        ContactRow.owner_id == owner_id,
                        ContactRow.id.in_(contact_ids),
                        ContactRow.trashed_at.is_(None),
                    )
                )
            }
            if contact_ids
            else {}
        )
        projects = (
            {
                row.id: row.title
                for row in session.execute(
                    select(ProjectRow.id, ProjectRow.title).where(
                        ProjectRow.owner_id == owner_id,
                        ProjectRow.id.in_(project_ids),
                        ProjectRow.trashed_at.is_(None),
                    )
                )
            }
            if project_ids
            else {}
        )
        tasks = (
            {
                row.id: row.title
                for row in session.execute(
                    select(TaskRow.id, TaskRow.title).where(
                        TaskRow.owner_id == owner_id,
                        TaskRow.id.in_(task_ids),
                        TaskRow.trashed_at.is_(None),
                    )
                )
            }
            if task_ids
            else {}
        )
        return LinkNames(contacts=contacts, projects=projects, tasks=tasks)

    @staticmethod
    def priority_tiers(
        session: Session, owner_id: UUID, item_ids: Iterable[UUID]
    ) -> dict[UUID, Tier]:
        """The tier each of the owner's matters takes from the priority board, in one query. It
        reads the matter's links only: never its text, and never the context of its source."""

        return PriorityTierLookup.for_matters(session, owner_id, item_ids)

    @staticmethod
    def touch_item(session: Session, owner_id: UUID, item_id: UUID, now: datetime) -> None:
        """Move the matter's `changed_at` (its draft changed); its version stays."""

        session.execute(
            update(CommunicationItemRow)
            .where(
                CommunicationItemRow.id == item_id,
                CommunicationItemRow.owner_id == owner_id,
                CommunicationItemRow.changed_at < now,
            )
            .values(changed_at=now)
        )

    @staticmethod
    def list_items(
        session: Session,
        owner_id: UUID,
        *,
        states: Collection[ItemState],
        now: datetime,
        attention: Attention | None,
        responsibility: Responsibility | None,
        contact_id: UUID | None,
        project_id: UUID | None,
        source_kind: SourceKind | None,
        draft_state: DraftState | None,
        after: tuple[datetime, UUID] | None,
        limit: int,
    ) -> list[Item]:
        """Matters in the given states, newest change first, after the keyset position.

        `draft_state` is the state a reader sees: an approval that no longer holds counts as ready
        for review. A matter has at most one open draft, so a state only a closed draft can have
        (sent, cancelled) finds the matters that have such a draft.
        """

        statement = select(CommunicationItemRow).where(
            CommunicationItemRow.owner_id == owner_id,
            CommunicationItemRow.trashed_at.is_(None),
            _state_clause(states, now),
        )
        if attention is not None:
            statement = statement.where(CommunicationItemRow.attention == attention.value)
        if responsibility is not None:
            statement = statement.where(CommunicationItemRow.responsibility == responsibility.value)
        if contact_id is not None:
            statement = statement.where(CommunicationItemRow.contact_id == contact_id)
        if project_id is not None:
            statement = statement.where(CommunicationItemRow.project_id == project_id)
        if source_kind is not None:
            statement = statement.where(CommunicationItemRow.source_kind == source_kind.value)
        if draft_state is not None:
            lapsed = CommunicationStore.lapsed_approvals(session, owner_id, now)
            statement = statement.where(
                select(CommunicationDraftRow.id)
                .where(
                    CommunicationDraftRow.item_id == CommunicationItemRow.id,
                    CommunicationDraftRow.owner_id == CommunicationItemRow.owner_id,
                    _draft_state_clause(draft_state, lapsed, now),
                )
                .exists()
            )
        if after is not None:
            changed_at, item_id = after
            statement = statement.where(
                or_(
                    CommunicationItemRow.changed_at < changed_at,
                    and_(
                        CommunicationItemRow.changed_at == changed_at,
                        CommunicationItemRow.id < item_id,
                    ),
                )
            )
        rows = session.scalars(
            statement.order_by(
                CommunicationItemRow.changed_at.desc(), CommunicationItemRow.id.desc()
            ).limit(limit)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def summary_rows(session: Session, owner_id: UUID) -> list[Item]:
        """Every live matter that is not resolved: the rows the counts are made from."""

        rows = session.scalars(
            select(CommunicationItemRow)
            .where(
                CommunicationItemRow.owner_id == owner_id,
                CommunicationItemRow.trashed_at.is_(None),
                CommunicationItemRow.state != ItemState.RESOLVED.value,
            )
            .limit(MAX_LIVE_ITEMS + 100)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def count_resolved(session: Session, owner_id: UUID) -> int:
        return (
            session.scalar(
                select(func.count())
                .select_from(CommunicationItemRow)
                .where(
                    CommunicationItemRow.owner_id == owner_id,
                    CommunicationItemRow.trashed_at.is_(None),
                    CommunicationItemRow.state == ItemState.RESOLVED.value,
                )
            )
            or 0
        )

    @staticmethod
    def open_draft(
        session: Session, owner_id: UUID, item_id: UUID, *, lock: bool = False
    ) -> Draft | None:
        statement = _select_drafts().where(
            CommunicationDraftRow.owner_id == owner_id,
            CommunicationDraftRow.item_id == item_id,
            CommunicationDraftRow.closed_at.is_(None),
        )
        found = session.execute(_locked(statement) if lock else statement).tuples().one_or_none()
        return None if found is None else draft_from_row(*found)

    @staticmethod
    def get_draft(
        session: Session,
        owner_id: UUID,
        draft_id: UUID,
        *,
        lock: bool = False,
        include_trashed: bool = False,
    ) -> Draft:
        """A draft of a matter that is not in the trash. `include_trashed` is for recording what
        became of an attempt: the reply may have been sent whatever happened to the matter."""

        statement = (
            _select_drafts()
            .join(
                CommunicationItemRow,
                and_(
                    CommunicationItemRow.id == CommunicationDraftRow.item_id,
                    CommunicationItemRow.owner_id == CommunicationDraftRow.owner_id,
                ),
            )
            .where(
                CommunicationDraftRow.id == draft_id,
                CommunicationDraftRow.owner_id == owner_id,
            )
        )
        if not include_trashed:
            statement = statement.where(CommunicationItemRow.trashed_at.is_(None))
        found = session.execute(_locked(statement) if lock else statement).tuples().one_or_none()
        if found is None:
            raise NotFoundError("communication draft not found")
        return draft_from_row(*found)

    @staticmethod
    def open_drafts_of(session: Session, owner_id: UUID, item_ids: Iterable[UUID]) -> list[Draft]:
        """The open draft of each matter that has one (at most one per matter)."""

        ids = list(item_ids)
        if not ids:
            return []
        rows = session.execute(
            _select_drafts().where(
                CommunicationDraftRow.owner_id == owner_id,
                CommunicationDraftRow.item_id.in_(ids),
                CommunicationDraftRow.closed_at.is_(None),
            )
        ).tuples()
        return [draft_from_row(*found) for found in rows]

    @staticmethod
    def drafts_of(session: Session, owner_id: UUID, item_id: UUID, limit: int) -> list[Draft]:
        """At most `limit` drafts of a matter: the open one, then the closed, newest first."""

        rows = session.execute(
            _select_drafts()
            .where(
                CommunicationDraftRow.owner_id == owner_id,
                CommunicationDraftRow.item_id == item_id,
            )
            .order_by(
                CommunicationDraftRow.closed_at.is_(None).desc(),
                CommunicationDraftRow.created_at.desc(),
                CommunicationDraftRow.id.desc(),
            )
            .limit(limit)
        ).tuples()
        return [draft_from_row(*found) for found in rows]

    @staticmethod
    def prune_closed_drafts(session: Session, owner_id: UUID, item_id: UUID, keep: int) -> None:
        """Delete the oldest cancelled drafts of a matter beyond the `keep` newest.

        A cancelled draft was superseded, so nothing refers to it; this keeps the number of drafts
        per matter bounded. A draft that was sent, and any draft an attempt was made for, stays as
        the record of what was done in the owner's name.
        """

        stale = (
            select(CommunicationDraftRow.id)
            .where(
                CommunicationDraftRow.owner_id == owner_id,
                CommunicationDraftRow.item_id == item_id,
                CommunicationDraftRow.state == DraftState.CANCELLED.value,
                ~exists().where(CommunicationDeliveryRow.draft_id == CommunicationDraftRow.id),
            )
            .order_by(CommunicationDraftRow.created_at.desc(), CommunicationDraftRow.id.desc())
            .offset(keep)
        )
        session.execute(
            delete(CommunicationDraftRow).where(
                CommunicationDraftRow.id.in_(stale), CommunicationDraftRow.owner_id == owner_id
            )
        )

    @staticmethod
    def save_draft(session: Session, draft: Draft, expected_version: int | None) -> None:
        """Insert the draft, or update it when the stored version is `expected_version`."""

        row = session.scalar(
            select(CommunicationDraftRow)
            .where(
                CommunicationDraftRow.id == draft.id,
                CommunicationDraftRow.owner_id == draft.owner_id,
            )
            .with_for_update()
        )
        try:
            with session.begin_nested():
                if row is None:
                    row = CommunicationDraftRow(
                        id=draft.id,
                        owner_id=draft.owner_id,
                        item_id=draft.item_id,
                        created_at=draft.created_at,
                    )
                elif expected_version is not None and row.version != expected_version:
                    raise ConflictError(
                        "stale communication draft version",
                        reason="stale_version",
                        current_version=row.version,
                    )
                _apply_draft(row, draft)
                session.add(row)
                session.flush()
        except IntegrityError as error:
            name = _constraint_of(error)
            if name == _OPEN_DRAFT_INDEX:
                # Someone else opened a draft for the matter first.
                raise ConflictError(
                    "the matter already has an open draft", reason="stale_version"
                ) from None
            if name == _DRAFT_PRIMARY_KEY:
                raise NotFoundError("communication draft not found") from None
            if name == _REPLY_REFERENCE:
                raise NotFoundError("the message to answer was not found") from None
            if name == _APPROVAL_GUARD:
                raise ConflictError("the approval cannot be changed like this") from None
            # The driver's message quotes the failing row, the text and the recipients with it.
            raise ValidationError("the draft breaks a rule of its table") from None

    @staticmethod
    def expired_sent_texts(
        session: Session, now: datetime, kept: Collection[SourceKind], limit: int
    ) -> list[tuple[UUID, UUID]]:
        """The owner and the draft of at most `limit` sent replies of any owner (the worker's job)
        whose text is past its time, oldest first, also for a matter in the trash. A matter of a
        source in `kept` keeps its text; a source this build does not know is not one of them."""

        rows = session.execute(
            select(CommunicationDraftRow.owner_id, CommunicationDraftRow.id)
            .join(
                CommunicationItemRow,
                and_(
                    CommunicationItemRow.id == CommunicationDraftRow.item_id,
                    CommunicationItemRow.owner_id == CommunicationDraftRow.owner_id,
                ),
            )
            .where(
                CommunicationDraftRow.state == DraftState.SENT.value,
                CommunicationDraftRow.body_purged_at.is_(None),
                CommunicationDraftRow.closed_at <= now - SENT_TEXT_TTL,
                CommunicationItemRow.source_kind.not_in([kind.value for kind in kept]),
            )
            .order_by(CommunicationDraftRow.closed_at, CommunicationDraftRow.id)
            .limit(limit)
        )
        return [(owner_id, draft_id) for owner_id, draft_id in rows.tuples()]

    @staticmethod
    def save_purged_draft(session: Session, draft: Draft, expected_version: int) -> None:
        """Write a sent draft without its text (`purge_sent_text`) and clear the digests of its
        attempts with it: either would let someone confirm a guess of a short text."""

        CommunicationStore.save_draft(session, draft, expected_version)
        CommunicationStore.clear_digests(session, draft.owner_id, draft.id)

    @staticmethod
    def changed_since(session: Session, owner_id: UUID, since: datetime, limit: int) -> list[Item]:
        """Matters, trashed ones too, whose `changed_at` is after `since`, oldest change first."""

        rows = session.scalars(
            select(CommunicationItemRow)
            .where(
                CommunicationItemRow.owner_id == owner_id,
                CommunicationItemRow.changed_at > since,
            )
            .order_by(CommunicationItemRow.changed_at, CommunicationItemRow.id)
            .limit(limit)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def drafts_changed_since(
        session: Session, owner_id: UUID, since: datetime, limit: int
    ) -> list[Draft]:
        """Drafts of live matters whose `updated_at` is after `since`, oldest change first."""

        rows = session.execute(
            _select_drafts()
            .join(
                CommunicationItemRow,
                and_(
                    CommunicationItemRow.id == CommunicationDraftRow.item_id,
                    CommunicationItemRow.owner_id == CommunicationDraftRow.owner_id,
                ),
            )
            .where(
                CommunicationDraftRow.owner_id == owner_id,
                CommunicationDraftRow.updated_at > since,
                CommunicationItemRow.trashed_at.is_(None),
            )
            .order_by(CommunicationDraftRow.updated_at, CommunicationDraftRow.id)
            .limit(limit)
        ).tuples()
        return [draft_from_row(*found) for found in rows]

    @staticmethod
    def reply_target(session: Session, owner_id: UUID, reference_id: UUID) -> ReplyTarget:
        """What the owner's stored pointer names now: the only source of a draft's reply target."""

        row = session.scalar(
            select(ExternalReferenceRow)
            .where(
                ExternalReferenceRow.id == reference_id, ExternalReferenceRow.owner_id == owner_id
            )
            .execution_options(populate_existing=True)
        )
        target = _reply_target(row)
        if target is None:
            raise NotFoundError("the message to answer was not found")
        return target

    @staticmethod
    def lapsed_approvals(session: Session, owner_id: UUID, now: datetime) -> list[UUID]:
        """The drafts stored as approved whose approval holds no longer.

        The digest covers the text and what the pointer names, so the one test of an approval is
        made here and not repeated in SQL. Few drafts are approved at a time.
        """

        rows = session.execute(
            _select_drafts().where(
                CommunicationDraftRow.owner_id == owner_id,
                CommunicationDraftRow.state == DraftState.APPROVED.value,
            )
        ).tuples()
        return [
            row.id
            for row, target in rows
            if not approval_is_valid(draft_from_row(row, target), now)
        ]

    @staticmethod
    def next_step_items(
        session: Session, owner_id: UUID, *, now: datetime, today: date, limit: int
    ) -> tuple[list[Item], bool]:
        """Matters that could be the owner's next step: not resolved, not in the trash, and either
        with a follow-up day that has come or the owner's own with a draft that waits for review.

        A matter deferred past `now` is included, so a reader can tell "all deferred" from
        "nothing". The oldest follow-up comes first, then the matters with none, by id; at most
        `limit` rows, and `capped` tells whether there were more. Nothing is written.
        """

        lapsed = CommunicationStore.lapsed_approvals(session, owner_id, now)
        waiting_draft = (
            select(CommunicationDraftRow.id)
            .where(
                CommunicationDraftRow.item_id == CommunicationItemRow.id,
                CommunicationDraftRow.owner_id == CommunicationItemRow.owner_id,
                CommunicationDraftRow.closed_at.is_(None),
                _draft_state_clause(DraftState.READY_FOR_REVIEW, lapsed, now),
            )
            .exists()
        )
        rows = session.scalars(
            select(CommunicationItemRow)
            .where(
                CommunicationItemRow.owner_id == owner_id,
                CommunicationItemRow.trashed_at.is_(None),
                _state_clause((ItemState.OPEN, ItemState.DEFERRED), now),
                or_(
                    CommunicationItemRow.follow_up_on <= today,
                    and_(
                        CommunicationItemRow.responsibility == Responsibility.ME.value,
                        waiting_draft,
                    ),
                ),
            )
            .order_by(CommunicationItemRow.follow_up_on.asc().nulls_last(), CommunicationItemRow.id)
            .limit(limit + 1)
        )
        found = [item_from_row(row) for row in rows]
        # `paginate` cuts to `limit` and gives a cursor only when the extra row shows more exist.
        page, more = paginate(found, limit, cursor_for=lambda _last: True)
        return page, more is not None

    @staticmethod
    def count_ready_drafts(session: Session, owner_id: UUID, now: datetime) -> int:
        """Drafts of live matters that wait for the owner, as `effective_draft_state` reads them."""

        lapsed = CommunicationStore.lapsed_approvals(session, owner_id, now)
        return (
            session.scalar(
                select(func.count())
                .select_from(CommunicationDraftRow)
                .join(
                    CommunicationItemRow,
                    and_(
                        CommunicationItemRow.id == CommunicationDraftRow.item_id,
                        CommunicationItemRow.owner_id == CommunicationDraftRow.owner_id,
                    ),
                )
                .where(
                    CommunicationDraftRow.owner_id == owner_id,
                    CommunicationDraftRow.closed_at.is_(None),
                    _draft_state_clause(DraftState.READY_FOR_REVIEW, lapsed, now),
                    CommunicationItemRow.trashed_at.is_(None),
                )
            )
            or 0
        )


class SqlCommunicationStore(CommunicationStore, StoreBase):
    """The communication operations with the transaction, idempotency and audit of `StoreBase`."""

    def __init__(
        self, session_factory: sessionmaker[Session], telemetry: TelemetryPort | None = None
    ) -> None:
        super().__init__(session_factory, telemetry)
