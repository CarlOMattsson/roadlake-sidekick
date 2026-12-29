"""The `next_step` part of Start: at most three recommended moves from Tasks and Communications.

Read only and deterministic: the rules are in `start.domain.next_step`; this layer reads the
candidates from the sources the actor may read, asks the domain, and answers with closed records. A
source whose scope the actor lacks (or whose room is off) is not read and is not mentioned: no
count, no reason, nothing. A source that fails is named in `skipped_sources`, and the cards from the
other stand. The record holds a matter's own title and ids, never a note, a sender, a text of the
source or a draft.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, tzinfo
from typing import Literal, Protocol
from uuid import UUID

from sidekick.shared.types import Actor
from sidekick.start.application.compose import ClosedRecord
from sidekick.start.domain.next_step import (
    Choice,
    DraftCandidate,
    MatterCandidate,
    NextStepReason,
    ServiceDraftCandidate,
    TaskCandidate,
    choose,
)
from sidekick.start.domain.pace import USUAL, DayPace

TASKS_READ = "tasks:read"
COMMUNICATIONS_READ = "communications:read"
PRIORITIES_READ = "priorities:read"

NextStepSource = Literal["tasks", "communications"]
NextStepStatus = Literal["ready", "partial", "all_deferred", "nothing"]


# A class docstring would travel in the tool's outputSchema (a budgeted size), so these records are
# described by comments.
# The draft that waits for review: which one, at what revision, and whether it is current.
class StartNextStepDraft(ClosedRecord):
    id: UUID
    revision: int
    status: Literal["current", "stale"]


class StartNextStepWork(ClosedRecord):
    task_id: UUID
    step_id: UUID | None = None
    """The first step still to do, when the Task has one; the card's headline names it."""


class StartNextStepCommunications(ClosedRecord):
    matter_id: UUID
    draft_id: UUID | None = None
    """Only a draft that is current: a stale one is not offered for review."""


# A reply saved as a draft at its service and not sent: the service's closed name and when. No
# text, recipient or file name.
class StartNextStepServiceDraft(ClosedRecord):
    service: Literal["manual", "slack", "gmail", "outlook", "teams", "other"]
    saved_at: datetime | None = None


# The surfaces inside Sidekick the card may be opened in, with the ids each needs.
class StartNextStepOpenIn(ClosedRecord):
    work: StartNextStepWork | None = None
    communications: StartNextStepCommunications | None = None


class StartNextStepItem(ClosedRecord):
    ref: str
    """Stable and opaque: the kind and the id of what carries the card."""
    kind: Literal["task", "matter"]
    headline: str
    """The concrete action: the Task's first step to do, else its title; a matter's own title."""
    reason: NextStepReason
    due_at: datetime | None = None
    due_on: date | None = None
    checked_at: datetime | None = None
    """When the matter's source was last reviewed; None when it has none or was never reviewed."""
    draft: StartNextStepDraft | None = None
    unsent_at_service: StartNextStepServiceDraft | None = None
    """The matter's reply waits as a draft at the service; the owner sends or discards it there."""
    open_in: StartNextStepOpenIn


class StartNextStep(ClosedRecord):
    status: NextStepStatus
    """`ready`: cards. `partial`: a source could not be read. `all_deferred`: nothing now, only
    later. `nothing`: everything was read and nothing needs the owner."""
    items: list[StartNextStepItem]
    skipped_sources: list[NextStepSource]
    """Sources the actor may read that failed; sources the actor may not read are never named."""


@dataclass(frozen=True, slots=True)
class TaskRead:
    candidates: Sequence[TaskCandidate]
    capped: bool
    """True when the bounded read stopped before the end of the Tasks."""


@dataclass(frozen=True, slots=True)
class MatterRead:
    candidates: Sequence[MatterCandidate]
    capped: bool
    """True when the bounded read stopped before the end of the matters that may be next."""


@dataclass(frozen=True, slots=True)
class StepFacts:
    id: UUID
    title: str


class NextStepTaskSource(Protocol):
    def task_candidates(self, actor: Actor, *, undated: bool) -> TaskRead:
        """Open Tasks the agenda lists, nearest date first; with `undated`, also those without one,
        the board's tier ordering them. Archived, trashed and ambition Tasks are not among them."""
        ...

    def first_open_step(self, actor: Actor, task_id: UUID) -> StepFacts | None:
        """The first step of the Task that is still to do and not blocked, or None."""
        ...


class NextStepMatterSource(Protocol):
    def matter_candidates(self, actor: Actor, *, now: datetime, today: date) -> MatterRead: ...


class TierSource(Protocol):
    def task_tiers(self, actor: Actor, task_ids: Collection[UUID]) -> Mapping[UUID, str]: ...


