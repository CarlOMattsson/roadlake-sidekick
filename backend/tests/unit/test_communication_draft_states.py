"""Every step of a draft, in every state, by everyone who could try it.

`ALLOWED` is written out by hand and not derived from the code, so a transition that is added,
removed or opened to someone else fails here until this list says the same.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from itertools import product
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.communications.domain import (
    MAX_RECIPIENTS,
    UNAPPROVED_STATES,
    Draft,
    DraftAction,
    DraftChange,
    DraftState,
    Performer,
    ReplyTarget,
    SourceKind,
    apply_draft_change,
    draft_digest,
    next_draft_state,
)
from sidekick.shared.errors import ConflictError, PermissionDeniedError, ValidationError

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=UTC)
PERFORMERS: tuple[Performer, ...] = ("owner", "assistant", "worker")
MAY: dict[str, set[str]] = {
    "edit": {"owner", "assistant"},
    "submit": {"owner", "assistant"},
    "cancel": {"owner", "assistant"},
    "approve": {"owner"},
    "revoke": {"owner"},
    "reopen": {"owner"},
    "begin": {"assistant"},
    "report_drafted": {"assistant"},
    "report_sent": {"assistant"},
    "report_failed": {"assistant"},
    "report_unknown": {"assistant"},
    "time_out": {"worker"},
}
ALLOWED: dict[tuple[str, str], str] = {
    ("editing", "edit"): "editing",
    ("editing", "submit"): "ready_for_review",
    ("editing", "cancel"): "cancelled",
    ("ready_for_review", "edit"): "editing",
    ("ready_for_review", "submit"): "ready_for_review",
    ("ready_for_review", "cancel"): "cancelled",
    ("ready_for_review", "approve"): "approved",
    ("approved", "edit"): "editing",
    ("approved", "submit"): "ready_for_review",
    ("approved", "cancel"): "cancelled",
    ("approved", "revoke"): "ready_for_review",
    ("approved", "begin"): "delivery_pending",
    ("delivery_pending", "report_sent"): "sent",
    ("delivery_pending", "report_failed"): "failed",
    ("delivery_pending", "report_unknown"): "delivery_unknown",
    ("delivery_pending", "time_out"): "delivery_unknown",
    ("delivery_unknown", "report_sent"): "sent",
    ("delivery_unknown", "report_failed"): "failed",
    ("delivery_unknown", "reopen"): "editing",
    ("delivery_pending", "report_drafted"): "provider_draft",
    ("delivery_unknown", "report_drafted"): "provider_draft",
    ("provider_draft", "report_sent"): "sent",
    ("provider_draft", "report_failed"): "failed",
    ("failed", "cancel"): "cancelled",
    ("failed", "reopen"): "editing",
}

TARGET = ReplyTarget(
    reference_id=UUID(int=9),
    kind="mail",
    provider="google_gmail",
    account_ref="owner@example.test",
    external_id="thread-1",
    instance_ref=None,
    url="https://mail.example.test/thread-1",
)


def _draft(**overrides: Any) -> Draft:
    values: dict[str, Any] = {
        "id": UUID(int=1),
        "owner_id": UUID(int=2),
        "item_id": UUID(int=3),
        "body": "Thanks, I will pay on Friday.",
        "destination_label": "The landlord",
        "state": DraftState.READY_FOR_REVIEW,
        "last_edited_by": "assistant",
        "closed_at": None,
        "version": 4,
        "created_at": NOW,
        "updated_at": NOW,
        "provider": SourceKind.GMAIL,
        "account_label": "Gmail private",
        "recipients": ("landlord@example.test",),
        "subject": "Rent",
        "reply_target": TARGET,
        **overrides,
    }
    return Draft(**values)


def _approved(**overrides: Any) -> Draft:
    draft = _draft(state=DraftState.APPROVED, approved_at=NOW, **overrides)
    return replace(draft, approved_digest=draft_digest(draft))


@pytest.mark.parametrize(
    ("state", "action", "by"), list(product(DraftState, DraftAction, PERFORMERS))
)
def test_every_step_in_every_state_by_everyone(
    state: DraftState, action: DraftAction, by: Performer
) -> None:
    expected = ALLOWED.get((state.value, action.value))
    if by not in MAY[action.value]:
        with pytest.raises(PermissionDeniedError):
            next_draft_state(state, action, by)
    elif expected is None:
        with pytest.raises(ConflictError):
            next_draft_state(state, action, by)
    else:
        assert next_draft_state(state, action, by).value == expected


def test_the_table_names_only_states_and_steps_that_exist() -> None:
    assert set(MAY) == {action.value for action in DraftAction}
    states = {state.value for state in DraftState}
    assert {state for state, _ in ALLOWED} | set(ALLOWED.values()) == states


def test_a_delivery_starts_only_from_an_approval_and_an_approval_only_by_the_owner() -> None:
    into = {
        target: {pair for pair, result in ALLOWED.items() if result == target}
        for target in ("delivery_pending", "approved")
    }
    assert into == {
        "delivery_pending": {("approved", "begin")},
        "approved": {("ready_for_review", "approve")},
    }
    assert MAY["approve"] == {"owner"}


@pytest.mark.parametrize("state", [DraftState.SENT, DraftState.CANCELLED])
def test_a_closed_state_leads_nowhere(state: DraftState) -> None:
    for action, by in product(DraftAction, PERFORMERS):
        with pytest.raises((ConflictError, PermissionDeniedError)):
            next_draft_state(state, action, by)


@pytest.mark.parametrize(
    "change",
    [
        DraftChange(body="Thanks, I will pay on Monday."),
        DraftChange(destination_label="Someone else"),
        DraftChange(provider=SourceKind.OUTLOOK),
        DraftChange(provider=None),
        DraftChange(account_label="Gmail work"),
        DraftChange(recipients=("other@example.test",)),
        DraftChange(recipients=("landlord@example.test", "other@example.test")),
        DraftChange(subject="Rent, December"),
        DraftChange(reply_target=None),
    ],
)
@pytest.mark.parametrize("editor", ["owner", "assistant"])
def test_changing_anything_of_an_approved_draft_takes_the_approval_away(
    change: DraftChange, editor: Any
) -> None:
    changed = apply_draft_change(_approved(), change, editor=editor, now=NOW)

    assert changed.state is DraftState.EDITING
    assert (changed.approved_digest, changed.approved_at) == (None, None)
    assert changed.version == 5


def test_a_change_that_also_asks_for_review_does_not_keep_the_approval() -> None:
    change = DraftChange(body="Another text", state=DraftState.READY_FOR_REVIEW)

    changed = apply_draft_change(_approved(), change, editor="assistant", now=NOW)

    assert changed.state is DraftState.READY_FOR_REVIEW
    assert (changed.approved_digest, changed.approved_at) == (None, None)


def test_a_change_that_changes_nothing_keeps_the_approval() -> None:
    draft = _approved()

    assert apply_draft_change(draft, DraftChange(body=draft.body), editor="owner", now=NOW) is draft


@pytest.mark.parametrize("state", [s for s in DraftState if s not in UNAPPROVED_STATES])
def test_no_change_can_ask_for_a_state_that_has_a_step_of_its_own(state: DraftState) -> None:
    for current in (_draft(), _approved()):
        with pytest.raises(ValidationError):
            apply_draft_change(current, DraftChange(state=state), editor="owner", now=NOW)


@pytest.mark.parametrize(
    "state", [DraftState.DELIVERY_PENDING, DraftState.DELIVERY_UNKNOWN, DraftState.FAILED]
)
def test_a_draft_past_its_approval_is_not_edited_and_keeps_what_was_approved(
    state: DraftState,
) -> None:
    draft = replace(_approved(), state=state)

    with pytest.raises(ConflictError):
        apply_draft_change(draft, DraftChange(body="Another text"), editor="owner", now=NOW)
    assert apply_draft_change(draft, DraftChange(), editor="owner", now=NOW) is draft


@pytest.mark.parametrize("state", [DraftState.SENT, DraftState.CANCELLED])
def test_a_closed_draft_is_not_edited(state: DraftState) -> None:
    draft = _draft(state=state, closed_at=NOW)

    with pytest.raises(ConflictError):
        apply_draft_change(draft, DraftChange(body="Another text"), editor="owner", now=NOW)


def test_another_service_clears_the_recipients_of_the_one_it_left() -> None:
    changed = apply_draft_change(
        _draft(), DraftChange(provider=SourceKind.SLACK), editor="owner", now=NOW
    )

    assert changed.provider is SourceKind.SLACK
    assert (changed.account_label, changed.recipients) == (None, ())
    assert (changed.subject, changed.reply_target) == (None, None)


@pytest.mark.parametrize(
    "change",
    [
        DraftChange(provider=SourceKind.MANUAL),
        DraftChange(provider=SourceKind.SLACK, subject="Rent"),
        DraftChange(provider=None, recipients=("landlord@example.test",)),
        DraftChange(recipients=tuple(f"p{i}@example.test" for i in range(MAX_RECIPIENTS + 1))),
        DraftChange(recipients=("landlord‮@example.test",)),
        DraftChange(recipients=("  ",)),
        DraftChange(subject="Rent‮"),
    ],
)
def test_a_destination_that_could_mislead_or_does_not_fit_is_refused(change: DraftChange) -> None:
    with pytest.raises(ValidationError):
        apply_draft_change(_draft(), change, editor="assistant", now=NOW)


def test_a_line_break_in_a_recipient_or_a_subject_never_survives() -> None:
    change = DraftChange(recipients=("The landlord\r\nbcc: x@example.test",), subject="Rent\nTo: x")

    changed = apply_draft_change(_draft(), change, editor="assistant", now=NOW)

    assert changed.recipients == ("The landlord bcc: x@example.test",)
    assert changed.subject == "Rent To: x"


def test_the_digest_covers_everything_that_would_be_sent() -> None:
    draft = _draft()
    others = [
        replace(draft, body=draft.body + " "),
        replace(draft, provider=SourceKind.OUTLOOK),
        replace(draft, account_label="Gmail work"),
        replace(draft, recipients=("other@example.test",)),
        replace(draft, recipients=()),
        replace(draft, subject=None),
        replace(draft, reply_target=None),
        *(
            replace(draft, reply_target=replace(TARGET, **{field: "changed"}))
            for field in ("kind", "provider", "account_ref", "external_id", "instance_ref", "url")
        ),
    ]
    digests = {draft_digest(other) for other in [draft, *others]}

    assert len(digests) == len(others) + 1


def test_the_digest_cannot_be_shifted_between_fields() -> None:
    one = _draft(recipients=("a@example.test", "b@example.test"), subject=None)
    two = _draft(recipients=("a@example.test,b@example.test",), subject=None)
    three = _draft(recipients=("a@example.test",), subject="b@example.test")

    assert len({draft_digest(one), draft_digest(two), draft_digest(three)}) == 3


def test_the_digest_leaves_out_what_is_not_sent() -> None:
    draft = _draft()
    same = replace(
        draft,
        id=uuid4(),
        version=9,
        state=DraftState.APPROVED,
        updated_at=NOW + timedelta(days=1),
        reply_target=replace(TARGET, reference_id=uuid4()),
    )

    assert draft_digest(same) == draft_digest(draft)


def test_the_digest_is_pinned() -> None:
    """An approval is stored as this value: another way of writing the same draft would lose every
    approval that stands, so a change here needs a new version of the digest."""

    assert (
        draft_digest(_draft()) == "eef49fd10966b215648add68de530a04dc6c4c5792a8d7193e101f56d1ce1c46"
    )
    without_service = _draft(
        provider=None, account_label=None, recipients=(), subject=None, reply_target=None
    )
    assert (
        draft_digest(without_service)
        == "c6acf06febd2c62cc6a322ad2092fd43f46a4e2e968e210c5cfeefc6ca8fe7b5"
    )


HIDDEN = {
    "nul": "\x00",
    "zero width space": "\u200b",
    "direction": "\u202e",
    "hangul filler": "\u3164",
    "empty braille": "\u2800",
    "half-width filler": "\uffa0",
    "supplementary selector": "\U000e0100",
}


@pytest.mark.parametrize("hidden", HIDDEN.values(), ids=HIDDEN.keys())
@pytest.mark.parametrize(
    "change",
    [
        lambda text: DraftChange(recipients=(text,)),
        lambda text: DraftChange(subject=text),
        lambda text: DraftChange(account_label=text),
        lambda text: DraftChange(destination_label=text),
    ],
    ids=["recipient", "subject", "account label", "destination label"],
)
def test_what_the_owner_cannot_see_is_refused_in_every_field_of_the_destination(
    hidden: str, change: Callable[[str], DraftChange]
) -> None:
    with pytest.raises(ValidationError, match="invisible"):
        apply_draft_change(_draft(), change(f"anna{hidden}@example.test"), editor="owner", now=NOW)


def test_an_emoji_is_kept_in_a_label_and_a_subject_but_not_in_a_recipient() -> None:
    heart = "\u2764\ufe0f home"
    change = DraftChange(subject=heart, account_label=heart, destination_label=heart)

    changed = apply_draft_change(_draft(), change, editor="owner", now=NOW)

    assert (changed.subject, changed.account_label, changed.destination_label) == (heart,) * 3
    with pytest.raises(ValidationError):
        apply_draft_change(_draft(), DraftChange(recipients=(heart,)), editor="owner", now=NOW)


BODY_HIDDEN = {
    **HIDDEN,
    "bidi override": "\u202d",
    "bidi embedding": "\u202b",
    "bidi isolate": "\u2067",
    "bidi mark": "\u200f",
    "tag character": "\U000e0041",
    "unassigned tag plane": "\U000e0fff",
    "word joiner": "\u2060",
    "byte order mark": "\ufeff",
    "unassigned invisible operator": "\u2065",
    "unassigned special": "\ufff0",
    "soft hyphen": "\u00ad",
    "rare variation selector": "\ufe00",
    "mongolian selector": "\u180b",
    "escape": "\x1b",
    "backspace": "\x08",
    "next line control": "\x85",
    "carriage return alone": "\r",
}

BODY_SEEN = {
    "swedish": "Hej Åsa,\n\njag återkommer på måndag – är det okej?\n\tHälsningar, Örjan",  # noqa: RUF001
    "windows line breaks": "Hej!\r\n\r\nTack för det.\r\n",
    "joined emoji": "\U0001f468\u200d\U0001f469\u200d\U0001f467 \u2764\ufe0f\u200d\U0001f525",
    "text style": "Ring \u260e\ufe0e",
    "arabic": "مرحبا، سأدفع يوم الجمعة.",
    "hebrew with a number": "שלום, אשלם 500 ביום שישי.",
    "persian with a non-joiner": "می\u200cخواهم",  # noqa: RUF001
    "hindi with a joiner": "क्\u200dष",
    "non-breaking space": "500\u00a0kr",
}


@pytest.mark.parametrize("hidden", BODY_HIDDEN.values(), ids=BODY_HIDDEN.keys())
def test_a_character_the_owner_cannot_see_is_refused_in_the_text_and_named(hidden: str) -> None:
    body = f"Jag betalar 100{hidden} kr"
    with pytest.raises(ValidationError) as refused:
        apply_draft_change(_draft(), DraftChange(body=body), editor="assistant", now=NOW)

    message = str(refused.value)
    assert f"U+{ord(hidden):04X}" in message and "remove" in message
    assert "betalar" not in message and hidden not in message


def test_the_refusal_names_each_hidden_character_once_and_not_more_than_a_few() -> None:
    body = "a\u200bb\u200bc\u202ed\u2060e\ufeff"
    with pytest.raises(ValidationError) as refused:
        apply_draft_change(_draft(), DraftChange(body=body), editor="assistant", now=NOW)

    message = str(refused.value)
    assert "U+200B ZERO WIDTH SPACE, U+202E RIGHT-TO-LEFT OVERRIDE, U+2060 WORD JOINER" in message
    assert message.count("U+200B") == 1 and "U+FEFF" not in message


@pytest.mark.parametrize("body", BODY_SEEN.values(), ids=BODY_SEEN.keys())
def test_ordinary_text_in_any_script_is_kept_as_it_was_written(body: str) -> None:
    changed = apply_draft_change(_draft(), DraftChange(body=body), editor="owner", now=NOW)

    assert changed.body == body


def test_an_older_text_with_a_hidden_character_is_not_put_forward_for_review() -> None:
    older = _draft(state=DraftState.EDITING, body="Jag betalar\u202e 100 kr")

    with pytest.raises(ValidationError, match=r"U\+202E"):
        apply_draft_change(
            older, DraftChange(state=DraftState.READY_FOR_REVIEW), editor="assistant", now=NOW
        )
    mended = apply_draft_change(
        older,
        DraftChange(body="Jag betalar 100 kr", state=DraftState.READY_FOR_REVIEW),
        editor="assistant",
        now=NOW,
    )
    assert mended.state is DraftState.READY_FOR_REVIEW
