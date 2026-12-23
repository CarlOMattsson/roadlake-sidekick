"""A reply left as a draft at the service: what may become of it, and when its text is erased."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest

from sidekick.communications.delivery import (
    ATTEMPT_TIMEOUT,
    SENT_TEXT_TTL,
    Delivery,
    DeliveryError,
    DeliveryReport,
    Evidence,
    Outcome,
    approve,
    begin_delivery,
    delivery_as_of,
    draft_view,
    effective_draft_state,
    purge_sent_text,
    record_outcome,
    reopen,
    sent_text_expires_at,
    time_out,
)
from sidekick.communications.delivery_service import decisions_for
from sidekick.communications.domain import (
    DeliveryMode,
    Draft,
    DraftChange,
    DraftState,
    ItemState,
    SourceKind,
    apply_draft_change,
    draft_digest,
)
from sidekick.communications.sources import ContextPolicy
from sidekick.shared.errors import ConflictError, ValidationError

NOW = datetime(2026, 12, 23, 12, 0, tzinfo=UTC)
LATER = NOW + timedelta(days=3)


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
        "delivery_mode": DeliveryMode.PROVIDER_DRAFT,
        **overrides,
    }
    return Draft(**values)


def _begun() -> tuple[Draft, Delivery]:
    draft = approve(_draft(), shown_digest=draft_digest(_draft()), by="owner", now=NOW)
    return begin_delivery(
        draft,
        (),
        attempt_id=UUID(int=100),
        shown_digest=draft_digest(draft),
        source_checked=True,
        client_id="client-1",
        by="assistant",
        now=NOW,
    )


def _report(
    draft: Draft,
    attempt: Delivery,
    outcome: Outcome,
    evidence: Evidence = Evidence.AGENT_REPORTED,
    error_code: DeliveryError | None = None,
    now: datetime = NOW,
) -> tuple[Draft, Delivery]:
    report = DeliveryReport(outcome, evidence, error_code)
    return record_outcome(draft, attempt, report, by="assistant", now=now)


def _drafted() -> tuple[Draft, Delivery]:
    return _report(*_begun(), Outcome.DRAFTED)


def test_a_saved_draft_keeps_the_approval_and_the_attempt_and_does_not_time_out() -> None:
    draft, attempt = _drafted()

    assert (draft.state, attempt.outcome) == (DraftState.PROVIDER_DRAFT, Outcome.DRAFTED)
    assert (attempt.drafted_at, draft.closed_at) == (NOW, None)
    assert draft.approved_digest is not None
    assert effective_draft_state(draft, LATER) is DraftState.PROVIDER_DRAFT
    assert delivery_as_of(attempt, LATER) is attempt
    assert time_out(draft, attempt, now=LATER) == (draft, attempt)


def test_a_second_attempt_is_refused_while_a_draft_waits_at_the_service() -> None:
    draft, attempt = _drafted()

    with pytest.raises(ConflictError) as refused:
        begin_delivery(
            draft,
            (attempt,),
            attempt_id=UUID(int=101),
            shown_digest=draft_digest(draft),
            source_checked=True,
            client_id="client-1",
            by="assistant",
            now=NOW,
        )

    assert refused.value.reason == "delivery_live"


def test_nothing_in_the_app_or_the_tools_changes_a_reply_that_waits_at_the_service() -> None:
    draft, _ = _drafted()

    assert decisions_for(draft_view(draft, NOW), ItemState.OPEN) == ()
    for change in (DraftChange(body="Another"), DraftChange(state=DraftState.CANCELLED)):
        with pytest.raises(ConflictError):
            apply_draft_change(draft, change, editor="owner", now=NOW)
    with pytest.raises(ConflictError):
        reopen(draft, by="owner", now=NOW)


@pytest.mark.parametrize(
    ("outcome", "error_code"),
    [(Outcome.SENT, None), (Outcome.FAILED, DeliveryError.DRAFT_DISCARDED)],
)
def test_sent_or_discarded_needs_a_look_in_the_source(
    outcome: Outcome, error_code: DeliveryError | None
) -> None:
    draft, attempt = _drafted()

    with pytest.raises(ConflictError, match="check the source"):
        _report(draft, attempt, outcome, error_code=error_code)
    after, settled = _report(
        draft, attempt, outcome, Evidence.SOURCE_VERIFIED, error_code, now=LATER
    )

    assert settled.outcome is outcome
    assert (settled.drafted_at, settled.outcome_at) == (NOW, LATER)
    assert after.state.value == outcome.value
    assert after.closed_at == (LATER if outcome is Outcome.SENT else None)


@pytest.mark.parametrize(
    ("outcome", "error_code", "refusal"),
    [
        (Outcome.UNKNOWN, None, ConflictError),
        (Outcome.FAILED, DeliveryError.PROVIDER_ERROR, ValidationError),
        (Outcome.FAILED, DeliveryError.ATTACHMENT_TOO_LARGE, ValidationError),
    ],
)
def test_a_saved_draft_takes_no_other_outcome(
    outcome: Outcome, error_code: DeliveryError | None, refusal: type[Exception]
) -> None:
    draft, attempt = _drafted()
    evidence = Evidence.AGENT_REPORTED if outcome is Outcome.UNKNOWN else Evidence.SOURCE_VERIFIED

    with pytest.raises(refusal):
        _report(draft, attempt, outcome, evidence, error_code)


def test_only_a_saved_draft_is_discarded() -> None:
    with pytest.raises(ValidationError, match="discarded"):
        _report(*_begun(), Outcome.FAILED, Evidence.SOURCE_VERIFIED, DeliveryError.DRAFT_DISCARDED)


def test_the_same_report_again_changes_nothing() -> None:
    draft, attempt = _drafted()

    assert _report(draft, attempt, Outcome.DRAFTED, now=LATER) == (draft, attempt)


def test_an_unknown_attempt_is_drafted_only_after_a_look_in_the_source() -> None:
    begun = _begun()
    late = NOW + ATTEMPT_TIMEOUT
    draft, attempt = time_out(*begun, now=late)

    with pytest.raises(ConflictError, match="check the source"):
        _report(draft, attempt, Outcome.DRAFTED, now=late)
    after, settled = _report(draft, attempt, Outcome.DRAFTED, Evidence.SOURCE_VERIFIED, now=late)

    assert (after.state, settled.drafted_at) == (DraftState.PROVIDER_DRAFT, late)
    assert settled.error_code is None


def test_a_reply_approved_to_send_may_also_be_reported_as_saved() -> None:
    """The report is what happened; the approval let the reply go further than this."""

    send = _draft(delivery_mode=DeliveryMode.SEND)
    approved = approve(send, shown_digest=draft_digest(send), by="owner", now=NOW)
    begun = begin_delivery(
        approved,
        (),
        attempt_id=UUID(int=100),
        shown_digest=draft_digest(approved),
        source_checked=True,
        client_id="client-1",
        by="assistant",
        now=NOW,
    )

    after, _ = _report(*begun, Outcome.DRAFTED)

    assert after.state is DraftState.PROVIDER_DRAFT


# --- the text ---------------------------------------------------------------------------------


def test_the_text_of_a_saved_draft_is_erased_a_day_after_it_was_saved() -> None:
    draft, attempt = _drafted()
    due = NOW + SENT_TEXT_TTL

    assert sent_text_expires_at(draft, ContextPolicy.REFERENCE_ONLY, attempt.drafted_at) == due
    assert sent_text_expires_at(draft, ContextPolicy.TEMPORARY, attempt.drafted_at) is None
    purged = purge_sent_text(draft, now=due, drafted_at=attempt.drafted_at)
    assert (purged.body, purged.approved_digest, purged.state) == (
        "",
        None,
        DraftState.PROVIDER_DRAFT,
    )


def test_a_saved_draft_sent_later_keeps_the_day_it_was_saved() -> None:
    draft, attempt = _drafted()
    sent, settled = _report(
        draft, attempt, Outcome.SENT, Evidence.SOURCE_VERIFIED, now=NOW + timedelta(hours=5)
    )

    assert sent_text_expires_at(sent, ContextPolicy.REFERENCE_ONLY, settled.drafted_at) == (
        NOW + SENT_TEXT_TTL
    )


def test_an_erased_reply_is_not_reopened_and_can_be_cancelled_once_discarded() -> None:
    draft, attempt = _drafted()
    purged = purge_sent_text(draft, now=LATER, drafted_at=attempt.drafted_at)
    failed, _ = _report(
        purged,
        attempt,
        Outcome.FAILED,
        Evidence.SOURCE_VERIFIED,
        DeliveryError.DRAFT_DISCARDED,
        now=LATER,
    )

    assert decisions_for(draft_view(failed, NOW), ItemState.OPEN) == ()
    with pytest.raises(ConflictError, match="erased"):
        reopen(failed, by="owner", now=LATER)
    cancelled = apply_draft_change(
        failed, DraftChange(state=DraftState.CANCELLED), editor="owner", now=LATER
    )
    assert (cancelled.state, cancelled.body) == (DraftState.CANCELLED, "")


def test_a_reply_that_is_being_rewritten_keeps_its_text() -> None:
    editing = replace(_draft(), state=DraftState.EDITING)

    assert sent_text_expires_at(editing, ContextPolicy.REFERENCE_ONLY, NOW) is None
    with pytest.raises(ConflictError):
        purge_sent_text(editing, now=LATER)
