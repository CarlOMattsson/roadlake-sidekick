"""Records and write inputs for the Work domain, shared by the MCP tools and the companion API.

Nothing here knows about FastMCP or FastAPI. The closed output models double as the MCP output
schemas, so a change to a field is a change to the MCP contract.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, tzinfo
from typing import TYPE_CHECKING, Annotated, Literal
from uuid import UUID

from pydantic import BeforeValidator, Field, model_validator

from sidekick.projects.domain import ProjectStatus
from sidekick.shared.cadence import Cadence
from sidekick.shared.errors import ValidationError
from sidekick.shared.text_guard import NoImageData
from sidekick.structured.base import Output, PartialChanges, WithIgnoredNulls
from sidekick.tasks.domain import Priority, RecurrenceRule, TaskStatus
from sidekick.tasks.domain.planning import MAX_ESTIMATED_MINUTES
from sidekick.work.domain import ActionStatus, DomainStatus, ProcessStatus
from sidekick.work.domain.planning import (
    MAX_ACTION_NOTE_LENGTH,
    MAX_DEFINITION_OF_DONE_LENGTH,
    MAX_STEP_INSTRUCTION_LENGTH,
    MAX_TAGS_PER_RECORD,
)
from sidekick.work.listing import (
    WorkActionable,
    WorkArchive,
    WorkAttention,
    WorkEstimate,
    WorkGroup,
    WorkKind,
    WorkSort,
    WorkTagMatch,
    WorkWaiting,
)

if TYPE_CHECKING:
    pass


class EstimateTotalsRecord(Output):
    """A complete estimate summary for a bounded Task set."""

    scope: Literal["agenda_day", "project_open_tasks", "actionable_now", "selection"]
    task_count: int
    estimated_minutes_total: int
    overdue_minutes: int
    unestimated_count: int
    calculated_at: datetime


class _ProjectFields(Output):
    """A Project's fields except the description, which a list shortens (`ProjectListRecord`)."""

    id: UUID
    domain_id: UUID
    title: str
    status: str
    start_date: date | None
    """The project's earliest start: the project-level counterpart of `not_before`."""
    target_date: date | None
    created_at: datetime
    updated_at: datetime
    version: int
    archived_at: datetime | None = None
    definition_of_done: str | None = None
    tags: list[str] = Field(default_factory=list)
    estimate_totals: EstimateTotalsRecord | None = None


class ProjectRecord(_ProjectFields):
    description: str | None


class ProjectListRecord(_ProjectFields):
    """A Project as list_projects reads it: only a description excerpt; get_project has it all."""

    description_excerpt: str | None
    description_truncated: bool


class RecurrenceRecord(Output):
    """The stored recurrence rule."""

    frequency: Literal["daily", "weekly", "monthly", "yearly"]
    interval: int = 1
    weekdays: list[int] = Field(default_factory=list[int])
    day_of_month: int | None = None
    last_weekday: bool = False
    until: date | None = None
    mode: Literal["from_completion", "fixed_calendar"] = "from_completion"
    """What the next due date counts from: the completion, or the fixed schedule."""


PriorityTierName = Literal["top", "important", "not_now"]
"""The tier the owner's priority board gives a Task; read-only, derived on every read."""


class RecurrenceInput(Output):
    # Validated by the domain's `RecurrenceRule`; no docstring, it would be sent in every schema.

    frequency: Literal["daily", "weekly", "monthly", "yearly"]
    interval: Annotated[int, Field(ge=1, le=12)] = 1
    weekdays: Annotated[list[int], Field(max_length=7)] = Field(default_factory=list[int])
    """Weekly only: Monday is 0, Sunday is 6."""
    day_of_month: Annotated[int | None, Field(ge=1, le=31)] = None
    """Monthly only."""
    last_weekday: bool = False
    """Monthly only: the last Monday to Friday of the month; not with day_of_month."""
    until: date | None = None
    """Last day an occurrence may fall on, in the owner's zone."""
    mode: Literal["from_completion", "fixed_calendar"] = "from_completion"
    """from_completion (default): the next date counts from when the Task is completed; right for
    a chore done a set time after the last time. fixed_calendar: the next date is the next
    occurrence of the schedule after the due date and after today, whenever the Task is
    completed; right for a fixed date such as a renewal, an inspection or a birthday. Send the
    existing rule's mode again when changing other fields, or it reverts to from_completion."""

    @model_validator(mode="after")
    def validate_rule(self) -> RecurrenceInput:
        try:
            RecurrenceRule.from_data(self.model_dump())
        except ValidationError as error:
            raise ValueError(str(error)) from error
        return self


