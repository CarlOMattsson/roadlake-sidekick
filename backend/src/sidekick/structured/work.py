"""The structured content of the Work reads and writes, shared by MCP tools and the companion API.

Each function calls the same application use case for both interfaces and returns the closed
record payload; the MCP tools add their card text on top."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, cast
from uuid import UUID

from sidekick.priorities.domain import Tier
from sidekick.projects.application.serialization import project_public_data
from sidekick.projects.domain import Project
from sidekick.shared.errors import InvalidInputError
from sidekick.shared.text_excerpt import excerpt
from sidekick.shared.types import Actor
from sidekick.structured.work_records import (
    ActionRecord,
    DomainOutput,
    DomainRecord,
    HierarchyNodeRecord,
    HierarchyOutput,
    HierarchyTaskRecord,
    ListedStepPageOutput,
    ListedStepRecord,
    ProcessOutput,
    ProcessRecord,
    ProjectDetailOutput,
    ProjectDetailRecord,
    ProjectListRecord,
    ProjectRecord,
    StepOutput,
    StepRecord,
    StepStatusName,
    TaskChanges,
    TaskDetailOutput,
    TaskDetailRecord,
    TaskListRecord,
    TaskOutput,
    TaskPageOutput,
    TaskRecord,
    UpdatedTaskOutput,
    WorkItemPageOutput,
    WorkItemRecord,
    end_of_day_due_at,
)
from sidekick.tasks.application import RescheduleTaskItem, UpdateTaskCommand
from sidekick.tasks.application.models import TaskDetailRead, TaskUpdate
from sidekick.tasks.application.serialization import task_public_data
from sidekick.tasks.domain import Priority, Task, TaskStatus
from sidekick.work.application.models import HierarchyNode, WorkQuery, WorkRow
from sidekick.work.application.serialization import (
    clipped_project_title,
    domain_public_data,
    process_hierarchy_node,
    process_public_data,
)
from sidekick.work.domain import Action, ActionCounts, Step
from sidekick.work.domain.ai_spec import Performer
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
    from sidekick.composition import Container

RECORD_STEP_LIMIT = 50


def task_record(task: Task, tags: Sequence[str]) -> TaskRecord:
    """The structured record of a Task with its tag slugs."""

    return TaskRecord.model_validate({**task_public_data(task), "tags": list(tags)})


def task_list_record(task: Task, tags: Sequence[str], tier: Tier | None = None) -> TaskListRecord:
    """A Task in the compact list shape: no description, timestamps or reminder fields.
    `tier` is the one the owner's priority board gives it, for a caller who may read the board."""

    row = {
        name: value
        for name, value in task_public_data(task).items()
        if name in TaskListRecord.model_fields and name != "tags"
    }
    return TaskListRecord.model_validate(
        {**row, "tags": list(tags), "priority_tier": tier.value if tier else None}
    )


def project_record(project: Project, tags: Sequence[str]) -> ProjectRecord:
    """The structured record of a Project with its tag slugs."""

    return ProjectRecord.model_validate({**project_public_data(project), "tags": list(tags)})


def project_list_record(project: Project, tags: Sequence[str]) -> ProjectListRecord:
    """A Project in the list shape: a description excerpt in place of the whole description."""

    return ProjectListRecord.model_validate(
        _list_shape(project_public_data(project), project.description, tags)
    )


def _list_shape(
    data: Mapping[str, object], description: str | None, tags: Sequence[str]
) -> dict[str, object]:
    """A record's public data with `description` replaced by `description_excerpt` and
    `description_truncated`, so a page of rows stays small."""

    shortened, truncated = excerpt(description)
    row = {key: value for key, value in data.items() if key != "description"}
    return {
        **row,
        "tags": list(tags),
        "description_excerpt": shortened,
        "description_truncated": truncated,
    }


