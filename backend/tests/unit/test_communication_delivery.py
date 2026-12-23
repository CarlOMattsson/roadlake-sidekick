"""What an approval is worth, and what one attempt to send may become."""

from __future__ import annotations

from dataclasses import fields, replace
from datetime import UTC, datetime, timedelta
from itertools import product
from typing import Any
from uuid import UUID

import pytest

from sidekick.communications.delivery import (
    APPROVAL_TTL,
    ATTEMPT_TIMEOUT,
    SENT_TEXT_TTL,
    Delivery,
    DeliveryError,
    DeliveryReport,
    Evidence,
    Outcome,
    approval_is_valid,
    approve,
    begin_delivery,
    delivery_as_of,
    draft_view,
    effective_draft_state,
    may_hand_out_text,
    purge_sent_text,
    record_outcome,
    reopen,
    revoke,
    sent_text_expires_at,
    time_out,
)
from sidekick.communications.delivery_service import Decision, decisions_for
from sidekick.communications.domain import (
    Draft,
    DraftChange,
    DraftState,
    ItemState,
    RecipientChange,
    ReplyTarget,
    SourceKind,
    apply_draft_change,
    draft_digest,
    net_recipient_change,
)
from sidekick.communications.sources import ContextPolicy
from sidekick.shared.errors import ConflictError, PermissionDeniedError, ValidationError

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=UTC)
SECOND = timedelta(seconds=1)
TARGET = ReplyTarget(
    reference_id=UUID(int=9),
    kind="mail",
    provider="google_gmail",
    account_ref="owner@example.test",
    external_id="thread-1",
    instance_ref=None,
    url="https://mail.example.test/thread-1",
)
SENT = DeliveryReport(Outcome.SENT, Evidence.AGENT_REPORTED)
FAILED = DeliveryReport(Outcome.FAILED, Evidence.AGENT_REPORTED, DeliveryError.PROVIDER_ERROR)
UNKNOWN = DeliveryReport(Outcome.UNKNOWN, Evidence.AGENT_REPORTED)
DRAFTED = DeliveryReport(Outcome.DRAFTED, Evidence.AGENT_REPORTED)
VERIFIED_SENT = replace(SENT, evidence=Evidence.SOURCE_VERIFIED)
VERIFIED_FAILED = replace(FAILED, evidence=Evidence.SOURCE_VERIFIED)


def _draft(**overrides: Any) -> Draft:
    values: dict[str, Any] = {
        "id": UUID(int=1),
        "owner_id": UUID(int=2),
        "item_id": UUID(int=3),
        "body": "Thanks, I will pay on Friday.",
        "destination_label": None,
        "state": DraftState.READY_FOR_REVIEW,
        "last_edited_by": "assistant",
        "closed_at": None,
        "version": 4,
        "created_at": NOW,
        "updated_at": NOW,
        "provider": SourceKind.GMAIL,
        "recipients": ("landlord@example.test",),
        "reply_target": TARGET,
        **overrides,
    }
    return Draft(**values)


def _approve(draft: Draft, now: datetime = NOW) -> Draft:
    return approve(draft, shown_digest=draft_digest(draft), by="owner", now=now)


def _begin(
    draft: Draft, attempts: tuple[Delivery, ...] = (), now: datetime = NOW, **overrides: Any
) -> tuple[Draft, Delivery]:
    arguments: dict[str, Any] = {
        "attempt_id": UUID(int=100 + len(attempts)),
        "shown_digest": draft_digest(draft),
        "source_checked": True,
        "client_id": "client-1",
        "by": "assistant",
        "now": now,
        **overrides,
    }
    return begin_delivery(draft, attempts, **arguments)


def _report(
    draft: Draft, attempt: Delivery, report: DeliveryReport, now: datetime = NOW
) -> tuple[Draft, Delivery]:
    return record_outcome(draft, attempt, report, by="assistant", now=now)


# --- the approval --------------------------------------------------------------------------


def _edit(draft: Draft, change: DraftChange, now: datetime) -> Draft:
    return apply_draft_change(draft, change, editor="owner", now=now)


