"""A review decision and its undo against PostgreSQL.

Every column of the Task, its Steps and its Actions is read before the decision and compared after
the undo: only `version` and `updated_at` may differ.
"""

from __future__ import annotations

import json
import logging
import os
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta
from hashlib import sha256
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from sidekick.api.app import Container
from sidekick.automations.domain.fingerprints import keyed_hash
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.lifecycle.application.empty_trash import empty_trash
from sidekick.lifecycle.domain import RecordKind
from sidekick.shared.cadence import parse_cadence
from sidekick.shared.errors import ConflictError, NotFoundError, PermissionDeniedError
from sidekick.shared.errors.core import SidekickError
from sidekick.shared.types import Actor, TxSession, new_uuid7
from sidekick.tasks.application.decisions import (
    AppliedDecision,
    DecisionSnapshot,
    TaskDecisionService,
)
from sidekick.tasks.application.models import ReviewDecisionItem, UpdateTaskCommand
from sidekick.tasks.domain import Priority, Task, TaskStatus
from sidekick.tasks.domain.review import ReviewDecision
from sidekick.work.domain import Step
from tests.db import _cleanup_factory_for
from tests.support.ai_steps import (
    admin_rows,
    ai_item,
    approved_plan,
    container_with,
    key,
    step_ids,
)

pytestmark = pytest.mark.integration

ZONE = ZoneInfo("Europe/Stockholm")
NOW = datetime(2026, 5, 4, 12, 0, tzinfo=ZONE)
SCOPES = frozenset(
    {"tasks:read", "tasks:write", "projects:read", "ai:run", "contacts:read", "contacts:write"}
)
TITLE = "Secret passport errand"


class Clock:
    def __init__(self) -> None:
        self.at = NOW - timedelta(days=60)

    def now(self) -> datetime:
        return self.at


class World:
    def __init__(self) -> None:
        self.container: Container = container_with()
        self.clock = Clock()
        self.container.tasks.clock = self.clock
        self.actor = Actor(self.container.auth.provision_user("undo-owner", "Owner"), SCOPES)
        self.decisions = TaskDecisionService(
            self.container.tasks,
            digest=lambda content: keyed_hash(b"k" * 32, "test_decision", content),
        )

    def task(self, **fields: Any) -> Task:
        return self.container.tasks.create(self.actor, title=TITLE, idempotency_key=key(), **fields)

    def change(self, task: Task, **changes: Any) -> Task:
        return self.container.tasks.update(
            self.actor,
            task.id,
            version=self.get(task).version,
            idempotency_key=key(),
            command=UpdateTaskCommand(**changes),
        )

    def get(self, task: Task) -> Task:
        return self.get_by_id(task.id)

    def get_by_id(self, task_id: UUID) -> Task:
        return self.container.tasks.get(self.actor, task_id)

    def step(self, task: Task, title: str, status: TaskStatus = TaskStatus.TODO) -> Step:
        step = self.container.steps.create_step(
            self.actor, task.id, title=title, idempotency_key=key()
        )
        if status is TaskStatus.TODO:
            return step
        return self.container.steps.update_step(
            self.actor, step.id, version=step.version, status=status, idempotency_key=key()
        )

    def action(self, step: Step, *, done: bool = False) -> None:
        action = self.container.steps.create_action(
            self.actor, step.id, title="Look", idempotency_key=key()
        )
        if done:
            self.container.steps.complete_action(
                self.actor, action.id, version=action.version, idempotency_key=key()
            )

    def contact(self, name: str = "Alex") -> UUID:
        return self.container.contacts.create(
            self.actor, CreateContactCommand(display_name=name), key()
        ).id

    def run[T](self, work: Callable[[TxSession], T]) -> T:
        return self.container.tasks.store.transaction(work)

    def decide(
        self, task: Task, decision: ReviewDecision, actor: Actor | None = None, **extra: Any
    ) -> AppliedDecision:
        current = self.get(task)
        item = ReviewDecisionItem(task.id, current.version, decision, **extra)
        self.clock.at = NOW
        return self.run(
            lambda session: self.decisions.apply_in_session(session, actor or self.actor, item)
        )

    def undo(self, snapshot: DecisionSnapshot, actor: Actor | None = None) -> Task:
        # Through the stored form, as a caller keeping the snapshot would.
        stored = DecisionSnapshot.from_data(json.loads(json.dumps(snapshot.to_data())))
        self.clock.at = NOW + timedelta(minutes=5)
        return self.run(
            lambda session: self.decisions.undo_in_session(session, actor or self.actor, stored)
        )

    def changed_since(self, snapshot: DecisionSnapshot) -> bool:
        return self.run(lambda session: self.decisions.changed_since(session, self.actor, snapshot))

    def rows(self, task: Task, *, everything: bool = False) -> dict[str, list[dict[str, Any]]]:
        """Every column of the Task, its Steps and its Actions; `everything` keeps the two
        columns that move forward on an undo."""

        queries = {
            "task": "SELECT * FROM sidekick.tasks WHERE id = :task",
            "steps": "SELECT * FROM sidekick.steps WHERE task_id = :task ORDER BY id",
            "actions": (
                "SELECT a.* FROM sidekick.actions a JOIN sidekick.steps s ON s.id = a.step_id "
                "WHERE s.task_id = :task ORDER BY a.id"
            ),
        }
        moving = set() if everything else {"version", "updated_at"}
        with _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])() as session:
            return {
                name: [
                    {column: value for column, value in row.items() if column not in moving}
                    for row in session.execute(text(sql), {"task": task.id}).mappings()
                ]
                for name, sql in queries.items()
            }