def applied_filters(
    values: Mapping[str, object], defaults: Mapping[str, object]
) -> dict[str, str | list[str]]:
    """The filter arguments a read narrowed by, in the form the tool takes them.

    Empty values and values equal to the tool's default are left out, so a plain read echoes {}.
    This goes only into structuredContent, which the card reads to repeat the same read; the
    model-facing card text never carries it.
    """
    applied: dict[str, str | list[str]] = {}
    for name, value in values.items():
        if value is None or value == "" or value == []:
            continue
        if name in defaults and value == defaults[name]:
            continue
        if isinstance(value, list):
            applied[name] = [str(item) for item in cast(list[object], value)]
        else:
            applied[name] = str(value)
    return applied


def waiting_contact_names(
    container: Container, actor: Actor, rows: Sequence[WorkRow]
) -> dict[UUID, str]:
    """Return the display name of each Contact a record waits on, by id.

    Empty without the contacts:read scope, so a session that cannot read Contacts still sees the
    waiting record, only without the name. An archived Contact keeps its name.
    """

    if "contacts:read" not in actor.scopes:
        return {}
    wanted = [row.waiting_on_contact_id for row in rows if row.waiting_on_contact_id is not None]
    if not wanted:
        return {}
    return dict(container.contacts.waiting_contact_names(actor, wanted))


def work_item_record(
    row: WorkRow, names: Mapping[UUID, str], tiers: Mapping[UUID, Tier] | None = None
) -> WorkItemRecord:
    """The structured record of a Work row: the one place a row becomes plain data.
    `tiers` are the board's tiers of the page's Tasks, by id; a row without one reads null."""

    data = row.to_data()
    tier = (tiers or {}).get(row.id) if row.kind == "task" else None
    data["priority_tier"] = tier.value if tier else None
    if row.waiting_on_contact_id is not None:
        data["waiting_on_contact_name"] = names.get(row.waiting_on_contact_id)
    return WorkItemRecord.model_validate(data)


@dataclass(frozen=True, slots=True)
class WorkAgendaArguments:
    """The arguments of `get_work_agenda`, with its defaults. Bounds are checked by each caller's
    own schema (the MCP tool signature, the companion query parameters), which a test keeps equal.
    """

    limit: int = 25
    q: str | None = None
    status: TaskStatus | None = None
    priority: Priority | None = None
    attention: WorkAttention = "all"
    archive: WorkArchive = "active"
    kind: WorkKind = "all"
    sort: WorkSort = "due_asc"
    group: WorkGroup = "none"
    tags: tuple[str, ...] | None = None
    tag_match: WorkTagMatch = "any"
    actionable: WorkActionable = "all"
    waiting: WorkWaiting = "all"
    estimate: WorkEstimate = "all"
    cursor: str | None = None
    max_minutes: int | None = None
    include_undated: bool = False


def work_agenda_structured(
    container: Container, actor: Actor, arguments: WorkAgendaArguments
) -> WorkItemPageOutput:
    """The structured content of `get_work_agenda`; the companion adapter answers the same."""

    a = arguments
    status = a.status.value if a.status else None
    priority = a.priority.value if a.priority else None
    tags = list(a.tags) if a.tags is not None else None
    page = container.work_lists.work_agenda_page(
        actor,
        WorkQuery(
            q=a.q,
            status=status,
            priority=priority,
            attention=a.attention,
            archive=a.archive,
            kind=a.kind,
            sort=a.sort,
            group=a.group,
            limit=a.limit,
            cursor=a.cursor,
            tags=tuple(tags or ()),
            tag_match=a.tag_match,
            actionable=a.actionable,
            waiting=a.waiting,
            estimate=a.estimate,
            max_minutes=a.max_minutes,
            include_undated=a.include_undated,
        ),
    )
    filters = applied_filters(
        {
            "q": a.q,
            "status": status,
            "priority": priority,
            "attention": a.attention,
            "archive": a.archive,
            "kind": a.kind,
            "sort": a.sort,
            "group": a.group,
            "tags": tags,
            "tag_match": a.tag_match,
            "actionable": a.actionable,
            "waiting": a.waiting,
            "estimate": a.estimate,
            "max_minutes": a.max_minutes,
            "include_undated": a.include_undated or None,
        },
        {
            "attention": "all",
            "archive": "active",
            "kind": "all",
            "sort": "due_asc",
            "group": "none",
            "tag_match": "any",
            "actionable": "all",
            "waiting": "all",
            "estimate": "all",
        },
    )
    names = waiting_contact_names(container, actor, page.items)
    tiers = container.priorities.tiers_for_tasks(
        actor, [row.id for row in page.items if row.kind == "task"]
    )
    return WorkItemPageOutput(
        items=[work_item_record(row, names, tiers) for row in page.items],
        next_cursor=page.next_cursor,
        filters=filters,
    )