def test_an_edit_after_the_approval_leaves_a_trace_of_what_it_changed() -> None:
    approved = _approve(_draft())
    assert (approved.approval_withdrawn_at, approved.approval_withdrawn_fields) == (None, ())
    later = NOW + timedelta(minutes=5)

    edited = _edit(
        approved,
        DraftChange(
            body="Something else",
            recipients=("someone@example.test",),
            subject="Rent",
            reply_target=None,
        ),
        later,
    )

    assert (edited.state, edited.approved_digest, edited.approved_at) == (
        DraftState.EDITING,
        None,
        None,
    )
    assert edited.approval_withdrawn_at == later
    assert edited.approval_withdrawn_fields == ("recipients", "subject", "thread", "body")
    account = _edit(approved, DraftChange(account_label="Work"), later)
    assert account.approval_withdrawn_fields == ("account",)


def test_a_change_that_changes_nothing_keeps_the_approval_and_leaves_no_trace() -> None:
    approved = _approve(_draft())

    same = _edit(approved, DraftChange(body=approved.body), NOW + timedelta(minutes=5))

    assert same is approved
    assert (same.approval_withdrawn_at, same.approval_withdrawn_fields) == (None, ())


def test_an_edit_before_the_approval_leaves_no_trace() -> None:
    draft = _draft()

    edited = _edit(draft, DraftChange(body="Another text"), NOW)

    assert (edited.approval_withdrawn_at, edited.approval_withdrawn_fields) == (None, ())
    taken_back = revoke(_approve(draft), by="owner", now=NOW)
    assert (taken_back.approval_withdrawn_at, taken_back.approval_withdrawn_fields) == (None, ())


def test_the_trace_stays_through_later_edits_and_goes_with_the_next_approval() -> None:
    later = NOW + timedelta(minutes=5)
    edited = _edit(_approve(_draft()), DraftChange(body="Something else"), later)
    again = _edit(edited, DraftChange(recipients=("other@example.test",)), later + SECOND)
    assert (again.approval_withdrawn_at, again.approval_withdrawn_fields) == (
        later,
        ("recipients", "body"),
    )

    ready = _edit(again, DraftChange(state=DraftState.READY_FOR_REVIEW), later + SECOND)
    assert ready.approval_withdrawn_fields == ("recipients", "body")
    approved = _approve(ready, later + 2 * SECOND)

    assert approved.state is DraftState.APPROVED
    assert (approved.approval_withdrawn_at, approved.approval_withdrawn_fields) == (None, ())


def test_each_later_change_before_the_next_approval_adds_its_part_to_the_trace() -> None:
    later = NOW + timedelta(minutes=5)
    approved = _approve(_draft())

    recipients = _edit(approved, DraftChange(recipients=("other@example.test",)), later)
    subject = _edit(recipients, DraftChange(subject="Rent"), later + SECOND)

    assert subject.approval_withdrawn_at == later
    assert subject.approval_withdrawn_fields == ("recipients", "subject")
    ready = _edit(subject, DraftChange(state=DraftState.READY_FOR_REVIEW), later + 2 * SECOND)
    assert ready.approval_withdrawn_fields == ("recipients", "subject")
    approved_again = _approve(ready, later + 3 * SECOND)
    assert (
        approved_again.approval_withdrawn_at,
        approved_again.approval_withdrawn_fields,
    ) == (None, ())


def test_the_recipients_an_edit_added_and_removed_are_kept_until_the_next_approval() -> None:
    later = NOW + timedelta(minutes=5)
    approved = _approve(_draft(recipients=("landlord@example.test", "anna@example.test")))
    assert approved.approval_withdrawn_recipients is None

    edited = _edit(
        approved,
        DraftChange(recipients=("landlord@example.test", "bo@example.test")),
        later,
    )
    assert edited.approval_withdrawn_recipients == RecipientChange(
        added=("bo@example.test",), removed=("anna@example.test",)
    )
    more = _edit(
        edited,
        DraftChange(recipients=("landlord@example.test", "bo@example.test", "cy@example.test")),
        later + SECOND,
    )
    assert more.approval_withdrawn_recipients == RecipientChange(
        added=("bo@example.test", "cy@example.test"), removed=("anna@example.test",)
    )

    ready = _edit(more, DraftChange(state=DraftState.READY_FOR_REVIEW), later + 2 * SECOND)
    assert ready.approval_withdrawn_recipients == more.approval_withdrawn_recipients
    assert _approve(ready, later + 3 * SECOND).approval_withdrawn_recipients is None


