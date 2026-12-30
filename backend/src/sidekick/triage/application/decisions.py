"""The owner's decisions on a run: one row, its undo, and ending the run.

A decision is applied through the Task use cases in the same transaction as the row, so both
happen or neither. Locks are always taken in the same order: the run, then the Tasks, then the
decision and its rows.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.types import Actor, Clock, TxSession, new_uuid7
from sidekick.tasks.domain.planning import due_on_day
from sidekick.tasks.domain.review import ReviewDecision
from sidekick.triage.application.common import (
    MERGE_UNAVAILABLE,
    QUESTION,
    READ_SCOPE,
    REPEATING,
    WRITE_SCOPE,
    RunContext,
    place_chapters,
    read_around,
    read_context,
    refused,
)
from sidekick.triage.application.ports import TaskChange, TriageStorePort, TriageTasks
from sidekick.triage.application.views import DecisionView, OverviewView
from sidekick.triage.domain.basis import TriageKeys
from sidekick.triage.domain.codes import DecisionKind, FinalVerdict, ItemState, RunState
from sidekick.triage.domain.errors import TriageRefusedError
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.run import TriageDecision, TriageRun

from .review import TriageReviewService, row_views
from .runs import run_view

Choice = Literal["approve", "change", "reject"]
FinishTo = Literal["ready", "closed", "cancelled"]

# The review decision that carries out each final verdict (see the Task review use case).
_REVIEW_DECISIONS: dict[FinalVerdict, ReviewDecision] = {
    FinalVerdict.DONE: ReviewDecision.DONE,
    FinalVerdict.DROP: ReviewDecision.ARCHIVE,
    FinalVerdict.LET_GO: ReviewDecision.ARCHIVE,
    # The duplicate is archived; the Task merged into is left as it is.
    FinalVerdict.MERGE: ReviewDecision.ARCHIVE,
    FinalVerdict.KEEP: ReviewDecision.KEEP,
    FinalVerdict.WAITING: ReviewDecision.WAITING,
    FinalVerdict.MOVE: ReviewDecision.MOVE,
}


@dataclass(frozen=True, slots=True)
class OwnerChoice:
    """What the owner chose for one row. The fields after `choice` belong to `change`."""

    choice: Choice
    final_verdict: FinalVerdict | None = None
    merge_into_task_id: UUID | None = None
    waiting_contact_id: UUID | None = None
    follow_up_on: date | None = None
    moves: bool = False
    """A new date was given for `move`."""
    due_day: date | None = None
    """The new date; None with `moves` clears it."""

    def check(self) -> None:
        verdict = self.final_verdict
        if (self.choice == "change") != (verdict is not None):
            raise ValidationError("final_verdict goes with change, and only with change")
        if (verdict is FinalVerdict.MERGE) != (self.merge_into_task_id is not None):
            raise ValidationError("merge_into_task_id goes with merge, and only with merge")
        if (verdict is FinalVerdict.MOVE) != self.moves:
            raise ValidationError("when goes with move, and only with move")
        waiting = self.waiting_contact_id is not None or self.follow_up_on is not None
        if waiting and verdict is not FinalVerdict.WAITING:
            raise ValidationError("waiting_contact_id and follow_up_on go with waiting")


class TriageDecisionService:
    def __init__(
        self, store: TriageStorePort, tasks: TriageTasks, clock: Clock, keys: TriageKeys
    ) -> None:
        self.store = store
        self.tasks = tasks
        self.clock = clock
        self.keys = keys

    def decide(
        self,
        actor: Actor,
        item_id: UUID,
        item_digest: str,
        choice: OwnerChoice,
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> DecisionView:
        """Approve, change or reject one row, as the owner was shown it (`item_digest`)."""

        actor.require(READ_SCOPE)
        actor.require(WRITE_SCOPE)
        choice.check()
        payload = {"item_id": item_id, "item_digest": item_digest, "choice": asdict(choice)}

        def operation(session: TxSession) -> DecisionView:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="decide_triage_item",
                key=idempotency_key,
                payload=payload,
                execute=lambda: self._decide(
                    session, actor, item_id, item_digest, choice, correlation_id
                ),
                replay=dict,
            )
            return self._view(session, actor, UUID(record["decision_id"]), [item_id])

        return self.store.transaction(operation)

    def _locked_run(self, session: TxSession, actor: Actor, run_id: UUID) -> TriageRun:
        """The run, locked, ready and not purged: the only state a row is decided in."""

        run = self.store.get_run(session, actor.user_id, run_id, lock=True)
        if run.purged_at is not None or run.effective_state(self.clock.now()) is not RunState.READY:
            raise ConflictError("the run is not open for decisions", reason="triage_not_open")
        return run

    def _decide(
        self,
        session: TxSession,
        actor: Actor,
        item_id: UUID,
        item_digest: str,
        choice: OwnerChoice,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        run_id = self.store.get_item(session, actor.user_id, item_id).run_id
        run = self._locked_run(session, actor, run_id)
        seen = self.store.get_item(session, actor.user_id, item_id)
        proposed = None if seen.assessment is None else seen.assessment.merge_into_task_id
        target = choice.merge_into_task_id or proposed
        self.tasks.lock(session, actor, [seen.task_id] + ([target] if target else []))
        item = self.store.get_item(session, actor.user_id, item_id, lock=True)
        context = read_around(
            session,
            actor,
            self.store,
            self.tasks,
            self.keys,
            run,
            [item],
            also=[target] if target else [],
        )
        now = self.clock.now()
        self._require_as_shown(context, item, item_digest, now)
        decision = TriageDecision(new_uuid7(), run.id, actor.user_id, DecisionKind.SINGLE, 1, now)
        try:
            if choice.choice == "reject":
                basis = context.basis(item.task_id)
                assert basis is not None  # noqa: S101  # a stale or unreadable row was refused
                written = item.reject(
                    run=run,
                    now=now,
                    decision_id=decision.id,
                    expected_version=item.version,
                    task_basis=basis,
                )
            else:
                written = self._apply(
                    session, actor, context, item, choice, decision.id, now, correlation_id
                )
        except TriageRefusedError as error:
            raise refused(error) from None
        self.store.add_decision(session, decision)
        self.store.save_item(session, written, expected_version=item.version)
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=f"triage.row_{written.state.value}",
            outcome="success",
            target_type="triage_item",
            target_id=item.id,
            related_id=item.task_id,
            correlation_id=correlation_id,
        )
        return {"decision_id": str(decision.id)}

    @staticmethod
    def _require_as_shown(
        context: RunContext, item: TriageItem, item_digest: str, now: datetime
    ) -> None:
        """Refuse a row that is decided, stale or different from what the owner was shown."""

        if item.state is not ItemState.PROPOSED:
            raise ConflictError("the row is not waiting", reason="triage_not_open")
        if context.stale(item):
            raise ConflictError("the task changed", reason="triage_task_changed")
        if context.digest(item, now) != item_digest:
            raise ConflictError("the row changed", reason="triage_row_changed")

    def _apply(
        self,
        session: TxSession,
        actor: Actor,
        context: RunContext,
        item: TriageItem,
        choice: OwnerChoice,
        decision_id: UUID,
        now: datetime,
        correlation_id: str | None,
    ) -> TriageItem:
        """Carry the choice out on the Task and answer with the row that records it."""

        assessment = item.assessment
        assert assessment is not None  # noqa: S101  # a proposed row always has one
        if choice.choice == "approve":
            blocked = context.block(item, now)
            if blocked == QUESTION:
                raise ConflictError("a question is not approved", reason="triage_question")
            if blocked == REPEATING:
                raise ValidationError("repeating task", reason="repeating_not_reversible")
            if blocked == MERGE_UNAVAILABLE:
                raise ConflictError("the merge is not possible", reason="triage_merge_unavailable")
            verdict = FinalVerdict(assessment.verdict.value)
            merge_into = assessment.merge_into_task_id
            waiting_on, follow_up = assessment.waiting_contact_id, assessment.follow_up_on
        else:
            assert choice.final_verdict is not None  # noqa: S101  # checked with the choice
            verdict = choice.final_verdict
            merge_into = choice.merge_into_task_id
            waiting_on, follow_up = choice.waiting_contact_id, choice.follow_up_on
            if merge_into is not None:
                # A Task that is not the owner's is not found; one of the owner's that cannot
                # be merged into is refused by the merge rules.
                if merge_into not in context.states and not self.tasks.hold(
                    session, actor, [merge_into]
                ):
                    raise NotFoundError("task not found")
                context.check_merge(item.task_id, merge_into)
        task = context.states[item.task_id].task
        applied = self.tasks.apply(
            session,
            actor,
            TaskChange(
                task_id=item.task_id,
                expected_version=task.version,
                decision=_REVIEW_DECISIONS[verdict],
                due_day=choice.due_day,
                follow_up_at=(
                    None
                    if follow_up is None or verdict is not FinalVerdict.WAITING
                    else due_on_day(None, follow_up, self.tasks.timezone)
                ),
                waiting_on_contact_id=(waiting_on if verdict is FinalVerdict.WAITING else None),
            ),
            correlation_id=correlation_id,
        )
        if choice.choice == "approve":
            return item.approve(
                run=context.run,
                now=now,
                decision_id=decision_id,
                expected_version=item.version,
                applied_task_version=applied.task_version,
                previous=applied.previous,
            )
        return item.change(
            run=context.run,
            now=now,
            decision_id=decision_id,
            expected_version=item.version,
            final_verdict=verdict,
            applied_task_version=applied.task_version,
            previous=applied.previous,
            merge_into_task_id=merge_into,
        )

    def undo(
        self,
        actor: Actor,
        decision_id: UUID,
        expected_version: int,
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> DecisionView:
        """Take one decision back: every Task gets its earlier content, or nothing changes."""

        actor.require(READ_SCOPE)
        actor.require(WRITE_SCOPE)
        payload = {"decision_id": decision_id, "expected_version": expected_version}

        def operation(session: TxSession) -> DecisionView:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="undo_triage_decision",
                key=idempotency_key,
                payload=payload,
                execute=lambda: self._undo(
                    session, actor, decision_id, expected_version, correlation_id
                ),
                replay=dict,
            )
            item_ids = [UUID(value) for value in record["item_ids"]]
            return self._view(session, actor, decision_id, item_ids)

        return self.store.transaction(operation)

    def _undo(
        self,
        session: TxSession,
        actor: Actor,
        decision_id: UUID,
        expected_version: int,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        run_id = self.store.get_decision(session, actor.user_id, decision_id).run_id
        # Undo stays possible after the run is closed, until what it would restore is purged.
        run = self.store.get_run(session, actor.user_id, run_id, lock=True)
        if run.purged_at is not None:
            raise ConflictError("the run is purged", reason="triage_not_open")
        rows = self.store.list_items(session, actor.user_id, run_id, decision_id=decision_id)
        self.tasks.lock(session, actor, [row.task_id for row in rows])
        decision = self.store.get_decision(session, actor.user_id, decision_id, lock=True)
        try:
            undone = decision.undo(run=run, now=self.clock.now(), expected_version=expected_version)
        except TriageRefusedError as error:
            raise refused(error) from None
        rows = self.store.list_items(
            session, actor.user_id, run_id, decision_id=decision_id, lock=True
        )
        # All or nothing: look at every Task before the first one is written.
        applied = [row for row in rows if row.previous is not None]
        for row in applied:
            if self.tasks.changed_since(session, actor, dict(row.previous or {})):
                raise ConflictError(
                    "task changed after the decision", reason="changed_since_decision"
                )
        for row in applied:
            self.tasks.undo(session, actor, dict(row.previous or {}), correlation_id=correlation_id)
        for row in rows:
            restored = row.undo(run=run, expected_version=row.version)
            self.store.save_item(session, restored, expected_version=row.version)
        self.store.save_decision(session, undone, expected_version=decision.version)
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="triage.decision_undone",
            outcome="success",
            target_type="triage_run",
            target_id=run_id,
            related_id=decision_id,
            correlation_id=correlation_id,
        )
        return {"item_ids": [str(row.id) for row in rows]}

    def _view(
        self, session: TxSession, actor: Actor, decision_id: UUID, item_ids: list[UUID]
    ) -> DecisionView:
        now = self.clock.now()
        decision = self.store.get_decision(session, actor.user_id, decision_id)
        run = self.store.get_run(session, actor.user_id, decision.run_id)
        items = self.store.list_items(session, actor.user_id, run.id, item_ids=item_ids)
        context = read_around(session, actor, self.store, self.tasks, self.keys, run, items)
        rows = [context.items[item_id] for item_id in item_ids]
        return DecisionView(
            run=run_view(session, self.store, run, now),
            rows=row_views(session, actor, self.store, self.tasks, context, rows, now),
            decision=decision,
        )

    def finish(
        self,
        actor: Actor,
        run_id: UUID,
        to: FinishTo,
        expected_version: int,
        *,
        review: TriageReviewService,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> OverviewView:
        """End the investigation early (`ready`), close a reviewed run or cancel an open one."""

        actor.require(READ_SCOPE)
        actor.require(WRITE_SCOPE)
        payload = {"run_id": run_id, "to": to, "expected_version": expected_version}

        def operation(session: TxSession) -> None:
            self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="finish_triage_run",
                key=idempotency_key,
                payload=payload,
                execute=lambda: self._finish(
                    session, actor, run_id, to, expected_version, correlation_id
                ),
                replay=dict,
            )

        self.store.transaction(operation)
        return review.overview(actor, run_id)

    def _finish(
        self,
        session: TxSession,
        actor: Actor,
        run_id: UUID,
        to: FinishTo,
        expected_version: int,
        correlation_id: str | None,
    ) -> dict[str, Any]:
        now = self.clock.now()
        run = self.store.get_run(session, actor.user_id, run_id, lock=True)
        try:
            if to == "ready":
                changed = run.mark_ready(now=now, expected_version=expected_version)
                context = read_context(session, actor, self.store, self.tasks, self.keys, changed)
                place_chapters(session, actor, self.store, context, now)
            elif to == "closed":
                changed = run.close(now=now, expected_version=expected_version)
            else:
                changed = run.cancel(now=now, expected_version=expected_version)
        except TriageRefusedError as error:
            raise refused(error) from None
        self.store.save_run(session, changed, expected_version=run.version)
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=f"triage.run_{to}",
            outcome="success",
            target_type="triage_run",
            target_id=run_id,
            correlation_id=correlation_id,
        )
        return {"run_id": str(run_id)}