def task_detail_structured(
    container: Container, actor: Actor, task_id: UUID
) -> tuple[TaskDetailOutput, TaskDetailRead]:
    """The structured content of `get_task`, and the detail read it came from (for the text)."""

    # One transaction for the Task, tags, Project title, Step counts and the first Steps.
    detail = container.tasks.get_detail(actor, task_id, step_limit=RECORD_STEP_LIMIT + 1)
    record = TaskDetailRecord.model_validate(
        {
            **task_public_data(detail.task),
            "tags": [tag.slug for tag in detail.tags],
            "project_title": clipped_project_title(detail.project_title),
            **detail.step_counts,
        }
    )
    return TaskDetailOutput(task=record), detail


def complete_task_structured(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    correlation_id: str | None = None,
    open_steps: int | None = None,
) -> TaskOutput:
    """Complete one Task through `TaskService.complete`; the structured content of
    `complete_task`. Version check, transaction, audit, recurrence and durable idempotency are
    the use case's own."""

    # The reply lists the record's tags (projects:read); refuse before anything is written.
    container.work_tags.require_record_tags_readable(actor, "task")
    task = container.tasks.complete(
        actor,
        task_id,
        version=version,
        idempotency_key=idempotency_key,
        correlation_id=correlation_id,
        open_steps=open_steps,
    )
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "task", task_id)]
    return TaskOutput(task=task_record(task, slugs))


def reschedule_task_structured(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    version: int,
    day: date,
    idempotency_key: str,
    correlation_id: str | None = None,
) -> TaskOutput:
    """Move one Task to `day` through `TaskBulkService.reschedule`, the use case of
    `reschedule_tasks`: a due time of day is kept, otherwise the end of the owner's day."""

    # The reply lists the record's tags (projects:read); refuse before anything is written.
    container.work_tags.require_record_tags_readable(actor, "task")
    (task,) = container.task_bulk.reschedule(
        actor,
        [RescheduleTaskItem(task_id=task_id, expected_version=version, day=day)],
        idempotency_key=idempotency_key,
        correlation_id=correlation_id,
    )
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "task", task_id)]
    return TaskOutput(task=task_record(task, slugs))


def update_task_structured(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    changes: TaskChanges,
    correlation_id: str | None = None,
    only_if_status: TaskStatus | None = None,
) -> TaskOutput:
    """Update one Task through `TaskService.update`; the structured content of the companion's
    task update.

    `only_if_status` is the use case's own atomic status guard (the companion's reopen).
    """

    return _updated_task(
        container,
        actor,
        task_id,
        version=version,
        idempotency_key=idempotency_key,
        changes=changes,
        correlation_id=correlation_id,
        only_if_status=only_if_status,
    )[0]


def update_task_with_steps_structured(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    changes: TaskChanges,
    correlation_id: str | None = None,
    open_steps: int | None = None,
) -> UpdatedTaskOutput:
    """The structured content of `update_task`: the Task and the Steps its status change moved."""

    output, update = _updated_task(
        container,
        actor,
        task_id,
        version=version,
        idempotency_key=idempotency_key,
        changes=changes,
        correlation_id=correlation_id,
        open_steps=open_steps,
    )
    return UpdatedTaskOutput(
        task=output.task,
        steps_closed=list(update.steps_closed),
        steps_reopened=list(update.steps_reopened),
    )


