"""Process recurrence use cases: durable Task instances, not reopened Tasks."""

from __future__ import annotations

import logging
from collections.abc import Collection, Sequence
from datetime import datetime, timedelta
from typing import Protocol, TypeVar
from uuid import UUID

from sidekick.activity.domain import ActivityCategory
from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.observability import log_failure
from sidekick.shared.replay import ids_result, items_replay_record, record_id
from sidekick.shared.types import (
    Actor,
    AuditingStore,
    Clock,
    IdempotentStore,
    TransactionalStore,
    TxSession,
    new_uuid7,
)
from sidekick.tasks.domain import Priority, TaskStatus
from sidekick.work.domain import (
    MAX_PROCESS_RUNS,
    Action,
    ActionStatus,
    DueRunPlan,
    Process,
    ProcessRun,
    ProcessRunActionTemplate,
    ProcessRunOutbox,
    ProcessRunReconciliation,
    ProcessRunTemplate,
    ProcessStatus,
    Step,
    plan_due_run,
    reconcile_process_schedule,
)
from sidekick.work.domain.run_ports import RunActivityRecorder, RunTaskCreator

T = TypeVar("T")

LOGGER = logging.getLogger("sidekick.work.process_runs")


class ProcessRunStore(TransactionalStore, IdempotentStore, AuditingStore, Protocol):
    def get_process(self, session: TxSession, owner_id: UUID, process_id: UUID) -> Process: ...

    def claim_due_process(
        self, session: TxSession, now: datetime, exclude: Collection[UUID] = ()
    ) -> Process | None: ...

    def get_process_run_template(
        self, session: TxSession, owner_id: UUID, process_id: UUID
    ) -> ProcessRunTemplate | None: ...

    def list_process_runs(
        self, session: TxSession, owner_id: UUID, process_id: UUID, limit: int
    ) -> list[ProcessRun]: ...

    def get_process_runs(
        self, session: TxSession, owner_id: UUID, run_ids: Sequence[UUID]
    ) -> list[ProcessRun]: ...

    def add_process_run(self, session: TxSession, run: ProcessRun) -> None: ...

    def save_process(
        self, session: TxSession, process: Process, expected_version: int | None = None
    ) -> None: ...

    def save_step(self, session: TxSession, step: Step) -> None: ...

    def save_action(self, session: TxSession, action: Action) -> None: ...

    def claim_process_run_outbox(
        self,
        session: TxSession,
        *,
        owner_id: UUID,
        process_id: UUID,
        scheduled_for: datetime,
        worker_id: str,
        now: datetime,
    ) -> ProcessRunOutbox | None: ...

    def complete_process_run_outbox(
        self,
        session: TxSession,
        *,
        outbox_id: UUID,
        worker_id: str,
        process_run_id: UUID,
        now: datetime,
    ) -> None: ...

    def recover_stalled_process_run_outbox(self, session: TxSession, *, now: datetime) -> int: ...

    def enqueue_process_run_outbox(
        self,
        session: TxSession,
        *,
        owner_id: UUID,
        process_id: UUID,
        scheduled_for: datetime,
        now: datetime,
    ) -> None: ...

    def skip_stale_process_run_outbox(
        self, session: TxSession, *, owner_id: UUID, process_id: UUID, before: datetime
    ) -> int: ...