class TaskRecord(Output):
    id: UUID
    project_id: UUID | None
    domain_id: UUID | None
    process_id: UUID | None
    derived_domain_id: UUID | None
    title: str
    status: str
    priority: str
    due_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    version: int
    attention_requested: bool = False
    archived_at: datetime | None = None
    not_before: datetime | None = None
    """Earliest sensible start. Read by derivation only; nothing writes on passing."""
    estimated_minutes: int | None = None
    flexible: bool | None = None  # may move on a lighter day; null is unknown
    waiting_since: datetime | None = None
    follow_up_at: datetime | None = None
    waiting_on_contact_id: UUID | None = None
    blocked_reminder_cadence: Cadence | None = None
    blocked_reminder_snoozed_until: datetime | None = None
    blocked_last_reminded_at: datetime | None = None
    recurrence: RecurrenceRecord | None = None
    last_completed_at: datetime | None = None
    last_reviewed_at: datetime | None = None
    """When a review decision last touched the Task; ordinary edits leave it alone."""
    ai_possible: bool = False
    """The owner marked the Task as possible with AI; Claude can then plan it (`set_ai_plan`)."""
    ambition: bool = False  # kept in view, never due or reminded of (`ambition_since` is set)
    tags: list[str] = Field(default_factory=list)
    description: str | None


class TaskListRecord(Output):
    """A Task as list_tasks reads it: enough to pick and act on one; get_task has the rest."""

    id: UUID
    title: str
    status: str
    priority: str
    due_at: datetime | None
    not_before: datetime | None
    project_id: UUID | None
    domain_id: UUID | None
    process_id: UUID | None
    version: int
    ai_possible: bool
    tags: list[str] = Field(default_factory=list)
    priority_tier: PriorityTierName | None = None


class ProjectDetailRecord(ProjectRecord):
    """A Project as get_project reads it: its fields plus the counts of its Tasks."""

    tasks_done: int = 0
    tasks_total: int = 0
    tasks_overdue: int = 0
    """Tasks not completed whose due instant has passed."""


class ProjectDetailOutput(Output):
    project: ProjectDetailRecord


class ProjectOutput(Output):
    project: ProjectRecord


class UpdatedProjectOutput(ProjectOutput, WithIgnoredNulls):
    """update_project's reply: the Project and the nulls that were not applied."""


class ProjectPageOutput(Output):
    projects: list[ProjectListRecord]
    next_cursor: str | None = None


class TaskDetailRecord(TaskRecord):
    """A Task as get_task reads it: its fields plus the Project's title and the Step counts."""

    project_title: str | None = None
    """The Project the Task belongs to, by title (at most 120 characters); null otherwise."""
    steps_done: int = 0
    steps_total: int = 0


class TaskDetailOutput(Output):
    task: TaskDetailRecord


class TaskOutput(Output):
    task: TaskRecord


class UpdatedTaskOutput(TaskOutput, WithIgnoredNulls):
    # The Steps a completion closed (not those already done) and a reopening opened again, for undo.
    steps_closed: list[UUID] = Field(default_factory=list[UUID])
    steps_reopened: list[UUID] = Field(default_factory=list[UUID])


class TaskPageOutput(Output):
    tasks: list[TaskListRecord]
    next_cursor: str | None = None


