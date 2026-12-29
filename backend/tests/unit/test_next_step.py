"""The next step of Start: which at most three moves, in what order, and what is left out.

The rules are pure and the sources are fakes, so nothing here needs a database or a framework. The
clock is fixed and the owner's zone is Stockholm, so "today" is the owner's day and not UTC's.
"""

from __future__ import annotations

import json
import random
from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sidekick.shared.types import Actor
from sidekick.start.application.next_step import (
    MatterRead,
    NextStepSources,
    StepFacts,
    TaskRead,
    compose_next_step,
)
from sidekick.start.domain.next_step import (
    MAX_ITEMS,
    DraftCandidate,
    MatterCandidate,
    ServiceDraftCandidate,
    TaskCandidate,
    choose,
)

ZONE = ZoneInfo("Europe/Stockholm")
NOW = datetime(2026, 12, 16, 10, 0, tzinfo=ZONE)
TODAY = NOW.date()
OWNER = UUID("00000000-0000-7000-8000-000000000001")
BOTH = frozenset({"tasks:read", "communications:read"})
SECRET = "SENTINEL-NOTE-AND-BODY"


def _id(n: int) -> UUID:
    return UUID(int=(0x0190_0000_0000_7000_8000_0000_0000_0000 + n))


def _task(n: int, **changes: Any) -> TaskCandidate:
    base = TaskCandidate(
        id=_id(n),
        title=f"Task {n}",
        status="todo",
        due_at=None,
        waiting=False,
        follow_up_due=False,
        follow_up_at=None,
        actionable_now=True,
        tier=None,
    )
    return replace(base, **changes)


def _matter(n: int, **changes: Any) -> MatterCandidate:
    base = MatterCandidate(
        id=_id(1000 + n),
        title=f"Matter {n}",
        responsibility="me",
        deferred=False,
        follow_up_on=None,
        task_id=None,
        last_checked_at=None,
        tier=None,
        draft=None,
    )
    return replace(base, **changes)


def _draft(n: int, current: bool = True) -> DraftCandidate:
    return DraftCandidate(id=_id(5000 + n), revision=3, current=current)


def _saved(service: str = "gmail", days: int = 1) -> ServiceDraftCandidate:
    return ServiceDraftCandidate(service=service, saved_at=NOW - timedelta(days=days))


def _ids(selection: Any) -> list[UUID]:
    return [choice.id for choice in selection.choices]


def _pick(tasks: Sequence[TaskCandidate] = (), matters: Sequence[MatterCandidate] = ()) -> Any:
    return choose(list(tasks), list(matters), now=NOW, zone=ZONE)


# --- the order ------------------------------------------------------------------------------


def test_overdue_comes_before_today_before_tomorrow_before_the_board() -> None:
    tasks = [
        _task(1, tier="top"),
        _task(2, due_at=NOW + timedelta(days=1)),
        _task(3, due_at=NOW + timedelta(hours=3)),
        _task(4, due_at=NOW - timedelta(days=2)),
    ]

    selection = _pick(tasks)

    assert _ids(selection) == [_id(4), _id(3), _id(2)]
    assert [c.reason for c in selection.choices] == ["overdue", "due_today", "due_soon"]


def test_the_board_ranks_what_has_no_deadline_top_before_important_and_never_not_now() -> None:
    tasks = [
        _task(1, tier="important"),
        _task(2, tier="top"),
        _task(3, tier="not_now"),
        _task(4),
    ]
    matters = [_matter(1, draft=_draft(1), tier="important"), _matter(2, draft=_draft(2))]

    selection = _pick(tasks, matters)

    assert _ids(selection) == [_id(2), _id(1), _id(1001)]
    assert {c.reason for c in selection.choices} == {"priority", "draft_ready"}


def test_a_matter_the_owner_set_aside_with_not_now_is_not_offered_for_its_draft() -> None:
    assert _pick([], [_matter(1, draft=_draft(1), tier="not_now")]).choices == ()


