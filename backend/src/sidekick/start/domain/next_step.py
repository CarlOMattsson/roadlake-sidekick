"""Next step: which at most three things the owner could do now, chosen by fixed rules.

Pure functions over plain values: no storage, no clock (the caller passes `now`), no framework and
no text of a message or a draft. A candidate is a Task or a Communications matter that something
concrete points at: a deadline, a follow-up that has come, a reviewable draft written against the
source as it was last read, a reply still unsent as a draft at its service, or a place on the
owner's priority board. Everything else is left out; nothing is invented.

Order: what is overdue or whose follow-up has come, then what is due today, then what is due
tomorrow, then what the board ranks (top before important) or a current draft waits on, then a
reply left at its service, which the owner sends or discards there. Inside a step the earlier
moment comes first, then the board's tier, then the id (uuid7, so the older record
first). The same input always gives the same order.

A Task and a matter become one card only when the matter names that Task in its explicit link and
both are candidates; the better-ranked one carries the card and the card offers both surfaces.
Titles are never compared.

Today's pace changes one thing only: among Tasks equal in step, moment and tier, the ones with a
time estimate trade places among themselves, the smallest first on a calmer day and the largest
first with extra energy. A Task without an estimate keeps its place, and so does one that a matter
of the same group names, because the two are one card. No deadline, follow-up or tier is ever
passed. Without a choice the order is exactly the one above.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta, tzinfo
from itertools import groupby
from typing import Final, Literal
from uuid import UUID

from sidekick.start.domain.pace import USUAL, DayPace

MAX_ITEMS: Final = 3
"""Cards in one round."""

NextStepReason = Literal[
    "overdue", "due_today", "due_soon", "follow_up_due", "draft_ready", "priority"
]
"""Why a card is there; a closed code the client words in the app's language. `draft_ready` is a
draft that waits on the owner: to review, or, on a card with `unsent_at_service`, to send or discard
at the service."""

_TIER_RANK: Final = {"top": 0, "important": 1, "not_now": 3}
_NO_TIER: Final = 2
_PRIORITY_TIERS: Final = frozenset({"top", "important"})
_EXCLUDED_STATUSES: Final = frozenset({"blocked", "completed"})
_OVERDUE, _TODAY, _SOON, _RANKED, _AT_SERVICE = 0, 1, 2, 3, 4


@dataclass(frozen=True, slots=True)
class TaskCandidate:
    id: UUID
    title: str
    status: str
    due_at: datetime | None
    waiting: bool
    follow_up_due: bool
    """Waiting, with a follow-up time that has come."""
    follow_up_at: datetime | None
    actionable_now: bool
    """False while the Task's earliest start is still ahead: it is deferred."""
    tier: str | None
    """The board's tier (`top`, `important`, `not_now`); None when the board does not reach it."""
    estimated_minutes: int | None = None
    """The Task's time estimate; None is unknown, never zero."""


@dataclass(frozen=True, slots=True)
class DraftCandidate:
    id: UUID
    revision: int
    current: bool


@dataclass(frozen=True, slots=True)
class ServiceDraftCandidate:
    """A reply saved as a draft at its service and not sent: which service, and when."""

    service: str
    saved_at: datetime | None


@dataclass(frozen=True, slots=True)
class MatterCandidate:
    id: UUID
    title: str
    responsibility: str
    deferred: bool
    follow_up_on: date | None
    task_id: UUID | None
    last_checked_at: datetime | None
    tier: str | None
    draft: DraftCandidate | None
    """A draft that waits for review, with text; `current` says whether it is up to date."""
    unsent_at_service: ServiceDraftCandidate | None = None


@dataclass(frozen=True, slots=True)
class Choice:
    """One card: what carries it, why, and the records it may be opened in."""

    kind: Literal["task", "matter"]
    id: UUID
    title: str
    reason: NextStepReason
    due_at: datetime | None
    due_on: date | None
    task_id: UUID | None
    matter_id: UUID | None
    draft: DraftCandidate | None
    checked_at: datetime | None
    unsent_at_service: ServiceDraftCandidate | None = None


@dataclass(frozen=True, slots=True)
class Selection:
    choices: tuple[Choice, ...]
    deferred_seen: bool
    """Something would have been a candidate but is deferred to later."""


@dataclass(frozen=True, slots=True)
class _Ranked:
    key: tuple[int, float, int, int]
    choice: Choice
    link: UUID | None = None
    """The Task a matter's explicit link names; None for a Task and for an unlinked matter."""
    minutes: int | None = None
    """The estimate today's pace may order by; None for an unknown one and for a matter."""


def choose(
    tasks: list[TaskCandidate],
    matters: list[MatterCandidate],
    *,
    now: datetime,
    zone: tzinfo,
    pace: DayPace = USUAL,
) -> Selection:
    """At most `MAX_ITEMS` cards from the candidates, in order, without a duplicate."""

    today = now.astimezone(zone).date()
    ranked: list[_Ranked] = []
    deferred_seen = False
    for task in tasks:
        found = _rank_task(task, now, zone, today)
        if found is None:
            continue
        if task.actionable_now:
            ranked.append(found)
        else:
            deferred_seen = True
    for matter in matters:
        found = _rank_matter(matter, today, zone)
        if found is None:
            continue
        if matter.deferred:
            deferred_seen = True
        else:
            ranked.append(found)
    ranked.sort(key=lambda candidate: candidate.key)
    return Selection(_cards(_paced(ranked, pace)), deferred_seen)