class WorkItemRecord(Output):
    """One projected Work record, field for field the REST `WorkItemView`."""

    kind: str
    id: UUID
    parent_id: UUID | None
    title: str
    status: str
    priority: str | None = None
    due_at: datetime | None = None
    attention_requested: bool = False
    version: int
    archived: bool = False
    agenda_group: Literal["overdue", "today", "upcoming", "scheduled_later"] | None = None
    domain_id: UUID | None = None
    process_id: UUID | None = None
    project_id: UUID | None = None
    project_title: str | None = None
    domain_accent: str | None = None
    task_id: UUID | None = None
    earliest_start: datetime | None = None
    actionable_now: bool = True
    estimated_minutes: int | None = None
    waiting: bool = False
    waiting_since: datetime | None = None
    follow_up_at: datetime | None = None
    waiting_on_contact_id: UUID | None = None
    waiting_on_contact_name: str | None = None
    """Display name of the Contact a waiting Task waits on; only set when contacts:read is held."""
    follow_up_due: bool = False
    blocked_reminder_due: bool = False
    blocked_reminder_cadence: Cadence | None = None
    blocked_reminder_snoozed_until: datetime | None = None
    recurrence: RecurrenceRecord | None = None
    last_completed_at: datetime | None = None
    review_due: bool = False
    review_cadence: Cadence | None = None
    cadence: Cadence | None = None
    ai_possible: bool = False
    """A Task the owner marked as possible with AI; false for every other kind."""
    ai_plan_approved: bool = False
    """A Task whose AI plan the owner approved; false for every other kind."""
    tags: list[str] = Field(default_factory=list)
    priority_tier: PriorityTierName | None = None
    open_steps: int = 0


class WorkItemPageOutput(Output):
    items: list[WorkItemRecord]
    next_cursor: str | None = None
    filters: dict[str, str | list[str]] = Field(default_factory=dict)


class WorkBoardOutput(Output):
    """Work records grouped by status, in manual board order within each column."""

    columns: dict[str, list[WorkItemRecord]]
    next_cursor: str | None = None
    filters: dict[str, str | list[str]] = Field(default_factory=dict)
    # Status names whose columns the owner has ordered by hand, in column order. No rank values.
    manually_ordered: list[str] = Field(default_factory=list)
    column_totals: dict[str, int] = Field(default_factory=dict)
    """Records per status column under the same filters, never just the page: a column shows
    this number even when only some of its records are on the page. Empty columns read 0. A Task
    status column leaves out Projects, which the board lists apart from Tasks. Steps are never
    counted: the board lists Tasks."""
    # Open Tasks past their due date under the same filters, never just the page.
    overdue_total: int = 0


DomainAccent = Literal["slate", "blue", "teal", "green", "amber", "orange", "rose", "violet"]


DOMAIN_ACCENT_DESCRIPTION = (
    "Colour accent shown next to the domain name: one of the eight names slate, blue, teal, "
    "green, amber, orange, rose or violet."
)


class DomainRecord(Output):
    id: UUID
    name: str
    description: str | None
    status: str
    created_at: datetime
    updated_at: datetime
    version: int
    review_cadence: str | None = None
    last_reviewed_at: datetime | None = None
    accent: DomainAccent | None = None
    tags: list[str] = Field(default_factory=list)


class ProcessRecord(Output):
    id: UUID
    domain_id: UUID
    name: str
    description: str | None
    status: str
    created_at: datetime
    updated_at: datetime
    version: int
    cadence: str | None = None
    tags: list[str] = Field(default_factory=list)


class DomainPageOutput(Output):
    domains: list[DomainRecord]
    next_cursor: str | None = None


class DomainOutput(Output):
    domain: DomainRecord


class UpdatedDomainOutput(DomainOutput, WithIgnoredNulls):
    """update_domain's reply: the Domain and the nulls that were not applied."""


class ProcessPageOutput(Output):
    processes: list[ProcessRecord]
    next_cursor: str | None = None


class ProcessOutput(Output):
    process: ProcessRecord