@dataclass(frozen=True, slots=True)
class NextStepSources:
    tasks: NextStepTaskSource
    matters: NextStepMatterSource
    tiers: TierSource


def compose_next_step(
    actor: Actor,
    now: datetime,
    zone: tzinfo,
    sources: NextStepSources,
    on_failure: Callable[[Exception], None],
    pace: DayPace = USUAL,
) -> StartNextStep | None:
    """The part, or None when the actor may read neither source (nothing is then said at all)."""

    reads_tasks = TASKS_READ in actor.scopes
    reads_matters = COMMUNICATIONS_READ in actor.scopes
    if not (reads_tasks or reads_matters):
        return None
    skipped: list[NextStepSource] = []
    tasks: list[TaskCandidate] = []
    matters: list[MatterCandidate] = []
    capped = matters_capped = False
    if reads_tasks:
        try:
            read = sources.tasks.task_candidates(actor, undated=PRIORITIES_READ in actor.scopes)
            tasks, capped = _with_tiers(actor, read, sources.tiers, on_failure), read.capped
        except Exception as error:  # a failing source must not fail the other
            on_failure(error)
            skipped.append("tasks")
    if reads_matters:
        try:
            read_matters = sources.matters.matter_candidates(
                actor, now=now, today=now.astimezone(zone).date()
            )
            matters, matters_capped = list(read_matters.candidates), read_matters.capped
        except Exception as error:
            on_failure(error)
            skipped.append("communications")
    selection = choose(tasks, matters, now=now, zone=zone, pace=pace)
    items = [_item(actor, choice, sources.tasks, on_failure) for choice in selection.choices]
    if capped and not items and "tasks" not in skipped:
        skipped.append("tasks")  # the bounded read could not see every Task, so "nothing" is untrue
    if matters_capped and not items and "communications" not in skipped:
        skipped.append("communications")  # likewise for the matters
    return StartNextStep(
        status=_status(bool(items), skipped, selection.deferred_seen),
        items=items,
        skipped_sources=skipped,
    )


def _status(has_items: bool, skipped: list[NextStepSource], deferred_seen: bool) -> NextStepStatus:
    if skipped:
        return "partial"
    if has_items:
        return "ready"
    return "all_deferred" if deferred_seen else "nothing"


def _with_tiers(
    actor: Actor, read: TaskRead, tiers: TierSource, on_failure: Callable[[Exception], None]
) -> list[TaskCandidate]:
    """The Tasks with the board's tier, read once; without `priorities:read` or when that read
    fails, without tiers (the deadlines still count)."""

    candidates = list(read.candidates)
    if PRIORITIES_READ not in actor.scopes or not candidates:
        return candidates
    try:
        found = tiers.task_tiers(actor, [task.id for task in candidates])
    except Exception as error:
        on_failure(error)
        return candidates
    return [replace(task, tier=found.get(task.id)) for task in candidates]


def _item(
    actor: Actor, choice: Choice, tasks: NextStepTaskSource, on_failure: Callable[[Exception], None]
) -> StartNextStepItem:
    step = None
    if choice.task_id is not None:
        try:
            step = tasks.first_open_step(actor, choice.task_id)
        except Exception as error:  # the card then names the Task itself
            on_failure(error)
    headline = choice.title
    if step is not None and choice.kind == "task":
        headline = step.title
    draft = choice.draft
    current = draft is not None and draft.current
    return StartNextStepItem(
        ref=f"{choice.kind}:{choice.id}",
        kind=choice.kind,
        headline=headline,
        reason=choice.reason,
        due_at=choice.due_at,
        due_on=choice.due_on,
        checked_at=choice.checked_at,
        draft=None if draft is None else _draft(draft),
        unsent_at_service=_service_draft(choice.unsent_at_service),
        open_in=StartNextStepOpenIn(
            work=None
            if choice.task_id is None
            else StartNextStepWork(
                task_id=choice.task_id, step_id=None if step is None else step.id
            ),
            communications=None
            if choice.matter_id is None
            else StartNextStepCommunications(
                matter_id=choice.matter_id,
                draft_id=draft.id if draft is not None and current else None,
            ),
        ),
    )


def _service_draft(saved: ServiceDraftCandidate | None) -> StartNextStepServiceDraft | None:
    if saved is None:
        return None
    return StartNextStepServiceDraft.model_validate(
        {"service": saved.service, "saved_at": saved.saved_at}
    )


def _draft(draft: DraftCandidate) -> StartNextStepDraft:
    return StartNextStepDraft(
        id=draft.id, revision=draft.revision, status="current" if draft.current else "stale"
    )
