"""Approval and delivery: what the owner's yes is bound to, and what one attempt to send may become.

Sidekick never sends (ADR-015). It holds the owner's approval of one exact reply, hands out that
text once while the approval is valid, and records what it is told about the outcome.

An *approval* is bound to the digest of everything that would be sent. It is valid only while the
draft is `approved`, the digest of the draft as it is now equals the approved one, and at most 24
hours have passed. `approval_is_valid` computes that each time an approval is relied on; a stored
state is never enough.

An *attempt* (`Delivery`) is one try at sending an approved draft. A draft has at most one attempt
that is not `failed`, so nothing is sent twice by a second session or a retry. An attempt nobody
reports on becomes `unknown`, and `unknown` leads nowhere on its own: someone checks the source and
reports what is there. Nothing here tries again.

These are plain values and pure functions: nothing here knows storage, a clock or a transport. The
database holds the same line for an approval and for a live attempt (migration 132).
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Final
from uuid import UUID

from sidekick.communications.domain import (
    Draft,
    DraftAction,
    DraftState,
    Performer,
    check_body,
    check_performer,
    draft_digest,
    hidden_in_body,
    next_draft_state,
)
from sidekick.communications.sources import ContextPolicy
from sidekick.shared.errors import ConflictError, ValidationError

APPROVAL_TTL: Final = timedelta(hours=24)
"""How long an approval holds. The database refuses an attempt outside it."""
ATTEMPT_TIMEOUT: Final = timedelta(minutes=10)
"""How long an attempt waits for a report before its outcome counts as unknown."""
SENT_TEXT_TTL: Final = timedelta(hours=24)
"""How long the text of a sent reply is kept when the matter's source is reference only."""
MAX_CLIENT_ID_CHARS: Final = 500


class Outcome(StrEnum):
    PENDING = "pending"
    SENT = "sent"
    FAILED = "failed"
    UNKNOWN = "unknown"


class Evidence(StrEnum):
    """What a reported outcome rests on: the assistant's word, or a look in the source."""

    AGENT_REPORTED = "agent_reported"
    SOURCE_VERIFIED = "source_verified"


class DeliveryError(StrEnum):
    DECLINED_BY_USER = "declined_by_user"
    CONNECTOR_UNAVAILABLE = "connector_unavailable"
    PROVIDER_ERROR = "provider_error"
    TIMEOUT = "timeout"
    OTHER = "other"


@dataclass(frozen=True, slots=True)
class Delivery:
    """One attempt to send one approved draft. It never holds any of the text."""

    id: UUID
    owner_id: UUID
    draft_id: UUID
    digest: str | None
    """The approved digest the attempt was taken on; cleared when the draft's text is purged."""
    client_id: str
    """The client that took the attempt."""
    started_at: datetime
    outcome: Outcome = Outcome.PENDING
    outcome_at: datetime | None = None
    evidence: Evidence | None = None
    message_reference_id: UUID | None = None
    """The pointer to the sent message."""
    error_code: DeliveryError | None = None


@dataclass(frozen=True, slots=True)
class DeliveryReport:
    """What the assistant says became of an attempt."""

    outcome: Outcome
    evidence: Evidence
    error_code: DeliveryError | None = None
    message_reference_id: UUID | None = None


# --- the approval --------------------------------------------------------------------------


def approval_is_valid(draft: Draft, now: datetime) -> bool:
    """Whether the owner's approval covers this draft, as it is, at this moment. A text with a
    character the owner cannot see is never covered, whatever the row says."""

    return (
        draft.state is DraftState.APPROVED
        and draft.approved_digest is not None
        and draft.approved_at is not None
        and draft.approved_digest == draft_digest(draft)
        and draft.approved_at <= now <= draft.approved_at + APPROVAL_TTL
        and not hidden_in_body(draft.body)
    )


def effective_draft_state(draft: Draft, now: datetime) -> DraftState:
    """The state a reader sees: an approval that no longer holds asks for a review again, and a
    delivery nobody reported on in time has an unknown outcome. Nothing is written when that
    happens."""

    if draft.state is DraftState.APPROVED and not approval_is_valid(draft, now):
        return DraftState.READY_FOR_REVIEW
    # A draft is moved at the moment its attempt starts and is not changed while that one waits.
    if draft.state is DraftState.DELIVERY_PENDING and _is_overdue(draft.updated_at, now):
        return DraftState.DELIVERY_UNKNOWN
    return draft.state


def delivery_as_of(attempt: Delivery, now: datetime) -> Delivery:
    """The attempt a reader sees: one that is overdue has an unknown outcome, stored or not."""

    if attempt.outcome is not Outcome.PENDING or not _is_overdue(attempt.started_at, now):
        return attempt
    return replace(
        attempt,
        outcome=Outcome.UNKNOWN,
        outcome_at=attempt.started_at + ATTEMPT_TIMEOUT,
        error_code=DeliveryError.TIMEOUT,
    )