def test_a_recipient_added_and_removed_again_or_the_other_way_round_nets_out() -> None:
    later = NOW + timedelta(minutes=5)
    approved = _approve(_draft(recipients=("landlord@example.test", "anna@example.test")))

    added = _edit(
        approved,
        DraftChange(recipients=("landlord@example.test", "anna@example.test", "bo@example.test")),
        later,
    )
    back = _edit(
        added,
        DraftChange(recipients=("landlord@example.test", "anna@example.test")),
        later + SECOND,
    )
    assert back.approval_withdrawn_recipients == RecipientChange()
    assert back.approval_withdrawn_fields == ("recipients",)

    removed = _edit(approved, DraftChange(recipients=("landlord@example.test",)), later)
    restored = _edit(
        removed,
        DraftChange(recipients=("landlord@example.test", "ANNA@example.test")),
        later + SECOND,
    )
    assert restored.approval_withdrawn_recipients == RecipientChange()


def test_the_same_address_with_or_without_a_name_is_one_recipient() -> None:
    change = net_recipient_change(
        None,
        ("anna@example.test",),
        ("Anna Andersson <ANNA@example.test>", "bo@example.test"),
    )

    assert change == RecipientChange(added=("bo@example.test",), removed=())


def test_an_edit_that_leaves_the_recipients_alone_adds_no_recipient_trace() -> None:
    later = NOW + timedelta(minutes=5)
    approved = _approve(_draft())

    body = _edit(approved, DraftChange(body="Something else"), later)
    assert body.approval_withdrawn_fields == ("body",)
    assert body.approval_withdrawn_recipients is None
    reordered = _edit(
        _approve(_draft(recipients=("a@example.test", "b@example.test"))),
        DraftChange(recipients=("b@example.test", "a@example.test")),
        later,
    )
    assert reordered.approval_withdrawn_fields == ("recipients",)
    assert reordered.approval_withdrawn_recipients == RecipientChange()
    assert (
        _edit(_draft(), DraftChange(recipients=("x@example.test",)), later)
    ).approval_withdrawn_recipients is None


def test_leaving_the_service_removes_every_recipient_in_the_trace() -> None:
    approved = _approve(_draft(recipients=("landlord@example.test",)))

    edited = _edit(approved, DraftChange(provider=SourceKind.SLACK), NOW + timedelta(minutes=5))

    assert edited.approval_withdrawn_recipients == RecipientChange(
        added=(), removed=("landlord@example.test",)
    )


def test_an_approval_is_bound_to_the_text_the_owner_was_shown() -> None:
    draft = _draft()
    shown = draft_digest(draft)

    approved = approve(draft, shown_digest=shown, by="owner", now=NOW)

    assert (approved.state, approved.approved_digest) == (DraftState.APPROVED, shown)
    assert (approved.approved_at, approved.version) == (NOW, 5)
    assert approval_is_valid(approved, NOW)
    edited = replace(draft, body="Something else", version=5)
    with pytest.raises(ConflictError) as refused:
        approve(edited, shown_digest=shown, by="owner", now=NOW)
    assert refused.value.reason == "stale_version"


@pytest.mark.parametrize("by", ["assistant", "worker"])
def test_only_the_owner_approves_revokes_and_reopens(by: Any) -> None:
    draft = _draft()
    with pytest.raises(PermissionDeniedError):
        approve(draft, shown_digest=draft_digest(draft), by=by, now=NOW)
    with pytest.raises(PermissionDeniedError):
        revoke(_approve(draft), by=by, now=NOW)
    with pytest.raises(PermissionDeniedError):
        reopen(replace(_approve(draft), state=DraftState.FAILED), by=by, now=NOW)


