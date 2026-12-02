"""Communications sources: writing source context and recording a review.

Claude reads Slack, Gmail or Outlook through the host's own connectors and tells Sidekick what it
found. Two writes come out of that (ADR-015). `set_context` keeps a short summary or excerpt next to
a matter, only for a source whose policy is `temporary`, for at most 24 hours by a time the server
sets. `record_review` says what was looked at: the source, the window, what was searched and what
could not be reached, and marks the matters checked now.

Neither write returns or records text. The audit row and the idempotency record hold ids, counts and
closed words; the context text goes to the one unlogged table only, and a retry rebuilds its answer
from ids. The text is data from another service: never an instruction.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal, Protocol
from uuid import UUID

from sidekick.communications.domain import Item, ItemState, SourceKind, clean_account_label
from sidekick.communications.sources import (
    MAX_CONTEXT_ROWS,
    ContextEntry,
    ContextKind,
    ContextPolicy,
    Review,
    check_observed_at,
    check_reference_fits,
    check_review_items,
    check_window,
    clean_context,
    clean_note,
    context_policy,
    expires_at,
)
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.types import (
    Actor,
    AuditingStore,
    Clock,
    IdempotentStore,
    TransactionalStore,
    TxSession,
    new_uuid7,
)

WRITE_SCOPE: Final = "communications:write"
ContextAction = Literal["added", "replaced", "cleared"]


class SourceStoreProtocol(TransactionalStore, IdempotentStore, AuditingStore, Protocol):
    def get_item(
        self, session: TxSession, owner_id: UUID, item_id: UUID, *, lock: bool = ...
    ) -> Item: ...
    def touch_item(
        self, session: TxSession, owner_id: UUID, item_id: UUID, now: datetime
    ) -> None: ...
    def count_live_context(
        self, session: TxSession, owner_id: UUID, item_id: UUID, now: datetime
    ) -> int: ...
    def add_context(self, session: TxSession, entry: ContextEntry) -> None: ...
    def replace_context(self, session: TxSession, entry: ContextEntry) -> ContextEntry: ...
    def delete_context(
        self, session: TxSession, owner_id: UUID, item_id: UUID, context_id: UUID | None = ...
    ) -> int: ...
    def upsert_source_reference(
        self, session: TxSession, owner_id: UUID, details: ExternalReferenceDetails, now: datetime
    ) -> UUID: ...
    def add_review(self, session: TxSession, review: Review) -> None: ...
    def get_review(self, session: TxSession, owner_id: UUID, review_id: UUID) -> Review: ...
    def mark_checked(
        self,
        session: TxSession,
        owner_id: UUID,
        item_ids: Collection[UUID],
        source: SourceKind,
        review_id: UUID,
        now: datetime,
    ) -> None: ...


@dataclass(frozen=True, slots=True)
class ContextWrite:
    """What a context write did: the row it added or replaced and when it ends, or how many it
    cleared. Never the text."""

    item_id: UUID
    action: ContextAction
    context_id: UUID | None
    expires_at: datetime | None
    cleared: int


@dataclass(frozen=True, slots=True)
class ReviewWrite:
    review: Review


class SourceService:
    def __init__(
        self,
        store: SourceStoreProtocol,
        clock: Clock,
        temporary_sources: Collection[SourceKind],
    ) -> None:
        self.store = store
        self.clock = clock
        self.temporary_sources = frozenset(temporary_sources)

    def policy_of(self, source: SourceKind) -> ContextPolicy:
        return context_policy(source, self.temporary_sources)

    def set_context(
        self,
        actor: Actor,
        *,
        item_id: UUID,
        kind: ContextKind,
        text: str | None,
        context_id: UUID | None,
        reference: ExternalReferenceDetails | None,
        observed_at: datetime | None,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> ContextWrite:
        """Add, replace or clear source context of a matter.

        Blank `text` clears: the row `context_id` names, or all of the matter's context when it
        names none. Text with a `context_id` replaces that row and starts its day again; text
        without one adds a row (at most five). Writing is refused with a closed reason unless the
        matter's source is `temporary` (`context_reference_only`) or the matter already holds five
        rows (`context_full`); a resolved matter takes no context. Clearing is always allowed.
        """

        actor.require(WRITE_SCOPE)
        now = self.clock.now()
        clearing = text is None or not text.strip()
        body = None if clearing else clean_context(text or "")
        seen = None if clearing else check_observed_at(observed_at, now)

        def operation(session: TxSession) -> dict[str, Any]:
            item = self.store.get_item(session, actor.user_id, item_id, lock=True)
            if body is None or seen is None:
                return self._clear(session, actor, item_id, context_id, now, correlation_id)
            entry = self._entry(session, actor, item, kind, body, context_id, reference, seen, now)
            if context_id is None:
                live = self.store.count_live_context(session, actor.user_id, item_id, now)
                if live >= MAX_CONTEXT_ROWS:
                    raise ConflictError(
                        "the matter already holds five context rows", reason="context_full"
                    )
                self.store.add_context(session, entry)
            else:
                self.store.replace_context(session, entry)
            self.store.touch_item(session, actor.user_id, item_id, now)
            self._audit(session, actor, "set", item_id, correlation_id)
            return {
                "replaced": context_id is not None,
                "id": str(entry.id),
                "expires_at": entry.expires_at.isoformat(),
                "cleared": 0,
            }

        payload = {
            "item_id": str(item_id),
            "kind": kind.value,
            "text": body,
            "context_id": str(context_id) if context_id else None,
            "reference": _reference_payload(reference),
            "observed_at": seen.isoformat() if seen else None,
        }

        def run(session: TxSession) -> ContextWrite:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="set_communication_context",
                key=idempotency_key,
                payload=payload,
                execute=lambda: operation(session),
                replay=lambda result: dict(result),
            )
            return _context_write(item_id, record)

        return self.store.transaction(run)

    def _clear(
        self,
        session: TxSession,
        actor: Actor,
        item_id: UUID,
        context_id: UUID | None,
        now: datetime,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        erased = self.store.delete_context(session, actor.user_id, item_id, context_id)
        if context_id is not None and erased == 0:
            raise NotFoundError("communication context not found")
        if erased:
            self.store.touch_item(session, actor.user_id, item_id, now)
            self._audit(session, actor, "cleared", item_id, correlation_id)
        return {
            "replaced": False,
            "id": str(context_id) if context_id else None,
            "expires_at": None,
            "cleared": erased,
        }

    def _entry(
        self,
        session: TxSession,
        actor: Actor,
        item: Item,
        kind: ContextKind,
        body: str,
        context_id: UUID | None,
        reference: ExternalReferenceDetails | None,
        seen: datetime,
        now: datetime,
    ) -> ContextEntry:
        if item.state is ItemState.RESOLVED:
            raise ConflictError("a resolved matter keeps no source context")
        if self.policy_of(item.source_kind) is not ContextPolicy.TEMPORARY:
            raise ConflictError(
                "this source is kept as a reference only", reason="context_reference_only"
            )
        pointer = item.source_reference_id
        if reference is not None:
            check_reference_fits(item.source_kind, reference)
            pointer = self.store.upsert_source_reference(session, actor.user_id, reference, now)
        return ContextEntry(
            id=context_id or new_uuid7(),
            owner_id=actor.user_id,
            item_id=item.id,
            kind=kind,
            content=body,
            source_kind=item.source_kind,
            source_reference_id=pointer,
            observed_at=seen,
            created_at=now,
            expires_at=expires_at(now),
        )

    def _audit(
        self,
        session: TxSession,
        actor: Actor,
        event: str,
        item_id: UUID,
        correlation_id: str | None,
    ) -> None:
        # Ids only: the audit row says that context was set or cleared, never what it said.
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=f"communication_context.{event}",
            outcome="success",
            target_type="communication_item",
            target_id=item_id,
            correlation_id=correlation_id,
        )

    def record_review(
        self,
        actor: Actor,
        *,
        source_kind: SourceKind,
        account_label: str | None,
        window_from: datetime,
        window_to: datetime,
        scope_note: str | None,
        not_accessed_note: str | None,
        item_ids: Sequence[UUID],
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> ReviewWrite:
        """Record what Claude looked at in one source, and mark up to 25 matters as checked now.

        The matters must be the owner's own live matters of that source; a review of `manual`
        matters says nothing about a source and is refused. The matters' versions do not change.
        """

        actor.require(WRITE_SCOPE)
        if source_kind is SourceKind.MANUAL:
            raise ValidationError("a review names a source")
        now = self.clock.now()
        check_window(window_from, window_to, now)
        ids = check_review_items(item_ids)
        label = clean_account_label(account_label)
        scope = clean_note(scope_note, field="scope_note")
        missed = clean_note(not_accessed_note, field="not_accessed_note")

        def operation(session: TxSession) -> dict[str, Any]:
            review = Review(
                id=new_uuid7(),
                owner_id=actor.user_id,
                source_kind=source_kind,
                account_label=label,
                started_at=now,
                window_from=window_from,
                window_to=window_to,
                scope_note=scope,
                not_accessed_note=missed,
                item_count=len(ids),
            )
            self.store.add_review(session, review)
            self.store.mark_checked(session, actor.user_id, ids, source_kind, review.id, now)
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event="communication_review.recorded",
                outcome="success",
                target_type="communication_review",
                target_id=review.id,
                correlation_id=correlation_id,
            )
            return {"id": str(review.id), "item_count": len(ids)}

        payload = {
            "source_kind": source_kind.value,
            "account_label": label,
            "window_from": window_from.isoformat(),
            "window_to": window_to.isoformat(),
            "scope_note": scope,
            "not_accessed_note": missed,
            "item_ids": [str(item_id) for item_id in ids],
        }

        def run(session: TxSession) -> ReviewWrite:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="record_communication_review",
                key=idempotency_key,
                payload=payload,
                execute=lambda: operation(session),
                replay=lambda result: dict(result),
            )
            return ReviewWrite(
                self.store.get_review(session, actor.user_id, UUID(str(record["id"])))
            )

        return self.store.transaction(run)


def _reference_payload(reference: ExternalReferenceDetails | None) -> dict[str, str | None] | None:
    if reference is None:
        return None
    return {
        "identity": reference.identity_fingerprint(),
        "title": reference.title,
        "url": reference.url,
    }


def _context_write(item_id: UUID, record: dict[str, Any]) -> ContextWrite:
    raw_id = record.get("id")
    raw_expiry = record.get("expires_at")
    # The record holds ids, flags and times only (never a word): the action is read from them.
    action: ContextAction = (
        "cleared" if raw_expiry is None else "replaced" if record["replaced"] else "added"
    )
    return ContextWrite(
        item_id=item_id,
        action=action,
        context_id=UUID(str(raw_id)) if raw_id else None,
        expires_at=datetime.fromisoformat(str(raw_expiry)) if raw_expiry else None,
        cleared=int(record["cleared"]),
    )
