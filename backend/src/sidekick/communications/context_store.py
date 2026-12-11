"""Source context, reviews and the pointer of a matter, read and written owner-filtered.

`communication_source_context` is the table that may hold text read in another service. Every read
here filters on `expires_at`, so a purge that runs late leaks nothing; every statement names the
owner except the worker's purges, which are bounded by a row limit. Rows are deleted outright,
never through the trash. Nothing here logs a row's text, and the text is never returned from a
method that lists or counts.
"""

import logging
from collections.abc import Collection, Iterable
from datetime import datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import CursorResult, delete, func, select, update
from sqlalchemy.orm import Session

from sidekick.communications.domain import SourceKind
from sidekick.communications.sources import (
    ContextEntry,
    ContextKind,
    Review,
    SourcePointer,
)
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.references.persistence import ExternalReferenceRow, ExternalReferenceStore
from sidekick.shared.errors import NotFoundError, ValidationError
from sidekick.shared.persistence.models import (
    CommunicationItemRow,
    CommunicationReviewRow,
    CommunicationSourceContextRow,
)

LOGGER = logging.getLogger("sidekick.communications.context")
SOURCE_OF_POINTER = "claude_connector"


def _rows(result: object) -> int:
    """How many rows a DELETE or UPDATE touched."""

    return int(cast(CursorResult[Any], result).rowcount)


def _source(value: str) -> SourceKind:
    try:
        return SourceKind(value)
    except ValueError:
        return SourceKind.OTHER


def _kind(value: str) -> ContextKind:
    try:
        return ContextKind(value)
    except ValueError:
        return ContextKind.SUMMARY


def entry_from_row(row: CommunicationSourceContextRow) -> ContextEntry:
    return ContextEntry(
        id=row.id,
        owner_id=row.owner_id,
        item_id=row.item_id,
        kind=_kind(row.kind),
        content=row.content,
        source_kind=_source(row.source_kind),
        source_reference_id=row.source_reference_id,
        observed_at=row.observed_at,
        created_at=row.created_at,
        expires_at=row.expires_at,
    )


def review_from_row(row: CommunicationReviewRow) -> Review:
    return Review(
        id=row.id,
        owner_id=row.owner_id,
        source_kind=_source(row.source_kind),
        account_label=row.account_label,
        started_at=row.started_at,
        window_from=row.window_from,
        window_to=row.window_to,
        scope_note=row.scope_note,
        not_accessed_note=row.not_accessed_note,
        item_count=row.item_count,
    )