class UpdatedProcessOutput(ProcessOutput, WithIgnoredNulls):
    """update_process's reply: the Process and the nulls that were not applied."""


StepStatusName = Literal[
    "waiting",
    "ready",
    "running",
    "to_review",
    "needs_input",
    "failed",
    "stopped",
    "exhausted",
    "done",
]


class StepRecord(Output):
    id: UUID
    task_id: UUID
    title: str
    status: str
    position: int
    due_at: datetime | None
    version: int
    attention_requested: bool = False
    archived_at: datetime | None = None
    instruction: str | None = None
    performer: Literal["owner", "ai"] = "owner"
    """Who does the step. The instruction an AI step follows is in `get_ai_plan`."""
    status_before_completion: str | None = None
    # On a completed step: the status it had before it was ticked off, which an undo puts back
    # (write it as `status` with `update_task_step`). None when not completed or not recorded.


class ActionRecord(Output):
    id: UUID
    step_id: UUID
    title: str
    status: str
    position: int
    due_at: datetime | None
    version: int
    attention_requested: bool = False
    archived_at: datetime | None = None
    note: str | None = None


class ListedStepRecord(StepRecord):
    """A Step with its Action counts."""

    action_count: int = Field(ge=0)
    action_done_count: int = Field(ge=0, description="How many of the active Actions are done.")
    completed_at: datetime | None
    ai_status: StepStatusName | None = Field(
        default=None,
        description="Where an AI Step stands, such as running; absent for an owner Step.",
    )


class StepPageOutput(Output):
    items: list[StepRecord]
    next_cursor: str | None = None


class ListedStepPageOutput(Output):
    items: list[ListedStepRecord]
    next_cursor: str | None = None


class ActionPageOutput(Output):
    items: list[ActionRecord]
    next_cursor: str | None = None


class StepOutput(Output):
    step: StepRecord


class UpdatedStepOutput(StepOutput, WithIgnoredNulls):
    """update_task_step's reply: the Step and the nulls that were not applied."""


class ActionOutput(Output):
    action: ActionRecord


class UpdatedActionOutput(ActionOutput, WithIgnoredNulls):
    """update_step_action's reply: the Action and the nulls that were not applied."""


class TagUsage(Output):
    """How many listed records of each kind carry a tag.

    A kind the caller may not read is left out, not shown as 0.
    """

    domain: int | None = None
    process: int | None = None
    project: int | None = None
    task: int | None = None
    contact: int | None = None
    journal_entry: int | None = None


class TagRecord(Output):
    """One owner-scoped vocabulary entry, used by records of any kind."""

    id: UUID
    slug: str
    label: str
    created_at: datetime
    updated_at: datetime
    archived_at: datetime | None = None
    version: int
    usage: TagUsage


class TagPageOutput(Output):
    tags: list[TagRecord]
    next_cursor: str | None = None


class HierarchyNodeRecord(Output):
    """One node of the Work hierarchy, field for field the REST `HierarchyNode`."""

    kind: str
    id: UUID
    parent_id: UUID | None
    title: str
    status: str
    version: int
    accent: str | None = None


class HierarchyStepRecord(Output):
    """One active Step under a hierarchy Task: the compact fields only."""

    id: UUID
    title: str
    status: str


class HierarchyTaskRecord(Output):
    """One active Task under a hierarchy Project or Process, with its ordered Steps."""

    id: UUID
    parent_id: UUID
    """The Project, or else the Process, that the Task belongs to."""
    title: str
    status: str
    version: int
    due_at: datetime | None
    steps: list[HierarchyStepRecord] = Field(default_factory=list[HierarchyStepRecord])


class HierarchyOutput(Output):
    nodes: list[HierarchyNodeRecord]
    truncated: bool
    next_cursor: str | None = None
    """Pass as `cursor` to get the next page of nodes; null when every node has been returned."""
    tasks: list[HierarchyTaskRecord] = Field(default_factory=list[HierarchyTaskRecord])
    """Filled only when the tool was asked for `include_tasks`; otherwise left out of the JSON."""