def test_a_reply_left_at_the_service_comes_after_drafts_to_review_and_the_board() -> None:
    matters = [
        _matter(1, unsent_at_service=_saved(), tier="top"),
        _matter(2, draft=_draft(2)),
    ]

    selection = _pick([_task(3, tier="important")], matters)

    assert _ids(selection) == [_id(3), _id(1002), _id(1001)]
    card = selection.choices[-1]
    assert card.reason == "draft_ready" and card.draft is None
    assert card.unsent_at_service == _saved()


def test_a_reply_left_at_the_service_waits_for_the_owner_whoever_the_matter_waits_on() -> None:
    selection = _pick([], [_matter(1, responsibility="them", unsent_at_service=_saved())])

    assert _ids(selection) == [_id(1001)]


def test_a_reply_left_at_the_service_is_said_on_the_card_of_a_follow_up_too() -> None:
    due = TODAY - timedelta(days=2)

    (card,) = _pick([], [_matter(1, follow_up_on=due, unsent_at_service=_saved())]).choices

    assert card.reason == "follow_up_due" and card.unsent_at_service == _saved()


def test_a_reply_at_the_service_set_aside_is_not_offered_and_deferred_is_all_deferred() -> None:
    set_aside = _matter(1, unsent_at_service=_saved(), tier="not_now")
    later = _matter(2, unsent_at_service=_saved(), deferred=True)

    assert _pick([], [set_aside]).choices == ()
    selection = _pick([], [set_aside, later])
    assert selection.choices == () and selection.deferred_seen


def test_a_task_and_its_matter_share_the_card_that_says_the_reply_is_not_sent() -> None:
    task = _task(1, due_at=NOW - timedelta(days=1))
    matter = _matter(1, task_id=task.id, unsent_at_service=_saved("outlook"))

    (card,) = _pick([task], [matter]).choices

    assert card.kind == "task" and card.matter_id == matter.id
    assert card.unsent_at_service == _saved("outlook")


def test_the_owners_day_decides_today_not_utc() -> None:
    late = datetime(2026, 12, 16, 23, 30, tzinfo=ZONE)  # 22:30 UTC: still the 16th in both
    after_midnight_utc = datetime(2026, 12, 17, 0, 30, tzinfo=ZONE)  # 23:30 UTC on the 16th

    selection = _pick([_task(1, due_at=late), _task(2, due_at=after_midnight_utc)])

    assert [(c.id, c.reason) for c in selection.choices] == [
        (_id(1), "due_today"),
        (_id(2), "due_soon"),
    ]


def test_equal_deadlines_fall_to_the_tier_then_to_the_id() -> None:
    due = NOW - timedelta(hours=1)
    tasks = [_task(5, due_at=due), _task(3, due_at=due, tier="top"), _task(4, due_at=due)]

    assert _ids(_pick(tasks)) == [_id(3), _id(4), _id(5)]


def test_the_order_does_not_depend_on_the_order_of_the_input() -> None:
    tasks = [_task(n, due_at=NOW + timedelta(hours=n % 5 - 2)) for n in range(1, 40)]
    matters = [_matter(n, follow_up_on=TODAY - timedelta(days=n % 4)) for n in range(1, 30)]
    expected = _ids(_pick(tasks, matters))
    generator = random.Random(7)  # noqa: S311 - a fixed shuffle, not a secret

    for _ in range(5):
        generator.shuffle(tasks)
        generator.shuffle(matters)
        assert _ids(_pick(tasks, matters)) == expected


def test_a_follow_up_that_has_come_ranks_with_the_overdue() -> None:
    matters = [
        _matter(1, responsibility="other", follow_up_on=TODAY - timedelta(days=3)),
        _matter(2, draft=_draft(2)),
    ]
    tasks = [_task(1, due_at=NOW - timedelta(days=1))]

    selection = _pick(tasks, matters)

    assert [(c.kind, c.reason) for c in selection.choices] == [
        ("matter", "follow_up_due"),
        ("task", "overdue"),
        ("matter", "draft_ready"),
    ]
    assert selection.choices[0].due_on == TODAY - timedelta(days=3)


# --- what is left out -----------------------------------------------------------------------