def _rich_task(world: World) -> Task:
    """A blocked, waiting, flagged Task with a snoozed reminder, dates and an earlier review."""

    task = world.task(
        due_at=NOW + timedelta(days=9),
        not_before=NOW - timedelta(days=9),
        blocked_reminder_cadence=parse_cadence("weekly"),
    )
    task = world.change(
        task,
        status=TaskStatus.BLOCKED,
        waiting_since=NOW - timedelta(days=50),
        follow_up_at=NOW - timedelta(days=1),
        waiting_on_contact_id=world.contact("Robin"),
        attention_requested=True,
        last_reviewed_at=NOW - timedelta(days=40),
    )
    return world.change(task, blocked_reminder_snoozed_until=NOW + timedelta(days=2))


def _add_steps(world: World, task: Task) -> None:
    """Open Steps in every status, with open and done Actions, a done Step and an archived one."""

    todo = world.step(task, "To do")
    world.action(todo)
    world.action(todo, done=True)
    world.step(task, "Started", TaskStatus.IN_PROGRESS)
    world.step(task, "Stuck", TaskStatus.BLOCKED)
    done = world.step(task, "Done", TaskStatus.COMPLETED)
    world.action(done)
    hidden = world.step(task, "Archived")
    world.container.steps.archive_step(
        world.actor, hidden.id, version=hidden.version, idempotency_key=key()
    )


CASES: dict[str, tuple[ReviewDecision, dict[str, Any]]] = {
    "keep": (ReviewDecision.KEEP, {}),
    "done": (ReviewDecision.DONE, {}),
    "move": (ReviewDecision.MOVE, {"due_day": (NOW + timedelta(days=20)).date()}),
    "clear": (ReviewDecision.MOVE, {"due_day": None}),
    "waiting": (ReviewDecision.WAITING, {"follow_up_at": NOW + timedelta(days=4)}),
    "waiting_contact": (ReviewDecision.WAITING, {"new_contact": True}),
    "archive": (ReviewDecision.ARCHIVE, {}),
    "ambition": (ReviewDecision.AMBITION, {}),
}