def _is_overdue(started_at: datetime, now: datetime) -> bool:
    return now >= started_at + ATTEMPT_TIMEOUT


@dataclass(frozen=True, slots=True)
class DraftView:
    """A draft as a reader sees it at one moment. Every read answers with this and never with the
    stored state alone, so an approval that lapsed is nowhere shown as one that holds."""

    draft: Draft
    state: DraftState
    approval_expires_at: datetime | None
    """When the approval ends; None unless it holds now."""
    evidence: Evidence | None = None
    """What the newest attempt to send the draft rests on, when the read looked for it."""


def draft_view(draft: Draft, now: datetime, evidence: Evidence | None = None) -> DraftView:
    state = effective_draft_state(draft, now)
    ends = None
    if state is DraftState.APPROVED and draft.approved_at is not None:
        ends = draft.approved_at + APPROVAL_TTL
    return DraftView(draft, state, ends, evidence)


def can_be_approved(draft: Draft) -> bool:
    """Whether the draft holds all a reply needs to be sent: text, a service and somewhere to go,
    and no character in the text that the owner cannot see."""

    return (
        bool(draft.body.strip())
        and not hidden_in_body(draft.body)
        and draft.provider is not None
        and bool(draft.recipients or draft.reply_target)
    )


def approve(draft: Draft, *, shown_digest: str, by: Performer, now: datetime) -> Draft:
    """The draft approved by the owner, bound to the digest of what is stored now.

    `shown_digest` is the digest of what the owner was shown; when the draft has changed since, the
    approval is refused. Only a draft that waits for review is approved: one whose stored approval
    has lapsed is refused here, so the caller revokes it and saves that first, because the database
    does not replace an approval in one write.
    """

    state = next_draft_state(draft.state, DraftAction.APPROVE, by)
    check_body(draft.body)
    if not can_be_approved(draft):
        raise ValidationError(
            "a reply needs its text, its service and a recipient or a message to answer"
        )
    check_shown(draft, shown_digest)
    return _moved(
        draft,
        state,
        now,
        approved_digest=shown_digest,
        approved_at=now,
        approval_withdrawn_at=None,
        approval_withdrawn_fields=(),
        approval_withdrawn_recipients=None,
    )


def check_shown(draft: Draft, shown_digest: str) -> None:
    """Whoever decides about a draft names the digest of what they were shown."""

    if shown_digest != draft_digest(draft):
        raise ConflictError(
            "the draft is not the one that was shown",
            reason="stale_version",
            current_version=draft.version,
        )


def revoke(draft: Draft, *, by: Performer, now: datetime) -> Draft:
    """The draft back in review, without its approval."""

    return _unapproved(draft, next_draft_state(draft.state, DraftAction.REVOKE, by), now)


def reopen(draft: Draft, *, by: Performer, now: datetime) -> Draft:
    """A draft whose delivery failed, or whose outcome nobody knows, back to editing.

    It needs a new approval. An attempt of unknown outcome stays unknown and still stands in the
    way of another one until someone has checked the source and reported it.
    """

    return _unapproved(draft, next_draft_state(draft.state, DraftAction.REOPEN, by), now)


# --- the attempt ---------------------------------------------------------------------------


def begin_delivery(
    draft: Draft,
    attempts: Iterable[Delivery],
    *,
    attempt_id: UUID,
    shown_digest: str,
    source_checked: bool,
    client_id: str,
    by: Performer,
    now: datetime,
) -> tuple[Draft, Delivery]:
    """Take the one attempt an approved draft has. `attempts` are the draft's earlier ones.

    The caller holds the row lock of the draft. Refused unless the approval is valid now, the
    caller names the approved digest, says it read the source again, every earlier attempt is
    known to have failed, and the text holds no character the owner cannot see.
    """

    check_performer(DraftAction.BEGIN, by)
    if not source_checked:
        raise ValidationError("read the source again before the reply is sent")
    if any(attempt.outcome is not Outcome.FAILED for attempt in attempts):
        raise ConflictError(
            "an earlier attempt to send the draft is not known to have failed",
            reason="delivery_live",
        )
    check_body(draft.body)
    if not approval_is_valid(draft, now) or shown_digest != draft.approved_digest:
        raise ConflictError(
            "the owner's approval does not cover this draft now", reason="approval_invalid"
        )
    state = next_draft_state(draft.state, DraftAction.BEGIN, by)
    attempt = Delivery(
        id=attempt_id,
        owner_id=draft.owner_id,
        draft_id=draft.id,
        digest=draft.approved_digest,
        client_id=client_id[:MAX_CLIENT_ID_CHARS],
        started_at=now,
    )
    return _moved(draft, state, now), attempt


