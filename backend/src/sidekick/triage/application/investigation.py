"""Starting a run, handing out rows and taking the assistant's verdicts.

Nothing here changes a Task. A run is its own queue: a row is open until a verdict is written, so
an investigation that stops is continued from any later conversation.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from typing import Any, cast
from uuid import UUID

from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.types import Actor, Clock, TxSession, new_uuid7
from sidekick.tasks.domain import Task
from sidekick.tasks.domain.review import REVIEW_INTERVAL
from sidekick.triage.application.common import (
    PROPOSE_SCOPE,
    READ_SCOPE,
    RunContext,
    place_chapters,
    read_around,
    read_context,
)
from sidekick.triage.application.ports import TriageStorePort, TriageTasks
from sidekick.triage.application.views import (
    BatchRowView,
    BatchView,
    SubmitResult,
    SubmitView,
)
from sidekick.triage.domain.basis import TriageKeys, seen_mark, task_basis
from sidekick.triage.domain.codes import RunState, Scope, Verdict
from sidekick.triage.domain.errors import Refusal, RunAlreadyOpenError, TriageRefusedError
from sidekick.triage.domain.item import Assessment, TriageItem
from sidekick.triage.domain.risk import RULES_VERSION
from sidekick.triage.domain.run import MAX_GROUP_SIZE, TriageRun
from sidekick.triage.domain.submission import (
    FinishRefusal,
    RejectedProposal,
    VerdictInput,
    build_assessment,
    finish_refusal,
    previously_rejected,
)

from .runs import run_view

MAX_VERDICTS = MAX_GROUP_SIZE
MAX_PASS = 3

# The number a refusal has in an idempotency record, which may hold no words. Stored: a code keeps
# its number for good.
_REFUSAL_NUMBERS: dict[str, int] = {
    "unknown_item": 1,
    "wrong_pass": 2,
    "unknown_contact": 3,
    "task_changed": 4,
    Refusal.UNKNOWN_VERDICT: 10,
    Refusal.UNKNOWN_REASON: 11,
    Refusal.REASON_REQUIRED: 12,
    Refusal.REASON_NOT_ALLOWED: 13,
    Refusal.UNKNOWN_DOUBT: 14,
    Refusal.TEXT_MISSING: 15,
    Refusal.TEXT_TOO_LONG: 16,
    Refusal.TOO_MANY_SOURCES: 17,
    Refusal.BAD_SOURCE: 18,
    Refusal.MERGE_TARGET_REQUIRED: 19,
    Refusal.MERGE_TARGET_NOT_ALLOWED: 20,
    Refusal.MERGE_INTO_SELF: 21,
    Refusal.MERGE_TARGET_UNAVAILABLE: 22,
    Refusal.MERGE_TARGET_MERGING: 23,
    Refusal.MERGE_SOURCE_IS_TARGET: 24,
    Refusal.WAITING_FIELDS_NOT_ALLOWED: 25,
    Refusal.PREVIOUSLY_REJECTED: 26,
    Refusal.TOO_MANY_PASSES: 27,
    Refusal.WRONG_ITEM_STATE: 28,
}
_REFUSAL_CODES = {number: str(code) for code, number in _REFUSAL_NUMBERS.items()}
# The same for why a finish was refused; 0 is no refusal.
_FINISH_NUMBERS: dict[FinishRefusal, int] = {
    FinishRefusal.NOT_INVESTIGATED: 1,
    FinishRefusal.ROWS_REFUSED: 2,
}
_FINISH_CODES = {number: str(code) for code, number in _FINISH_NUMBERS.items()}
# A row refused for one of these was never a row of this pass.
_NOT_OF_THIS_PASS = ("unknown_item", "wrong_pass")


@dataclass(frozen=True, slots=True)
class SubmittedRow:
    item_id: UUID
    seen: str
    """The `seen` of the batch row the verdict was formed on."""
    verdict: VerdictInput


class TriageInvestigationService:
    def __init__(
        self, store: TriageStorePort, tasks: TriageTasks, clock: Clock, keys: TriageKeys
    ) -> None:
        self.store = store
        self.tasks = tasks
        self.clock = clock
        self.keys = keys

    def start(
        self,
        actor: Actor,
        *,
        scope: Scope,
        idempotency_key: str,
        project_id: UUID | None = None,
        domain_id: UUID | None = None,
        correlation_id: str | None = None,
    ) -> tuple[UUID | None, bool, bool]:
        """The open run, or a new one over the Tasks in scope; no run when no Task matches.

        Returns its id, whether this call made it, and whether there are more open Tasks than
        one run holds.
        """

        actor.require(READ_SCOPE)
        actor.require(PROPOSE_SCOPE)
        payload = {"scope": scope.value, "project_id": project_id, "domain_id": domain_id}

        def operation(session: TxSession) -> tuple[UUID | None, bool, bool]:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="start_triage_run",
                key=idempotency_key,
                payload=payload,
                execute=lambda: self._start(
                    session, actor, scope, project_id, domain_id, correlation_id
                ),
                replay=dict,
            )
            run_id = record["run_id"]
            return (
                None if run_id is None else UUID(run_id),
                bool(record["created"]),
                bool(record["more"]),
            )

        return self.store.transaction(operation)

    def _start(
        self,
        session: TxSession,
        actor: Actor,
        scope: Scope,
        project_id: UUID | None,
        domain_id: UUID | None,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        now = self.clock.now()
        self.tasks.require_place(session, actor, project_id=project_id, domain_id=domain_id)
        open_run = self.store.find_open_run(session, actor.user_id, lock=True)
        if open_run is not None:
            if open_run.effective_state(now) is not RunState.EXPIRED:
                return self._continued(open_run)
            self.store.save_run(
                session, open_run.expire(now=now), expected_version=open_run.version
            )
        tasks, more = self._tasks_in_scope(session, actor, scope, project_id, domain_id, now)
        if not tasks:
            return {"run_id": None, "created": False, "more": more}
        latest = self.store.latest_run(session, actor.user_id)
        run = TriageRun.start(
            owner_id=actor.user_id,
            scope=scope,
            task_total=len(tasks),
            rules_version=RULES_VERSION,
            now=now,
            project_id=project_id,
            domain_id=domain_id,
            based_on_run_id=None if latest is None else latest.id,
        )
        try:
            self.store.add_run(session, run)
        except RunAlreadyOpenError:
            # Another conversation started one a moment ago: continue that.
            other = self.store.find_open_run(session, actor.user_id)
            if other is None:
                raise
            return self._continued(other)
        states = self.tasks.read(session, actor, [task.id for task in tasks])
        self.store.add_items(
            session,
            [
                TriageItem(
                    id=new_uuid7(),
                    run_id=run.id,
                    owner_id=actor.user_id,
                    task_id=task.id,
                    task_version=task.version,
                    task_basis=task_basis(
                        self.keys.basis,
                        task,
                        trashed=False,
                        steps=states[task.id].steps,
                        actions=states[task.id].actions,
                    ),
                    queue_position=position,
                )
                for position, task in enumerate(task for task in tasks if task.id in states)
            ],
        )
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="triage.run_started",
            outcome="success",
            target_type="triage_run",
            target_id=run.id,
            correlation_id=correlation_id,
        )
        return {"run_id": str(run.id), "created": True, "more": more}

    def _continued(self, run: TriageRun) -> dict[str, Any]:
        # Whether the list was cut is not stored: a run that is full says so.
        full = run.task_total >= self.tasks.open_task_limit
        return {"run_id": str(run.id), "created": False, "more": full}

    def _tasks_in_scope(
        self,
        session: TxSession,
        actor: Actor,
        scope: Scope,
        project_id: UUID | None,
        domain_id: UUID | None,
        now: datetime,
    ) -> tuple[list[Task], bool]:
        # `all_open` also takes the Tasks reviewed this week; a day of margin covers a review
        # saved by a clock slightly ahead.
        before = now - REVIEW_INTERVAL if scope is Scope.DUE else now + timedelta(days=1)
        open_tasks, more = self.tasks.open_tasks(session, actor, reviewed_before=before)
        tasks = [
            task
            for task in open_tasks
            if (project_id is None or task.project_id == project_id)
            and (domain_id is None or task.derived_domain_id == domain_id)
        ]
        # Tasks of one Domain and Project next to each other: they are investigated together.
        ordered = sorted(
            tasks,
            key=lambda task: (
                str(task.derived_domain_id or ""),
                str(task.project_id or ""),
                str(task.id),
            ),
        )
        return ordered, more

    def batch(
        self, actor: Actor, run_id: UUID, *, pass_number: int, limit: int = MAX_VERDICTS
    ) -> BatchView:
        """The next rows of a pass. A later pass is blind: no row carries what was said before."""

        actor.require(READ_SCOPE)
        actor.require(PROPOSE_SCOPE)
        if not 1 <= pass_number <= MAX_PASS:
            raise ValidationError(f"pass_number is 1 to {MAX_PASS}")

        def read(session: TxSession) -> BatchView:
            run = self.store.get_run(session, actor.user_id, run_id)
            state = run.effective_state(self.clock.now())
            if state is not RunState.INVESTIGATING:
                return BatchView(run, state, pass_number, (), 0)
            pending = self._pending(session, actor, run.id, pass_number)
            rows = pending[: max(0, min(limit, MAX_VERDICTS))]
            states = self.tasks.read(session, actor, [row.task_id for row in rows])
            projects, domains = self.tasks.names(
                session, actor, [states[row.task_id].task for row in rows]
            )
            views: list[BatchRowView] = []
            for row in rows:
                task_state = states[row.task_id]
                project_id = task_state.task.project_id
                contacts = tuple(
                    (str(contact_id), name)
                    for contact_id, name in self.tasks.linked_contacts(session, actor, row.task_id)
                )
                views.append(
                    BatchRowView(
                        item=row,
                        seen=seen_mark(
                            self.keys.basis,
                            row.id,
                            pass_number,
                            task_basis(
                                self.keys.basis,
                                task_state.task,
                                trashed=False,
                                steps=task_state.steps,
                                actions=task_state.actions,
                            ),
                        ),
                        state=task_state,
                        project_title=projects.get(project_id) if project_id else None,
                        domain_name=domains.get(row.task_id),
                        contacts=contacts,
                    )
                )
            return BatchView(run, state, pass_number, tuple(views), len(pending))

        return self.store.transaction(read)

    def submit(
        self,
        actor: Actor,
        run_id: UUID,
        rows: Sequence[SubmittedRow],
        *,
        pass_number: int,
        finish: bool,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> SubmitView:
        """Write verdicts row by row: a refused row says why and the others stand. `finish` ends
        the investigation and fixes the chapters, unless rows still wait (`finish_refusal`)."""

        actor.require(READ_SCOPE)
        actor.require(PROPOSE_SCOPE)
        if not 1 <= pass_number <= MAX_PASS:
            raise ValidationError(f"pass_number is 1 to {MAX_PASS}")
        if len(rows) > MAX_VERDICTS or not (rows or finish):
            raise ValidationError(f"a call submits 1 to {MAX_VERDICTS} rows, or none to finish")
        if len({row.item_id for row in rows}) != len(rows):
            raise ValidationError("a row appears twice in one call")
        payload: dict[str, Any] = {
            "run_id": run_id,
            "pass": pass_number,
            "finish": finish,
            "rows": [asdict(row) for row in rows],
        }

        def operation(session: TxSession) -> SubmitView:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="submit_triage_verdicts",
                key=idempotency_key,
                payload=payload,
                execute=lambda: self._submit(
                    session, actor, run_id, rows, pass_number, finish, correlation_id
                ),
                replay=dict,
            )
            run = self.store.get_run(session, actor.user_id, run_id)
            results = tuple(
                SubmitResult(entry["id"], _REFUSAL_CODES.get(entry["code"]))
                for entry in cast(list[dict[str, Any]], record["results"])
            )
            return SubmitView(
                run_view(session, self.store, run, self.clock.now()),
                results,
                self.store.count_to_investigate(session, actor.user_id, run_id, pass_number=2),
                _FINISH_CODES.get(record["finish_refused"]),
                record["finish_waiting"],
            )

        return self.store.transaction(operation)

    def _submit(
        self,
        session: TxSession,
        actor: Actor,
        run_id: UUID,
        rows: Sequence[SubmittedRow],
        pass_number: int,
        finish: bool,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        now = self.clock.now()
        run = self.store.get_run(session, actor.user_id, run_id, lock=True)
        if run.effective_state(now) is not RunState.INVESTIGATING:
            raise ConflictError("the run is not being investigated", reason="triage_not_open")
        context = self._hold_and_read(session, actor, run, rows)
        rejections = self.store.rejected_proposals(
            session,
            actor.user_id,
            [context.items[row.item_id].task_id for row in rows if row.item_id in context.items],
        )
        results: list[dict[str, Any]] = []
        writes: list[tuple[TriageItem, int]] = []
        refused: list[UUID] = []
        for row in rows:
            outcome = self._judge_row(session, actor, context, rejections, row, pass_number, now)
            if isinstance(outcome, TriageItem):
                writes.append((outcome, context.items[outcome.id].version))
                context.items[outcome.id] = outcome
                code = 0
            else:
                code = _REFUSAL_NUMBERS[outcome]
                if outcome not in _NOT_OF_THIS_PASS:
                    refused.append(row.item_id)
            results.append({"id": str(row.item_id), "code": code})
        self.store.save_items(session, writes)

        changed = run.record_investigation(now) if writes else run
        blocked = None
        if finish:
            # A row whose Task is gone can never be written, so it holds nothing back.
            held = sum(
                context.basis(context.items[item_id].task_id) is not None for item_id in refused
            )
            blocked = finish_refusal(
                not_investigated=len(self._pending(session, actor, run.id, 1)), refused=held
            )
            if blocked is None:
                changed = changed.mark_ready(now=now, expected_version=changed.version)
                full = read_context(session, actor, self.store, self.tasks, self.keys, changed)
                place_chapters(session, actor, self.store, full, now)
        if changed is not run:
            self.store.save_run(session, changed, expected_version=run.version)
            ready = changed.ready_at is not None
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event="triage.run_ready" if ready else "triage.verdicts_submitted",
                outcome="success",
                target_type="triage_run",
                target_id=run.id,
                correlation_id=correlation_id,
            )
        return {
            "run_id": str(run.id),
            "results": results,
            "finish_refused": 0 if blocked is None else _FINISH_NUMBERS[blocked[0]],
            "finish_waiting": 0 if blocked is None else blocked[1],
        }

    def _hold_and_read(
        self,
        session: TxSession,
        actor: Actor,
        run: TriageRun,
        rows: Sequence[SubmittedRow],
    ) -> RunContext:
        """The rows named and what their rules look at, with their Tasks locked: a verdict is
        compared with the Task as it stays until the commit."""

        items = self.store.list_items(
            session, actor.user_id, run.id, item_ids=[row.item_id for row in rows]
        )
        targets = [
            row.verdict.merge_into_task_id
            for row in rows
            if row.verdict.merge_into_task_id is not None
        ]
        self.tasks.hold(session, actor, [*(item.task_id for item in items), *targets])
        return read_around(
            session, actor, self.store, self.tasks, self.keys, run, items, also=targets
        )

    def _pending(
        self, session: TxSession, actor: Actor, run_id: UUID, pass_number: int
    ) -> list[TriageItem]:
        """The rows a pass still has to write, in queue order. A Task that can no longer be read
        is left out: there is nothing to judge."""

        rows = self.store.items_to_investigate(
            session, actor.user_id, run_id, pass_number=pass_number, limit=None
        )
        readable = self.tasks.readable(session, actor, [row.task_id for row in rows])
        return [row for row in rows if row.task_id in readable]

    def _judge_row(
        self,
        session: TxSession,
        actor: Actor,
        context: RunContext,
        rejections: dict[UUID, list[RejectedProposal]],
        row: SubmittedRow,
        pass_number: int,
        now: datetime,
    ) -> TriageItem | str:
        """The row with this pass written on it, or why it is refused."""

        item = context.items.get(row.item_id)
        if item is None:
            return "unknown_item"
        if len(item.passes) != pass_number - 1:
            return "wrong_pass"
        # The verdict is only as good as the content it was formed on, in this pass.
        current = context.basis(item.task_id)
        if current is None or row.seen != seen_mark(self.keys.basis, item.id, pass_number, current):
            return "task_changed"
        try:
            assessment = build_assessment(
                row.verdict, owner_id=actor.user_id, source_key=self.keys.source
            )
            for contact_id in (assessment.contact_id, assessment.waiting_contact_id):
                if contact_id is not None and not self.tasks.contact_exists(
                    session, actor, contact_id
                ):
                    return "unknown_contact"
            if assessment.verdict is Verdict.MERGE and assessment.merge_into_task_id is not None:
                context.check_merge(item.task_id, assessment.merge_into_task_id)
            if self._already_rejected(context, item, assessment, rejections):
                raise TriageRefusedError(Refusal.PREVIOUSLY_REJECTED)
            return item.propose(
                assessment,
                now=now,
                task_basis=current,
                task_version=context.states[item.task_id].task.version,
            )
        except TriageRefusedError as error:
            return error.refusal.value

    @staticmethod
    def _already_rejected(
        context: RunContext,
        item: TriageItem,
        assessment: Assessment,
        rejections: dict[UUID, list[RejectedProposal]],
    ) -> bool:
        """Whether the owner has said no to this proposal for the Task as it still is."""

        basis = context.basis(item.task_id)
        if basis is None:
            return False
        return previously_rejected(assessment, rejections.get(item.task_id, []), task_basis=basis)
