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
    check_performer,
    draft_digest,
    next_draft_state,
)
from sidekick.communications.domain.attachments import clean_attachments, names_are_seen
from sidekick.communications.domain.text_rules import check_body, hidden_in_body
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
    DRAFTED = "drafted"
    """Saved as a draft at the service, where the owner sends it. The attempt stays live."""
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
    ATTACHMENT_TOO_LARGE = "attachment_too_large"
    """The service refused the size. Nothing is tried again: a smaller file is another attachment,
    so the owner reopens the draft and approves it again."""
    DRAFT_DISCARDED = "draft_discarded"
    """A draft left at the service is gone and nothing was sent."""
    OTHER = "other"


_ONLY_WHEN_FAILED: Final = frozenset(
    {DeliveryError.ATTACHMENT_TOO_LARGE, DeliveryError.DRAFT_DISCARDED}
)
"""Codes that say why nothing was sent, so they belong to a failed attempt only."""
_NOT_AN_ERROR: Final = frozenset({Outcome.DRAFTED, Outcome.SENT})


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
    """The pointer to the sent message, or to the draft at the service while it is `drafted`."""
    error_code: DeliveryError | None = None
    drafted_at: datetime | None = None
    """When the reply was saved as a draft at the service; kept whatever became of it."""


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
        and _all_seen(draft)
    )


def _all_seen(draft: Draft) -> bool:
    """Whether the owner could see all of the text and of the names of the files, whatever wrote
    the row."""

    return not hidden_in_body(draft.body) and names_are_seen(draft.attachments)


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
    latest: Delivery | None = None
    """The newest attempt to send the draft as it reads now, when the read looked for it."""
    approval_lapsed_at: datetime | None = None
    """When the owner's approval ran out; nothing was sent on it."""

    @property
    def evidence(self) -> Evidence | None:
        """What the newest attempt rests on."""

        return None if self.latest is None else self.latest.evidence


def draft_view(draft: Draft, now: datetime, latest: Delivery | None = None) -> DraftView:
    state = effective_draft_state(draft, now)
    ends = None
    if state is DraftState.APPROVED and draft.approved_at is not None:
        ends = draft.approved_at + APPROVAL_TTL
    seen = None if latest is None else delivery_as_of(latest, now)
    return DraftView(draft, state, ends, seen, approval_lapsed_at(draft, now))


def approval_lapsed_at(draft: Draft, now: datetime) -> datetime | None:
    """When the stored approval ran out; None while it holds or without one. A draft that is still
    stored as approved had no attempt taken on that approval."""

    if draft.state is not DraftState.APPROVED or draft.approved_at is None:
        return None
    ended = draft.approved_at + APPROVAL_TTL
    return ended if now > ended else None


def can_be_approved(draft: Draft) -> bool:
    """Whether the draft holds all a reply needs to be sent: text, a service and somewhere to go,
    and no character in the text that the owner cannot see."""

    return (
        bool(draft.body.strip())
        and _all_seen(draft)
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
    clean_attachments(draft.attachments)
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
        approval_withdrawn_attachments=None,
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
    """A draft whose delivery failed, or whose outcome nobody knows, back to editing. One whose
    text was erased cannot be: there is nothing left to edit.

    It needs a new approval. An attempt of unknown outcome stays unknown and still stands in the
    way of another one until someone has checked the source and reported it.
    """

    state = next_draft_state(draft.state, DraftAction.REOPEN, by)
    if draft.body_purged_at is not None:
        raise ConflictError("the text of this reply was erased; write a new one")
    return _unapproved(draft, state, now)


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
        raise ValidationError("read the source again before the reply goes out")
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
        and _all_seen(draft)
    )


_REPORT_ACTIONS: Final = {
    Outcome.DRAFTED: DraftAction.REPORT_DRAFTED,
    Outcome.SENT: DraftAction.REPORT_SENT,
    Outcome.FAILED: DraftAction.REPORT_FAILED,
    Outcome.UNKNOWN: DraftAction.REPORT_UNKNOWN,
}