@pytest.mark.parametrize("case", CASES)
def test_every_decision_and_its_undo_leave_every_column_as_it_was(case: str) -> None:
    decision, extra = CASES[case]
    world = World()
    task = _rich_task(world)
    _add_steps(world, task)
    extra = dict(extra)
    if extra.pop("new_contact", False):
        extra["waiting_on_contact_id"] = world.contact("Sam")
    before = world.rows(task)
    before_version = world.get(task).version

    applied = world.decide(task, decision, **extra)
    after = world.rows(task)
    restored = world.undo(applied.snapshot)

    assert after != before
    assert world.rows(task) == before
    assert restored.version == before_version + 2
    assert applied.kept is (decision is ReviewDecision.KEEP)
    # The ledger takes the Task's next write after the undo.
    world.change(task, title="Renamed afterwards")


def test_done_from_an_unflagged_start_restores_waiting_on_a_new_contact_and_no_wait() -> None:
    world = World()
    task = world.task()
    before = world.rows(task)

    applied = world.decide(task, ReviewDecision.WAITING, waiting_on_contact_id=world.contact())
    assert world.get(task).waiting_on_contact_id is not None
    world.undo(applied.snapshot)

    assert world.rows(task) == before


def test_undo_gives_an_ai_step_its_call_for_attention_back() -> None:
    world = World()
    view = approved_plan(world.container, world.actor, [ai_item("Look it up")])
    task = view.task
    step = world.container.steps.get_step(world.actor, step_ids(view)[0])
    world.container.steps.update_step(
        world.actor,
        step.id,
        version=step.version,
        attention_requested=True,
        idempotency_key=key(),
    )
    before = world.rows(task)

    applied = world.decide(task, ReviewDecision.DONE)
    assert not world.container.steps.get_step(world.actor, step.id).attention_requested
    world.undo(applied.snapshot)

    assert world.rows(task) == before


@pytest.mark.parametrize("decision", [ReviewDecision.DONE, ReviewDecision.ARCHIVE])
def test_a_task_with_an_active_ai_run_is_not_closed(decision: ReviewDecision) -> None:
    world = World()
    view = approved_plan(world.container, world.actor, [ai_item("Look it up")])
    world.container.ai_runs.start_step(world.actor, step_ids(view)[0], idempotency_key=key())
    before = world.rows(view.task, everything=True)

    with pytest.raises(ConflictError) as refused:
        world.decide(view.task, decision)

    assert refused.value.reason == "ai_run_active"
    assert world.rows(view.task, everything=True) == before
    # A decision that leaves the Task open does not touch the run.
    world.decide(view.task, ReviewDecision.KEEP)


def test_done_on_a_repeating_task_is_refused_and_writes_nothing() -> None:
    world = World()
    task = world.task(due_at=NOW - timedelta(days=1), recurrence={"frequency": "weekly"})
    world.step(task, "Water")
    before = world.rows(task, everything=True)

    with pytest.raises(SidekickError) as refused:
        world.decide(task, ReviewDecision.DONE)

    assert refused.value.reason == "repeating_not_reversible"
    assert world.rows(task, everything=True) == before
    applied = world.decide(task, ReviewDecision.MOVE, due_day=NOW.date())
    world.undo(applied.snapshot)
    assert world.get(task).due_at == task.due_at


def _edit_closed_action(world: World, task: Task) -> None:
    step = world.container.steps.list_steps(world.actor, task.id).items[0]
    action = world.container.steps.list_actions(world.actor, step.id).items[0]
    world.container.steps.update_action(
        world.actor, action.id, version=action.version, title="Edited", idempotency_key=key()
    )


def _edit_title(world: World, task: Task) -> None:
    world.change(task, title="A newer title")


def _add_step(world: World, task: Task) -> None:
    world.step(world.get(task), "Added later")


def _edit_closed_step(world: World, task: Task) -> None:
    step = world.container.steps.list_steps(world.actor, task.id).items[0]
    world.container.steps.update_step(
        world.actor, step.id, version=step.version, title="Edited", idempotency_key=key()
    )


def _raise_priority(world: World, task: Task) -> None:
    world.change(task, priority=Priority.HIGH)


def _flag(world: World, task: Task) -> None:
    world.change(task, attention_requested=True)