def may_hand_out_text(draft: Draft, attempt: Delivery, now: datetime) -> bool:
    """Whether the text of `draft` may be handed to the one who took `attempt`, also on a retry:
    only while the attempt is open and the draft still is exactly what was approved, with nothing in
    it that the owner cannot see."""

    return (
        attempt.draft_id == draft.id
        and attempt.outcome is Outcome.PENDING
        and draft.state is DraftState.DELIVERY_PENDING
        and not _is_overdue(attempt.started_at, now)
        and attempt.digest is not None
        and attempt.digest == draft.approved_digest == draft_digest(draft)
        and not hidden_in_body(draft.body)
    )


_REPORT_ACTIONS: Final = {
    Outcome.SENT: DraftAction.REPORT_SENT,
    Outcome.FAILED: DraftAction.REPORT_FAILED,
    Outcome.UNKNOWN: DraftAction.REPORT_UNKNOWN,
}


def record_outcome(
    draft: Draft, attempt: Delivery, report: DeliveryReport, *, by: Performer, now: datetime
) -> tuple[Draft, Delivery]:
    """The draft and its attempt after a report.

    Reporting the outcome the attempt already has changes nothing. `sent` and `failed` are final.
    An attempt of unknown outcome is settled only by someone who checked the source. When the owner
    has reopened the draft meanwhile, only the attempt is settled: the draft is another text now,
    and an attempt that turns out to have been sent keeps it from being sent again.
    """

    action = _checked_report(report)
    check_performer(action, by)
    _same_draft(draft, attempt)
    if report.outcome is attempt.outcome:
        return draft, attempt
    if attempt.outcome in {Outcome.SENT, Outcome.FAILED}:
        raise ConflictError("the attempt already has another outcome")
    if attempt.outcome is Outcome.UNKNOWN and report.evidence is not Evidence.SOURCE_VERIFIED:
        raise ConflictError("check the source first: the outcome of the attempt is unknown")
    settled = replace(
        attempt,
        outcome=report.outcome,
        outcome_at=now,
        evidence=report.evidence,
        error_code=report.error_code,
        message_reference_id=report.message_reference_id,
    )
    if draft.state not in {DraftState.DELIVERY_PENDING, DraftState.DELIVERY_UNKNOWN}:
        return draft, settled
    state = next_draft_state(draft.state, action, by)
    if state is DraftState.SENT:
        return _moved(draft, state, now, closed_at=now), settled
    return _moved(draft, state, now), settled


def _checked_report(report: DeliveryReport) -> DraftAction:
    """The step a report stands for, when its parts agree with each other."""

    action = _REPORT_ACTIONS.get(report.outcome)
    if action is None:
        raise ValidationError("report the attempt as sent, failed or unknown")
    if (report.outcome is Outcome.FAILED) and report.error_code is None:
        raise ValidationError("a failed attempt needs an error code")
    if report.outcome is Outcome.SENT and report.error_code is not None:
        raise ValidationError("a sent reply has no error code")
    if report.outcome is not Outcome.SENT and report.message_reference_id is not None:
        raise ValidationError("only a sent reply points to a message")
    if report.outcome is Outcome.UNKNOWN and report.evidence is Evidence.SOURCE_VERIFIED:
        raise ValidationError("an outcome that was checked in the source is sent or failed")
    return action


def time_out(draft: Draft, attempt: Delivery, *, now: datetime) -> tuple[Draft, Delivery]:
    """An attempt nobody reported on in time is of unknown outcome, written down as reads already
    show it (`delivery_as_of`); any other is left as it is."""

    _same_draft(draft, attempt)
    seen = delivery_as_of(attempt, now)
    if seen is attempt:
        return draft, attempt
    state = next_draft_state(draft.state, DraftAction.TIME_OUT, "worker")
    return _moved(draft, state, now), seen


# --- the text after it was sent ------------------------------------------------------------


def sent_text_expires_at(draft: Draft, policy: ContextPolicy) -> datetime | None:
    """When the text of a sent reply is to be purged; None when it is kept or already gone."""

    if (
        draft.state is not DraftState.SENT
        or draft.closed_at is None
        or draft.body_purged_at is not None
        or policy is not ContextPolicy.REFERENCE_ONLY
    ):
        return None
    return draft.closed_at + SENT_TEXT_TTL


def purge_sent_text(draft: Draft, *, now: datetime) -> Draft:
    """The sent draft without its text and without the digest, which could confirm a guess of a
    short text. The store clears the digests of its attempts in the same write."""

    if draft.state is not DraftState.SENT:
        raise ConflictError("only the text of a sent reply is purged")
    if draft.body_purged_at is not None:
        return draft
    return _moved(draft, draft.state, now, body="", approved_digest=None, body_purged_at=now)


def _same_draft(draft: Draft, attempt: Delivery) -> None:
    if attempt.draft_id != draft.id:
        raise ValidationError("the attempt belongs to another draft")


def _moved(draft: Draft, state: DraftState, now: datetime, **fields: object) -> Draft:
    return replace(draft, state=state, version=draft.version + 1, updated_at=now, **fields)


def _unapproved(draft: Draft, state: DraftState, now: datetime) -> Draft:
    return _moved(draft, state, now, approved_digest=None, approved_at=None)
