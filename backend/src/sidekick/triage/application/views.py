"""What the triage use cases answer with: stored records and what was derived from them."""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sidekick.triage.application.groups import GroupOffer
from sidekick.triage.application.ports import TaskState
from sidekick.triage.domain.codes import Chapter, ItemState, RunState
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.risk import Risk
from sidekick.triage.domain.run import TriageDecision, TriageRun


@dataclass(frozen=True, slots=True)
class RunView:
    run: TriageRun
    state: RunState
    """The state at the moment of reading: an open run past its time reads as expired."""
    counts: dict[ItemState, int]


@dataclass(frozen=True, slots=True)
class ChapterTally:
    chapter: Chapter
    part: int
    counts: dict[ItemState, int]
    stale: int


@dataclass(frozen=True, slots=True)
class OverviewView:
    run: RunView | None
    chapters: tuple[ChapterTally, ...] = ()


@dataclass(frozen=True, slots=True)
class BatchRowView:
    item: TriageItem
    seen: str
    """The Task's basis now, to be sent back with the verdict."""
    state: TaskState
    project_title: str | None
    domain_name: str | None
    contacts: tuple[tuple[str, str], ...]
    """(id, name) of the linked Contacts; empty without `contacts:read`."""


@dataclass(frozen=True, slots=True)
class BatchView:
    run: TriageRun
    state: RunState
    pass_number: int
    rows: tuple[BatchRowView, ...]
    remaining: int


@dataclass(frozen=True, slots=True)
class SubmitResult:
    item_id: str
    refusal: str | None
    """None when the row was written."""


@dataclass(frozen=True, slots=True)
class SubmitView:
    run: RunView
    results: tuple[SubmitResult, ...]
    closing_unchecked: int
    finish_refused: str | None
    """Why the run was not made ready although the call asked for it."""
    finish_waiting: int
    """The rows in the way of that."""


@dataclass(frozen=True, slots=True)
class MergeView:
    task_id: str
    title: str | None
    available: bool


@dataclass(frozen=True, slots=True)
class RowView:
    item: TriageItem
    digest: str
    stale: bool
    blocked: str | None
    risk: Risk
    state: TaskState | None
    project_title: str | None
    domain_name: str | None
    contact_name: str | None
    waiting_contact_name: str | None
    merge_into: MergeView | None
    final_merge_into: MergeView | None
    decision: TriageDecision | None


@dataclass(frozen=True, slots=True)
class ChapterView:
    run: RunView
    chapter: Chapter
    part: int
    parts: int
    rows: tuple[RowView, ...]
    group: GroupOffer | None = None


@dataclass(frozen=True, slots=True)
class ItemView:
    run: RunView
    row: RowView


@dataclass(frozen=True, slots=True)
class DecisionView:
    run: RunView
    rows: tuple[RowView, ...]
    decision: TriageDecision
    skipped_item_ids: tuple[UUID, ...] = ()