def test_waiting_for_someone_else_is_left_out_until_the_follow_up_has_come() -> None:
    tasks = [
        _task(1, waiting=True, due_at=NOW - timedelta(days=5)),  # overdue, but it waits
        _task(
            2,
            waiting=True,
            follow_up_due=True,
            follow_up_at=NOW - timedelta(hours=2),
        ),
    ]
    matters = [
        _matter(1, responsibility="other", draft=_draft(1)),
        _matter(2, responsibility="other", follow_up_on=TODAY + timedelta(days=2)),
        _matter(3, responsibility="other", follow_up_on=TODAY),
    ]

    selection = _pick(tasks, matters)

    assert _ids(selection) == [_id(2), _id(1003)]
    assert [c.reason for c in selection.choices] == ["follow_up_due", "follow_up_due"]


def test_blocked_and_finished_tasks_are_left_out() -> None:
    tasks = [
        _task(1, status="blocked", due_at=NOW - timedelta(days=1)),
        _task(2, status="completed", due_at=NOW - timedelta(days=1)),
    ]

    assert _pick(tasks).choices == ()


def test_a_stale_draft_is_never_offered_as_ready() -> None:
    selection = _pick([], [_matter(1, draft=_draft(1, current=False))])

    assert selection.choices == ()
    assert selection.deferred_seen is False


def test_a_stale_draft_on_a_matter_with_a_follow_up_is_marked_and_not_offered_to_open() -> None:
    matter = _matter(1, follow_up_on=TODAY, draft=_draft(1, current=False))

    (choice,) = _pick([], [matter]).choices

    assert choice.reason == "follow_up_due"
    assert choice.draft is not None and choice.draft.current is False


def test_a_responsibility_that_is_not_the_owners_never_makes_a_draft_a_reason() -> None:
    matters = [
        _matter(1, responsibility=who, draft=_draft(1)) for who in ("other", "shared", "unknown")
    ]

    assert _pick([], matters).choices == ()


def test_deferred_work_is_left_out_but_remembered_so_it_is_not_called_nothing() -> None:
    later = _task(1, due_at=NOW - timedelta(days=1), actionable_now=False)
    deferred = _matter(1, follow_up_on=TODAY, deferred=True)
    plain_later = _task(2, actionable_now=False)  # nothing points at it, deferred or not

    assert _pick([later]).deferred_seen is True
    assert _pick([], [deferred]).deferred_seen is True
    assert _pick([plain_later]).deferred_seen is False
    assert _pick([later], []).choices == ()


# --- one card for one thing -----------------------------------------------------------------


def test_a_matter_that_names_a_task_in_its_explicit_link_shares_the_card() -> None:
    task = _task(1, due_at=NOW - timedelta(days=1))
    matter = _matter(1, follow_up_on=TODAY, task_id=task.id, draft=_draft(1))

    (card,) = _pick([task], [matter]).choices

    assert (card.task_id, card.matter_id) == (task.id, matter.id)
    assert card.kind == "task" and card.reason == "overdue"
    assert card.draft == matter.draft


def test_the_better_ranked_of_the_two_carries_the_card() -> None:
    task = _task(1, tier="top")
    matter = _matter(1, follow_up_on=TODAY - timedelta(days=1), task_id=task.id)

    (card,) = _pick([task], [matter]).choices

    assert card.kind == "matter" and card.reason == "follow_up_due"
    assert (card.task_id, card.matter_id) == (task.id, matter.id)


def test_similar_titles_are_never_merged() -> None:
    task = _task(1, title="Reply to Anna", due_at=NOW - timedelta(days=1))
    matter = _matter(1, title="Reply to Anna", follow_up_on=TODAY)

    selection = _pick([task], [matter])

    assert len(selection.choices) == 2


def test_a_link_to_a_task_that_is_not_a_candidate_does_not_reach_the_card() -> None:
    task = _task(1)  # nothing points at it
    matter = _matter(1, follow_up_on=TODAY, task_id=task.id)

    (card,) = _pick([task], [matter]).choices

    assert (card.task_id, card.matter_id) == (None, matter.id)