def _paced(ranked: list[_Ranked], pace: DayPace) -> list[_Ranked]:
    """The sorted candidates under today's pace (see the module's last paragraph)."""

    if pace == USUAL:
        return ranked
    sign = 1 if pace == "calmer" else -1
    paced = list(ranked)
    # The key is (step, moment, tier, id): all but the id make two candidates comparable.
    for _, group in groupby(enumerate(ranked), key=lambda pair: pair[1].key[:3]):
        members = list(group)
        named = {candidate.link for _, candidate in members if candidate.link is not None}
        places: list[int] = []
        known: list[tuple[int, tuple[int, float, int, int], _Ranked]] = []
        for place, candidate in members:
            if candidate.minutes is not None and candidate.choice.id not in named:
                places.append(place)
                known.append((sign * candidate.minutes, candidate.key, candidate))
        for place, (_, _, candidate) in zip(places, sorted(known), strict=True):
            paced[place] = candidate
    return paced


def _cards(ranked: list[_Ranked]) -> tuple[Choice, ...]:
    """The first `MAX_ITEMS` cards; a Task and the best matter that names it share one card."""

    tasks = {r.choice.id: r.choice for r in ranked if r.choice.kind == "task"}
    partner: dict[UUID, _Ranked] = {}
    for candidate in ranked:  # in rank order, so the best matter of a Task is its partner
        link = candidate.link
        if link is not None and link in tasks and link not in partner:
            partner[link] = candidate
    absorbed: set[UUID] = set()
    cards: list[Choice] = []
    for candidate in ranked:
        choice = candidate.choice
        if choice.id in absorbed:
            continue
        if choice.kind == "task" and choice.id in partner:
            matter = partner[choice.id].choice
            absorbed.add(matter.id)
            choice = _joined(choice, matter)
        elif candidate.link is not None and partner.get(candidate.link) is candidate:
            absorbed.add(candidate.link)
            choice = _joined(choice, tasks[candidate.link])
        cards.append(choice)
        if len(cards) == MAX_ITEMS:
            break
    return tuple(cards)


def _joined(carrier: Choice, other: Choice) -> Choice:
    """The card of `carrier` that also offers the surface of `other` (a Task and its matter)."""

    task, matter = (carrier, other) if carrier.kind == "task" else (other, carrier)
    return replace(
        carrier,
        task_id=task.id,
        matter_id=matter.id,
        draft=matter.draft,
        checked_at=matter.checked_at,
        unsent_at_service=matter.unsent_at_service,
    )


def _rank_task(task: TaskCandidate, now: datetime, zone: tzinfo, today: date) -> _Ranked | None:
    """The rank of a Task, or None when nothing concrete points at it. Deferral is not checked."""

    if task.status in _EXCLUDED_STATUSES:
        return None
    reason: NextStepReason
    step: int
    when: datetime | None = None
    due_day = None if task.due_at is None else task.due_at.astimezone(zone).date()
    if task.waiting:
        if not (task.follow_up_due and task.follow_up_at is not None):
            return None  # it waits on someone else until its follow-up day
        reason, step, when = "follow_up_due", _OVERDUE, task.follow_up_at
    elif task.due_at is not None and task.due_at < now:
        reason, step, when = "overdue", _OVERDUE, task.due_at
    elif task.due_at is not None and due_day == today:
        reason, step, when = "due_today", _TODAY, task.due_at
    elif task.due_at is not None and due_day == today + timedelta(days=1):
        reason, step, when = "due_soon", _SOON, task.due_at
    elif task.tier in _PRIORITY_TIERS:
        reason, step = "priority", _RANKED
    else:
        return None
    choice = Choice(
        kind="task",
        id=task.id,
        title=task.title,
        reason=reason,
        due_at=when,
        due_on=None if when is None else when.astimezone(zone).date(),
        task_id=task.id,
        matter_id=None,
        draft=None,
        checked_at=None,
    )
    key = (step, _moment(when), _tier_rank(task.tier), task.id.int)
    return _Ranked(key, choice, minutes=task.estimated_minutes)


def _rank_matter(matter: MatterCandidate, today: date, zone: tzinfo) -> _Ranked | None:
    """The rank of a matter, or None when nothing concrete points at it.

    A matter that waits on someone else has its follow-up day as a reason, and a draft to review
    counts only for the owner's own matter, while it is current. A reply left at its service waits
    for the owner whoever the matter waits on. Neither counts while the owner has set the matter
    aside. Deferral is not checked here.
    """

    due_on = matter.follow_up_on
    due = due_on is not None and due_on <= today
    drafted = (
        matter.responsibility == "me"
        and matter.draft is not None
        and matter.draft.current
        and matter.tier != "not_now"
    )
    saved = None if matter.tier == "not_now" else matter.unsent_at_service
    reason: NextStepReason
    when: datetime | None = None
    if due and due_on is not None:
        reason, step = "follow_up_due", _OVERDUE if due_on < today else _TODAY
        when = datetime.combine(due_on, time.min, tzinfo=zone)
    elif drafted:
        reason, step = "draft_ready", _RANKED
    elif saved is not None:
        reason, step, when = "draft_ready", _AT_SERVICE, saved.saved_at
    else:
        return None
    choice = Choice(
        kind="matter",
        id=matter.id,
        title=matter.title,
        reason=reason,
        due_at=None,
        due_on=due_on if due else None,
        task_id=None,
        matter_id=matter.id,
        draft=matter.draft,
        checked_at=matter.last_checked_at,
        unsent_at_service=matter.unsent_at_service,
    )
    key = (step, _moment(when), _tier_rank(matter.tier), matter.id.int)
    return _Ranked(key, choice, link=matter.task_id)


def _moment(when: datetime | None) -> float:
    return float("inf") if when is None else when.astimezone(UTC).timestamp()


def _tier_rank(tier: str | None) -> int:
    return _TIER_RANK.get(tier or "", _NO_TIER)
