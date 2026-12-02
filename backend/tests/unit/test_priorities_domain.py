"""The priority board rules as plain values: the changes, the packing and the history."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from sidekick.priorities.domain import (
    MAX_CHANGES_PER_CALL,
    MAX_PER_TIER,
    Add,
    Change,
    Confirm,
    Link,
    LinkKind,
    LinkRef,
    Move,
    Priority,
    Relink,
    Remove,
    RemoveLink,
    Reorder,
    Reword,
    Tier,
    VerifyLink,
    apply_changes,
    board_as_of,
    clean_title,
    effective_status,
    written_by_of,
)
from sidekick.shared.errors import NotFoundError, ValidationError

NOW = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
OWNER = uuid4()


def _apply(
    active: list[Priority], *changes: Change, now: datetime = NOW
) -> tuple[list[Priority], tuple]:
    """The rows in force after the call, and what it did."""

    outcome = apply_changes(
        active, changes, now=now, written_by="you", new_id=uuid4, owner_id=OWNER
    )
    by_id = {row.id: row for row in active}
    for row in outcome.rows:
        by_id[row.id] = row
    return [row for row in by_id.values() if row.active_until is None], outcome.applied


def _board(*titles: tuple[Tier, str]) -> list[Priority]:
    rows: list[Priority] = []
    for tier, title in titles:
        rows, _ = _apply(rows, Add(tier, title))
    return rows


def _in(rows: list[Priority], tier: Tier) -> list[str]:
    return [row.title for row in sorted(rows, key=lambda r: r.position) if row.tier is tier]


def test_an_added_priority_takes_the_first_free_place_of_its_tier() -> None:
    rows = _board((Tier.TOP, "One"), (Tier.TOP, "Two"), (Tier.IMPORTANT, "Three"))
    assert _in(rows, Tier.TOP) == ["One", "Two"]
    assert [row.position for row in rows if row.tier is Tier.TOP] == [1, 2]
    assert _in(rows, Tier.IMPORTANT) == ["Three"]


def test_a_fourth_priority_in_a_tier_is_refused_as_tier_full() -> None:
    rows = _board(*[(Tier.TOP, f"P{index}") for index in range(MAX_PER_TIER)])
    with pytest.raises(ValidationError) as error:
        _apply(rows, Add(Tier.TOP, "One more"))
    assert error.value.reason == "tier_full"
    assert "One more" not in str(error.value)


def test_replaces_id_ends_a_row_so_the_new_one_fits() -> None:
    rows = _board(*[(Tier.TOP, f"P{index}") for index in range(MAX_PER_TIER)])
    victim = rows[1]
    after, applied = _apply(rows, Add(Tier.TOP, "New", replaces_id=victim.id))
    assert _in(after, Tier.TOP) == ["P0", "P2", "New"]
    assert [row.position for row in sorted(after, key=lambda r: r.position)] == [1, 2, 3]
    # The row that gave way is named as a removal, so it is audited like any other.
    assert (applied[0].op, applied[0].id) == ("remove", victim.id)
    assert applied[-1].op == "add"


def test_replaces_id_must_name_a_row_of_the_tier_that_needs_room() -> None:
    rows = _board(
        *[(Tier.TOP, f"P{index}") for index in range(MAX_PER_TIER)], (Tier.IMPORTANT, "X")
    )
    elsewhere = next(row for row in rows if row.tier is Tier.IMPORTANT)
    with pytest.raises(ValidationError):
        _apply(rows, Add(Tier.TOP, "New", replaces_id=elsewhere.id))


def test_more_than_three_changes_are_refused() -> None:
    changes = [Add(Tier.TOP, f"P{index}") for index in range(MAX_CHANGES_PER_CALL + 1)]
    with pytest.raises(ValidationError):
        apply_changes([], changes, now=NOW, written_by="you", new_id=uuid4, owner_id=OWNER)
    with pytest.raises(ValidationError):
        apply_changes([], [], now=NOW, written_by="you", new_id=uuid4, owner_id=OWNER)


def test_a_title_is_one_clean_line_of_at_most_eighty_characters() -> None:
    assert clean_title("  Finish   the\nthesis ") == "Finish the thesis"
    with pytest.raises(ValidationError):
        clean_title("   ")
    with pytest.raises(ValidationError):
        clean_title("x" * 81)


def test_reword_changes_the_row_in_place_and_keeps_its_history_clean() -> None:
    rows = _board((Tier.TOP, "Old"))
    after, applied = _apply(rows, Reword(rows[0].id, title="New", note="Because"))
    assert after[0].id == rows[0].id
    assert (after[0].title, after[0].note) == ("New", "Because")
    assert applied[0].op == "reword"
    cleared, _ = _apply(after, Reword(rows[0].id, note=None))
    assert cleared[0].note is None
    kept, _ = _apply(after, Reword(rows[0].id, title="Again"))
    assert kept[0].note == "Because"


def test_reorder_swaps_places_inside_the_tier() -> None:
    rows = _board((Tier.TOP, "A"), (Tier.TOP, "B"), (Tier.TOP, "C"))
    after, _ = _apply(rows, Reorder(rows[2].id, 1))
    assert _in(after, Tier.TOP) == ["C", "A", "B"]
    assert {row.id for row in after} == {row.id for row in rows}


def test_move_closes_the_row_and_opens_a_successor_in_the_target_tier() -> None:
    rows = _board((Tier.TOP, "A"), (Tier.TOP, "B"), (Tier.IMPORTANT, "C"))
    outcome = apply_changes(
        rows,
        [Move(rows[0].id, Tier.IMPORTANT)],
        now=NOW + timedelta(days=1),
        written_by="you",
        new_id=uuid4,
        owner_id=OWNER,
    )
    closed = next(row for row in outcome.rows if row.id == rows[0].id)
    opened = next(row for row in outcome.rows if row.id == outcome.applied[0].succeeded_by)
    assert closed.ended_reason == "moved" and closed.succeeded_by == opened.id
    assert closed.active_until == NOW + timedelta(days=1)
    assert (opened.tier, opened.position, opened.title) == (Tier.IMPORTANT, 2, "A")
    packed = next(row for row in outcome.rows if row.title == "B")
    assert packed.position == 1


def test_move_into_a_full_tier_is_refused() -> None:
    rows = _board(*[(Tier.TOP, f"P{index}") for index in range(3)], (Tier.IMPORTANT, "X"))
    with pytest.raises(ValidationError) as error:
        _apply(rows, Move(rows[3].id, Tier.TOP))
    assert error.value.reason == "tier_full"


def test_a_closing_in_the_same_instant_still_has_a_later_end() -> None:
    rows = _board((Tier.TOP, "A"))
    outcome = apply_changes(
        rows,
        [Remove(rows[0].id)],
        now=rows[0].active_from,
        written_by="you",
        new_id=uuid4,
        owner_id=OWNER,
    )
    assert outcome.rows[0].active_until > rows[0].active_from


def _ref(kind: LinkKind = LinkKind.PROJECT) -> LinkRef:
    return LinkRef(kind, uuid4())


def _call(
    rows: list[Priority], *changes: Change, link_status: str = "unverified", now: datetime = NOW
) -> tuple[list[Priority], tuple]:
    outcome = apply_changes(
        rows,
        changes,
        now=now,
        written_by="claude",
        new_id=uuid4,
        owner_id=OWNER,
        link_status=link_status,  # type: ignore[arg-type]
    )
    by_id = {row.id: row for row in rows}
    by_id.update({row.id: row for row in outcome.rows})
    return [row for row in by_id.values() if row.active_until is None], outcome.applied


def test_relink_and_remove_end_the_row() -> None:
    project = _ref()
    rows = _board((Tier.TOP, "A"))
    after, applied = _apply(rows, Relink(rows[0].id, (project,)))
    assert after[0].links == (Link(project.kind, project.id, "unverified"),)
    assert after[0].id != rows[0].id
    assert applied[0].succeeded_by == after[0].id
    gone, _ = _apply(after, Remove(after[0].id))
    assert gone == []
    unlinked, _ = _apply(after, Relink(after[0].id, ()))
    assert unlinked[0].links == ()


def test_relink_to_the_same_links_changes_nothing() -> None:
    project = _ref()
    rows, _ = _apply([], Add(Tier.TOP, "A", links=(project,)))
    outcome = apply_changes(
        rows,
        [Relink(rows[0].id, (project,))],
        now=NOW,
        written_by="you",
        new_id=uuid4,
        owner_id=OWNER,
    )
    assert outcome.rows == ()


def test_a_priority_has_at_most_three_different_links() -> None:
    refs = tuple(_ref() for _ in range(4))
    with pytest.raises(ValidationError):
        _apply([], Add(Tier.TOP, "A", links=refs))
    with pytest.raises(ValidationError):
        _apply([], Add(Tier.TOP, "A", links=(refs[0], refs[0])))
    rows, _ = _apply([], Add(Tier.TOP, "A", links=refs[:3]))
    assert [link.id for link in rows[0].links] == [ref.id for ref in refs[:3]]
    with pytest.raises(ValidationError):
        _apply(rows, Relink(rows[0].id, refs))


def test_a_contact_cannot_be_linked_from_not_now() -> None:
    person = _ref(LinkKind.CONTACT)
    with pytest.raises(ValidationError) as error:
        _apply([], Add(Tier.NOT_NOW, "Call", links=(_ref(), person)))
    assert error.value.reason == "contact_not_in_not_now"
    rows, _ = _apply([], Add(Tier.TOP, "Call", links=(person,)))
    with pytest.raises(ValidationError):
        _apply(rows, Move(rows[0].id, Tier.NOT_NOW))
    parked = _board((Tier.NOT_NOW, "Call"))
    with pytest.raises(ValidationError):
        _apply(parked, Relink(parked[0].id, (person,)))
    area = _ref(LinkKind.DOMAIN)
    ok, _ = _apply([], Add(Tier.NOT_NOW, "Garden", links=(area,)))
    assert ok[0].links[0].kind is LinkKind.DOMAIN


def test_what_the_assistant_links_is_unverified_and_what_the_owner_links_is_verified() -> None:
    project = _ref()
    by_claude, _ = _call([], Add(Tier.TOP, "A", links=(project,)))
    by_owner, _ = _call([], Add(Tier.TOP, "B", links=(project,)), link_status="verified")
    assert by_claude[0].links[0].status == "unverified"
    assert by_owner[0].links[0].status == "verified"


def test_verify_link_confirms_one_link_and_a_relink_keeps_what_was_confirmed() -> None:
    first, second = _ref(), _ref(LinkKind.CONTACT)
    rows, _ = _call([], Add(Tier.TOP, "A", links=(first, second)))
    rows, applied = _call(rows, VerifyLink(rows[0].id, first))
    assert [link.status for link in rows[0].links] == ["verified", "unverified"]
    assert applied[0].op == "verify_link"
    third = _ref(LinkKind.DOMAIN)
    rows, _ = _call(rows, Relink(rows[0].id, (first, third)))
    assert [(link.id, link.status) for link in rows[0].links] == [
        (first.id, "verified"),
        (third.id, "unverified"),
    ]
    with pytest.raises(NotFoundError):
        _call(rows, VerifyLink(rows[0].id, _ref()))


def test_remove_link_keeps_the_other_links_and_their_status_and_names_what_it_did() -> None:
    first, second = _ref(), _ref(LinkKind.CONTACT)
    rows, _ = _call([], Add(Tier.TOP, "A", links=(first, second)))
    rows, _ = _call(rows, VerifyLink(rows[0].id, first))
    rows, applied = _call(rows, RemoveLink(rows[0].id, second))
    assert [(link.id, link.status) for link in rows[0].links] == [(first.id, "verified")]
    assert applied[0].op == "remove_link"
    assert applied[0].succeeded_by == rows[0].id
    with pytest.raises(NotFoundError):
        _call(rows, RemoveLink(rows[0].id, second))


def test_rewording_the_title_makes_every_link_unverified_again_but_a_note_does_not() -> None:
    project = _ref()
    rows, _ = _call([], Add(Tier.TOP, "A", links=(project,)), link_status="verified")
    assert rows[0].links[0].status == "verified"
    noted, _ = _call(rows, Reword(rows[0].id, note="More about it"))
    assert noted[0].links[0].status == "verified"
    same, _ = _call(noted, Reword(rows[0].id, title="A"))
    assert same[0].links[0].status == "verified"
    reworded, _ = _call(noted, Reword(rows[0].id, title="Something else"))
    assert reworded[0].links[0].status == "unverified"
    assert reworded[0].id == rows[0].id


def test_a_move_keeps_the_links_and_their_status() -> None:
    project = _ref()
    rows, _ = _call([], Add(Tier.TOP, "A", links=(project,)), link_status="verified")
    moved, _ = _call(rows, Move(rows[0].id, Tier.IMPORTANT))
    assert moved[0].links == rows[0].links


def test_the_interpretation_is_one_short_line_that_can_be_changed_and_cleared() -> None:
    rows, _ = _call([], Add(Tier.TOP, "The supplier mess", interpretation="  The  Acme\nproject "))
    assert rows[0].interpretation == "The Acme project"
    changed, _ = _call(rows, Reword(rows[0].id, interpretation="The Acme project and Anna"))
    assert changed[0].interpretation == "The Acme project and Anna"
    kept, _ = _call(changed, Reword(rows[0].id, note="x"))
    assert kept[0].interpretation == "The Acme project and Anna"
    cleared, _ = _call(changed, Reword(rows[0].id, interpretation=None))
    assert cleared[0].interpretation is None
    with pytest.raises(ValidationError):
        _call([], Add(Tier.TOP, "A", interpretation="x" * 121))


def test_a_confirmation_holds_only_while_the_record_is_live() -> None:
    link = Link(LinkKind.PROJECT, uuid4(), "verified")
    assert effective_status(link, live=True) == "verified"
    assert effective_status(link, live=False) == "unverified"
    assert effective_status(replace(link, status="unverified"), live=True) == "unverified"


def test_an_unknown_id_is_not_found_and_confirm_changes_no_row() -> None:
    with pytest.raises(NotFoundError):
        _apply([], Remove(uuid4()))
    outcome = apply_changes(
        [], [Confirm()], now=NOW, written_by="you", new_id=uuid4, owner_id=OWNER
    )
    assert outcome.rows == () and outcome.applied[0].op == "confirm"


def test_a_later_change_of_a_call_sees_the_earlier_one() -> None:
    rows = _board(*[(Tier.TOP, f"P{index}") for index in range(3)])
    after, applied = _apply(
        rows, Move(rows[0].id, Tier.IMPORTANT), Add(Tier.TOP, "Fresh"), Reorder(rows[1].id, 2)
    )
    assert _in(after, Tier.TOP) == ["P2", "P1", "Fresh"]
    assert [entry.op for entry in applied] == ["move", "add", "reorder"]


def test_who_worded_a_row_follows_the_source_of_the_change() -> None:
    assert written_by_of("you") == "you"
    assert written_by_of("claude") == "claude"
    assert written_by_of(None) == "claude"


def test_the_board_as_of_a_day_is_what_stood_when_the_day_ended() -> None:
    zone = ZoneInfo("Europe/Stockholm")
    day_one = datetime(2026, 11, 1, 10, tzinfo=zone)
    day_three = datetime(2026, 11, 3, 10, tzinfo=zone)
    first, _ = _apply([], Add(Tier.TOP, "Early"), now=day_one)
    outcome = apply_changes(
        first,
        [Remove(first[0].id), Add(Tier.TOP, "Late")],
        now=day_three,
        written_by="you",
        new_id=uuid4,
        owner_id=OWNER,
    )
    rows = list({row.id: row for row in [*first, *outcome.rows]}.values())
    titles = lambda day: [row.title for row in board_as_of(rows, day, zone)]  # noqa: E731
    assert titles(date(2026, 10, 31)) == []
    assert titles(date(2026, 11, 2)) == ["Early"]
    assert titles(date(2026, 11, 3)) == ["Late"]


@settings(max_examples=150, deadline=None)
@given(st.data())
def test_no_sequence_of_calls_ever_leaves_more_than_three_in_a_tier(data: st.DataObject) -> None:
    """Whatever mix of calls is made, a refused one leaves the board as it was and the rest keep
    every tier at most three, with places 1, 2, 3 and no gap."""

    rows: list[Priority] = []
    for _ in range(data.draw(st.integers(1, 12))):
        call: list[Change] = []
        for _ in range(data.draw(st.integers(1, 3))):
            known = [row.id for row in rows] or [uuid4()]
            kind = data.draw(st.sampled_from(["add", "reorder", "move", "remove", "reword"]))
            row_id = data.draw(st.sampled_from(known))
            tier = data.draw(st.sampled_from(list(Tier)))
            if kind == "add":
                call.append(Add(tier, data.draw(st.text("abc", min_size=1, max_size=5))))
            elif kind == "reorder":
                call.append(Reorder(row_id, data.draw(st.integers(1, 3))))
            elif kind == "move":
                call.append(Move(row_id, tier))
            elif kind == "remove":
                call.append(Remove(row_id))
            else:
                call.append(Reword(row_id, title="Again"))
        try:
            outcome = apply_changes(
                rows, call, now=NOW, written_by="you", new_id=uuid4, owner_id=OWNER
            )
        except (ValidationError, NotFoundError):
            continue
        by_id = {row.id: row for row in rows}
        by_id.update({row.id: row for row in outcome.rows})
        rows = [row for row in by_id.values() if row.active_until is None]
        for tier in Tier:
            places = sorted(row.position for row in rows if row.tier is tier)
            assert places == list(range(1, len(places) + 1))
            assert len(places) <= MAX_PER_TIER