def test_two_matters_naming_one_task_give_it_to_the_better_one_only() -> None:
    task = _task(1, due_at=NOW - timedelta(days=1))
    first = _matter(1, follow_up_on=TODAY - timedelta(days=4), task_id=task.id)
    second = _matter(2, follow_up_on=TODAY - timedelta(days=1), task_id=task.id)

    cards = _pick([task], [first, second]).choices

    assert [(c.kind, c.task_id, c.matter_id) for c in cards] == [
        ("matter", task.id, first.id),
        ("matter", None, second.id),
    ]


# --- a long list ----------------------------------------------------------------------------


def test_a_hundred_and_twenty_mixed_records_give_three_stable_cards_with_the_vital_one() -> None:
    tasks = [
        _task(n, due_at=NOW + timedelta(days=n % 9 - 3), tier="top" if n % 11 == 0 else None)
        for n in range(1, 81)
    ]
    tasks += [_task(200 + n, waiting=True, due_at=NOW - timedelta(days=n)) for n in range(1, 10)]
    matters = [
        _matter(n, responsibility="other", follow_up_on=TODAY + timedelta(days=n))
        for n in range(1, 31)
    ]
    vital = _matter(99, follow_up_on=TODAY - timedelta(days=30), draft=_draft(99, current=False))
    matters.append(vital)
    assert len(tasks) + len(matters) >= 120

    first = _pick(tasks, matters)
    again = _pick(list(reversed(tasks)), list(reversed(matters)))

    assert len(first.choices) == MAX_ITEMS
    assert _ids(first) == _ids(again)
    assert first.choices[0].id == vital.id  # the oldest follow-up of all is never lost
    assert len({c.id for c in first.choices}) == MAX_ITEMS


# --- the part -------------------------------------------------------------------------------


class Tasks:
    def __init__(
        self,
        candidates: Sequence[TaskCandidate] = (),
        *,
        capped: bool = False,
        error: Exception | None = None,
        steps: Mapping[UUID, StepFacts | Exception] | None = None,
    ) -> None:
        self.candidates, self.capped, self.error = list(candidates), capped, error
        self.steps = dict(steps or {})
        self.reads: list[bool] = []
        self.step_reads: list[UUID] = []

    def task_candidates(self, actor: Actor, *, undated: bool) -> TaskRead:
        self.reads.append(undated)
        if self.error is not None:
            raise self.error
        return TaskRead(self.candidates, self.capped)

    def first_open_step(self, actor: Actor, task_id: UUID) -> StepFacts | None:
        self.step_reads.append(task_id)
        found = self.steps.get(task_id)
        if isinstance(found, Exception):
            raise found
        return found


class Matters:
    def __init__(
        self,
        candidates: Sequence[MatterCandidate] = (),
        error: Exception | None = None,
        *,
        capped: bool = False,
    ) -> None:
        self.candidates, self.error, self.reads = list(candidates), error, 0
        self.capped = capped

    def matter_candidates(self, actor: Actor, *, now: datetime, today: date) -> MatterRead:
        self.reads += 1
        self.asked = (now, today)
        if self.error is not None:
            raise self.error
        return MatterRead(self.candidates, self.capped)


class Tiers:
    def __init__(self, found: Mapping[UUID, str] | None = None, error: Exception | None = None):
        self.found, self.error, self.asked = dict(found or {}), error, []

    def task_tiers(self, actor: Actor, task_ids: Collection[UUID]) -> Mapping[UUID, str]:
        self.asked.append(list(task_ids))
        if self.error is not None:
            raise self.error
        return self.found


def _part(
    scopes: frozenset[str] = BOTH,
    *,
    tasks: Tasks | None = None,
    matters: Matters | None = None,
    tiers: Tiers | None = None,
    failures: list[Exception] | None = None,
) -> Any:
    sink = failures if failures is not None else []
    return compose_next_step(
        Actor(OWNER, scopes),
        NOW.astimezone(UTC),
        ZONE,
        NextStepSources(tasks or Tasks(), matters or Matters(), tiers or Tiers()),
        sink.append,
    )