@pytest.mark.parametrize(
    "edit",
    [_edit_title, _raise_priority, _flag, _add_step, _edit_closed_step, _edit_closed_action],
)
def test_undo_is_refused_after_a_later_change_and_writes_nothing(
    edit: Callable[[World, Task], None],
) -> None:
    world = World()
    task = world.task()
    world.action(world.step(task, "Open"))
    applied = world.decide(task, ReviewDecision.DONE)
    assert not world.changed_since(applied.snapshot)
    edit(world, task)
    before = world.rows(task, everything=True)

    assert world.changed_since(applied.snapshot)
    with pytest.raises(ConflictError) as refused:
        world.undo(applied.snapshot)

    assert refused.value.reason == "changed_since_decision"
    assert TITLE not in str(refused.value)
    assert world.rows(task, everything=True) == before


def _mark_flexible(world: World, task: Task) -> None:
    world.change(task, flexible=True)


def _estimate(world: World, task: Task) -> None:
    world.change(task, estimated_minutes=30)


def _move_on_the_board(world: World, task: Task) -> None:
    current = world.get(task)
    world.container.task_board.reorder_board_column(
        world.actor,
        current.status,
        items=[(current.id, current.version)],
        idempotency_key=key(),
    )


@pytest.mark.parametrize("edit", [_mark_flexible, _estimate, _move_on_the_board])
def test_undo_keeps_a_later_change_the_decision_has_nothing_to_do_with(
    edit: Callable[[World, Task], None],
) -> None:
    world = World()
    task = world.task()
    applied = world.decide(task, ReviewDecision.DONE)
    edit(world, task)
    later = world.get(task)
    assert later.version > applied.task.version

    assert not world.changed_since(applied.snapshot)
    restored = world.undo(applied.snapshot)

    assert restored.status is TaskStatus.TODO
    assert (restored.flexible, restored.estimated_minutes, restored.board_rank) == (
        later.flexible,
        later.estimated_minutes,
        later.board_rank,
    )
    assert restored.version == later.version + 1


def test_a_decision_recorded_without_a_digest_is_judged_by_the_version() -> None:
    world = World()
    task = world.task()
    applied = world.decide(task, ReviewDecision.DONE)
    stored = applied.snapshot.to_data()
    stored.pop("content_digest", None)
    earlier = DecisionSnapshot.from_data(stored)
    assert not world.changed_since(earlier)

    _mark_flexible(world, task)

    assert world.changed_since(earlier)


WAIT_SECONDS = 20


def _wait_until_done_or_blocked(other: Future[Any]) -> None:
    """Return once the other session has finished, or waits on a row lock held here."""

    deadline = time.monotonic() + WAIT_SECONDS
    while not other.done():
        waiting = admin_rows(
            "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
            "AND datname = current_database()"
        )
        if waiting != [(0,)]:
            return
        assert time.monotonic() < deadline, "the other session neither finished nor waited"
        time.sleep(0.01)


def _meanwhile(
    world: World,
    monkeypatch: pytest.MonkeyPatch,
    pool: ThreadPoolExecutor,
    other: Callable[[], object],
    *,
    after: str = "checkpoint",
) -> list[Future[object]]:
    """Run `other` in its own session right after the Steps are first read by `after`: with
    `checkpoint`, in a decision between the snapshot and the closing, in an undo between the
    check and the restore; with `_load`, between the read and the write of a closing."""

    closer = world.container.tasks.step_closer
    assert closer is not None
    original = getattr(closer, after)
    started: list[Future[object]] = []

    def read(*args: Any, **kwargs: Any) -> Any:
        result = original(*args, **kwargs)
        if not started:
            started.append(pool.submit(other))
            _wait_until_done_or_blocked(started[0])
        return result

    monkeypatch.setattr(closer, after, read)
    return started


def _set_status(world: World, step: Step, status: TaskStatus) -> Callable[[], Step]:
    return lambda: world.container.steps.update_step(
        world.actor, step.id, version=step.version, status=status, idempotency_key=key()
    )