def _updated_task(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    changes: TaskChanges,
    correlation_id: str | None,
    only_if_status: TaskStatus | None = None,
    open_steps: int | None = None,
) -> tuple[TaskOutput, TaskUpdate]:
    # The reply lists the record's tags (projects:read); refuse before anything is written.
    container.work_tags.require_record_tags_readable(actor, "task")
    patch = changes.model_dump(exclude_unset=True)
    if "due_at" in patch:
        patch["due_at"] = end_of_day_due_at(patch["due_at"], container.settings.owner_zone)
    if "tags" in patch:
        patch["tags"] = tuple(patch["tags"] or ())
    if patch.get("priority") is not None:
        patch["priority"] = Priority(patch["priority"])
    update = container.tasks.update_with_steps(
        actor,
        task_id,
        version=version,
        idempotency_key=idempotency_key,
        command=UpdateTaskCommand(**patch),
        correlation_id=correlation_id,
        only_if_status=only_if_status,
        open_steps=open_steps,
    )
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "task", task_id)]
    return TaskOutput(task=task_record(update.task, slugs)), update


def _ai_statuses(container: Container, actor: Actor, task_id: UUID) -> dict[UUID, StepStatusName]:
    """Where each AI Step of the Task stands; an owner Step has no entry."""

    plan = container.ai_plans.get_plan(actor, task_id)
    return {item.step.id: item.status.value for item in plan.steps if item.status is not None}


def task_steps_structured(
    container: Container,
    actor: Actor,
    task_id: UUID,
    *,
    limit: int = 100,
    cursor: str | None = None,
) -> ListedStepPageOutput:
    """The structured content of `list_task_steps`: Steps with their active Action counts."""

    page, action_counts = container.steps.list_steps_with_action_counts(
        actor, task_id, limit=limit, cursor=cursor
    )
    no_actions = ActionCounts(0, 0)
    ai_statuses = (
        _ai_statuses(container, actor, task_id)
        if any(step.performer is Performer.AI for step in page.items)
        else {}
    )
    return ListedStepPageOutput(
        items=[
            ListedStepRecord(
                **step_record(step).model_dump(),
                action_count=action_counts.get(step.id, no_actions).active,
                action_done_count=action_counts.get(step.id, no_actions).completed,
                completed_at=step.completed_at,
                ai_status=ai_statuses.get(step.id),
            )
            for step in page.items
        ],
        next_cursor=page.next_cursor,
    )


def project_detail_structured(
    container: Container, actor: Actor, project_id: UUID
) -> tuple[ProjectDetailOutput, Project]:
    """The structured content of `get_project`, and the Project it came from (for the text)."""

    project = container.projects.get(actor, project_id)
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "project", project_id)]
    estimate_totals = container.contexts.estimate_totals(
        actor, scope="project_open_tasks", project_id=project_id
    )
    record = ProjectDetailRecord.model_validate(
        {
            **project_public_data(project),
            "tags": slugs,
            "estimate_totals": estimate_totals.to_data(),
            **container.contexts.project_task_counts(actor, project_id),
        }
    )
    return ProjectDetailOutput(project=record), project


def domain_structured(container: Container, actor: Actor, domain_id: UUID) -> DomainOutput:
    """The structured content of `get_domain`."""

    domain = container.contexts.get_domain(actor, domain_id)
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "domain", domain_id)]
    return DomainOutput(domain=DomainRecord.model_validate(domain_public_data(domain, slugs)))


def process_structured(container: Container, actor: Actor, process_id: UUID) -> ProcessOutput:
    """The structured content of `get_process`."""

    process = container.contexts.get_process(actor, process_id)
    slugs = [tag.slug for tag in container.work_tags.for_record(actor, "process", process_id)]
    return ProcessOutput(process=ProcessRecord.model_validate(process_public_data(process, slugs)))


_HIERARCHY_TASK_LIMIT = 200
_HIERARCHY_STEP_LIMIT = 20
_HIERARCHY_TASK_SCAN_LIMIT = 1000