def test_an_actor_who_may_read_neither_source_gets_no_part_and_nothing_is_read() -> None:
    tasks, matters = Tasks([_task(1, due_at=NOW)]), Matters([_matter(1, follow_up_on=TODAY)])

    part = _part(frozenset({"journal:read", "contacts:read"}), tasks=tasks, matters=matters)

    assert part is None
    assert tasks.reads == [] and matters.reads == 0


def test_a_source_without_its_scope_is_not_read_and_leaves_no_trace() -> None:
    tasks = Tasks([_task(1, due_at=NOW - timedelta(days=1))])
    matters = Matters([_matter(1, follow_up_on=TODAY)])

    only_tasks = _part(frozenset({"tasks:read"}), tasks=tasks, matters=matters)
    only_matters = _part(frozenset({"communications:read"}), tasks=Tasks(), matters=matters)

    assert matters.reads == 1  # read for the second actor only
    assert [item.kind for item in only_tasks.items] == ["task"]
    assert only_tasks.skipped_sources == []
    assert [item.kind for item in only_matters.items] == ["matter"]
    assert only_matters.skipped_sources == []


def test_the_board_is_read_only_with_its_scope_and_undated_tasks_follow_it() -> None:
    tasks, tiers = Tasks([_task(1)]), Tiers({_id(1): "top"})

    without = _part(frozenset({"tasks:read"}), tasks=tasks, tiers=tiers)
    with_board = _part(frozenset({"tasks:read", "priorities:read"}), tasks=tasks, tiers=tiers)

    assert tasks.reads == [False, True]
    assert without.items == []
    assert [i.reason for i in with_board.items] == ["priority"]
    assert tiers.asked == [[_id(1)]]


def test_a_failing_board_costs_the_tiers_and_not_the_deadlines() -> None:
    failures: list[Exception] = []
    tasks = Tasks([_task(1, due_at=NOW - timedelta(days=1)), _task(2)])

    part = _part(
        frozenset({"tasks:read", "priorities:read"}),
        tasks=tasks,
        tiers=Tiers(error=RuntimeError(SECRET)),
        failures=failures,
    )

    assert part.status == "ready" and [i.reason for i in part.items] == ["overdue"]
    assert part.skipped_sources == []
    assert [type(e) for e in failures] == [RuntimeError]


def test_a_source_that_fails_is_named_and_the_other_still_gives_its_cards() -> None:
    failures: list[Exception] = []
    part = _part(
        tasks=Tasks(error=RuntimeError("tasks")),
        matters=Matters([_matter(1, follow_up_on=TODAY)]),
        failures=failures,
    )

    assert part.status == "partial"
    assert part.skipped_sources == ["tasks"]
    assert [i.kind for i in part.items] == ["matter"]
    assert len(failures) == 1


def test_both_failing_is_partial_with_no_cards_never_nothing() -> None:
    part = _part(tasks=Tasks(error=RuntimeError()), matters=Matters(error=RuntimeError()))

    assert (part.status, part.items) == ("partial", [])
    assert part.skipped_sources == ["tasks", "communications"]


def test_a_read_that_stopped_short_does_not_claim_there_is_nothing() -> None:
    part = _part(frozenset({"tasks:read"}), tasks=Tasks([_task(1)], capped=True))

    assert (part.status, part.skipped_sources) == ("partial", ["tasks"])


def test_a_matter_read_that_stopped_short_with_no_card_is_partial_not_all_deferred() -> None:
    deferred = _matter(1, deferred=True, follow_up_on=TODAY)

    assert _part(tasks=Tasks(), matters=Matters([deferred])).status == "all_deferred"
    capped = _part(tasks=Tasks(), matters=Matters([deferred], capped=True))
    assert (capped.status, capped.skipped_sources) == ("partial", ["communications"])


def test_a_capped_matter_read_that_still_has_a_card_is_ready_and_says_nothing_missing() -> None:
    part = _part(tasks=Tasks(), matters=Matters([_matter(1, follow_up_on=TODAY)], capped=True))

    assert (part.status, part.skipped_sources) == ("ready", [])