class SavedViewFilters(Output):
    """The closed set of fields a saved Work view may name; nothing executable."""

    view: Literal["dashboard", "hierarchy", "list", "board", "agenda"]
    context: Literal["all", "domain", "process", "project", "task"]
    q: Annotated[str | None, Field(max_length=200)] = None
    status: TaskStatus | None = None
    priority: Priority | None = None
    priorities: Annotated[list[Priority] | None, Field(max_length=4)] = None
    attention: WorkAttention | None = None
    archive: WorkArchive | None = None
    kind: WorkKind | None = None
    sort: WorkSort | None = None
    group: WorkGroup | None = None
    tags: Annotated[list[Annotated[str, Field(max_length=80)]] | None, Field(max_length=5)] = None
    tag_match: WorkTagMatch | None = None
    actionable: WorkActionable | None = None
    waiting: WorkWaiting | None = None
    estimate: WorkEstimate | None = None


class SavedViewDefinitionRecord(Output):
    """A stored definition as read back; values are what the owner saved, so they stay loose."""

    view: str
    context: str
    name: str | None = None
    version: int | None = None
    q: str | None = None
    status: str | None = None
    priority: str | None = None
    priorities: list[str] | None = None
    attention: str | None = None
    archive: str | None = None
    kind: str | None = None
    sort: str | None = None
    group: str | None = None
    tags: list[str] | None = None
    tag_match: str | None = None
    actionable: str | None = None
    waiting: str | None = None
    estimate: str | None = None


class SavedViewRecord(Output):
    id: UUID
    name: str
    definition: SavedViewDefinitionRecord
    version: int
    archived_at: datetime | None = None


class SavedViewOutput(Output):
    saved_view: SavedViewRecord


class SavedViewListOutput(Output):
    saved_views: list[SavedViewRecord]


# The priorities an MCP write may set. A stored `urgent` Task still reads back with `urgent`.
WritePriority = Literal["low", "normal", "high"]