@pytest.mark.parametrize("status", [TaskStatus.IN_PROGRESS, TaskStatus.COMPLETED])
def test_a_step_changed_while_deciding_is_not_undone(
    status: TaskStatus, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = World()
    task = world.task()
    step = world.step(task, "Open")
    before = world.rows(task)

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, _set_status(world, step, status))
        applied = world.decide(task, ReviewDecision.DONE)
        with pytest.raises(ConflictError) as refused:
            started[0].result(timeout=WAIT_SECONDS)

    assert refused.value.reason == "stale_version"
    world.undo(applied.snapshot)
    assert world.rows(task) == before


def _review_done(world: World, task: Task) -> None:
    """Done through the use case behind the `review_tasks` tool."""

    item = ReviewDecisionItem(task.id, world.get(task).version, ReviewDecision.DONE)
    world.container.task_bulk.review(world.actor, [item], idempotency_key=key())


def test_review_tasks_holds_a_step_it_is_closing(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    task = world.task()
    step = world.step(task, "Open")

    with ThreadPoolExecutor(max_workers=1) as pool:
        write = _set_status(world, step, TaskStatus.IN_PROGRESS)
        started = _meanwhile(world, monkeypatch, pool, write, after="_load")
        _review_done(world, task)
        with pytest.raises(ConflictError) as refused:
            started[0].result(timeout=WAIT_SECONDS)

    assert refused.value.reason == "stale_version"
    assert world.container.steps.get_step(world.actor, step.id).status is TaskStatus.COMPLETED


def test_review_tasks_holds_a_step_it_leaves_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    """A Step that is already done is not written by the review, so only a lock makes a reopening
    of it wait for the review instead of slipping in under it."""

    world = World()
    task = world.task()
    step = world.step(task, "Ticked", TaskStatus.COMPLETED)

    def reopen() -> TaskStatus:
        _set_status(world, step, TaskStatus.TODO)()
        return world.get(task).status

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, reopen, after="_load")
        _review_done(world, task)
        seen_after_the_write = started[0].result(timeout=WAIT_SECONDS)

    assert seen_after_the_write is TaskStatus.COMPLETED


def _add_action(world: World, step: Step) -> Callable[[], None]:
    return lambda: world.action(step)


def _complete_task(world: World, task: Task) -> None:
    world.container.tasks.complete(
        world.actor, task.id, version=world.get(task).version, idempotency_key=key()
    )


def _update_to_completed(world: World, task: Task) -> None:
    world.change(task, status=TaskStatus.COMPLETED)


def _reopen_step(world: World, step: Step) -> Callable[[], Step]:
    return _set_status(world, step, TaskStatus.TODO)


