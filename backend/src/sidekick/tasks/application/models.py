"""Commands, read models and limits of the Task use cases."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, TypedDict
from uuid import UUID

from sidekick.shared.cadence import Cadence
from sidekick.shared.types import UNSET, UnsetType
from sidekick.tasks.domain import Priority, RecurrenceRule, Task, TaskStatus
from sidekick.tasks.domain.review import ReviewDecision
from sidekick.work.domain import Step
from sidekick.work.domain.planning import WorkTag


@dataclass(frozen=True, slots=True)
class UpdateTaskCommand:
    """Explicit mutable Task fields; omitted and null remain distinct."""

    project_id: UUID | UnsetType | None = UNSET
    title: str | UnsetType = UNSET
    description: str | UnsetType | None = UNSET
    status: TaskStatus | UnsetType = UNSET
    priority: Priority | UnsetType = UNSET
    due_at: datetime | UnsetType | None = UNSET
    domain_id: UUID | UnsetType | None = UNSET
    process_id: UUID | UnsetType | None = UNSET
    attention_requested: bool | UnsetType = UNSET
    not_before: datetime | UnsetType | None = UNSET
    estimated_minutes: int | UnsetType | None = UNSET
    flexible: bool | UnsetType | None = UNSET
    """The owner's mark: may move (True), fixed (False) or unknown (None)."""
    waiting_since: datetime | UnsetType | None = UNSET
    follow_up_at: datetime | UnsetType | None = UNSET
    waiting_on_contact_id: UUID | UnsetType | None = UNSET
    blocked_reminder_cadence: Cadence | UnsetType | None = UNSET
    blocked_reminder_snoozed_until: datetime | UnsetType | None = UNSET
    recurrence: RecurrenceRule | dict[str, Any] | UnsetType | None = UNSET
    last_completed_at: datetime | UnsetType | None = UNSET
    """Undo of a recurring completion: an earlier value (or null); never moves it forward."""
    last_reviewed_at: datetime | UnsetType = UNSET
    """Set only by a review decision that also changes the Task; never cleared."""
    ambition: bool | UnsetType = UNSET
    """True keeps the Task as an ambition (see `Task.ambition_change`); False makes it a task."""
    ai_possible: bool | UnsetType = UNSET
    """True marks the Task as possible with AI; False removes the mark and any approved plan."""
    tags: tuple[str, ...] | UnsetType = UNSET
    """The record's complete intended tag set; applied inside this same update."""

    def changes(self) -> dict[str, Any]:
        """Only Task fields. Tags are links and are applied separately."""

        return {
            key: value
            for key, value in {
                "project_id": self.project_id,
                "title": self.title,
                "description": self.description,
                "status": self.status,
                "priority": self.priority,
                "due_at": self.due_at,
                "domain_id": self.domain_id,
                "process_id": self.process_id,
                "attention_requested": self.attention_requested,
                "not_before": self.not_before,
                "estimated_minutes": self.estimated_minutes,
                "flexible": self.flexible,
                "waiting_since": self.waiting_since,
                "follow_up_at": self.follow_up_at,
                "waiting_on_contact_id": self.waiting_on_contact_id,
                "blocked_reminder_cadence": self.blocked_reminder_cadence,
                "blocked_reminder_snoozed_until": self.blocked_reminder_snoozed_until,
                "recurrence": self.recurrence,
                "last_completed_at": self.last_completed_at,
                "last_reviewed_at": self.last_reviewed_at,
                "ambition": self.ambition,
                "ai_possible": self.ai_possible,
            }.items()
            if value is not UNSET
        }

    def has_changes(self) -> bool:
        """Whether the command changes the Task; marking it reviewed alone is not a change."""

        changes = self.changes()
        changes.pop("last_reviewed_at", None)
        return bool(changes) or self.tags is not UNSET


@dataclass(frozen=True, slots=True)
class TaskUpdate:
    """An updated Task and the Steps its completion closed or its reopening opened again.

    Only the Steps the cascade itself moved are listed: a Step that was already done before the
    Task was completed is not in `steps_closed`, and one done by hand is not in `steps_reopened`.
    Both are empty when the update moved no Step, and on a replayed write, which is not re-run.
    """

    task: Task
    steps_closed: tuple[UUID, ...] = ()
    steps_reopened: tuple[UUID, ...] = ()


@dataclass(frozen=True, slots=True)
class TaskDetailRead:
    """One owned Task with what its detail view names, read in a single transaction."""

    task: Task
    tags: list[WorkTag]
    project_title: str | None
    """The Project's full title; the caller clips it the way a Work record does."""
    step_counts: dict[str, int]
    steps: list[Step]


@dataclass(frozen=True, slots=True)
class RescheduleTaskItem:
    """One Task moved to a calendar day (the owner's), at the version the caller read.

    The service sets the due time from the Task as stored (`due_on_day`); `day=None` clears it.
    """

    task_id: UUID
    expected_version: int
    day: date | None


@dataclass(frozen=True, slots=True)
class ReviewDecisionItem:
    """One review decision at the version the caller read.

    `due_day` is the owner's calendar day `move` goes to (None clears the due date); `follow_up_at`
    the optional follow-up of `waiting`, and `waiting_on_contact_id` the Contact it waits for.
    All three are ignored by the other decisions, which the transports refuse to send.
    """

    task_id: UUID
    expected_version: int
    decision: ReviewDecision
    due_day: date | None = None
    follow_up_at: datetime | None = None
    waiting_on_contact_id: UUID | None = None


class ReviewPrevious(TypedDict):
    """What a decision changed, as it was before: enough to undo it with the ordinary writes."""

    status: str
    due_at: str | None
    waiting_since: str | None
    follow_up_at: str | None
    attention_requested: bool
    last_completed_at: str | None
    archived_at: str | None


@dataclass(frozen=True, slots=True)
class ReviewedTask:
    """A Task as a review decision left it, with the values it had before."""

    task: Task
    decision: ReviewDecision
    previous: ReviewPrevious


@dataclass(frozen=True, slots=True)
class NewTaskItem:
    """One Task of a batch create, with its Steps as titles in the order they are created.

    A `project_id` or `domain_id` of its own replaces the batch's placement.
    """

    title: str
    due_at: datetime | None
    priority: Priority
    tags: tuple[str, ...]
    step_titles: tuple[str, ...]
    description: str | None = None
    project_id: UUID | None = None
    domain_id: UUID | None = None


class BatchStep(TypedDict):
    """One Step a batch created, as the reply lists it."""

    id: str
    title: str
    position: int
    version: int


@dataclass(frozen=True, slots=True)
class BatchCreatedTask:
    """A Task of a batch as committed, with its Steps as plain step result data."""

    task: Task
    steps: tuple[BatchStep, ...]


@dataclass(frozen=True, slots=True)
class TaskBatch:
    """The committed batch; `container_label` is the Project or Domain title, or None."""

    container_label: str | None
    tasks: tuple[BatchCreatedTask, ...]


@dataclass(frozen=True, slots=True)
class BoardPlacement:
    """Committed manual position of one Task inside a board status column."""

    task_id: UUID
    board_rank: int
    version: int


MAX_BOARD_COLUMN_REORDER = 100
MAX_RESCHEDULE_TASKS = 20
MAX_REVIEW_DECISIONS = 20
MAX_BATCH_CREATE_TASKS = 20
MAX_BATCH_STEPS_PER_TASK = 10