class ContextStore:
    """Context rows, reviews and pointers. Static and owner-filtered; `SqlCommunicationStore`
    adds the transaction boundary, idempotency and audit."""

    # --- context ---------------------------------------------------------------------------

    @staticmethod
    def live_context(
        session: Session, owner_id: UUID, item_id: UUID, now: datetime
    ) -> list[ContextEntry]:
        """The matter's context that has not expired, oldest first. The only read of its text."""

        rows = session.scalars(
            select(CommunicationSourceContextRow)
            .where(
                CommunicationSourceContextRow.owner_id == owner_id,
                CommunicationSourceContextRow.item_id == item_id,
                CommunicationSourceContextRow.expires_at > now,
            )
            .order_by(CommunicationSourceContextRow.created_at, CommunicationSourceContextRow.id)
        )
        return [entry_from_row(row) for row in rows]

    @staticmethod
    def context_counts(
        session: Session, owner_id: UUID, item_ids: Collection[UUID], now: datetime
    ) -> dict[UUID, int]:
        """How many unexpired context rows each matter holds; a matter with none is absent."""

        if not item_ids:
            return {}
        rows = session.execute(
            select(CommunicationSourceContextRow.item_id, func.count())
            .where(
                CommunicationSourceContextRow.owner_id == owner_id,
                CommunicationSourceContextRow.item_id.in_(item_ids),
                CommunicationSourceContextRow.expires_at > now,
            )
            .group_by(CommunicationSourceContextRow.item_id)
        )
        return {item_id: int(count) for item_id, count in rows}

    @staticmethod
    def count_live_context(session: Session, owner_id: UUID, item_id: UUID, now: datetime) -> int:
        return ContextStore.context_counts(session, owner_id, [item_id], now).get(item_id, 0)

    @staticmethod
    def add_context(session: Session, entry: ContextEntry) -> None:
        session.add(
            CommunicationSourceContextRow(
                id=entry.id,
                owner_id=entry.owner_id,
                item_id=entry.item_id,
                kind=entry.kind.value,
                content=entry.content,
                source_kind=entry.source_kind.value,
                source_reference_id=entry.source_reference_id,
                observed_at=entry.observed_at,
                created_at=entry.created_at,
                expires_at=entry.expires_at,
            )
        )
        session.flush()

    @staticmethod
    def replace_context(session: Session, entry: ContextEntry) -> ContextEntry:
        """Rewrite one row in place and start its day again: new text, kind, pointer and times.

        The row must belong to the matter and the owner, else it answers as missing.
        """

        row = session.scalar(
            select(CommunicationSourceContextRow)
            .where(
                CommunicationSourceContextRow.id == entry.id,
                CommunicationSourceContextRow.owner_id == entry.owner_id,
                CommunicationSourceContextRow.item_id == entry.item_id,
            )
            .with_for_update()
        )
        if row is None:
            raise NotFoundError("communication context not found")
        row.kind = entry.kind.value
        row.content = entry.content
        row.source_kind = entry.source_kind.value
        row.source_reference_id = entry.source_reference_id
        row.observed_at = entry.observed_at
        row.created_at = entry.created_at
        row.expires_at = entry.expires_at
        session.flush()
        return entry_from_row(row)

    @staticmethod
    def delete_context(
        session: Session, owner_id: UUID, item_id: UUID, context_id: UUID | None = None
    ) -> int:
        """Erase the matter's context (all of it, or one row) outright. Returns the rows erased."""

        statement = delete(CommunicationSourceContextRow).where(
            CommunicationSourceContextRow.owner_id == owner_id,
            CommunicationSourceContextRow.item_id == item_id,
        )
        if context_id is not None:
            statement = statement.where(CommunicationSourceContextRow.id == context_id)
        return _rows(session.execute(statement))

    @staticmethod
    def purge_expired_context(session: Session, now: datetime, limit: int) -> int:
        """Erase at most `limit` expired context rows of any owner (the worker's job). Returns how
        many. Rows another worker holds are skipped, not waited for. The ids are read first, because
        a delete over a limited, locking subquery may re-run that subquery and remove more."""

        expired = (
            select(CommunicationSourceContextRow.id)
            .where(CommunicationSourceContextRow.expires_at <= now)
            .order_by(CommunicationSourceContextRow.expires_at)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
        ids = list(session.execute(expired).scalars())
        if not ids:
            return 0
        result = session.execute(
            delete(CommunicationSourceContextRow).where(CommunicationSourceContextRow.id.in_(ids))
        )
        return _rows(result)

    # --- reviews ---------------------------------------------------------------------------

    @staticmethod
    def add_review(session: Session, review: Review) -> None:
        session.add(
            CommunicationReviewRow(
                id=review.id,
                owner_id=review.owner_id,
                source_kind=review.source_kind.value,
                account_label=review.account_label,
                started_at=review.started_at,
                window_from=review.window_from,
                window_to=review.window_to,
                scope_note=review.scope_note,
                not_accessed_note=review.not_accessed_note,
                item_count=review.item_count,
            )
        )
        session.flush()

    @staticmethod
    def get_review(session: Session, owner_id: UUID, review_id: UUID) -> Review:
        row = session.scalar(
            select(CommunicationReviewRow).where(
                CommunicationReviewRow.id == review_id, CommunicationReviewRow.owner_id == owner_id
            )
        )
        if row is None:
            raise NotFoundError("communication review not found")
        return review_from_row(row)

    @staticmethod
    def latest_reviews(session: Session, owner_id: UUID, limit: int) -> list[Review]:
        """The newest review of each source and account, newest first, at most `limit`."""

        account = func.coalesce(CommunicationReviewRow.account_label, "")
        newest = (
            select(CommunicationReviewRow.id)
            .where(CommunicationReviewRow.owner_id == owner_id)
            .distinct(CommunicationReviewRow.source_kind, account)
            .order_by(
                CommunicationReviewRow.source_kind,
                account,
                CommunicationReviewRow.started_at.desc(),
                CommunicationReviewRow.id.desc(),
            )
        )
        rows = session.scalars(
            select(CommunicationReviewRow)
            .where(CommunicationReviewRow.id.in_(newest))
            .order_by(CommunicationReviewRow.started_at.desc(), CommunicationReviewRow.id.desc())
            .limit(limit)
        )
        return [review_from_row(row) for row in rows]

    @staticmethod
    def mark_checked(
        session: Session,
        owner_id: UUID,
        item_ids: Collection[UUID],
        source: SourceKind,
        review_id: UUID,
        now: datetime,
    ) -> None:
        """Stamp the matters as checked now in this review. Each must be the owner's own live
        matter of `source`; any other answers as missing, so an id cannot probe what exists. The
        matter's `version` stays; its `changed_at` moves so the open room sees it."""

        if not item_ids:
            return
        rows = list(
            session.execute(
                select(CommunicationItemRow.id, CommunicationItemRow.source_kind)
                .where(
                    CommunicationItemRow.owner_id == owner_id,
                    CommunicationItemRow.id.in_(item_ids),
                    CommunicationItemRow.trashed_at.is_(None),
                )
                .order_by(CommunicationItemRow.id)
                .with_for_update()
            )
        )
        if len(rows) != len(set(item_ids)):
            raise NotFoundError("communication matter not found")
        if any(kind != source.value for _, kind in rows):
            raise ValidationError("a review checks matters of its own source only")
        session.execute(
            update(CommunicationItemRow)
            .where(CommunicationItemRow.owner_id == owner_id, CommunicationItemRow.id.in_(item_ids))
            .values(last_checked_at=now, review_id=review_id, changed_at=now)
        )

    @staticmethod
    def purge_old_reviews(session: Session, before: datetime, limit: int) -> int:
        """Erase at most `limit` reviews that began before `before`, of any owner (the worker's
        job). A matter that named one keeps its `last_checked_at`; only the link is cleared. No row
        lock: the runtime role has no UPDATE on reviews, and a second worker would at worst find the
        rows already gone."""

        old = (
            select(CommunicationReviewRow.id)
            .where(CommunicationReviewRow.started_at < before)
            .order_by(CommunicationReviewRow.started_at)
            .limit(limit)
        )
        ids = list(session.execute(old).scalars())
        if not ids:
            return 0
        result = session.execute(
            delete(CommunicationReviewRow).where(CommunicationReviewRow.id.in_(ids))
        )
        return _rows(result)

    # --- the pointer of a matter ------------------------------------------------------------

    @staticmethod
    def upsert_source_reference(
        session: Session, owner_id: UUID, details: ExternalReferenceDetails, now: datetime
    ) -> UUID:
        """The id of the owner's pointer to this thread or message: refreshed in place when it
        already exists by identity, else created. Same rules as a Task's external link."""

        ExternalReferenceStore.lock_identity(session, owner_id, details)
        existing = ExternalReferenceStore.find_by_identity(session, owner_id, details)
        row = ExternalReferenceStore.upsert_reference(
            session, owner_id, existing, details, source=SOURCE_OF_POINTER, now=now
        )
        session.flush()
        return row.id

    @staticmethod
    def pointers(
        session: Session, owner_id: UUID, reference_ids: Iterable[UUID]
    ) -> dict[UUID, SourcePointer]:
        ids = set(reference_ids)
        if not ids:
            return {}
        rows = session.scalars(
            select(ExternalReferenceRow).where(
                ExternalReferenceRow.owner_id == owner_id, ExternalReferenceRow.id.in_(ids)
            )
        )
        return {
            row.id: SourcePointer(
                id=row.id,
                provider=row.provider,
                kind=row.kind,
                title=row.title,
                url=row.url,
                account_ref=row.account_ref,
                external_id=row.external_id,
                instance_ref=row.instance_ref,
            )
            for row in rows
        }