@pytest.mark.parametrize(
    "overrides",
    [
        {"body": "  \n"},
        {"provider": None, "recipients": (), "reply_target": None},
        {"recipients": (), "reply_target": None},
    ],
)
def test_a_reply_that_could_not_be_sent_is_not_approved(overrides: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        _approve(_draft(**overrides))


def test_an_older_text_with_a_hidden_character_cannot_be_approved() -> None:
    draft = _draft(body="Thanks, I will pay\u202e 100")

    with pytest.raises(ValidationError, match=r"U\+202E"):
        _approve(draft)
    assert decisions_for(draft_view(draft, NOW), ItemState.OPEN) == ()


def test_a_hidden_character_is_never_handed_out_whatever_the_row_says() -> None:
    """A text approved, or taken, before the check existed: its digest fits all the same."""

    hidden = _draft(body="Thanks, I will pay\u202e 100")
    digest = draft_digest(hidden)
    approved = replace(hidden, state=DraftState.APPROVED, approved_digest=digest, approved_at=NOW)

    assert not approval_is_valid(approved, NOW)
    assert effective_draft_state(approved, NOW) is DraftState.READY_FOR_REVIEW
    with pytest.raises(ValidationError, match=r"U\+202E"):
        _begin(approved)
    taken = replace(approved, state=DraftState.DELIVERY_PENDING)
    attempt = Delivery(UUID(int=50), taken.owner_id, taken.id, digest, "client-1", NOW)
    assert not may_hand_out_text(taken, attempt, NOW)


def test_an_approval_holds_for_24_hours_and_not_before_it_was_given() -> None:
    approved = _approve(_draft())

    assert timedelta(hours=24) == APPROVAL_TTL
    assert approval_is_valid(approved, NOW + APPROVAL_TTL)
    assert not approval_is_valid(approved, NOW + APPROVAL_TTL + SECOND)
    assert not approval_is_valid(approved, NOW - SECOND)


def test_an_approval_that_lapsed_reads_as_ready_for_review() -> None:
    approved = _approve(_draft())
    later = NOW + APPROVAL_TTL + SECOND

    assert effective_draft_state(approved, NOW) is DraftState.APPROVED
    assert effective_draft_state(approved, later) is DraftState.READY_FOR_REVIEW
    with pytest.raises(ConflictError):
        _approve(approved, later)
    again = _approve(revoke(approved, by="owner", now=later), later)
    assert approval_is_valid(again, later)


@pytest.mark.parametrize(
    "change",
    [
        {"body": "Another text"},
        {"recipients": ("other@example.test",)},
        {"account_label": "Gmail work"},
        {"reply_target": None},
        {"reply_target": replace(TARGET, external_id="thread-2")},
        {"reply_target": replace(TARGET, url="https://mail.example.test/thread-2")},
        {"approved_digest": None},
        {"approved_at": None},
        {"state": DraftState.READY_FOR_REVIEW},
    ],
)
def test_an_approval_is_worth_nothing_when_the_stored_draft_is_another(
    change: dict[str, Any],
) -> None:
    """Also when the row was changed without going through the domain, and when the pointer that is
    answered was refreshed in place."""

    changed = replace(_approve(_draft()), **change)

    assert not approval_is_valid(changed, NOW)
    with pytest.raises(ConflictError):
        _begin(changed)


# --- the attempt ---------------------------------------------------------------------------


def test_an_attempt_takes_the_approval_once() -> None:
    draft, attempt = _begin(_approve(_draft()))

    assert draft.state is DraftState.DELIVERY_PENDING
    assert (attempt.outcome, attempt.digest) == (Outcome.PENDING, draft.approved_digest)
    assert may_hand_out_text(draft, attempt, NOW)
    with pytest.raises(ConflictError):
        _begin(draft, (attempt,))


@pytest.mark.parametrize("by", ["owner", "worker"])
def test_only_the_assistant_takes_an_attempt(by: Any) -> None:
    with pytest.raises(PermissionDeniedError):
        _begin(_approve(_draft()), by=by)


def test_an_attempt_needs_the_approved_digest_and_a_fresh_look_at_the_source() -> None:
    approved = _approve(_draft())

    with pytest.raises(ConflictError):
        _begin(approved, shown_digest="0" * 64)
    with pytest.raises(ValidationError):
        _begin(approved, source_checked=False)
    with pytest.raises(ConflictError):
        _begin(approved, now=NOW + APPROVAL_TTL + SECOND)


@pytest.mark.parametrize("state", [s for s in DraftState if s is not DraftState.APPROVED])
def test_no_other_state_starts_a_delivery(state: DraftState) -> None:
    with pytest.raises(ConflictError):
        _begin(replace(_approve(_draft()), state=state))


@pytest.mark.parametrize(
    ("outcome", "refused"),
    [
        (Outcome.PENDING, True),
        (Outcome.UNKNOWN, True),
        (Outcome.SENT, True),
        (Outcome.FAILED, False),
    ],
)
def test_an_earlier_attempt_stands_in_the_way_unless_it_failed(
    outcome: Outcome, refused: bool
) -> None:
    approved = _approve(_draft())
    earlier = Delivery(UUID(int=50), approved.owner_id, approved.id, None, "client-1", NOW, outcome)

    if refused:
        with pytest.raises(ConflictError):
            _begin(approved, (earlier,))
    else:
        assert _begin(approved, (earlier,))[1].outcome is Outcome.PENDING


def test_the_text_is_handed_out_again_only_while_the_attempt_is_open() -> None:
    draft, attempt = _begin(_approve(_draft()))

    assert may_hand_out_text(draft, attempt, NOW + ATTEMPT_TIMEOUT - SECOND)
    assert not may_hand_out_text(draft, attempt, NOW + ATTEMPT_TIMEOUT)
    assert not may_hand_out_text(replace(draft, body="Another text"), attempt, NOW)
    assert not may_hand_out_text(replace(draft, id=UUID(int=7)), attempt, NOW)
    for report in (SENT, FAILED, UNKNOWN):
        assert not may_hand_out_text(*_report(draft, attempt, report), NOW)


# --- the outcome ---------------------------------------------------------------------------

# From the outcome an attempt has, what a report of each kind leads to; None is a refusal.
OUTCOMES: dict[tuple[str, str, str], str | None] = {
    ("pending", "sent", "agent_reported"): "sent",
    ("pending", "sent", "source_verified"): "sent",
    ("pending", "failed", "agent_reported"): "failed",
    ("pending", "failed", "source_verified"): "failed",
    ("pending", "unknown", "agent_reported"): "unknown",
    ("unknown", "sent", "agent_reported"): None,
    ("unknown", "sent", "source_verified"): "sent",
    ("unknown", "failed", "agent_reported"): None,
    ("unknown", "failed", "source_verified"): "failed",
    ("unknown", "unknown", "agent_reported"): "unknown",
    ("sent", "sent", "agent_reported"): "sent",
    ("sent", "sent", "source_verified"): "sent",
    ("sent", "failed", "agent_reported"): None,
    ("sent", "failed", "source_verified"): None,
    ("sent", "unknown", "agent_reported"): None,
    ("failed", "sent", "agent_reported"): None,
    ("failed", "sent", "source_verified"): None,
    ("failed", "failed", "agent_reported"): "failed",
    ("failed", "failed", "source_verified"): "failed",
    ("failed", "unknown", "agent_reported"): None,
    ("pending", "drafted", "agent_reported"): "drafted",
    ("pending", "drafted", "source_verified"): "drafted",
    ("drafted", "drafted", "agent_reported"): "drafted",
    ("drafted", "drafted", "source_verified"): "drafted",
    ("drafted", "sent", "agent_reported"): None,
    ("drafted", "sent", "source_verified"): "sent",
    ("drafted", "failed", "agent_reported"): None,
    ("drafted", "failed", "source_verified"): "failed",
    ("drafted", "unknown", "agent_reported"): None,
    ("unknown", "drafted", "agent_reported"): None,
    ("unknown", "drafted", "source_verified"): "drafted",
    ("sent", "drafted", "agent_reported"): None,
    ("sent", "drafted", "source_verified"): None,
    ("failed", "drafted", "agent_reported"): None,
    ("failed", "drafted", "source_verified"): None,
}
DRAFT_STATE_OF = {
    "pending": DraftState.DELIVERY_PENDING,
    "drafted": DraftState.PROVIDER_DRAFT,
    "sent": DraftState.SENT,
    "failed": DraftState.FAILED,
    "unknown": DraftState.DELIVERY_UNKNOWN,
}


def _settled(outcome: str) -> tuple[Draft, Delivery]:
    draft, attempt = _begin(_approve(_draft()))
    if outcome == "pending":
        return draft, attempt
    reports = {"drafted": DRAFTED, "sent": SENT, "failed": FAILED, "unknown": UNKNOWN}
    return _report(draft, attempt, reports[outcome])


@pytest.mark.parametrize(
    ("current", "reported", "evidence"),
    [
        combination
        for combination in product(
            Outcome, (Outcome.DRAFTED, Outcome.SENT, Outcome.FAILED, Outcome.UNKNOWN), Evidence
        )
        if combination[1:] != (Outcome.UNKNOWN, Evidence.SOURCE_VERIFIED)
    ],
)
def test_every_report_on_every_outcome(
    current: Outcome, reported: Outcome, evidence: Evidence
) -> None:
    expected = OUTCOMES[(current.value, reported.value, evidence.value)]
    draft, attempt = _settled(current.value)
    error = None
    if reported is Outcome.FAILED:
        drafted = current is Outcome.DRAFTED
        error = DeliveryError.DRAFT_DISCARDED if drafted else DeliveryError.PROVIDER_ERROR
    report = DeliveryReport(reported, evidence, error)

    if expected is None:
        with pytest.raises(ConflictError):
            _report(draft, attempt, report)
        return
    later_draft, later_attempt = _report(draft, attempt, report, NOW + SECOND)
    assert later_attempt.outcome.value == expected
    assert later_draft.state is DRAFT_STATE_OF[expected]
    if current is reported:
        assert (later_draft, later_attempt) == (draft, attempt)


@pytest.mark.parametrize(
    "report",
    [
        DeliveryReport(Outcome.PENDING, Evidence.AGENT_REPORTED),
        DeliveryReport(Outcome.FAILED, Evidence.AGENT_REPORTED),
        DeliveryReport(Outcome.SENT, Evidence.AGENT_REPORTED, DeliveryError.OTHER),
        DeliveryReport(Outcome.UNKNOWN, Evidence.SOURCE_VERIFIED),
        DeliveryReport(Outcome.DRAFTED, Evidence.AGENT_REPORTED, DeliveryError.OTHER),
        replace(FAILED, message_reference_id=UUID(int=5)),
        replace(UNKNOWN, message_reference_id=UUID(int=5)),
    ],
)
def test_a_report_that_contradicts_itself_is_refused(report: DeliveryReport) -> None:
    draft, attempt = _begin(_approve(_draft()))

    with pytest.raises(ValidationError):
        _report(draft, attempt, report)


@pytest.mark.parametrize("by", ["owner", "worker"])
def test_only_the_assistant_reports(by: Any) -> None:
    draft, attempt = _begin(_approve(_draft()))

    with pytest.raises(PermissionDeniedError):
        record_outcome(draft, attempt, SENT, by=by, now=NOW)


def test_a_refused_size_is_the_code_of_a_failed_attempt_only() -> None:
    draft, attempt = _begin(_approve(_draft()))
    too_large = replace(FAILED, error_code=DeliveryError.ATTACHMENT_TOO_LARGE)

    later, settled = _report(draft, attempt, too_large)
    assert (later.state, settled.outcome) == (DraftState.FAILED, Outcome.FAILED)
    assert settled.error_code is DeliveryError.ATTACHMENT_TOO_LARGE
    with pytest.raises(ValidationError):
        _report(draft, attempt, replace(UNKNOWN, error_code=DeliveryError.ATTACHMENT_TOO_LARGE))


def test_a_report_on_the_attempt_of_another_draft_is_refused() -> None:
    draft, attempt = _begin(_approve(_draft()))

    with pytest.raises(ValidationError):
        _report(replace(draft, id=UUID(int=7)), attempt, SENT)


def test_a_sent_draft_is_closed_and_keeps_the_pointer_to_its_message() -> None:
    draft, attempt = _begin(_approve(_draft()))

    draft, attempt = _report(draft, attempt, replace(SENT, message_reference_id=UUID(int=5)))

    assert draft.closed_at == NOW
    assert attempt.message_reference_id == UUID(int=5)


def test_a_silent_attempt_becomes_unknown_and_nothing_tries_again() -> None:
    draft, attempt = _begin(_approve(_draft()))
    late = NOW + ATTEMPT_TIMEOUT + timedelta(minutes=4)
    read = delivery_as_of(attempt, late)

    assert time_out(draft, attempt, now=NOW + ATTEMPT_TIMEOUT - SECOND) == (draft, attempt)
    draft, attempt = time_out(draft, attempt, now=late)

    assert attempt == read, "what is written is what was read before"

    assert draft.state is DraftState.DELIVERY_UNKNOWN
    assert (attempt.outcome, attempt.error_code) == (Outcome.UNKNOWN, DeliveryError.TIMEOUT)
    assert attempt.evidence is None
    assert time_out(draft, attempt, now=NOW + timedelta(days=9)) == (draft, attempt)
    with pytest.raises(ConflictError):
        _begin(draft, (attempt,))


def test_a_silent_attempt_reads_as_unknown_from_the_moment_it_times_out() -> None:
    pending, attempt = _begin(_approve(_draft()))
    due = NOW + ATTEMPT_TIMEOUT

    before = draft_view(pending, due - SECOND)
    assert before.state is DraftState.DELIVERY_PENDING
    assert delivery_as_of(attempt, due - SECOND) is attempt
    assert decisions_for(before, ItemState.OPEN) == ()

    view = draft_view(pending, due)
    seen = delivery_as_of(attempt, due + timedelta(hours=1))
    assert view.state is DraftState.DELIVERY_UNKNOWN
    assert decisions_for(view, ItemState.OPEN) == (Decision.REOPEN,)
    assert (seen.outcome, seen.outcome_at, seen.error_code) == (
        Outcome.UNKNOWN,
        due,
        DeliveryError.TIMEOUT,
    )
    assert pending.state is DraftState.DELIVERY_PENDING, "nothing is written by a read"


def test_a_reopened_draft_waits_until_the_unknown_attempt_is_known_to_have_failed() -> None:
    draft, attempt = _settled("unknown")
    reopened = reopen(draft, by="owner", now=NOW)
    assert reopened.state is DraftState.EDITING
    assert (reopened.approved_digest, reopened.approved_at) == (None, None)
    ready = apply_draft_change(
        reopened,
        DraftChange(body="A second try", state=DraftState.READY_FOR_REVIEW),
        editor="owner",
        now=NOW,
    )
    approved = _approve(ready)

    with pytest.raises(ConflictError):
        _begin(approved, (attempt,))
    with pytest.raises(ConflictError):
        _report(approved, attempt, FAILED)
    unchanged, settled = _report(approved, attempt, VERIFIED_FAILED)
    assert unchanged is approved
    assert _begin(approved, (settled,))[0].state is DraftState.DELIVERY_PENDING
    unchanged, settled = _report(approved, attempt, VERIFIED_SENT)
    assert unchanged is approved
    with pytest.raises(ConflictError):
        _begin(approved, (settled,))


def test_a_failed_draft_is_sent_again_only_after_a_new_approval() -> None:
    draft, attempt = _settled("failed")

    with pytest.raises(ConflictError):
        _begin(draft, (attempt,))
    with pytest.raises(ConflictError):
        _approve(draft)
    reopened = reopen(draft, by="owner", now=NOW)
    with pytest.raises(ConflictError):
        _begin(reopened, (attempt,))


# --- the text after it was sent ------------------------------------------------------------


def test_the_text_of_a_sent_reply_expires_only_for_a_reference_only_source() -> None:
    draft, _ = _settled("sent")

    assert timedelta(hours=24) == SENT_TEXT_TTL
    assert sent_text_expires_at(draft, ContextPolicy.REFERENCE_ONLY) == NOW + SENT_TEXT_TTL
    for policy in ContextPolicy:
        if policy is not ContextPolicy.REFERENCE_ONLY:
            assert sent_text_expires_at(draft, policy) is None
    for outcome in ("pending", "failed", "unknown"):
        assert sent_text_expires_at(_settled(outcome)[0], ContextPolicy.REFERENCE_ONLY) is None


def test_purging_takes_the_text_and_the_digest_and_happens_once() -> None:
    draft, _ = _settled("sent")

    purged = purge_sent_text(draft, now=NOW + SENT_TEXT_TTL)

    assert (purged.body, purged.approved_digest) == ("", None)
    assert (purged.state, purged.approved_at) == (DraftState.SENT, NOW)
    assert sent_text_expires_at(purged, ContextPolicy.REFERENCE_ONLY) is None
    assert purge_sent_text(purged, now=NOW + SENT_TEXT_TTL + SECOND) is purged
    with pytest.raises(ConflictError):
        purge_sent_text(_settled("failed")[0], now=NOW)


def test_no_refusal_repeats_the_text_or_the_recipients() -> None:
    draft = _approve(_draft())
    tries = (
        lambda: _begin(replace(draft, body="Another text")),
        lambda: _begin(draft, shown_digest="0" * 64),
        lambda: approve(_draft(), shown_digest="0" * 64, by="owner", now=NOW),
    )
    for attempt in tries:
        with pytest.raises(ConflictError) as refused:
            attempt()
        for secret in (draft.body, "landlord@example.test", draft.approved_digest or "", "0" * 64):
            assert secret not in str(refused.value)


def test_an_attempt_has_no_field_that_could_hold_the_text() -> None:
    assert {field.name for field in fields(Delivery)} == {
        "id",
        "owner_id",
        "draft_id",
        "digest",
        "client_id",
        "started_at",
        "outcome",
        "outcome_at",
        "evidence",
        "message_reference_id",
        "error_code",
        "drafted_at",
    }


def test_a_view_says_when_the_approval_ends_and_only_while_it_holds() -> None:
    approved = _approve(_draft())

    held = draft_view(approved, NOW)
    lapsed = draft_view(approved, NOW + APPROVAL_TTL + SECOND)

    assert (held.state, held.approval_expires_at) == (DraftState.APPROVED, NOW + APPROVAL_TTL)
    assert (lapsed.state, lapsed.approval_expires_at) == (DraftState.READY_FOR_REVIEW, None)


@pytest.mark.parametrize(
    ("draft", "item_state", "expected"),
    [
        (_draft(), ItemState.OPEN, (Decision.APPROVE,)),
        (_draft(), ItemState.RESOLVED, ()),
        (_draft(body=" "), ItemState.OPEN, ()),
        (_draft(recipients=(), reply_target=None), ItemState.OPEN, ()),
        (_draft(state=DraftState.EDITING), ItemState.OPEN, ()),
        (_draft(state=DraftState.DELIVERY_PENDING), ItemState.OPEN, ()),
        (_draft(state=DraftState.FAILED), ItemState.OPEN, (Decision.REOPEN,)),
        (_draft(state=DraftState.DELIVERY_UNKNOWN), ItemState.RESOLVED, (Decision.REOPEN,)),
        (_draft(state=DraftState.SENT), ItemState.OPEN, ()),
        (_draft(state=DraftState.CANCELLED), ItemState.OPEN, ()),
    ],
)
def test_what_the_owner_can_decide_follows_from_the_state_that_holds(
    draft: Draft, item_state: ItemState, expected: tuple[Decision, ...]
) -> None:
    assert decisions_for(draft_view(draft, NOW), item_state) == expected


def test_an_approval_that_holds_is_taken_back_and_one_that_lapsed_is_given_anew() -> None:
    approved = _approve(_draft())

    assert decisions_for(draft_view(approved, NOW), ItemState.OPEN) == (Decision.REVOKE,)
    later = draft_view(approved, NOW + APPROVAL_TTL + SECOND)
    assert decisions_for(later, ItemState.OPEN) == (Decision.APPROVE,)