@pytest.mark.parametrize("write", [_reopen_step, _add_action])
@pytest.mark.parametrize("close", [_complete_task, _update_to_completed])
def test_closing_a_task_holds_its_steps_and_actions(
    close: Callable[[World, Task], None],
    write: Callable[[World, Step], Callable[[], object]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Neither a Step opened again nor a new Action slips in before the closing is saved."""

    world = World()
    task = world.task()
    step = world.step(task, "Ticked", TaskStatus.COMPLETED)
    write_now = write(world, step)

    def meanwhile() -> TaskStatus:
        write_now()
        return world.get(task).status

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, meanwhile, after="_load")
        close(world, task)
        seen_after_the_write = started[0].result(timeout=WAIT_SECONDS)

    assert seen_after_the_write is TaskStatus.COMPLETED


def test_reopening_a_task_holds_its_steps(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    task = world.task()
    step = world.step(task, "Ticked", TaskStatus.COMPLETED)
    _complete_task(world, task)

    def meanwhile() -> TaskStatus:
        _reopen_step(world, step)()
        return world.get(task).status

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, meanwhile, after="_load")
        world.change(task, status=TaskStatus.TODO)
        seen_after_the_write = started[0].result(timeout=WAIT_SECONDS)

    assert seen_after_the_write is TaskStatus.TODO


def test_a_repeating_task_holds_its_steps_while_they_start_over(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A tick made meanwhile belongs to the next run, so it waits until that run has begun."""

    world = World()
    task = world.task(recurrence={"frequency": "weekly"})
    step = world.step(task, "Open")

    def meanwhile() -> datetime | None:
        _set_status(world, step, TaskStatus.COMPLETED)()
        return world.get(task).last_completed_at

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, meanwhile, after="_load")
        _complete_task(world, task)
        seen_after_the_write = started[0].result(timeout=WAIT_SECONDS)

    assert seen_after_the_write is not None


def _restore_trashed_step(world: World, step: Step) -> Callable[[], object]:
    hidden = world.step(world.get_by_id(step.task_id), "Trashed")
    trashed = world.container.lifecycle.trash(
        world.actor, RecordKind.STEP, hidden.id, version=hidden.version, idempotency_key=key()
    )
    return lambda: world.container.lifecycle.restore(
        world.actor, RecordKind.STEP, hidden.id, version=trashed.version, idempotency_key=key()
    )


@pytest.mark.parametrize("add", [_add_action, _restore_trashed_step])
def test_what_appears_while_deciding_stays_open_and_blocks_the_undo(
    add: Callable[[World, Step], Callable[[], object]], monkeypatch: pytest.MonkeyPatch
) -> None:
    world = World()
    task = world.task()
    step = world.step(task, "Open")
    write = add(world, step)

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, write)
        applied = world.decide(task, ReviewDecision.DONE)
        started[0].result(timeout=WAIT_SECONDS)

    rows = world.rows(task)
    appeared = [row["status"] for row in rows["actions"]] + [
        row["status"] for row in rows["steps"] if row["id"] != step.id
    ]
    assert appeared in (["open"], ["todo"])
    with pytest.raises(ConflictError) as refused:
        world.undo(applied.snapshot)
    assert refused.value.reason == "changed_since_decision"


