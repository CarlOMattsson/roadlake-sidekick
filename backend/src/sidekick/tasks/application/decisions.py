"""One review decision on one Task in the caller's transaction, and the exact undo of it.

`apply_decision` is what `review_tasks` runs per item. `TaskDecisionService` adds what an exact
undo needs: a snapshot taken before the decision, and the refusals of decisions that could not be
given back. Nothing here commits, and nothing here is idempotent on its own: the caller holds the
transaction and the idempotency key.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, tzinfo
from typing import TYPE_CHECKING, Any, TypedDict, cast
from uuid import UUID

from sidekick.shared.cadence import parse_cadence
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.types import Actor, TxSession
from sidekick.tasks.application.models import ReviewDecisionItem, UpdateTaskCommand
from sidekick.tasks.domain import (
    OpenStep,
    ReviewSnapshot,
    StepsCheckpoint,
    StepsMoved,
    Task,
    TaskStatus,
)
from sidekick.tasks.domain.planning import due_on_day
from sidekick.tasks.domain.review import CLOSING_DECISIONS, ReviewDecision, require_reversible

if TYPE_CHECKING:
    from sidekick.tasks.application.service import TaskService


def _decision_changes(
    item: ReviewDecisionItem, before: Task, now: datetime, zone: tzinfo
) -> dict[str, Any]:
    """The Task fields a decision sets, less those that already have that value.

    `keep` sets none; neither does a decision that would change nothing (waiting on a Task that
    is already waiting, flagging a flagged one), which is then recorded as kept.
    """

    wanted: dict[str, Any] = {}
    if item.decision is ReviewDecision.DONE:
        wanted["status"] = TaskStatus.COMPLETED
    elif item.decision is ReviewDecision.MOVE:
        wanted["due_at"] = (
            due_on_day(before.due_at, item.due_day, zone) if item.due_day is not None else None
        )
    elif item.decision is ReviewDecision.WAITING:
        wanted["waiting_since"] = before.waiting_since or now
        if item.follow_up_at is not None:
            wanted["follow_up_at"] = item.follow_up_at
        if item.waiting_on_contact_id is not None:
            wanted["waiting_on_contact_id"] = item.waiting_on_contact_id
    elif item.decision is ReviewDecision.FLAG:
        wanted["attention_requested"] = True
    elif item.decision is ReviewDecision.AMBITION:
        return {} if before.ambition_since is not None else {"ambition": True}
    return {field: value for field, value in wanted.items() if getattr(before, field) != value}


def require_keepable_ambitions(
    items: Sequence[ReviewDecisionItem], befores: Sequence[Task], now: datetime
) -> None:
    """Refuse the whole call, before anything is written, if an `ambition` decision cannot apply.

    A completed or repeating Task cannot be kept as an ambition. The error names the decision's
    position and Task id, never the title.
    """

    for index, (item, before) in enumerate(zip(items, befores, strict=True)):
        if item.decision is not ReviewDecision.AMBITION:
            continue
        try:
            before.ambition_change(True, now=now)
        except ValidationError as error:
            raise ValidationError(
                f"review item {index} (task {item.task_id}) cannot be kept as an ambition",
                reason="not_an_ambition",
            ) from error


def apply_decision(
    tasks: TaskService,
    session: TxSession,
    actor: Actor,
    item: ReviewDecisionItem,
    before: Task,
    now: datetime,
    correlation_id: str | None,
) -> tuple[Task, bool]:
    """Carry out one decision on `before`, the Task as read in this transaction.

    Returns the Task as it is now, and whether the decision changed nothing but its review time.
    A kept Task has no activity entry of its own: the caller passes the kept ones to
    `record_kept`.
    """

    if item.decision is ReviewDecision.ARCHIVE:
        archived = tasks.archive_in_session(
            session,
            actor,
            item.task_id,
            item.expected_version,
            correlation_id,
            reviewed=True,
        )
        return archived, False
    if changes := _decision_changes(item, before, now, tasks.owner_timezone):
        updated = tasks.update_in_session(
            session,
            actor,
            item.task_id,
            item.expected_version,
            UpdateTaskCommand(**changes, last_reviewed_at=now),
            correlation_id,
        )
        return updated, False
    kept = tasks.mark_reviewed_in_session(
        session, actor, item.task_id, item.expected_version, correlation_id
    )
    return kept, True


def record_kept(
    tasks: TaskService,
    session: TxSession,
    actor: Actor,
    kept: Sequence[Task],
    now: datetime,
    correlation_id: str | None,
) -> None:
    """One activity entry for all the Tasks a review kept unchanged; none when there are none."""

    if kept and tasks.activity_ledger is not None:
        tasks.activity_ledger.record_unchanged_review(
            session,
            tasks=kept,
            actor_id=actor.user_id,
            actor_type="user",
            occurred_at=now,
            correlation_id=correlation_id,
        )


def lock_for_decisions(
    tasks: TaskService, session: TxSession, owner_id: UUID, task_ids: Iterable[UUID]
) -> None:
    """Lock these Tasks in id order, then the Steps and Actions of each, before one transaction
    decides or undoes them: what it reads after this holds until the commit.

    Every write of several decisions takes its locks here, so they all take them in one order.
    """

    locked = tasks.store.lock_tasks(session, owner_id, task_ids)
    closer = tasks.step_closer
    if closer is None:
        return
    found = tasks.store.list_tasks_by_ids(session, owner_id, tuple(locked))
    for task in sorted(found, key=lambda task: task.id):
        closer.lock(session, task=task)


class _StoredStep(TypedDict):
    id: str
    status: str
    completed_at: str | None
    status_before_completion: str | None
    attention_requested: bool


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _time(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value is not None else None


@dataclass(frozen=True, slots=True)
class DecisionSnapshot:
    """What one decision changed, and what the Task looked like just after it.

    Holds ids, codes, times and flags, never text, so it can be stored next to the decision.
    """

    task_id: UUID
    previous: ReviewSnapshot
    applied_version: int
    steps_digest: str
    closed_steps: tuple[OpenStep, ...] = ()
    closed_action_ids: tuple[UUID, ...] = ()
    content_digest: str | None = None
    """Digest of `Task.decision_content` just after the decision; None in a snapshot stored
    before it was kept."""

    def to_data(self) -> dict[str, Any]:
        """A JSON form that `from_data` reads back. The keys are stored: do not rename them."""

        previous = asdict(self.previous)
        previous["status"] = self.previous.status.value
        contact = self.previous.waiting_on_contact_id
        previous["waiting_on_contact_id"] = str(contact) if contact else None
        cadence = self.previous.blocked_reminder_cadence
        previous["blocked_reminder_cadence"] = cadence.value if cadence else None
        for key, value in previous.items():
            if isinstance(value, datetime):
                previous[key] = value.isoformat()
        return {
            "task_id": str(self.task_id),
            "previous": previous,
            "applied_version": self.applied_version,
            "steps_digest": self.steps_digest,
            "content_digest": self.content_digest,
            "closed_steps": [
                _StoredStep(
                    id=str(step.id),
                    status=step.status.value,
                    completed_at=_iso(step.completed_at),
                    status_before_completion=(
                        step.status_before_completion.value
                        if step.status_before_completion
                        else None
                    ),
                    attention_requested=step.attention_requested,
                )
                for step in self.closed_steps
            ],
            "closed_action_ids": [str(action_id) for action_id in self.closed_action_ids],
        }

    @classmethod
    def from_data(cls, data: dict[str, Any]) -> DecisionSnapshot:
        previous: dict[str, Any] = data["previous"]
        contact = previous["waiting_on_contact_id"]
        return cls(
            task_id=UUID(data["task_id"]),
            previous=ReviewSnapshot(
                status=TaskStatus(previous["status"]),
                completed_at=_time(previous["completed_at"]),
                due_at=_time(previous["due_at"]),
                not_before=_time(previous["not_before"]),
                waiting_since=_time(previous["waiting_since"]),
                follow_up_at=_time(previous["follow_up_at"]),
                waiting_on_contact_id=UUID(contact) if contact else None,
                attention_requested=previous["attention_requested"],
                ambition_since=_time(previous["ambition_since"]),
                blocked_reminder_cadence=parse_cadence(previous["blocked_reminder_cadence"]),
                blocked_reminder_snoozed_until=_time(previous["blocked_reminder_snoozed_until"]),
                last_reviewed_at=_time(previous["last_reviewed_at"]),
                archived_at=_time(previous["archived_at"]),
            ),
            applied_version=data["applied_version"],
            steps_digest=data["steps_digest"],
            closed_steps=tuple(
                OpenStep(
                    id=UUID(step["id"]),
                    status=TaskStatus(step["status"]),
                    completed_at=_time(step["completed_at"]),
                    status_before_completion=(
                        TaskStatus(step["status_before_completion"])
                        if step["status_before_completion"]
                        else None
                    ),
                    attention_requested=step["attention_requested"],
                )
                for step in cast(list[_StoredStep], data["closed_steps"])
            ),
            closed_action_ids=tuple(UUID(value) for value in data["closed_action_ids"]),
            content_digest=data.get("content_digest"),
        )


@dataclass(frozen=True, slots=True)
class AppliedDecision:
    """A Task as a decision left it, and the snapshot that undoes the decision.

    `kept` says the decision changed only the review time; see `record_kept_in_session`.
    """

    task: Task
    snapshot: DecisionSnapshot
    kept: bool


def _changed_since_decision() -> ConflictError:
    return ConflictError("task changed after the review decision", reason="changed_since_decision")


class TaskDecisionService:
    """Review decisions that can be undone exactly, run inside a transaction the caller holds.

    A caller that writes several Tasks calls `lock_in_session` for all of them first, so two such
    writes never deadlock. `digest` must be keyed: it is stored, and it digests the Task's words.
    """

    def __init__(self, tasks: TaskService, *, digest: Callable[[str], str]) -> None:
        self.tasks = tasks
        self.store = tasks.store
        self.digest = digest

    def lock_in_session(self, session: TxSession, actor: Actor, task_ids: Iterable[UUID]) -> None:
        """`lock_for_decisions`, for a caller with the write scope."""

        actor.require("tasks:write")
        lock_for_decisions(self.tasks, session, actor.user_id, task_ids)

    def apply_in_session(
        self,
        session: TxSession,
        actor: Actor,
        item: ReviewDecisionItem,
        *,
        correlation_id: str | None = None,
    ) -> AppliedDecision:
        """Carry out one decision and return the snapshot that undoes it.

        Refused, before anything is written: a stale version, done on a repeating Task
        (`repeating_not_reversible`), and closing a Task while an AI run of it is queued or
        running (`ai_run_active`), since closing would cancel the run for good.
        """

        actor.require("tasks:write")
        self.store.lock_tasks(session, actor.user_id, (item.task_id,))
        before = self.store.get_task(session, actor.user_id, item.task_id)
        if before.version != item.expected_version:
            raise self.tasks.stale_error(before)
        now = self.tasks.clock.now()
        require_keepable_ambitions((item,), (before,), now)
        require_reversible(before, item.decision)
        closer = self.tasks.step_closer
        if closer is not None:
            closer.lock(session, task=before)
        if (
            item.decision in CLOSING_DECISIONS
            and closer is not None
            and closer.has_active_run(session, task=before)
        ):
            raise ConflictError("an AI run of the task is active", reason="ai_run_active")
        steps_before = (
            closer.checkpoint(session, task=before) if closer is not None else StepsCheckpoint()
        )
        task, kept = apply_decision(self.tasks, session, actor, item, before, now, correlation_id)
        closed = before.status is not TaskStatus.COMPLETED and task.status is TaskStatus.COMPLETED
        return AppliedDecision(
            task,
            DecisionSnapshot(
                task_id=task.id,
                previous=before.review_snapshot(),
                applied_version=task.version,
                steps_digest=(
                    closer.checkpoint(session, task=task).digest if closer is not None else ""
                ),
                closed_steps=steps_before.open_steps if closed else (),
                closed_action_ids=steps_before.open_action_ids if closed else (),
                content_digest=self.digest(task.decision_content()),
            ),
            kept,
        )

    def record_kept_in_session(
        self,
        session: TxSession,
        actor: Actor,
        applied: Sequence[AppliedDecision],
        *,
        correlation_id: str | None = None,
    ) -> None:
        """File the one activity entry for the kept Tasks among `applied`. Call it once."""

        actor.require("tasks:write")
        record_kept(
            self.tasks,
            session,
            actor,
            [entry.task for entry in applied if entry.kept],
            self.tasks.clock.now(),
            correlation_id,
        )

    def changed_since(self, session: TxSession, actor: Actor, snapshot: DecisionSnapshot) -> bool:
        """Whether `undo_in_session` would refuse this snapshot. Writes nothing, takes its locks."""

        actor.require("tasks:write")
        try:
            self._unchanged_task(session, actor, snapshot)
        except (ConflictError, NotFoundError):
            return True
        return False

    def undo_in_session(
        self,
        session: TxSession,
        actor: Actor,
        snapshot: DecisionSnapshot,
        *,
        correlation_id: str | None = None,
    ) -> Task:
        """Give a Task, and the Steps and Actions the decision closed, their earlier content.

        All or nothing: when a Step or an Action of the Task changed after the decision, or a field
        of `Task.decision_content`, this raises `changed_since_decision` and writes nothing. A
        later change to anything else, such as the flexible mark or the board rank, stays.
        Versions, `updated_at` and history move forward.
        """

        actor.require("tasks:write")
        current = self._unchanged_task(session, actor, snapshot)
        now = self.tasks.clock.now()
        restored = current.undo_review(snapshot.previous, now=now)
        self.store.save_task(session, restored, expected_version=current.version)
        self.tasks.record_status_transition(
            session, actor, current, restored, now, source="review_undone"
        )
        moved = StepsMoved()
        if self.tasks.step_closer is not None and (
            snapshot.closed_steps or snapshot.closed_action_ids
        ):
            moved = self.tasks.step_closer.restore(
                session,
                actor_id=actor.user_id,
                task=restored,
                open_steps=snapshot.closed_steps,
                open_action_ids=snapshot.closed_action_ids,
                now=now,
                correlation_id=correlation_id,
            )
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="task.review_undone",
            outcome="success",
            target_type="task",
            target_id=restored.id,
            correlation_id=correlation_id,
        )
        self._record_undo(session, actor, current, restored, moved, now, correlation_id)
        return restored

    def _unchanged_task(self, session: TxSession, actor: Actor, snapshot: DecisionSnapshot) -> Task:
        """The Task, locked with its Steps and Actions, when nothing of it changed since the
        snapshot's decision.

        A Task of the owner that is now in the trash, itself or its parent, counts as changed;
        one erased for good is not found.
        """

        locked = self.store.lock_tasks(session, actor.user_id, (snapshot.task_id,))
        try:
            task = self.store.get_task(
                session, actor.user_id, snapshot.task_id, include_archived=True
            )
        except NotFoundError as error:
            if snapshot.task_id not in locked:
                raise
            raise _changed_since_decision() from error
        if snapshot.content_digest is None:
            # Stored before the digest was kept: only the version can tell.
            task.require_unchanged_since(snapshot.applied_version)
        elif self.digest(task.decision_content()) != snapshot.content_digest:
            raise _changed_since_decision()
        closer = self.tasks.step_closer
        if closer is not None:
            closer.lock(session, task=task)
        contact_id = snapshot.previous.waiting_on_contact_id
        # Steps have versions of their own, and a Contact the decision let go of may be erased.
        if (
            closer is not None
            and closer.checkpoint(session, task=task).digest != snapshot.steps_digest
        ) or (
            contact_id is not None
            and contact_id != task.waiting_on_contact_id
            and not self.store.contact_exists(session, actor.user_id, contact_id)
        ):
            raise _changed_since_decision()
        return task

    def _record_undo(
        self,
        session: TxSession,
        actor: Actor,
        before: Task,
        after: Task,
        moved: StepsMoved,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        """The activity entry of an undo; none when only the review time went back."""

        previous = before.review_snapshot()
        restored = after.review_snapshot()
        changed = frozenset(
            name
            for name, value in asdict(restored).items()
            if name != "last_reviewed_at" and getattr(previous, name) != value
        )
        if not changed or self.tasks.activity_ledger is None:
            return
        self.tasks.activity_ledger.record_task(
            session,
            task=after,
            before=before,
            operation="restore_task" if changed == frozenset({"archived_at"}) else "update_task",
            actor_id=actor.user_id,
            actor_type="user",
            occurred_at=now,
            correlation_id=correlation_id,
            changed_fields=changed,
            evidence=(
                {"steps_reopened": moved.steps, "actions_reopened": moved.actions}
                if moved
                else None
            ),
        )
