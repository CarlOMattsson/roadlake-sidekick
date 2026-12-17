"""A completed Step remembers its earlier status, and reopening gives it back (no database)."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from sidekick.shared.errors import ValidationError
from sidekick.shared.types import new_uuid7
from sidekick.tasks.domain import TaskStatus
from sidekick.work.domain import Step
from sidekick.work.domain.task_closing import close_with_task, reopen_with_task

NOW = datetime(2026, 12, 1, 9, 0, tzinfo=UTC)
LATER = NOW + timedelta(hours=1)
OPEN_STATUSES = (TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.BLOCKED)


def make_step(status: TaskStatus = TaskStatus.TODO) -> Step:
    step = Step(
        id=new_uuid7(),
        owner_id=new_uuid7(),
        task_id=new_uuid7(),
        title="A step",
        status=TaskStatus.TODO,
        position=0,
        due_at=None,
        attention_requested=False,
        created_at=NOW,
        updated_at=NOW,
    )
    return step if status is TaskStatus.TODO else step.update(now=NOW, status=status)


@pytest.mark.parametrize("earlier", OPEN_STATUSES)
def test_completing_a_step_keeps_what_it_was_and_reopening_gives_it_back(
    earlier: TaskStatus,
) -> None:
    ticked = make_step(earlier).complete(now=LATER)
    updated = make_step(earlier).update(now=LATER, status=TaskStatus.COMPLETED)
    for done in (ticked, updated):
        assert done.status is TaskStatus.COMPLETED
        assert done.status_before_completion is earlier

        reopened = done.reopen(now=LATER)

        assert reopened.status is earlier
        assert reopened.completed_at is None
        assert reopened.status_before_completion is None
        assert reopened.version == done.version + 1


def test_a_completed_step_without_a_record_reopens_as_to_do() -> None:
    done = make_step(TaskStatus.IN_PROGRESS).complete(now=LATER)
    unrecorded = replace(done, status_before_completion=None)

    assert unrecorded.reopen(now=LATER).status is TaskStatus.TODO
    assert unrecorded.reopened_status() is TaskStatus.TODO


def test_reopening_a_step_that_is_not_completed_changes_nothing() -> None:
    step = make_step(TaskStatus.BLOCKED)

    assert step.reopen(now=LATER) is step


def test_the_earlier_status_is_dropped_when_the_step_is_opened_in_any_way() -> None:
    done = make_step(TaskStatus.BLOCKED).complete(now=LATER)

    by_hand = done.update(now=LATER, status=TaskStatus.IN_PROGRESS)

    assert by_hand.status is TaskStatus.IN_PROGRESS
    assert by_hand.status_before_completion is None


def test_an_earlier_status_of_completed_is_refused() -> None:
    done = make_step().complete(now=LATER)

    with pytest.raises(ValidationError):
        replace(done, status_before_completion=TaskStatus.COMPLETED)


def test_each_step_of_a_completed_task_comes_back_with_its_own_status() -> None:
    steps = [make_step(status) for status in OPEN_STATUSES]
    already_done = make_step().complete(now=NOW - timedelta(days=1))

    closed = close_with_task([*steps, already_done], {}, now=LATER)
    assert {s.status_before_completion for s in closed.steps} == set(OPEN_STATUSES)
    assert already_done not in closed.steps

    reopened = reopen_with_task(
        closed.steps, {}, completed_at=LATER, now=LATER + timedelta(hours=1)
    )

    assert [s.status for s in reopened.steps] == [s.status_before_completion for s in closed.steps]
    assert {s.status for s in reopened.steps} == set(OPEN_STATUSES)