def hierarchy_nodes_structured(
    nodes: Sequence[HierarchyNode], next_cursor: str | None
) -> HierarchyOutput:
    """The structured content of `get_work_hierarchy` without tasks (`tasks` is left unset)."""

    return HierarchyOutput(
        nodes=[HierarchyNodeRecord.model_validate(node.to_data()) for node in nodes],
        truncated=next_cursor is not None,
        next_cursor=next_cursor,
    )


def work_hierarchy_structured(
    container: Container,
    actor: Actor,
    *,
    limit: int,
    cursor: str | None,
    include_tasks: bool,
    process_id: UUID | None = None,
) -> HierarchyOutput:
    """The structured content of `get_work_hierarchy`, shared by the MCP tool and the companion.

    Without `include_tasks` the result's `tasks` is unset: dump it with `exclude_unset=True`.

    `process_id` narrows the Tasks to the ones filed under that Process (the Process must be the
    caller's own); it only means something together with `include_tasks`, so alone it is refused.
    With it the page is that one Process node and `limit` and `cursor` do not apply.
    """

    if process_id is not None and not include_tasks:
        raise InvalidInputError("process_id needs include_tasks")
    if process_id is not None:
        # An unknown or foreign Process is a not-found here, before any Task is read.
        process = container.contexts.get_process(actor, process_id)
        nodes, next_cursor = [process_hierarchy_node(process)], None
    else:
        nodes, next_cursor = container.contexts.hierarchy_page(actor, limit=limit, cursor=cursor)
    if not include_tasks:
        return hierarchy_nodes_structured(nodes, next_cursor)
    tasks, tasks_truncated = hierarchy_tasks(container, actor, nodes, process_id=process_id)
    return HierarchyOutput(
        nodes=[HierarchyNodeRecord.model_validate(node.to_data()) for node in nodes],
        truncated=next_cursor is not None or tasks_truncated,
        next_cursor=next_cursor,
        tasks=tasks,
    )


def hierarchy_tasks(
    container: Container,
    actor: Actor,
    nodes: Sequence[HierarchyNode],
    *,
    process_id: UUID | None = None,
) -> tuple[list[HierarchyTaskRecord], bool]:
    """Return the active Tasks under the page's Projects and Processes, and whether a cap cut them.

    Tasks come from the same use case as `list_tasks`, read 100 at a time, and Steps from the
    use case behind `list_task_steps`; both leave archived and trashed records out. A Task
    whose Project and Process are not on the node page is not shown. The scan stops after
    `_HIERARCHY_TASK_SCAN_LIMIT` Tasks, so the result is bounded even for many unparented Tasks.

    With `process_id` the Tasks are the Process's own, read through the `list_tasks` filter; the
    caller has already checked that the Process is the owner's and passes only its node.
    """

    parent_ids = {str(node.id) for node in nodes if node.kind in ("project", "process")}
    tasks: list[HierarchyTaskRecord] = []
    scanned = 0
    cut_tasks = False
    cut_steps = False
    cursor: str | None = None
    while True:
        page = container.tasks.list(actor, limit=100, cursor=cursor, process_id=process_id)
        for item in page.items:
            scanned += 1
            data = task_public_data(item)
            # A Task has at most one of project, process or domain (Task validation): never both.
            parent_id = data["project_id"] or data["process_id"]
            if parent_id is None or parent_id not in parent_ids:
                continue
            if len(tasks) == _HIERARCHY_TASK_LIMIT:
                cut_tasks = True
                break
            steps = container.steps.list_steps(
                actor, item.id, limit=_HIERARCHY_STEP_LIMIT + 1
            ).items
            if len(steps) > _HIERARCHY_STEP_LIMIT:
                cut_steps = True
            task = HierarchyTaskRecord.model_validate(
                {
                    "id": data["id"],
                    "parent_id": parent_id,
                    "title": data["title"],
                    "status": data["status"],
                    "version": data["version"],
                    "due_at": data["due_at"],
                    "steps": [
                        {"id": step.id, "title": step.title, "status": step.status.value}
                        for step in steps[:_HIERARCHY_STEP_LIMIT]
                    ],
                }
            )
            tasks.append(task)
        if cut_tasks or page.next_cursor is None:
            break
        if scanned >= _HIERARCHY_TASK_SCAN_LIMIT:
            cut_tasks = True
            break
        cursor = page.next_cursor
    return tasks, cut_tasks or cut_steps


