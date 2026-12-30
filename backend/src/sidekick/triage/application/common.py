"""What the triage use cases share: a run read whole, and what a row is worth right now.

Risk, staleness, the block on approving and the row digest are derived on every read and again
under lock before a write, never stored.
"""

from __future__ import annotations

import json
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sidekick.automations.domain.fingerprints import keyed_hash
from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.types import Actor, TxSession
from sidekick.tasks.domain import TaskStatus
from sidekick.triage.application.ports import TaskState, TriageStorePort, TriageTasks
from sidekick.triage.domain.basis import TriageKeys, task_basis
from sidekick.triage.domain.chapters import chapter_row, plan_chapters
from sidekick.triage.domain.codes import ItemState, RunState, Verdict
from sidekick.triage.domain.errors import Refusal, TriageRefusedError
from sidekick.triage.domain.item import TriageItem, closing_task_ids, merge_links
from sidekick.triage.domain.risk import (
    Risk,
    RiskFacts,
    assess_risk,
    has_future_date,
    is_high_priority,
)
from sidekick.triage.domain.run import TriageRun
from sidekick.triage.domain.submission import MergeTarget, check_merge

READ_SCOPE = "tasks:read"
PROPOSE_SCOPE = "tasks:propose"
WRITE_SCOPE = "tasks:write"

# Why a row cannot be approved; the first three stop every decision on it.
RUN_NOT_READY = "run_not_ready"
STALE = "stale"
UNAVAILABLE = "unavailable"
QUESTION = "question"
REPEATING = "repeating"
MERGE_UNAVAILABLE = "merge_unavailable"
UNDECIDABLE = frozenset({RUN_NOT_READY, STALE, UNAVAILABLE})


def refused(error: TriageRefusedError) -> ConflictError | ValidationError:
    """A domain refusal as the error a caller is told, with its closed reason."""

    match error.refusal:
        case Refusal.WRONG_RUN_STATE | Refusal.WRONG_ITEM_STATE | Refusal.ALREADY_UNDONE:
            return ConflictError("triage state does not allow this", reason="triage_not_open")
        case Refusal.QUESTION_NOT_APPROVABLE:
            return ConflictError("a question is not approved", reason="triage_question")
        case (
            Refusal.MERGE_TARGET_UNAVAILABLE
            | Refusal.MERGE_INTO_SELF
            | Refusal.MERGE_TARGET_MERGING
            | Refusal.MERGE_SOURCE_IS_TARGET
        ):
            return ConflictError("the merge is not possible", reason="triage_merge_unavailable")
        case _:
            return ValidationError(error.refusal.value)


def merge_target(states: dict[UUID, TaskState], task_id: UUID) -> MergeTarget | None:
    """The Task a row wants to merge into, as `check_merge` judges it."""

    state = states.get(task_id)
    if state is None:
        return None
    return MergeTarget(
        task_id,
        completed=state.task.status is TaskStatus.COMPLETED,
        archived=state.task.archived_at is not None,
        trashed=False,
    )


