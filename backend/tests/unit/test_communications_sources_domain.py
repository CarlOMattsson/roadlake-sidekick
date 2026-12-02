"""The rules of a matter's source: the closed policy table, the setting, the fields a matter may
carry for its source, how a resolved matter ends, and the checks on a review and on context."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest

from sidekick.communications.domain import (
    Item,
    ItemChange,
    ItemState,
    Resolution,
    SourceKind,
    apply_item_change,
    create_item,
)
from sidekick.communications.sources import (
    CONTEXT_CAPABLE,
    CONTEXT_TTL,
    MAX_CONTEXT_CHARS,
    ContextPolicy,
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
from sidekick.shared.communications_context import TEMPORARY_CAPABLE, parse_context_sources
from sidekick.shared.errors import ValidationError

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)


def _item(**change: Any) -> Item:
    return create_item(
        item_id=uuid4(),
        owner_id=uuid4(),
        change=ItemChange(title="Answer the landlord", **change),
        editor="assistant",
        now=NOW,
    )


def _pointer(provider: str, kind: str = "mail") -> ExternalReferenceDetails:
    return ExternalReferenceDetails(
        kind=kind,
        provider=provider,
        account_ref="owner@example.test",
        external_id="thread-1",
        title="About the lease",
    )


# --- the policy table and the setting -----------------------------------------------------


@pytest.mark.parametrize(
    "source", [SourceKind.SLACK, SourceKind.TEAMS, SourceKind.OTHER, SourceKind.GMAIL]
)
def test_every_source_is_reference_only_unless_the_setting_names_it(source: SourceKind) -> None:
    assert context_policy(source, frozenset()) is ContextPolicy.REFERENCE_ONLY


def test_a_matter_with_no_source_has_nothing_to_keep_context_of() -> None:
    assert context_policy(SourceKind.MANUAL, CONTEXT_CAPABLE) is ContextPolicy.NONE


@pytest.mark.parametrize("source", [SourceKind.GMAIL, SourceKind.OUTLOOK])
def test_the_setting_makes_a_mail_source_temporary(source: SourceKind) -> None:
    assert context_policy(source, {source}) is ContextPolicy.TEMPORARY


@pytest.mark.parametrize("source", [SourceKind.SLACK, SourceKind.TEAMS, SourceKind.OTHER])
def test_slack_teams_and_other_stay_reference_only_whatever_is_passed_in(
    source: SourceKind,
) -> None:
    assert context_policy(source, set(SourceKind)) is ContextPolicy.REFERENCE_ONLY


def test_the_setting_parses_names_case_and_space_insensitively() -> None:
    assert parse_context_sources("") == frozenset()
    assert parse_context_sources(" Gmail , outlook,") == {"gmail", "outlook"}
    assert set(TEMPORARY_CAPABLE) == {"gmail", "outlook"}


@pytest.mark.parametrize("value", ["slack", "gmail,teams", "other", "gmial", "all"])
def test_the_setting_refuses_a_source_that_cannot_be_switched_on(value: str) -> None:
    with pytest.raises(ValueError, match="SIDEKICK_COMMUNICATIONS_CONTEXT"):
        parse_context_sources(value)


# --- what a matter may carry for its source -----------------------------------------------


def test_a_new_matter_has_no_source_and_is_checked_never() -> None:
    item = _item()
    assert item.source_kind is SourceKind.MANUAL
    assert (item.account_label, item.source_reference_id, item.last_checked_at) == (
        None,
        None,
        None,
    )
    assert item.resolution is None


def test_a_matter_may_name_its_source_and_account() -> None:
    item = _item(source_kind=SourceKind.SLACK, account_label="  Slack   work ")
    assert item.source_kind is SourceKind.SLACK
    assert item.account_label == "Slack work"


def test_a_matter_with_no_source_refuses_an_account_label_or_a_pointer() -> None:
    with pytest.raises(ValidationError, match="no source"):
        _item(account_label="Slack work")
    with pytest.raises(ValidationError, match="no source"):
        _item(source_reference_id=uuid4())
    slack = _item(source_kind=SourceKind.SLACK)
    with pytest.raises(ValidationError, match="no source"):
        apply_item_change(
            slack, ItemChange(source_kind=SourceKind.MANUAL, account_label="x"), now=NOW
        )


def test_changing_to_manual_clears_the_label_and_the_pointer() -> None:
    item = _item(source_kind=SourceKind.GMAIL, account_label="Gmail", source_reference_id=uuid4())
    changed = apply_item_change(item, ItemChange(source_kind=SourceKind.MANUAL), now=NOW)
    assert (changed.source_kind, changed.account_label, changed.source_reference_id) == (
        SourceKind.MANUAL,
        None,
        None,
    )
    assert changed.version == item.version + 1


def test_a_label_is_at_most_sixty_characters() -> None:
    with pytest.raises(ValidationError, match="at most 60"):
        _item(source_kind=SourceKind.SLACK, account_label="x" * 61)
    assert _item(source_kind=SourceKind.SLACK, account_label="x" * 60).account_label == "x" * 60


def test_a_blank_label_clears_it() -> None:
    item = _item(source_kind=SourceKind.SLACK, account_label="Slack work")
    cleared = apply_item_change(item, ItemChange(account_label=None), now=NOW)
    assert cleared.account_label is None


# --- how a resolved matter ends -----------------------------------------------------------


def test_only_a_resolved_matter_has_a_resolution() -> None:
    open_item = _item()
    with pytest.raises(ValidationError, match="resolved"):
        apply_item_change(open_item, ItemChange(resolution=Resolution.ANSWERED), now=NOW)
    done = apply_item_change(
        open_item, ItemChange(state=ItemState.RESOLVED, resolution=Resolution.ANSWERED), now=NOW
    )
    assert (done.state, done.resolution) == (ItemState.RESOLVED, Resolution.ANSWERED)


def test_a_resolution_may_be_given_after_the_matter_was_resolved() -> None:
    done = apply_item_change(_item(), ItemChange(state=ItemState.RESOLVED), now=NOW)
    assert done.resolution is None
    later = apply_item_change(done, ItemChange(resolution=Resolution.HANDED_OVER), now=NOW)
    assert later.resolution is Resolution.HANDED_OVER


def test_reopening_a_matter_drops_its_resolution() -> None:
    done = apply_item_change(
        _item(),
        ItemChange(state=ItemState.RESOLVED, resolution=Resolution.NO_REPLY_NEEDED),
        now=NOW,
    )
    reopened = apply_item_change(done, ItemChange(state=ItemState.OPEN), now=NOW)
    assert reopened.resolution is None


def test_a_resolved_matter_keeps_its_resolution_when_other_fields_change() -> None:
    done = apply_item_change(
        _item(), ItemChange(state=ItemState.RESOLVED, resolution=Resolution.ANSWERED), now=NOW
    )
    renamed = apply_item_change(done, ItemChange(title="New title"), now=NOW)
    assert renamed.resolution is Resolution.ANSWERED


# --- the pointer ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("source", "provider"),
    [
        (SourceKind.GMAIL, "google_gmail"),
        (SourceKind.OTHER, "google_gmail"),
        (SourceKind.OTHER, "other"),
    ],
)
def test_a_pointer_fits_the_source_it_belongs_to(source: SourceKind, provider: str) -> None:
    check_reference_fits(source, _pointer(provider))


@pytest.mark.parametrize(
    ("source", "provider"),
    [
        (SourceKind.GMAIL, "other"),
        (SourceKind.MANUAL, "google_gmail"),
        (SourceKind.SLACK, "google_gmail"),
        (SourceKind.OUTLOOK, "google_gmail"),
    ],
)
def test_a_pointer_of_another_provider_is_refused(source: SourceKind, provider: str) -> None:
    with pytest.raises(ValidationError, match="does not match"):
        check_reference_fits(source, _pointer(provider))


# --- context, windows and notes ------------------------------------------------------------


def test_context_ends_exactly_a_day_after_the_server_wrote_it() -> None:
    assert timedelta(hours=24) == CONTEXT_TTL
    assert expires_at(NOW) == NOW + timedelta(hours=24)


def test_context_text_is_trimmed_not_blank_and_at_most_4000_characters() -> None:
    assert clean_context("  hello \n") == "hello"
    with pytest.raises(ValidationError):
        clean_context("   ")
    assert len(clean_context("x" * MAX_CONTEXT_CHARS)) == MAX_CONTEXT_CHARS
    with pytest.raises(ValidationError, match="4000"):
        clean_context("x" * (MAX_CONTEXT_CHARS + 1))


def test_when_it_was_seen_defaults_to_now_and_is_never_in_the_future() -> None:
    assert check_observed_at(None, NOW) == NOW
    earlier = NOW - timedelta(hours=3)
    assert check_observed_at(earlier, NOW) == earlier
    assert check_observed_at(NOW + timedelta(minutes=4), NOW)
    with pytest.raises(ValidationError, match="future"):
        check_observed_at(NOW + timedelta(minutes=6), NOW)
    with pytest.raises(ValidationError, match="time zone"):
        check_observed_at(datetime(2026, 12, 1, 11, 0), NOW)


def test_a_review_window_has_zones_is_ordered_and_does_not_end_in_the_future() -> None:
    start = NOW - timedelta(days=2)
    check_window(start, NOW, NOW)
    check_window(NOW, NOW, NOW)
    with pytest.raises(ValidationError, match="before it ends"):
        check_window(NOW, start, NOW)
    with pytest.raises(ValidationError, match="future"):
        check_window(start, NOW + timedelta(hours=1), NOW)
    with pytest.raises(ValidationError, match="time zone"):
        check_window(datetime(2026, 11, 29), NOW, NOW)


def test_a_review_note_is_one_short_line_of_at_most_300_characters() -> None:
    assert clean_note(None, field="scope_note") is None
    assert clean_note("  ", field="scope_note") is None
    assert clean_note("two\n  lines", field="scope_note") == "two lines"
    with pytest.raises(ValidationError, match="scope_note"):
        clean_note("x" * 301, field="scope_note")


def test_a_review_checks_at_most_25_matters_each_once() -> None:
    ids = [uuid4() for _ in range(25)]
    assert set(check_review_items(ids)) == set(ids)
    with pytest.raises(ValidationError, match="25"):
        check_review_items([*ids, uuid4()])
    with pytest.raises(ValidationError, match="twice"):
        check_review_items([ids[0], ids[0]])
    assert check_review_items([]) == ()