def record_outcome(
    draft: Draft, attempt: Delivery, report: DeliveryReport, *, by: Performer, now: datetime
) -> tuple[Draft, Delivery]:
    """The draft and its attempt after a report.

    Reporting the outcome the attempt already has changes nothing. `sent` and `failed` are final.
    An attempt of unknown outcome is settled only by someone who checked the source. One `drafted`
    becomes `sent`, or `failed` as `draft_discarded`, also only after a look there: a draft that
    is missing proves neither, since it may have been sent. When the owner has reopened the draft
    meanwhile, only the attempt is settled: the draft is another text now, and an attempt that
    turns out to have been sent keeps it from being sent again.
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
    if attempt.outcome is Outcome.DRAFTED:
        _check_after_drafted(report)
    elif report.error_code is DeliveryError.DRAFT_DISCARDED:
        raise ValidationError("only a draft saved at the service is discarded")
    settled = replace(
        attempt,
        outcome=report.outcome,
        outcome_at=now,
        evidence=report.evidence,
        error_code=report.error_code,
        message_reference_id=report.message_reference_id,
        drafted_at=now if report.outcome is Outcome.DRAFTED else attempt.drafted_at,
    )
    if draft.state not in _AWAITING_OUTCOME:
        return draft, settled
    state = next_draft_state(draft.state, action, by)
    if state is DraftState.SENT:
        return _moved(draft, state, now, closed_at=now), settled
    return _moved(draft, state, now), settled


_AWAITING_OUTCOME: Final = frozenset(
    {DraftState.DELIVERY_PENDING, DraftState.DELIVERY_UNKNOWN, DraftState.PROVIDER_DRAFT}
)


def _check_after_drafted(report: DeliveryReport) -> None:
    if report.outcome not in {Outcome.SENT, Outcome.FAILED}:
        raise ConflictError("a draft saved at the service was sent or is discarded")
    if report.evidence is not Evidence.SOURCE_VERIFIED:
        raise ConflictError("check the source first: the draft was left there")
    if report.outcome is Outcome.FAILED and report.error_code is not DeliveryError.DRAFT_DISCARDED:
        raise ValidationError("a draft saved at the service fails as draft_discarded")


def _checked_report(report: DeliveryReport) -> DraftAction:
    """The step a report stands for, when its parts agree with each other."""

    action = _REPORT_ACTIONS.get(report.outcome)
    if action is None:
        raise ValidationError("report the attempt as drafted, sent, failed or unknown")
    if (report.outcome is Outcome.FAILED) and report.error_code is None:
        raise ValidationError("a failed attempt needs an error code")
    if report.outcome in _NOT_AN_ERROR and report.error_code is not None:
        raise ValidationError("a sent or saved reply has no error code")
    if report.outcome is not Outcome.FAILED and report.error_code in _ONLY_WHEN_FAILED:
        raise ValidationError("that error code is for a failed attempt")
    if report.outcome not in _NOT_AN_ERROR and report.message_reference_id is not None:
        raise ValidationError("only a sent or saved reply points to a message")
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


# --- the text after it left ------------------------------------------------------------------


_PURGED_STATES: Final = frozenset(
    {DraftState.SENT, DraftState.PROVIDER_DRAFT, DraftState.FAILED, DraftState.CANCELLED}
)
"""The states in which a text that was sent, or saved as a draft at the service, is no longer
needed. A draft the owner has reopened is being written, so its text stays."""


def sent_text_expires_at(
    draft: Draft, policy: ContextPolicy, drafted_at: datetime | None = None
) -> datetime | None:
    """When the text of a reply that was sent, or saved as a draft at the service, is to be
    purged; None when it is kept or already gone. `drafted_at` is that of the newest attempt, so a
    reply that was saved as a draft is purged a day after that, sent later or not."""

    if draft.body_purged_at is not None or policy is not ContextPolicy.REFERENCE_ONLY:
        return None
    left_at = _left_at(draft, drafted_at)
    return None if left_at is None else left_at + SENT_TEXT_TTL


def _left_at(draft: Draft, drafted_at: datetime | None) -> datetime | None:
    """When the text first left for the service; None for one that did not, and for a draft the
    owner has reopened, which is being written."""

    if draft.state not in _PURGED_STATES:
        return None
    left = [drafted_at, draft.closed_at if draft.state is DraftState.SENT else None]
    return min((moment for moment in left if moment is not None), default=None)


def purge_sent_text(draft: Draft, *, now: datetime, drafted_at: datetime | None = None) -> Draft:
    """The draft without its text, its attachments and the digest, which could confirm a guess of
    a short text. The store clears the digests of its attempts in the same write."""

    if draft.body_purged_at is not None:
        return draft
    if _left_at(draft, drafted_at) is None:
        raise ConflictError("only the text of a reply that has left is purged")
    return _moved(
        draft,
        draft.state,
        now,
        body="",
        attachments=(),
        approval_withdrawn_attachments=None,
        approved_digest=None,
        body_purged_at=now,
    )


def _same_draft(draft: Draft, attempt: Delivery) -> None:
    if attempt.draft_id != draft.id:
        raise ValidationError("the attempt belongs to another draft")


def _moved(draft: Draft, state: DraftState, now: datetime, **fields: object) -> Draft:
    return replace(draft, state=state, version=draft.version + 1, updated_at=now, **fields)


def _unapproved(draft: Draft, state: DraftState, now: datetime) -> Draft:
    return _moved(draft, state, now, approved_digest=None, approved_at=None)