_BARE_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _bare_date_as_date(value: object) -> object:
    """A YYYY-MM-DD string becomes a date; anything else goes on to the datetime check."""

    if isinstance(value, str) and _BARE_DATE.fullmatch(value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            return value
    return value


# A due date is an ISO datetime (with or without offset) or a bare date. end_of_day_due_at
# turns a bare date into 23:59 in the owner's zone.
DueAtInput = Annotated[datetime | date | None, BeforeValidator(_bare_date_as_date)]


def end_of_day_due_at(value: datetime | date | None, zone: tzinfo) -> datetime | None:
    """A bare date means end of that day, 23:59 in the owner's zone. Datetimes stay as given."""

    if value is None or isinstance(value, datetime):
        return value
    return datetime.combine(value, time(23, 59), tzinfo=zone)


class TaskChanges(PartialChanges):
    """Fields to change: omitted or null stays; to empty a field, list it in clear."""

    fixed_fields = frozenset({"title", "status", "priority", "ambition", "ai_possible"})

    title: Annotated[str | None, Field(min_length=1, max_length=200), NoImageData] = None
    description: Annotated[str | None, Field(max_length=10_000), NoImageData] = None
    status: TaskStatus | None = None
    priority: WritePriority | None = None
    project_id: UUID | None = None
    domain_id: UUID | None = None
    process_id: UUID | None = None
    due_at: DueAtInput = None
    not_before: datetime | None = None
    estimated_minutes: Annotated[int | None, Field(ge=1, le=MAX_ESTIMATED_MINUTES)] = None
    flexible: bool | None = None
    """May move on a lighter day. Only as the user says; clear it for unknown."""
    waiting_since: datetime | None = None
    follow_up_at: datetime | None = None
    waiting_on_contact_id: UUID | None = None
    recurrence: RecurrenceInput | None = None
    """The Task's own repeat rule; clear it to remove the rule. Independent of any Process."""
    last_completed_at: datetime | None = None
    """Undo of a recurring completion: send the value the Task had before (clear it for none)."""
    ambition: bool | None = None
    """true keeps it as an ambition (clears due, start, waiting, flag and reminders); false: a
    task again."""
    ai_possible: bool | None = None
    """true marks the Task as possible with AI (a plan can then be made and approved); false
    removes the mark and withdraws an approved plan."""
    tags: Annotated[
        list[Annotated[str, NoImageData]] | None,
        Field(max_length=MAX_TAGS_PER_RECORD),
    ] = None


TaskClear = Literal[
    "description",
    "project_id",
    "domain_id",
    "process_id",
    "due_at",
    "not_before",
    "estimated_minutes",
    "flexible",
    "waiting_since",
    "follow_up_at",
    "waiting_on_contact_id",
    "recurrence",
    "last_completed_at",
]


class StepChanges(PartialChanges):
    fixed_fields = frozenset({"title", "status", "attention_requested"})
    requires_change = False

    title: Annotated[str | None, Field(min_length=1, max_length=200)] = None
    status: TaskStatus | None = None
    due_at: datetime | None = None
    attention_requested: bool | None = None
    instruction: Annotated[str | None, Field(max_length=MAX_STEP_INSTRUCTION_LENGTH)] = None


StepClear = Literal["due_at", "instruction"]


class ActionChanges(PartialChanges):
    fixed_fields = frozenset({"title", "status", "attention_requested"})
    requires_change = False

    title: Annotated[str | None, Field(min_length=1, max_length=200)] = None
    status: ActionStatus | None = None
    due_at: datetime | None = None
    attention_requested: bool | None = None
    note: Annotated[str | None, Field(max_length=MAX_ACTION_NOTE_LENGTH)] = None


ActionClear = Literal["due_at", "note"]


class ProjectChanges(PartialChanges):
    """Fields to change: omitted or null stays; to empty a field, list it in clear."""

    fixed_fields = frozenset({"title", "status", "domain_id"})

    domain_id: UUID | None = None
    title: Annotated[str | None, Field(min_length=1, max_length=200)] = None
    description: Annotated[str | None, Field(max_length=10_000)] = None
    status: ProjectStatus | None = None
    start_date: date | None = None
    target_date: date | None = None
    definition_of_done: Annotated[str | None, Field(max_length=MAX_DEFINITION_OF_DONE_LENGTH)] = (
        None
    )
    tags: Annotated[list[str] | None, Field(max_length=MAX_TAGS_PER_RECORD)] = None


ProjectClear = Literal["description", "start_date", "target_date", "definition_of_done"]


class DomainChanges(PartialChanges):
    """Fields to change: omitted or null stays; to empty a field, list it in clear."""

    fixed_fields = frozenset({"name", "status"})

    name: Annotated[str | None, Field(min_length=1, max_length=200)] = None
    description: Annotated[str | None, Field(max_length=10_000)] = None
    status: DomainStatus | None = None
    review_cadence: Cadence | None = None
    last_reviewed_at: datetime | None = None
    accent: Annotated[
        DomainAccent | None, Field(description=f"{DOMAIN_ACCENT_DESCRIPTION} Clear it to remove.")
    ] = None
    tags: Annotated[list[str] | None, Field(max_length=MAX_TAGS_PER_RECORD)] = None


DomainClear = Literal["description", "review_cadence", "last_reviewed_at", "accent"]


class ProcessChanges(PartialChanges):
    """Fields to change: omitted or null stays; to empty a field, list it in clear."""

    fixed_fields = frozenset({"name", "status", "domain_id"})

    name: Annotated[str | None, Field(min_length=1, max_length=200)] = None
    description: Annotated[str | None, Field(max_length=10_000)] = None
    status: ProcessStatus | None = None
    domain_id: UUID | None = None
    cadence: Cadence | None = None
    tags: Annotated[list[str] | None, Field(max_length=MAX_TAGS_PER_RECORD)] = None


ProcessClear = Literal["description", "cadence"]


class ReorderItem(Output):
    id: UUID
    version: int = Field(ge=1)