def test_a_step_changed_while_undoing_is_not_overwritten(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    task = world.task()
    step = world.step(task, "Open")
    applied = world.decide(task, ReviewDecision.DONE)
    closed = world.container.steps.get_step(world.actor, step.id)

    with ThreadPoolExecutor(max_workers=1) as pool:
        write = _set_status(world, closed, TaskStatus.IN_PROGRESS)
        started = _meanwhile(world, monkeypatch, pool, write)
        world.undo(applied.snapshot)
        with pytest.raises(ConflictError) as refused:
            started[0].result(timeout=WAIT_SECONDS)

    assert refused.value.reason == "stale_version"
    assert world.container.steps.get_step(world.actor, step.id).status is TaskStatus.TODO


def test_of_two_concurrent_undos_exactly_one_writes(monkeypatch: pytest.MonkeyPatch) -> None:
    """The second starts after the first has checked the version and before it writes. No Steps,
    so only the Task's lock keeps them apart."""

    world = World()
    task = world.task()
    applied = world.decide(task, ReviewDecision.DONE)

    def attempt() -> str:
        try:
            world.undo(applied.snapshot)
        except ConflictError as error:
            return str(error.reason)
        return "undone"

    with ThreadPoolExecutor(max_workers=1) as pool:
        started = _meanwhile(world, monkeypatch, pool, attempt)
        first = attempt()
        second = started[0].result(timeout=WAIT_SECONDS)

    assert (first, second) == ("undone", "changed_since_decision")
    assert world.get(task).version == applied.task.version + 1


def test_overlapping_groups_of_25_in_opposite_order_do_not_deadlock() -> None:
    world = World()
    tasks = [world.task() for _ in range(26)]
    for task in tasks:
        world.step(task, "Open")
    before = [world.rows(task) for task in tasks]
    groups = [tasks[:25], tasks[1:][::-1]]
    world.clock.at = NOW
    second: list[Future[None]] = []

    with ThreadPoolExecutor(max_workers=1) as pool:

        def decide_and_undo(group: list[Task], halfway: Callable[[], None]) -> None:
            def work(session: TxSession) -> None:
                world.decisions.lock_in_session(session, world.actor, [t.id for t in group])
                applied: list[AppliedDecision] = []
                for task in group:
                    current = world.container.tasks.store.get_task(
                        session, world.actor.user_id, task.id
                    )
                    item = ReviewDecisionItem(task.id, current.version, ReviewDecision.DONE)
                    applied.append(world.decisions.apply_in_session(session, world.actor, item))
                    if len(applied) == 2:
                        halfway()
                for entry in applied:
                    world.decisions.undo_in_session(session, world.actor, entry.snapshot)

            world.run(work)

        def start_the_second() -> None:
            second.append(pool.submit(decide_and_undo, groups[1], lambda: None))
            _wait_until_done_or_blocked(second[0])

        decide_and_undo(groups[0], start_the_second)
        second[0].result(timeout=WAIT_SECONDS)

    assert [world.rows(task) for task in tasks] == before


def test_a_task_put_in_the_trash_after_the_decision_counts_as_changed() -> None:
    world = World()
    task = world.task()
    applied = world.decide(task, ReviewDecision.DONE)
    world.container.lifecycle.trash(
        world.actor,
        RecordKind.TASK,
        task.id,
        version=applied.task.version,
        idempotency_key=key(),
    )

    assert world.changed_since(applied.snapshot)
    with pytest.raises(ConflictError) as refused:
        world.undo(applied.snapshot)

    assert refused.value.reason == "changed_since_decision"


def test_another_owners_contact_cannot_be_waited_for() -> None:
    world = World()
    task = world.task()
    stranger = Actor(world.container.auth.provision_user("undo-contacts", "Other"), SCOPES)
    theirs = world.container.contacts.create(
        stranger, CreateContactCommand(display_name="Theirs"), key()
    ).id
    before = world.rows(task, everything=True)

    with pytest.raises(NotFoundError):
        world.decide(task, ReviewDecision.WAITING, waiting_on_contact_id=theirs)

    assert world.rows(task, everything=True) == before


def test_a_stale_version_and_an_archived_task_are_refused_without_a_write() -> None:
    world = World()
    task = world.task()
    world.change(task, title="Moved on")
    archived = world.task()
    world.decide(archived, ReviewDecision.ARCHIVE)
    before = (world.rows(task, everything=True), world.rows(archived, everything=True))

    stale = ReviewDecisionItem(task.id, task.version, ReviewDecision.DONE)
    with pytest.raises(ConflictError) as refused:
        world.run(lambda session: world.decisions.apply_in_session(session, world.actor, stale))
    again = ReviewDecisionItem(archived.id, archived.version + 1, ReviewDecision.KEEP)
    with pytest.raises(NotFoundError):
        world.run(lambda session: world.decisions.apply_in_session(session, world.actor, again))

    assert refused.value.reason == "stale_version"
    assert (world.rows(task, everything=True), world.rows(archived, everything=True)) == before


def test_undo_is_refused_when_the_earlier_contact_has_been_erased() -> None:
    world = World()
    old, new = world.contact("Old"), world.contact("New")
    task = world.change(world.task(), waiting_since=NOW, waiting_on_contact_id=old)
    applied = world.decide(task, ReviewDecision.WAITING, waiting_on_contact_id=new)
    lifecycle = world.container.lifecycle
    contact = world.container.contacts.get(world.actor, old)
    actor = replace(world.actor, scopes=world.actor.scopes | {"data:delete"})
    lifecycle.trash(actor, RecordKind.CONTACT, old, version=contact.version, idempotency_key=key())
    assert not world.changed_since(applied.snapshot), "a trashed Contact can be waited for"
    empty_trash(lifecycle, remove=True)

    with pytest.raises(ConflictError) as refused:
        world.undo(applied.snapshot)

    assert refused.value.reason == "changed_since_decision"


def test_deciding_and_undoing_need_the_write_scope_and_the_owner() -> None:
    world = World()
    task = world.task()
    reader = Actor(world.actor.user_id, frozenset({"tasks:read"}))
    stranger = Actor(world.container.auth.provision_user("undo-stranger", "Other"), SCOPES)
    with pytest.raises(PermissionDeniedError):
        world.decide(task, ReviewDecision.DONE, actor=reader)
    item = ReviewDecisionItem(task.id, task.version, ReviewDecision.DONE)
    with pytest.raises(NotFoundError):
        world.run(lambda session: world.decisions.apply_in_session(session, stranger, item))
    applied = world.decide(task, ReviewDecision.DONE)
    before = world.rows(task, everything=True)

    with pytest.raises(PermissionDeniedError):
        world.undo(applied.snapshot, actor=reader)
    with pytest.raises(NotFoundError):
        world.undo(applied.snapshot, actor=stranger)

    assert world.rows(task, everything=True) == before


def test_neither_the_snapshot_nor_the_logs_carry_the_owners_words(
    caplog: pytest.LogCaptureFixture,
) -> None:
    world = World()
    task = world.task(description="Private note about the errand")
    world.step(task, "Private step")
    caplog.set_level(logging.DEBUG)

    applied = world.decide(task, ReviewDecision.DONE)
    world.undo(applied.snapshot)

    stored = json.dumps(applied.snapshot.to_data())
    for words in (TITLE, "Private"):
        assert words not in stored
        assert words not in caplog.text


def test_kept_tasks_share_one_activity_entry_and_an_undone_decision_has_its_own() -> None:
    world = World()
    first, second = world.task(), world.task()
    seen = {e.id for e in world.container.activity.list_activity(world.actor, limit=100).items}
    items = [ReviewDecisionItem(t.id, t.version, ReviewDecision.KEEP) for t in (first, second)]

    def keep_all(session: TxSession) -> None:
        applied = [world.decisions.apply_in_session(session, world.actor, item) for item in items]
        world.decisions.record_kept_in_session(session, world.actor, applied)

    world.run(keep_all)
    done = world.decide(world.task(), ReviewDecision.ARCHIVE)
    world.undo(done.snapshot)

    operations = sorted(
        entry.operation
        for entry in world.container.activity.list_activity(world.actor, limit=100).items
        if entry.id not in seen
    )
    assert operations == ["archive_task", "create_task", "restore_task", "review_tasks"]


def test_a_review_recorded_in_the_stored_form_is_still_replayed() -> None:
    """The row is written by hand, as earlier releases wrote it: the payload has no waiting
    Contact and `previous` has its seven fields."""

    world = World()
    task = world.task()
    item = ReviewDecisionItem(task.id, task.version, ReviewDecision.WAITING)
    payload = {
        "items": [
            {
                "task_id": str(task.id),
                "expected_version": task.version,
                "decision": "waiting",
                "due_day": None,
                "follow_up_at": None,
            }
        ]
    }
    record = {
        "tasks": [
            {
                "id": str(task.id),
                "previous": {
                    "status": 2,
                    "due_at": "2026-04-01T23:59:00+02:00",
                    "waiting_since": None,
                    "follow_up_at": None,
                    "attention_requested": True,
                    "last_completed_at": None,
                    "archived_at": None,
                },
            }
        ]
    }
    payload_json = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    with _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])() as session:
        session.execute(
            text(
                "INSERT INTO sidekick.idempotency_operations (id, actor_id, operation,"
                " idempotency_key, payload_hash, result, created_at) VALUES"
                " (:id, :actor, 'review_tasks', 'stored-review-1', :hash,"
                " CAST(:result AS jsonb), now())"
            ),
            {
                "id": new_uuid7(),
                "actor": world.actor.user_id,
                "hash": sha256(payload_json.encode()).hexdigest(),
                "result": json.dumps(record),
            },
        )
        session.commit()

    replayed = world.container.task_bulk.review(
        world.actor, [item], idempotency_key="stored-review-1"
    )

    assert replayed[0].previous == {**record["tasks"][0]["previous"], "status": "blocked"}
    assert world.get(task).version == task.version
