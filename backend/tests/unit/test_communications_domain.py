"""The Communications rules as plain values: states, versions, the draft digest."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from sidekick.communications.domain import (
    Attention,
    DraftChange,
    DraftState,
    Item,
    ItemChange,
    ItemState,
    apply_draft_change,
    apply_item_change,
    changes_state,
    create_draft,
    create_item,
    digest,
    editor_of,
    effective_state,
)
from sidekick.shared.errors import ConflictError, ValidationError

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
LATER = NOW + timedelta(hours=1)


def _item(attention: Attention = Attention.UNKNOWN) -> Item:
    return create_item(
        item_id=uuid4(),
        owner_id=uuid4(),
        change=ItemChange(title="Reply to the supplier", attention=attention),
        editor="assistant",
        now=NOW,
    )


def test_the_digest_is_64_hex_characters_stable_and_follows_text_and_destination() -> None:
    first = digest("Thank you", "Anna")
    assert re.fullmatch(r"[0-9a-f]{64}", first)
    assert digest("Thank you", "Anna") == first
    assert digest("Thank you!", "Anna") != first
    assert digest("Thank you", "Bo") != first
    assert digest("Thank you", None) != first


def test_the_editor_is_the_owner_only_for_a_change_made_in_the_app() -> None:
    assert editor_of("you") == "owner"
    assert editor_of("claude") == "assistant"
    assert editor_of(None) == "assistant"


def test_a_new_matter_starts_open_at_version_one() -> None:
    item = _item(Attention.NEEDS_REPLY)
    assert (item.version, item.state, item.attention, item.created_by) == (
        1,
        ItemState.OPEN,
        Attention.NEEDS_REPLY,
        "assistant",
    )


def test_a_new_matter_needs_a_title() -> None:
    with pytest.raises(ValidationError):
        create_item(item_id=uuid4(), owner_id=uuid4(), change=ItemChange(), editor="owner", now=NOW)


def test_deferring_needs_a_day_and_resolving_stamps_once_and_reopening_clears() -> None:
    item = _item()
    with pytest.raises(ValidationError):
        apply_item_change(item, ItemChange(state=ItemState.DEFERRED), now=LATER)
    with pytest.raises(ValidationError):
        apply_item_change(item, ItemChange(deferred_until=LATER), now=LATER)

    deferred = apply_item_change(
        item, ItemChange(state=ItemState.DEFERRED, deferred_until=LATER), now=NOW
    )
    assert (deferred.version, deferred.deferred_until) == (2, LATER)
    resolved = apply_item_change(deferred, ItemChange(state=ItemState.RESOLVED), now=LATER)
    assert resolved.deferred_until is None and resolved.resolved_at == LATER
    reopened = apply_item_change(resolved, ItemChange(state=ItemState.OPEN), now=LATER)
    assert reopened.resolved_at is None


def test_a_change_that_alters_nothing_returns_the_same_matter() -> None:
    item = _item()
    assert apply_item_change(item, ItemChange(title=item.title), now=LATER) is item


def test_a_deferred_matter_reads_as_open_once_its_day_has_come() -> None:
    deferred = apply_item_change(
        _item(), ItemChange(state=ItemState.DEFERRED, deferred_until=LATER), now=NOW
    )
    assert effective_state(deferred, NOW) is ItemState.DEFERRED
    assert effective_state(deferred, LATER) is ItemState.OPEN
    assert deferred.state is ItemState.DEFERRED
    assert changes_state(deferred, ItemChange(state=ItemState.OPEN), NOW)
    assert not changes_state(deferred, ItemChange(state=ItemState.OPEN), LATER)


def test_a_draft_that_was_ready_goes_back_to_editing_when_its_text_changes() -> None:
    draft = create_draft(
        draft_id=uuid4(),
        item=_item(),
        change=DraftChange(body="First", state=DraftState.READY_FOR_REVIEW),
        editor="assistant",
        now=NOW,
    )
    assert draft.state is DraftState.READY_FOR_REVIEW and draft.version == 1

    edited = apply_draft_change(draft, DraftChange(body="Second"), editor="owner", now=LATER)
    assert (edited.state, edited.version, edited.last_edited_by) == (
        DraftState.EDITING,
        2,
        "owner",
    )
    assert digest(edited.body, None) != digest(draft.body, None)


def test_a_cancelled_draft_is_closed_and_cannot_change() -> None:
    draft = create_draft(
        draft_id=uuid4(),
        item=_item(),
        change=DraftChange(body="First"),
        editor="assistant",
        now=NOW,
    )
    cancelled = apply_draft_change(
        draft, DraftChange(state=DraftState.CANCELLED), editor="owner", now=LATER
    )
    assert cancelled.closed_at == LATER
    with pytest.raises(ConflictError):
        apply_draft_change(cancelled, DraftChange(body="More"), editor="owner", now=LATER)
    with pytest.raises(ValidationError):
        create_draft(
            draft_id=uuid4(),
            item=_item(),
            change=DraftChange(state=DraftState.CANCELLED),
            editor="owner",
            now=NOW,
        )


def test_an_over_long_body_or_title_is_refused() -> None:
    with pytest.raises(ValidationError):
        create_item(
            item_id=uuid4(),
            owner_id=uuid4(),
            change=ItemChange(title="x" * 121),
            editor="owner",
            now=NOW,
        )
    draft = create_draft(
        draft_id=uuid4(), item=_item(), change=DraftChange(), editor="owner", now=NOW
    )
    with pytest.raises(ValidationError):
        apply_draft_change(draft, DraftChange(body="x" * 10_001), editor="owner", now=LATER)