def test_the_four_states_are_told_apart() -> None:
    deferred = Tasks([_task(1, due_at=NOW - timedelta(days=1), actionable_now=False)])

    assert _part(tasks=Tasks()).status == "nothing"
    assert _part(tasks=deferred).status == "all_deferred"
    assert _part(tasks=Tasks([_task(1, due_at=NOW)])).status == "ready"
    assert _part(tasks=Tasks(error=RuntimeError())).status == "partial"


def test_the_headline_is_the_first_step_to_do_else_the_title_and_a_bad_read_falls_back() -> None:
    stepped, plain, failing = _task(1, due_at=NOW), _task(2, due_at=NOW), _task(3, due_at=NOW)
    failures: list[Exception] = []
    tasks = Tasks(
        [stepped, plain, failing],
        steps={
            stepped.id: StepFacts(_id(77), "Pick the file to start with"),
            failing.id: OSError(),
        },
    )

    part = _part(frozenset({"tasks:read"}), tasks=tasks, failures=failures)

    by_task = {i.open_in.work.task_id: i for i in part.items if i.open_in.work}
    assert by_task[stepped.id].headline == "Pick the file to start with"
    assert by_task[stepped.id].open_in.work.step_id == _id(77)
    assert by_task[plain.id].headline == "Task 2" and by_task[plain.id].open_in.work.step_id is None
    assert by_task[failing.id].headline == "Task 3"
    assert part.status == "ready" and [type(e) for e in failures] == [OSError]


def test_a_card_names_the_surfaces_it_may_open_and_only_with_the_ids_they_need() -> None:
    task = _task(1, due_at=NOW - timedelta(days=1))
    matter = _matter(1, follow_up_on=TODAY, task_id=task.id, draft=_draft(1))
    stale = _matter(2, follow_up_on=TODAY, draft=_draft(2, current=False))

    part = _part(tasks=Tasks([task]), matters=Matters([matter, stale]))

    joined, alone = part.items
    assert (joined.open_in.work.task_id, joined.open_in.communications.matter_id) == (
        task.id,
        matter.id,
    )
    assert joined.open_in.communications.draft_id == matter.draft.id
    assert joined.draft.status == "current" and joined.draft.revision == 3
    assert alone.open_in.work is None
    assert alone.open_in.communications.draft_id is None  # a stale draft is not offered
    assert alone.draft.status == "stale"


def test_the_part_holds_titles_and_ids_and_nothing_a_matter_or_a_draft_says() -> None:
    matter = _matter(1, follow_up_on=TODAY, draft=_draft(1))

    part = _part(frozenset({"communications:read"}), matters=Matters([matter]))
    text = json.dumps(part.model_dump(mode="json"))

    assert set(part.items[0].model_dump()) == {
        "ref",
        "kind",
        "headline",
        "reason",
        "due_at",
        "due_on",
        "checked_at",
        "draft",
        "unsent_at_service",
        "open_in",
    }
    assert part.items[0].ref == f"matter:{matter.id}"
    assert "note" not in text and "body" not in text and "sender" not in text


# --- today's pace ------------------------------------------------------------------------------

LATER_TODAY = NOW + timedelta(hours=6)


def _paced_ids(
    pace: Any, tasks: list[TaskCandidate], matters: Sequence[MatterCandidate] = ()
) -> list[UUID]:
    selection = choose(tasks, list(matters), now=NOW, zone=ZONE, pace=pace)
    return [choice.id for choice in selection.choices]


def _ranked_today(*minutes: int | None) -> list[TaskCandidate]:
    return [
        _task(n, due_at=LATER_TODAY, estimated_minutes=value)
        for n, value in enumerate(minutes, start=1)
    ]


def test_without_a_choice_the_order_is_the_one_without_a_pace() -> None:
    tasks = [
        *_ranked_today(90, 10, None, 30),
        _task(5, tier="top", estimated_minutes=5),
        _task(6, due_at=NOW - timedelta(days=30), estimated_minutes=480),
    ]
    matters = [_matter(1, follow_up_on=TODAY), _matter(2, draft=_draft(2))]

    plain = choose(tasks, matters, now=NOW, zone=ZONE)

    assert choose(tasks, matters, now=NOW, zone=ZONE, pace="usual") == plain