class ProcessRunService:
    """Owns recurrence scheduling and its history-preserving materialization."""

    def __init__(
        self,
        store: ProcessRunStore,
        task_service: RunTaskCreator,
        clock: Clock,
        activity_ledger: RunActivityRecorder | None = None,
    ) -> None:
        self.store = store
        self.task_service = task_service
        self.clock = clock
        self.activity_ledger = activity_ledger

    def reconciliation(self, actor: Actor, process_id: UUID) -> ProcessRunReconciliation:
        actor.require("projects:read")

        def operation(session: TxSession) -> ProcessRunReconciliation:
            process = self.store.get_process(session, actor.user_id, process_id)
            latest = self.store.list_process_runs(session, actor.user_id, process_id, 1)
            return reconcile_process_schedule(
                process,
                latest[0].scheduled_for if latest else None,
                now=self.clock.now(),
            )

        return self.store.transaction(operation)

    def run_due(self, worker_id: str, *, max_runs: int = 3) -> list[ProcessRun]:
        """Create at most one Task per due Process: the latest due period.

        A Process that missed several periods (the worker was down, or never started) gets one
        Task for the most recent period; the earlier ones are recorded as skipped, with their
        count, and the schedule moves to the next future period. `max_runs` bounds how many
        Processes one call serves.

        Each Process runs in its own transaction. One that fails (a broken template, say) is
        rolled back and logged by id and error class, and the pass goes on to the others; it is
        tried again in the next pass.
        """

        if not worker_id.strip():
            raise ValidationError("worker id is required")
        if not 1 <= max_runs <= MAX_PROCESS_RUNS:
            raise ValidationError("process run recovery bound must be between 1 and 100")

        results: list[ProcessRun] = []
        passed_over: set[UUID] = set()
        for _ in range(MAX_PROCESS_RUNS):
            if len(results) >= max_runs:
                break
            claimed: list[UUID] = []
            try:
                run = self.store.transaction(
                    lambda session, claimed=claimed: self._run_one_due(
                        session, worker_id, frozenset(passed_over), claimed
                    )
                )
            except Exception as error:
                if not claimed:
                    # Nothing claimed: the store itself failed, so there is no Process to leave out.
                    raise
                passed_over.add(claimed[0])
                log_failure(
                    LOGGER,
                    "process run failed; the other due processes go on",
                    error,
                    process_id=str(claimed[0]),
                )
                continue
            if run is None:
                if claimed:
                    passed_over.add(claimed[0])
                    continue
                break
            results.append(run)
        return results

    def _run_one_due(
        self,
        session: TxSession,
        worker_id: str,
        passed_over: Collection[UUID],
        claimed: list[UUID],
    ) -> ProcessRun | None:
        """Claim and run the oldest due Process; `claimed` receives its id before any work."""

        process = self.store.claim_due_process(session, self.clock.now(), passed_over)
        if process is None:
            return None
        claimed.append(process.id)
        if process.cadence is None or process.next_expected_run_at is None:
            return None
        plan = plan_due_run(
            process.next_expected_run_at, process.cadence.interval, now=self.clock.now()
        )
        if plan.skipped:
            self.store.skip_stale_process_run_outbox(
                session,
                owner_id=process.owner_id,
                process_id=process.id,
                before=plan.scheduled_for,
            )
        outbox = self.store.claim_process_run_outbox(
            session,
            owner_id=process.owner_id,
            process_id=process.id,
            scheduled_for=plan.scheduled_for,
            worker_id=worker_id,
            now=self.clock.now(),
        )
        if outbox is None:
            # Another worker holds this period's intent; leave the Process to it.
            return None
        run = self._materialize(
            session,
            process,
            plan.scheduled_for,
            "worker",
            None,
            outbox_id=outbox.id,
            outbox_worker_id=worker_id,
            advance_schedule=True,
            skipped=plan if plan.skipped else None,
        )
        updated = self.store.get_process(session, process.owner_id, process.id)
        if updated.cadence is not None and updated.next_expected_run_at is not None:
            self.store.enqueue_process_run_outbox(
                session,
                owner_id=updated.owner_id,
                process_id=updated.id,
                scheduled_for=updated.next_expected_run_at,
                now=self.clock.now(),
            )
        return run

    def recover_stalled_outbox(self) -> int:
        """Return abandoned Process-run intents to the queued state."""

        return self.store.transaction(
            lambda session: self.store.recover_stalled_process_run_outbox(
                session, now=self.clock.now()
            )
        )

    def run_next(self, worker_id: str) -> ProcessRun | None:
        runs = self.run_due(worker_id, max_runs=1)
        return runs[0] if runs else None

    def reconcile(
        self,
        actor: Actor,
        process_id: UUID,
        *,
        max_runs: int,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> list[ProcessRun]:
        """Let an owner catch up a bounded overdue Process explicitly."""

        actor.require("projects:write")
        if not 1 <= max_runs <= MAX_PROCESS_RUNS:
            raise ValidationError("process reconciliation bound must be between 1 and 100")

        def operation(session: TxSession) -> list[ProcessRun]:
            process = self.store.get_process(session, actor.user_id, process_id)
            if process.status is not ProcessStatus.ACTIVE:
                raise ConflictError("only an active Process can be reconciled")
            results: list[ProcessRun] = []
            for _ in range(max_runs):
                marker = process.next_expected_run_at
                if process.cadence is None or marker is None or marker > self.clock.now():
                    break
                outbox = self.store.claim_process_run_outbox(
                    session,
                    owner_id=process.owner_id,
                    process_id=process.id,
                    scheduled_for=marker,
                    worker_id=f"owner:{actor.user_id}",
                    now=self.clock.now(),
                )
                if outbox is None:
                    break
                results.append(
                    self._materialize(
                        session,
                        process,
                        marker,
                        "user",
                        correlation_id,
                        actor_id=actor.user_id,
                        outbox_id=outbox.id,
                        outbox_worker_id=f"owner:{actor.user_id}",
                        advance_schedule=True,
                    )
                )
                self.store.enqueue_process_run_outbox(
                    session,
                    owner_id=process.owner_id,
                    process_id=process.id,
                    scheduled_for=marker + process.cadence.interval,
                    now=self.clock.now(),
                )
                process = self.store.get_process(session, actor.user_id, process_id)
            return results

        def replayed(session: TxSession) -> list[ProcessRun]:
            result = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="reconcile_process_runs",
                key=idempotency_key,
                payload={"process_id": str(process_id), "max_runs": max_runs},
                execute=lambda: ids_result((run.id for run in operation(session)), "runs"),
                replay=lambda result: items_replay_record(result, "runs"),
            )
            return self.store.get_process_runs(
                session, actor.user_id, [record_id(item) for item in result["runs"]]
            )

        return self.store.transaction(replayed)

    def _materialize(
        self,
        session: TxSession,
        process: Process,
        scheduled_for: datetime,
        actor_type: str,
        correlation_id: str | None,
        *,
        actor_id: UUID | None = None,
        outbox_id: UUID | None = None,
        outbox_worker_id: str | None = None,
        advance_schedule: bool = False,
        skipped: DueRunPlan | None = None,
    ) -> ProcessRun:
        template = self._template_for(session, process)
        worker_actor = Actor(process.owner_id, frozenset({"tasks:write", "projects:read"}))
        now = self.clock.now()
        task = self.task_service.create_in_session(
            session,
            worker_actor,
            {
                "title": template.title,
                "project_id": None,
                "domain_id": None,
                "process_id": str(process.id),
                "description": template.description,
                "priority": template.priority.value,
                "due_at": scheduled_for + timedelta(days=template.due_after_days),
                "not_before": scheduled_for,
                "estimated_minutes": template.estimated_minutes,
                "blocked_reminder_cadence": None,
                "blocked_reminder_snoozed_until": None,
                "recurrence": None,
                "tags": [],
            },
            correlation_id,
            actor_type=actor_type,
        )
        # The Task creator returns the Task and the store
        # has no ORM relationship between TaskRow and ProcessRunRow. Flush here so the
        # ProcessRun foreign key can never be inserted before its generated Task.
        session.flush()
        task_id = task.id
        self._materialize_steps(
            session, process, template, task_id, scheduled_for, now, correlation_id
        )
        run = ProcessRun(
            id=new_uuid7(),
            owner_id=process.owner_id,
            process_id=process.id,
            task_id=task_id,
            scheduled_for=scheduled_for,
            template_version=template.version,
            created_at=now,
        )
        self.store.add_process_run(session, run)
        if advance_schedule and process.cadence is not None:
            updated = process.update(
                now=now,
                next_expected_run_at=scheduled_for + process.cadence.interval,
            )
            self.store.save_process(session, updated, expected_version=process.version)
        self.store.append_audit(
            session,
            actor_id=process.owner_id,
            event="process.run_materialized",
            outcome="success",
            target_type="process_run",
            target_id=run.id,
            correlation_id=correlation_id,
        )
        self._record_run_activity(session, process, run, actor_type, actor_id, correlation_id, now)
        if skipped is not None:
            self._record_skipped_periods(session, process, run, skipped, correlation_id, now)
        if outbox_id is not None:
            if outbox_worker_id is None:
                raise ValidationError("process run outbox worker is required")
            self.store.complete_process_run_outbox(
                session,
                outbox_id=outbox_id,
                worker_id=outbox_worker_id,
                process_run_id=run.id,
                now=now,
            )
        return run

    def _template_for(self, session: TxSession, process: Process) -> ProcessRunTemplate:
        """The Process's stored run template, or one derived from the Process itself."""

        template = self.store.get_process_run_template(session, process.owner_id, process.id)
        if template is not None:
            return template
        return ProcessRunTemplate(
            id=new_uuid7(),
            owner_id=process.owner_id,
            process_id=process.id,
            title=process.name,
            description=process.description,
            priority=Priority.NORMAL,
            estimated_minutes=None,
            due_after_days=0,
            version=1,
            created_at=process.created_at,
            updated_at=process.updated_at,
        )

    def _materialize_steps(
        self,
        session: TxSession,
        process: Process,
        template: ProcessRunTemplate,
        task_id: UUID,
        scheduled_for: datetime,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        """Create the template's Steps, and each Step's Actions, under the generated Task."""

        for step_position, step_template in enumerate(template.steps):
            step = Step(
                id=new_uuid7(),
                owner_id=process.owner_id,
                task_id=task_id,
                title=step_template.title,
                status=TaskStatus.TODO,
                position=step_position,
                due_at=(
                    scheduled_for + timedelta(days=step_template.due_after_days)
                    if step_template.due_after_days is not None
                    else None
                ),
                attention_requested=False,
                created_at=now,
                updated_at=now,
                instruction=step_template.instruction,
            )
            self.store.save_step(session, step)
            session.flush()
            self.store.append_audit(
                session,
                actor_id=process.owner_id,
                event="process.run_step_materialized",
                outcome="success",
                target_type="step",
                target_id=step.id,
                correlation_id=correlation_id,
            )
            for action_position, action_template in enumerate(step_template.actions):
                self._materialize_action(
                    session,
                    process,
                    step,
                    action_template,
                    action_position,
                    scheduled_for,
                    now,
                    correlation_id,
                )

    def _materialize_action(
        self,
        session: TxSession,
        process: Process,
        step: Step,
        action_template: ProcessRunActionTemplate,
        position: int,
        scheduled_for: datetime,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        action = Action(
            id=new_uuid7(),
            owner_id=process.owner_id,
            step_id=step.id,
            title=action_template.title,
            status=ActionStatus.OPEN,
            position=position,
            due_at=(
                scheduled_for + timedelta(days=action_template.due_after_days)
                if action_template.due_after_days is not None
                else None
            ),
            attention_requested=False,
            created_at=now,
            updated_at=now,
            note=action_template.note,
        )
        self.store.save_action(session, action)
        session.flush()
        self.store.append_audit(
            session,
            actor_id=process.owner_id,
            event="process.run_action_materialized",
            outcome="success",
            target_type="action",
            target_id=action.id,
            correlation_id=correlation_id,
        )

    def _record_skipped_periods(
        self,
        session: TxSession,
        process: Process,
        run: ProcessRun,
        plan: DueRunPlan,
        correlation_id: str | None,
        now: datetime,
    ) -> None:
        """Keep the periods the worker passed over visible: an audit row and an activity entry."""

        self.store.append_audit(
            session,
            actor_id=process.owner_id,
            event="process.runs_skipped",
            outcome="success",
            target_type="process_run",
            target_id=run.id,
            correlation_id=correlation_id,
        )
        if self.activity_ledger is None:
            return
        self.activity_ledger.append(
            session,
            owner_id=process.owner_id,
            aggregate_type="process_run",
            aggregate_id=run.id,
            # Version 1 is the run's own materialization event.
            aggregate_version=2,
            event_type="process.runs_skipped",
            actor_type="worker",
            actor_id=None,
            operation="skip_process_runs",
            category=ActivityCategory.TASK_MAINTENANCE,
            summary=f"Missed periods skipped ({plan.skipped_count}): {process.name}",
            after_values={
                "process_id": process.id,
                "task_id": run.task_id,
                "skipped_count": plan.skipped_count,
                "first_skipped": plan.first_skipped,
                "last_skipped": plan.last_skipped,
                "scheduled_for": run.scheduled_for,
            },
            evidence={"run_id": run.id},
            correlation_id=correlation_id,
            occurred_at=now,
        )

    def _record_run_activity(
        self,
        session: TxSession,
        process: Process,
        run: ProcessRun,
        actor_type: str,
        actor_id: UUID | None,
        correlation_id: str | None,
        now: datetime,
    ) -> None:
        if self.activity_ledger is None:
            return
        self.activity_ledger.append(
            session,
            owner_id=process.owner_id,
            aggregate_type="process_run",
            aggregate_id=run.id,
            aggregate_version=1,
            event_type="process.run_materialized",
            actor_type=actor_type,
            actor_id=actor_id,
            operation="run_process",
            category=ActivityCategory.TASK_MAINTENANCE,
            summary=f"Process run created: {process.name}",
            after_values={
                "process_id": process.id,
                "task_id": run.task_id,
                "scheduled_for": run.scheduled_for,
                "template_version": run.template_version,
            },
            evidence={"run_id": run.id},
            correlation_id=correlation_id,
            occurred_at=now,
        )