def _task_page(
    container: Container,
    actor: Actor,
    *,
    limit: int,
    project_id: UUID | None,
    process_id: UUID | None,
    status: TaskStatus | None,
    cursor: str | None,
    unsorted: bool,
    ambitions: bool | None,
) -> tuple[list[TaskListRecord], str | None]:
    """One authorized page of compact Tasks with their tags, and the next cursor."""

    page = container.tasks.list(
        actor,
        limit=limit,
        project_id=project_id,
        process_id=process_id,
        status=status,
        cursor=cursor,
        unsorted=unsorted,
        ambitions=ambitions,
    )
    slugs = container.work_tags.slug_map(actor)
    tiers = container.priorities.tiers_for_tasks(actor, [item.id for item in page.items])
    rows = [
        task_list_record(item, slugs.get(("task", item.id), ()), tiers.get(item.id))
        for item in page.items
    ]
    return rows, page.next_cursor


def task_page_structured(
    container: Container,
    actor: Actor,
    *,
    limit: int = 25,
    project_id: UUID | None = None,
    process_id: UUID | None = None,
    status: TaskStatus | None = None,
    cursor: str | None = None,
    unsorted: bool = False,
    ambitions: bool | None = None,
) -> TaskPageOutput:
    """The structured content of `list_tasks`, shared with the companion's Project Tasks page:
    each row is the compact `TaskListRecord` (`get_task` has the rest).
    `ambitions` is the use case's own filter (None: both)."""

    rows, next_cursor = _task_page(
        container,
        actor,
        limit=limit,
        project_id=project_id,
        process_id=process_id,
        status=status,
        cursor=cursor,
        unsorted=unsorted,
        ambitions=ambitions,
    )
    return TaskPageOutput(tasks=rows, next_cursor=next_cursor)


def complete_step_structured(
    container: Container,
    actor: Actor,
    step_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    correlation_id: str | None = None,
) -> StepOutput:
    """Complete one Step through `StepsService.complete_step`; the structured content of
    `complete_task_step`."""

    step = container.steps.complete_step(
        actor,
        step_id,
        version=version,
        idempotency_key=idempotency_key,
        correlation_id=correlation_id,
    )
    return StepOutput(step=step_record(step))


def reopen_step_structured(
    container: Container,
    actor: Actor,
    step_id: UUID,
    *,
    version: int,
    idempotency_key: str,
    correlation_id: str | None = None,
) -> StepOutput:
    """Set a completed Step back: `update_task_step` with exactly `status = todo`, except that the
    Step gets the status it had before it was ticked off (to do when none was recorded). The use
    case guards that it only ever applies to a completed Step."""

    step = container.steps.update_step(
        actor,
        step_id,
        version=version,
        idempotency_key=idempotency_key,
        status=TaskStatus.TODO,
        only_if_status=TaskStatus.COMPLETED,
        restore_earlier_status=True,
        correlation_id=correlation_id,
    )
    return StepOutput(step=step_record(step))


def step_record(step: Step) -> StepRecord:
    return StepRecord.model_validate(
        {
            "id": step.id,
            "task_id": step.task_id,
            "title": step.title,
            "status": step.status.value,
            "position": step.position,
            "due_at": step.due_at,
            "version": step.version,
            "attention_requested": step.attention_requested,
            "archived_at": step.archived_at,
            "instruction": step.instruction,
            "performer": step.performer.value,
            "status_before_completion": (
                step.status_before_completion.value if step.status_before_completion else None
            ),
        }
    )


def action_record(action: Action) -> ActionRecord:
    return ActionRecord.model_validate(
        {
            "id": action.id,
            "step_id": action.step_id,
            "title": action.title,
            "status": action.status.value,
            "position": action.position,
            "due_at": action.due_at,
            "version": action.version,
            "attention_requested": action.attention_requested,
            "archived_at": action.archived_at,
            "note": action.note,
        }
    )