def test_pace_orders_by_estimate_only_among_otherwise_equal_tasks() -> None:
    tasks = _ranked_today(30, 10, 90)

    assert _paced_ids("usual", tasks) == [_id(1), _id(2), _id(3)]
    assert _paced_ids("calmer", tasks) == [_id(2), _id(1), _id(3)]
    assert _paced_ids("extra", tasks) == [_id(3), _id(1), _id(2)]


def test_a_task_without_an_estimate_keeps_its_place_and_is_never_the_smallest() -> None:
    tasks = _ranked_today(30, None, 10, 90)

    assert _paced_ids("calmer", tasks) == [_id(3), _id(2), _id(1)]
    assert _paced_ids("extra", tasks) == [_id(4), _id(2), _id(1)]
    assert _paced_ids("calmer", _ranked_today(None, None, None)) == [_id(1), _id(2), _id(3)]


def test_pace_can_bring_a_later_task_into_the_three_cards() -> None:
    tasks = _ranked_today(60, 60, 60, 15)

    assert _id(4) not in _paced_ids("usual", tasks)
    assert _paced_ids("calmer", tasks) == [_id(4), _id(1), _id(2)]


def test_no_deadline_follow_up_or_tier_is_passed_on_any_pace() -> None:
    tasks = [
        _task(1, due_at=NOW - timedelta(hours=2), estimated_minutes=480),
        _task(2, due_at=NOW - timedelta(hours=1), estimated_minutes=1),
        _task(3, due_at=LATER_TODAY, estimated_minutes=480),
        _task(4, due_at=NOW + timedelta(days=1), estimated_minutes=1),
        _task(5, tier="top", estimated_minutes=480),
        _task(6, tier="important", estimated_minutes=1),
    ]
    for pace in ("calmer", "extra"):
        assert _paced_ids(pace, tasks[:4]) == [_id(1), _id(2), _id(3)], pace
        assert _paced_ids(pace, tasks[3:]) == [_id(4), _id(5), _id(6)], pace


def test_equal_tier_ranked_tasks_follow_the_pace_and_a_matter_keeps_its_place() -> None:
    tasks = [
        _task(1, tier="important", estimated_minutes=60),
        _task(2, tier="important", estimated_minutes=15),
    ]
    matters = [_matter(1, draft=_draft(1), tier="important")]

    assert _paced_ids("usual", tasks, matters) == [_id(1), _id(2), _id(1001)]
    assert _paced_ids("calmer", tasks, matters) == [_id(2), _id(1), _id(1001)]


def test_a_task_that_a_matter_of_its_group_names_keeps_its_place() -> None:
    tasks = [
        _task(n, tier="important", estimated_minutes=minutes)
        for n, minutes in enumerate((60, 45, 15), start=1)
    ]
    matters = [_matter(1, draft=_draft(1), tier="important", task_id=_id(1))]

    assert _paced_ids("usual", tasks, matters) == [_id(1), _id(2), _id(3)]
    assert _paced_ids("calmer", tasks, matters) == [_id(1), _id(3), _id(2)]


def test_pace_uses_the_owners_day_at_the_date_boundary() -> None:
    late = datetime(2026, 12, 16, 23, 30, tzinfo=ZONE)
    # Both are due today in Stockholm; in UTC the second would already be another day's.
    tasks = [
        _task(1, due_at=datetime(2026, 12, 16, 23, 59, tzinfo=ZONE), estimated_minutes=60),
        _task(2, due_at=datetime(2026, 12, 16, 23, 59, tzinfo=ZONE), estimated_minutes=5),
    ]

    selection = choose(tasks, [], now=late.astimezone(UTC), zone=ZONE, pace="calmer")

    assert [(choice.id, choice.reason) for choice in selection.choices] == [
        (_id(2), "due_today"),
        (_id(1), "due_today"),
    ]
