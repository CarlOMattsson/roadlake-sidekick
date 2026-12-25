"""The owner's decision about a reply, the hand-over of the approved text, and the outcome.

Three writes and no sending (ADR-015). `decide` is the owner's alone: it approves, revokes or
reopens one draft, bound to the digest of what the owner was shown. `begin` gives the assistant the
exact approved text once, as an attempt, and `record` writes down what became of the attempt.

Each write locks the matter and then the draft, like every other write here, and reads the clock
once both are held, so an approval and an attempt are dated in the order they happened. Who acts
follows from the transport (`current_change_source`), never from an argument.

Audit rows and idempotency records hold ids, flags and times only: no text, no recipient and no
digest, which could confirm a guess of a short text. The fingerprint of a call leaves the digest out
for the same reason, so a key is held to the digest by the attempt it made. A retry of `begin`
builds its answer from the rows as they are now and gets the text only while the attempt is open
(`may_hand_out_text`) and the matter is at the version it had when the attempt was taken. A matter
that has been in the trash or resolved since is at a later one, also when it is back, so only a new
approval hands the text out again.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime
from enum import StrEnum
from typing import Any, Final, Protocol
from uuid import UUID

from sidekick.communications.delivery import (
    Delivery,
    DeliveryReport,
    DraftView,
    Outcome,
    approval_is_valid,
    approve,
    begin_delivery,
    can_be_approved,
    check_shown,
    delivery_as_of,
    draft_view,
    may_hand_out_text,
    record_outcome,
    reopen,
    revoke,
    time_out,
)
from sidekick.communications.domain import (
    ATTACHMENT_DIGEST_VERSION,
    Draft,
    DraftAction,
    DraftState,
    Item,
    ItemState,
    Performer,
    check_performer,
    digest_version,
    editor_of,
)
from sidekick.communications.source_service import SourceStoreProtocol
from sidekick.communications.sources import SourcePointer, check_reference_fits
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors import ConflictError, IdempotencyKeyReusedError, ValidationError
from sidekick.shared.replay import id_replay_record, id_result, record_id
from sidekick.shared.types import Actor, Clock, TxSession, new_uuid7

READ_SCOPE: Final = "communications:read"
WRITE_SCOPE: Final = "communications:write"
DELIVER_SCOPE: Final = "communications:deliver"


class Decision(StrEnum):
    """What the owner decides about one draft, in the app."""

    APPROVE = "approve"
    REVOKE = "revoke"
    REOPEN = "reopen"


_ACTIONS: Final = {
    Decision.APPROVE: DraftAction.APPROVE,
    Decision.REVOKE: DraftAction.REVOKE,
    Decision.REOPEN: DraftAction.REOPEN,
}
_DECIDED_STATES: Final = {
    Decision.APPROVE: DraftState.APPROVED,
    Decision.REVOKE: DraftState.READY_FOR_REVIEW,
    Decision.REOPEN: DraftState.EDITING,
}
_DECIDED_EVENTS: Final = {
    Decision.APPROVE: "communication_draft.approved",
    Decision.REVOKE: "communication_draft.revoked",
    Decision.REOPEN: "communication_draft.reopened",
}


class DeliveryStoreProtocol(SourceStoreProtocol, Protocol):
    def get_item(
        self,
        session: TxSession,
        owner_id: UUID,
        item_id: UUID,
        *,
        lock: bool = ...,
        include_trashed: bool = ...,
    ) -> Item: ...
    def get_draft(
        self,
        session: TxSession,
        owner_id: UUID,
        draft_id: UUID,
        *,
        lock: bool = ...,
        include_trashed: bool = ...,
    ) -> Draft: ...
    def save_draft(
        self, session: TxSession, draft: Draft, expected_version: int | None
    ) -> None: ...
    def attempts_of(self, session: TxSession, owner_id: UUID, draft_id: UUID) -> list[Delivery]: ...
    def get_attempt(
        self, session: TxSession, owner_id: UUID, attempt_id: UUID, *, lock: bool = ...
    ) -> Delivery: ...
    def add_attempt(self, session: TxSession, attempt: Delivery) -> None: ...
    def save_outcome(self, session: TxSession, attempt: Delivery) -> None: ...
    def pointers(
        self, session: TxSession, owner_id: UUID, reference_ids: Iterable[UUID]
    ) -> dict[UUID, SourcePointer]: ...


def needs_newer_client(draft: Draft, shows_digest: str | None) -> bool:
    """Whether a client that did not say it can show this draft may not approve it. One with
    attachments or to be left at the service has a `v3` digest; a client built before it would
    have the owner approve something it does not show. The statement is the client's own: it
    guards against an outdated app, not a dishonest one."""

    return (
        digest_version(draft) == ATTACHMENT_DIGEST_VERSION
        and shows_digest != ATTACHMENT_DIGEST_VERSION
    )


def decisions_for(view: DraftView, item_state: ItemState) -> tuple[Decision, ...]:
    """What the owner can decide about a draft as it reads now; `decide` applies the same rules."""

    if view.state is DraftState.READY_FOR_REVIEW:
        open_matter = item_state is not ItemState.RESOLVED
        return (Decision.APPROVE,) if open_matter and can_be_approved(view.draft) else ()
    if view.state is DraftState.APPROVED:
        return (Decision.REVOKE,)
    if view.state in {DraftState.FAILED, DraftState.DELIVERY_UNKNOWN}:
        return (Decision.REOPEN,) if view.draft.body_purged_at is None else ()
    return ()


@dataclass(frozen=True, slots=True)
class DecidedDraft:
    draft: DraftView
    item: Item


@dataclass(frozen=True, slots=True)
class BegunDelivery:
    """An attempt and the draft it is for. `approved` is the draft whose text may be sent now;
    None on a retry after the attempt was settled or timed out, or its matter was changed."""

    delivery: Delivery
    draft: DraftView
    approved: Draft | None


@dataclass(frozen=True, slots=True)
class RecordedDelivery:
    delivery: Delivery
    draft: DraftView
    message: SourcePointer | None


class DeliveryService:
    def __init__(self, store: DeliveryStoreProtocol, clock: Clock) -> None:
        self.store = store
        self.clock = clock

    # --- the owner's decision ---------------------------------------------------------------

    def decide(
        self,
        actor: Actor,
        *,
        draft_id: UUID,
        digest: str,
        decision: Decision,
        idempotency_key: str,
        shows_digest: str | None = None,
        correlation_id: str | None = None,
    ) -> DecidedDraft:
        """Approve, revoke or reopen one draft. Only the owner's own app may ask.

        `digest` is that of the draft the owner was shown; when the draft has changed since, the
        decision is refused whatever it is. `shows_digest` is the newest digest version the app
        says it can show (`needs_newer_client`). A matter in the trash is not found, and no reply
        to a resolved one is approved. A retry with the same key decides nothing again: it answers
        only while the decision still stands, and is a conflict when the draft has moved on.
        """

        actor.require(WRITE_SCOPE)
        by = _performer()
        check_performer(_ACTIONS[decision], by)

        def operation(session: TxSession) -> dict[str, Any]:
            item, draft = lock_draft(self.store, session, actor.user_id, draft_id)
            now = self.clock.now()
            check_shown(draft, digest)
            if decision is Decision.APPROVE:
                _refuse_resolved(item)
                if needs_newer_client(draft, shows_digest):
                    raise ConflictError(
                        "this app cannot show all of the reply", reason="client_update_required"
                    )
                self._approve(session, draft, digest, by, now)
            else:
                if decision is Decision.REOPEN:
                    draft = write_time_out(self.store, session, draft, now, correlation_id)
                step = revoke if decision is Decision.REVOKE else reopen
                self.store.save_draft(session, step(draft, by=by, now=now), draft.version)
            self.store.touch_item(session, actor.user_id, item.id, now)
            _audit(self.store, session, _DECIDED_EVENTS[decision], draft, correlation_id)
            return id_result(draft.id)

        def run(session: TxSession) -> DecidedDraft:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="decide_communication_draft",
                key=idempotency_key,
                payload={"draft_id": str(draft_id), "decision": decision.value},
                execute=lambda: operation(session),
                replay=id_replay_record,
            )
            draft = self.store.get_draft(session, actor.user_id, record_id(record))
            item = self.store.get_item(session, actor.user_id, draft.item_id)
            view = draft_view(draft, self.clock.now())
            _check_stands(view, decision, digest)
            return DecidedDraft(view, item)

        return self.store.transaction(run)

    def _approve(
        self, session: TxSession, draft: Draft, digest: str, by: Performer, now: datetime
    ) -> None:
        """The approval written. One that lapsed is taken back and saved first: the database does
        not let an approval be replaced in one write."""

        if draft.state is DraftState.APPROVED and not approval_is_valid(draft, now):
            waiting = revoke(draft, by=by, now=now)
            self.store.save_draft(session, waiting, draft.version)
            draft = waiting
        approved = approve(draft, shown_digest=digest, by=by, now=now)
        self.store.save_draft(session, approved, draft.version)

    # --- the attempt ------------------------------------------------------------------------

    def begin(
        self,
        actor: Actor,
        *,
        draft_id: UUID,
        digest: str,
        source_checked: bool,
        client_id: str,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> BegunDelivery:
        """Take the one attempt an approved draft has and hand out the exact approved text.

        Refused without a valid approval of this digest, while an earlier attempt is not known to
        have failed, and for a matter that is resolved or in the trash. A retry by the same client
        with the same key gets the text again only while the attempt still is open and the matter
        has not been changed: trashing, restoring, resolving, reopening or editing it ends that.
        """

        actor.require(DELIVER_SCOPE)
        actor.require(READ_SCOPE)
        by = _performer()
        check_performer(DraftAction.BEGIN, by)

        def operation(session: TxSession) -> dict[str, Any]:
            item, draft = lock_draft(self.store, session, actor.user_id, draft_id)
            now = self.clock.now()
            _refuse_resolved(item)
            pending, attempt = begin_delivery(
                draft,
                self.store.attempts_of(session, actor.user_id, draft.id),
                attempt_id=new_uuid7(),
                shown_digest=digest,
                source_checked=source_checked,
                client_id=client_id,
                by=by,
                now=now,
            )
            # The database compares the attempt with the approval, so it is written while the
            # draft still is approved.
            self.store.add_attempt(session, attempt)
            self.store.save_draft(session, pending, draft.version)
            self.store.touch_item(session, actor.user_id, item.id, now)
            _audit(
                self.store,
                session,
                "communication_delivery.begun",
                draft,
                correlation_id,
                attempt.id,
            )
            return {**id_result(attempt.id), "matter_version": item.version}

        def run(session: TxSession) -> BegunDelivery:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="begin_communication_delivery",
                key=idempotency_key,
                payload={
                    "draft_id": str(draft_id),
                    "source_checked": source_checked,
                    "client_id": client_id,
                },
                execute=lambda: operation(session),
                replay=_begun_replay_record,
            )
            attempt = self.store.get_attempt(session, actor.user_id, record_id(record))
            if attempt.digest is not None and attempt.digest != digest:
                raise IdempotencyKeyReusedError()
            draft = self.store.get_draft(
                session, actor.user_id, attempt.draft_id, include_trashed=True
            )
            item = self.store.get_item(session, actor.user_id, draft.item_id, include_trashed=True)
            now = self.clock.now()
            # A record without the version is from an earlier release and hands out nothing.
            unchanged = record.get("matter_version") == item.version
            handed = unchanged and may_hand_out_text(draft, attempt, now)
            return BegunDelivery(
                delivery_as_of(attempt, now), draft_view(draft, now), draft if handed else None
            )

        return self.store.transaction(run)

    def record(
        self,
        actor: Actor,
        *,
        delivery_id: UUID,
        report: DeliveryReport,
        message: ExternalReferenceDetails | None,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> RecordedDelivery:
        """Write down what became of an attempt, also when its matter is in the trash or resolved.

        Reporting the outcome the attempt already has changes nothing. An attempt that went ten
        minutes without a report is of unknown outcome, so any other outcome then needs a look in
        the source. `message` points to the sent message, or for `drafted` to the draft that was
        saved, and must belong to the service the reply went through. When the owner has reopened
        the draft meanwhile, that service is no longer known here, so the outcome is written
        without the pointer.
        """

        actor.require(DELIVER_SCOPE)
        actor.require(READ_SCOPE)
        by = _performer()
        if message is not None and report.outcome not in {Outcome.SENT, Outcome.DRAFTED}:
            raise ValidationError("only a sent or saved reply points to a message")
        if report.outcome is Outcome.DRAFTED and message is None:
            raise ValidationError("name the draft you saved, as message")

        def operation(session: TxSession) -> dict[str, Any]:
            named = self.store.get_attempt(session, actor.user_id, delivery_id)
            item, draft = lock_draft(
                self.store, session, actor.user_id, named.draft_id, include_trashed=True
            )
            now = self.clock.now()
            # A late report meets the same outcome whether or not a worker has written it down.
            draft = write_time_out(self.store, session, draft, now, correlation_id)
            attempt = self.store.get_attempt(session, actor.user_id, delivery_id, lock=True)
            updated, settled = record_outcome(draft, attempt, report, by=by, now=now)
            if settled is attempt:
                return id_result(attempt.id)
            if message is not None and updated is not draft and draft.provider is not None:
                check_reference_fits(draft.provider, message)
                stored = self.store.upsert_source_reference(session, actor.user_id, message, now)
                settled = replace(settled, message_reference_id=stored)
            self.store.save_outcome(session, settled)
            if updated is not draft:
                self.store.save_draft(session, updated, draft.version)
            self.store.touch_item(session, actor.user_id, item.id, now)
            event = f"communication_delivery.{settled.outcome.value}"
            _audit(self.store, session, event, draft, correlation_id, attempt.id)
            return id_result(attempt.id)

        def run(session: TxSession) -> RecordedDelivery:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="record_communication_delivery",
                key=idempotency_key,
                payload={
                    "delivery_id": str(delivery_id),
                    "outcome": report.outcome.value,
                    "evidence": report.evidence.value,
                    "error_code": None if report.error_code is None else report.error_code.value,
                    "message": None if message is None else message.identity_fingerprint(),
                },
                execute=lambda: operation(session),
                replay=id_replay_record,
            )
            attempt = self.store.get_attempt(session, actor.user_id, record_id(record))
            draft = self.store.get_draft(
                session, actor.user_id, attempt.draft_id, include_trashed=True
            )
            pointer_id = attempt.message_reference_id
            pointers = self.store.pointers(
                session, actor.user_id, [] if pointer_id is None else [pointer_id]
            )
            return RecordedDelivery(
                attempt,
                draft_view(draft, self.clock.now()),
                None if pointer_id is None else pointers.get(pointer_id),
            )

        return self.store.transaction(run)


# --- shared with the worker (`retention`) -------------------------------------------------------


def lock_draft(
    store: DeliveryStoreProtocol,
    session: TxSession,
    owner_id: UUID,
    draft_id: UUID,
    *,
    include_trashed: bool = False,
) -> tuple[Item, Draft]:
    """The matter and then the draft, both locked: the order every writer keeps."""

    named = store.get_draft(session, owner_id, draft_id, include_trashed=include_trashed)
    item = store.get_item(
        session, owner_id, named.item_id, lock=True, include_trashed=include_trashed
    )
    draft = store.get_draft(session, owner_id, draft_id, lock=True, include_trashed=include_trashed)
    return item, draft


def write_time_out(
    store: DeliveryStoreProtocol,
    session: TxSession,
    draft: Draft,
    now: datetime,
    correlation_id: str | None,
) -> Draft:
    """The draft with an overdue attempt written down as unknown, which is how reads already show
    it, so nobody has to wait for a worker; any other draft comes back as it is. The caller holds
    the locks of `lock_draft`."""

    if draft.state is not DraftState.DELIVERY_PENDING:
        return draft
    for attempt in store.attempts_of(session, draft.owner_id, draft.id):
        updated, settled = time_out(draft, attempt, now=now)
        if settled is not attempt:
            store.save_outcome(session, settled)
            store.save_draft(session, updated, draft.version)
            store.touch_item(session, draft.owner_id, draft.item_id, now)
            event = f"communication_delivery.{settled.outcome.value}"
            _audit(store, session, event, draft, correlation_id, attempt.id)
            return updated
    return draft


def _audit(
    store: DeliveryStoreProtocol,
    session: TxSession,
    event: str,
    draft: Draft,
    correlation_id: str | None,
    attempt_id: UUID | None = None,
) -> None:
    """One bounded row: the attempt with its draft, or the draft with its matter."""

    store.append_audit(
        session,
        actor_id=draft.owner_id,
        event=event,
        outcome="success",
        target_type="communication_draft" if attempt_id is None else "communication_delivery",
        target_id=draft.id if attempt_id is None else attempt_id,
        related_id=draft.item_id if attempt_id is None else draft.id,
        correlation_id=correlation_id,
    )


def _check_stands(view: DraftView, decision: Decision, digest: str) -> None:
    """The answer to a decision says it holds, so it must: a retry of an old one may find the draft
    edited, decided on again or under way, and an approval covers the text that was named."""

    draft = view.draft
    if view.state is not _DECIDED_STATES[decision]:
        raise ConflictError(
            "the draft has moved on since the decision",
            reason="stale_version",
            current_version=draft.version,
        )
    if decision is Decision.APPROVE:
        check_shown(draft, digest)


def _begun_replay_record(result: dict[str, Any]) -> dict[str, Any]:
    return {**id_replay_record(result), "matter_version": result["matter_version"]}


def _performer() -> Performer:
    """The owner when the app made the call, else the assistant."""

    return editor_of(current_change_source())


def _refuse_resolved(item: Item) -> None:
    if item.state is ItemState.RESOLVED:
        raise ConflictError("the matter is resolved", reason="matter_resolved")


__all__ = [
    "BegunDelivery",
    "DecidedDraft",
    "Decision",
    "DeliveryService",
    "DeliveryStoreProtocol",
    "RecordedDelivery",
    "decisions_for",
    "lock_draft",
    "needs_newer_client",
    "write_time_out",
]
