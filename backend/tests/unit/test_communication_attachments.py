"""What an approval covers of the files that go with a reply, and which names are refused."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest

from sidekick.communications.delivery import (
    SENT_TEXT_TTL,
    Delivery,
    Outcome,
    approval_is_valid,
    approve,
    may_hand_out_text,
    purge_sent_text,
)
from sidekick.communications.domain import (
    DeliveryMode,
    Draft,
    DraftChange,
    DraftState,
    ReplyTarget,
    SourceKind,
    apply_draft_change,
    digest_version,
    draft_digest,
)
from sidekick.communications.domain.attachments import (
    MAX_ATTACHMENTS,
    Attachment,
    AttachmentChange,
    net_attachment_change,
)
from sidekick.shared.errors import ValidationError

NOW = datetime(2026, 12, 23, 12, 0, tzinfo=UTC)
TARGET = ReplyTarget(
    reference_id=UUID(int=9),
    kind="mail",
    provider="google_gmail",
    account_ref="owner@example.test",
    external_id="thread-1",
    instance_ref=None,
    url="https://mail.example.test/thread-1",
)
FIRST = Attachment("page.html", "text/html", 8_800_000, "a" * 64)
SMALLER = Attachment("page.html", "text/html", 6_900_000, "b" * 64)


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


def _approve(draft: Draft) -> Draft:
    return approve(draft, shown_digest=draft_digest(draft), by="owner", now=NOW)


def _edit(draft: Draft, change: DraftChange) -> Draft:
    return apply_draft_change(draft, change, editor="assistant", now=NOW + timedelta(minutes=1))


# --- the digest ------------------------------------------------------------------------------


def test_a_reply_to_send_without_attachments_keeps_the_digest_it_had() -> None:
    """The value was computed before attachments existed; an approval given then still holds."""

    draft = _draft()

    assert digest_version(draft) == "v2"
    assert draft_digest(draft) == "736e8a940d935648513610a33b121527a61fe65449e63bd8b45721ba917b458b"


@pytest.mark.parametrize(
    "overrides",
    [{"attachments": (FIRST,)}, {"delivery_mode": DeliveryMode.PROVIDER_DRAFT}],
)
def test_attachments_or_a_provider_draft_make_it_v3(overrides: dict[str, Any]) -> None:
    draft = _draft(**overrides)

    assert digest_version(draft) == "v3"
    assert draft_digest(draft) != draft_digest(_draft())


@pytest.mark.parametrize(
    "swapped",
    [
        (SMALLER,),
        (Attachment("page.html", "text/html", 8_800_000, "b" * 64),),
        (Attachment("page.html", "text/html", 8_800_000),),
        (Attachment("page2.html", "text/html", 8_800_000, "a" * 64),),
        (Attachment("page.html", "application/pdf", 8_800_000, "a" * 64),),
        (FIRST, SMALLER),
        (),
    ],
)
def test_another_file_under_the_same_text_takes_the_approval_away(
    swapped: tuple[Attachment, ...],
) -> None:
    approved = _approve(_draft(attachments=(FIRST,)))

    edited = _edit(approved, DraftChange(attachments=swapped))

    assert edited.body == approved.body
    assert (edited.state, edited.approved_digest) == (DraftState.EDITING, None)
    assert edited.approval_withdrawn_fields == ("attachments",)
    assert draft_digest(edited) != approved.approved_digest
    assert not approval_is_valid(edited, NOW + timedelta(minutes=2))


def test_the_same_files_named_again_leave_the_approval() -> None:
    approved = _approve(_draft(attachments=(FIRST,)))

    edited = _edit(approved, DraftChange(attachments=(FIRST,)))

    assert edited == approved


def test_the_order_of_the_files_is_covered() -> None:
    other = Attachment("bill.pdf", "application/pdf", 10)
    approved = _approve(_draft(attachments=(FIRST, other)))

    edited = _edit(approved, DraftChange(attachments=(other, FIRST)))

    assert edited.approved_digest is None
    assert edited.approval_withdrawn_fields == ("attachments",)
    assert edited.approval_withdrawn_attachments == AttachmentChange()


def test_the_trace_compares_the_files_approved_with_the_files_now() -> None:
    other = Attachment("bill.pdf", "application/pdf", 10)
    approved = _approve(_draft(attachments=(FIRST,)))

    once = _edit(approved, DraftChange(attachments=(SMALLER, other)))
    twice = _edit(once, DraftChange(attachments=(SMALLER,)))

    assert twice.approval_withdrawn_attachments == AttachmentChange(
        added=(SMALLER,), removed=(FIRST,)
    )
    assert net_attachment_change(twice.approval_withdrawn_attachments, (SMALLER,), (FIRST,)) == (
        AttachmentChange()
    )


def test_another_delivery_mode_takes_the_approval_away() -> None:
    approved = _approve(_draft())

    edited = _edit(approved, DraftChange(delivery_mode=DeliveryMode.PROVIDER_DRAFT))

    assert edited.approved_digest is None
    assert edited.approval_withdrawn_fields == ("delivery_mode",)


def test_another_service_leaves_the_files_behind_and_no_service_goes_back_to_send() -> None:
    draft = _draft(
        attachments=(FIRST,), delivery_mode=DeliveryMode.PROVIDER_DRAFT, reply_target=None
    )

    moved = _edit(draft, DraftChange(provider=SourceKind.SLACK))
    removed = _edit(draft, DraftChange(provider=None))

    assert (moved.attachments, moved.delivery_mode) == ((), DeliveryMode.PROVIDER_DRAFT)
    assert (removed.attachments, removed.delivery_mode) == ((), DeliveryMode.SEND)


@pytest.mark.parametrize(
    "change",
    [
        DraftChange(attachments=(FIRST,)),
        DraftChange(delivery_mode=DeliveryMode.PROVIDER_DRAFT),
    ],
)
def test_files_and_a_delivery_mode_need_a_service(change: DraftChange) -> None:
    draft = _draft(provider=None, recipients=(), reply_target=None)

    with pytest.raises(ValidationError, match="name the service"):
        _edit(draft, change)


# --- what is refused --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    [
        "",
        "   ",
        ".",
        "..",
        "a/b.txt",
        "..\\b.txt",
        "invoice\u202efdp.exe",
        "zero\u200bwidth.pdf",
        "tag\U000e0041.pdf",
        "two\nlines.pdf",
        "two\u2028lines.pdf",
        "x" * 256,
    ],
)
def test_a_name_the_owner_cannot_trust_is_refused_without_repeating_it(name: str) -> None:
    attachment = Attachment(name, "application/pdf", 1)

    with pytest.raises(ValidationError) as refused:
        _edit(_draft(), DraftChange(attachments=(attachment,)))

    said = str(refused.value)
    assert "invoice" not in said and "lines" not in said and ".txt" not in said


@pytest.mark.parametrize(
    "attachment",
    [
        Attachment("a.pdf", "pdf", 1),
        Attachment("a.pdf", "text/html; charset=utf-8", 1),
        Attachment("a.pdf", "application/pdf", -1),
        Attachment("a.pdf", "application/pdf", 2**53),
        Attachment("a.pdf", "application/pdf", 1, "a" * 63),
        Attachment("a.pdf", "application/pdf", 1, "g" * 64),
    ],
)
def test_metadata_out_of_form_is_refused(attachment: Attachment) -> None:
    with pytest.raises(ValidationError):
        _edit(_draft(), DraftChange(attachments=(attachment,)))


def test_the_metadata_is_written_one_way() -> None:
    edited = _edit(
        _draft(),
        DraftChange(attachments=(Attachment("  a.PDF ", "Application/PDF", 0, "A" * 64),)),
    )

    assert edited.attachments == (Attachment("a.PDF", "application/pdf", 0, "a" * 64),)


def test_no_more_than_ten_files() -> None:
    with pytest.raises(ValidationError, match="at most"):
        _edit(_draft(), DraftChange(attachments=(FIRST,) * (MAX_ATTACHMENTS + 1)))


def test_a_hidden_name_that_reached_the_row_is_never_approved_or_handed_out() -> None:
    hidden = _draft(attachments=(Attachment("invoice\u202efdp.exe", "application/pdf", 1),))

    with pytest.raises(ValidationError):
        _approve(hidden)
    approved = _draft(
        attachments=hidden.attachments,
        state=DraftState.APPROVED,
        approved_digest=draft_digest(hidden),
        approved_at=NOW,
    )
    assert not approval_is_valid(approved, NOW)
    under_way = Delivery(
        id=UUID(int=100),
        owner_id=approved.owner_id,
        draft_id=approved.id,
        digest=approved.approved_digest,
        client_id="client-1",
        started_at=NOW,
        outcome=Outcome.PENDING,
    )
    assert not may_hand_out_text(
        replace(approved, state=DraftState.DELIVERY_PENDING), under_way, NOW
    )


# --- the purge --------------------------------------------------------------------------------


def test_the_purge_of_a_sent_reply_clears_its_attachments() -> None:
    sent = _draft(
        attachments=(FIRST,),
        state=DraftState.SENT,
        closed_at=NOW,
        approved_at=NOW,
        approved_digest="c" * 64,
        approval_withdrawn_attachments=AttachmentChange(added=(FIRST,)),
    )

    purged = purge_sent_text(sent, now=NOW + SENT_TEXT_TTL)

    assert (purged.body, purged.attachments) == ("", ())
    assert purged.approval_withdrawn_attachments is None
    assert purged.approved_digest is None