@dataclass(frozen=True, slots=True)
class RunContext:
    """A run's rows with what the server knows about their Tasks now."""

    run: TriageRun
    items: dict[UUID, TriageItem]
    """By row id, in reading order."""
    states: dict[UUID, TaskState]
    """By Task id, for the rows' Tasks and their merge targets; an unreadable Task is absent."""
    boarded: set[UUID]
    earlier_open: set[UUID]
    keys: TriageKeys

    def basis(self, task_id: UUID) -> str | None:
        state = self.states.get(task_id)
        if state is None:
            return None
        return task_basis(
            self.keys.basis,
            state.task,
            trashed=False,
            steps=state.steps,
            actions=state.actions,
        )

    def stale(self, item: TriageItem) -> bool:
        """Whether a row still to be decided is about a Task that has changed or is gone."""

        undecided = item.state in (ItemState.OPEN, ItemState.PROPOSED)
        return undecided and self.basis(item.task_id) != item.task_basis

    def facts(self, item: TriageItem, now: datetime) -> RiskFacts:
        state = self.states.get(item.task_id)
        assessment = item.assessment
        target = None if assessment is None else assessment.merge_into_task_id
        task = None if state is None else state.task
        return RiskFacts(
            high_priority=task is not None and is_high_priority(task.priority),
            on_priority_board=item.task_id in self.boarded,
            future_date=task is not None
            and has_future_date((task.due_at, task.not_before, task.follow_up_at), now=now),
            merge_target_closing=target is not None
            and target in closing_task_ids(self.items.values()),
            earlier_open=item.task_id in self.earlier_open,
        )

    def risk(self, item: TriageItem, now: datetime) -> Risk:
        if item.assessment is None:
            return Risk(())
        return assess_risk(item.assessment, item.passes, self.facts(item, now))

    def check_merge(self, task_id: UUID, target_id: UUID) -> None:
        merging, merged_into = merge_links(self.items.values(), excluding=task_id)
        check_merge(
            task_id,
            merge_target(self.states, target_id),
            merging=merging,
            merged_into=merged_into,
        )

    def block(self, item: TriageItem, now: datetime) -> str | None:
        """Why a proposed row cannot be approved, or None."""

        assessment = item.assessment
        if item.state is not ItemState.PROPOSED or assessment is None:
            return None
        if self.run.effective_state(now) is not RunState.READY:
            return RUN_NOT_READY
        state = self.states.get(item.task_id)
        if state is None:
            return UNAVAILABLE
        if self.stale(item):
            return STALE
        if assessment.verdict is Verdict.QUESTION:
            return QUESTION
        if assessment.verdict is Verdict.DONE and state.task.recurrence is not None:
            return REPEATING
        if assessment.verdict is Verdict.MERGE:
            if assessment.merge_into_task_id is None:
                return MERGE_UNAVAILABLE
            try:
                self.check_merge(item.task_id, assessment.merge_into_task_id)
            except TriageRefusedError:
                return MERGE_UNAVAILABLE
        return None

    def digest(self, item: TriageItem, now: datetime) -> str:
        """What a decision ticket is bound to: the row, its Task, its risk and the title of the
        Task it merges into, as shown."""

        risk = self.risk(item, now)
        target = None if item.assessment is None else item.assessment.merge_into_task_id
        merged_into = None if target is None else self.states.get(target)
        shown = [
            str(item.id),
            item.version,
            self.basis(item.task_id),
            [[signal.flag.value, signal.points] for signal in risk.signals],
            None if merged_into is None else merged_into.task.title,
        ]
        return keyed_hash(self.keys.basis, "triage_row", json.dumps(shown, separators=(",", ":")))


def read_context(
    session: TxSession,
    actor: Actor,
    store: TriageStorePort,
    tasks: TriageTasks,
    keys: TriageKeys,
    run: TriageRun,
) -> RunContext:
    """Read a whole run and its Tasks."""

    rows = store.list_items(session, actor.user_id, run.id)
    return _context(session, actor, store, tasks, keys, run, rows)


def read_around(
    session: TxSession,
    actor: Actor,
    store: TriageStorePort,
    tasks: TriageTasks,
    keys: TriageKeys,
    run: TriageRun,
    items: Sequence[TriageItem],
    *,
    also: Collection[UUID] = (),
) -> RunContext:
    """Read only what the rules of `items` look at, so that one row costs the same in any run.

    That is the rows themselves, the rows of the Tasks they merge into (`also` names Tasks they
    are about to), and the rows that merge into theirs: what `check_merge` and the risk of a row
    ask of a run.
    """

    own = {item.task_id for item in items}
    rows = store.items_around(
        session,
        actor.user_id,
        run.id,
        task_ids=own | _merge_targets(items) | set(also),
        merging_into=own,
    )
    return _context(session, actor, store, tasks, keys, run, rows, also=also)


def _merge_targets(rows: Sequence[TriageItem]) -> set[UUID]:
    return {
        target
        for row in rows
        for target in (
            row.assessment.merge_into_task_id if row.assessment else None,
            row.final_merge_into_task_id,
        )
        if target is not None
    }


def _context(
    session: TxSession,
    actor: Actor,
    store: TriageStorePort,
    tasks: TriageTasks,
    keys: TriageKeys,
    run: TriageRun,
    rows: Sequence[TriageItem],
    *,
    also: Collection[UUID] = (),
) -> RunContext:
    task_ids = {row.task_id for row in rows}
    return RunContext(
        run=run,
        items={row.id: row for row in rows},
        states=tasks.read(session, actor, task_ids | _merge_targets(rows) | set(also)),
        boarded=tasks.on_priority_board(session, actor, task_ids),
        earlier_open=store.earlier_open_task_ids(session, actor.user_id, run.id, task_ids),
        keys=keys,
    )


def place_chapters(
    session: TxSession, actor: Actor, store: TriageStorePort, context: RunContext, now: datetime
) -> None:
    """Freeze where every investigated row is reviewed, as the run becomes ready."""

    rows = [
        chapter_row(item, context.risk(item, now))
        for item in context.items.values()
        if item.state is ItemState.PROPOSED
    ]
    placed: list[tuple[TriageItem, int]] = []
    for placement in plan_chapters(rows):
        item = context.items[placement.item_id]
        placed.append((item.place(placement), item.version))
    store.save_items(session, placed)
