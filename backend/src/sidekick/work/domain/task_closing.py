"""What completing a Task does to its Steps and Actions, and what reopening it undoes.

Completing a Task completes its open Steps and their open Actions at the same instant. A Step or
Action that was already done keeps its own time, so a reopening can tell what the completion
closed (done at the Task's completion time) from what was done before it.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from uuid import UUID

from sidekick.shared.types import UNSET
from sidekick.tasks.domain import OpenStep, TaskStatus
from sidekick.work.domain.ai_spec import Performer
from sidekick.work.domain.steps import Action, ActionStatus, Step


@dataclass(frozen=True, slots=True)
class StepsChanged:
    """The new versions of the Steps and Actions a completion or reopening changed."""

    steps: tuple[Step, ...] = ()
    actions: tuple[Action, ...] = ()


def open_with_actions(
    steps: Sequence[Step], actions_by_step: Mapping[UUID, Sequence[Action]]
) -> tuple[tuple[Step, ...], tuple[Action, ...]]:
    """What completing the Task closes: the open Steps, and the open Actions of those Steps."""

    open_steps = tuple(step for step in steps if step.status is not TaskStatus.COMPLETED)
    open_actions = tuple(
        action
        for step in open_steps
        for action in actions_by_step.get(step.id, ())
        if action.status is ActionStatus.OPEN
    )
    return open_steps, open_actions


def close_with_task(
    steps: Sequence[Step], actions_by_step: Mapping[UUID, Sequence[Action]], *, now: datetime
) -> StepsChanged:
    """The open Steps completed, and the open Actions of those Steps.

    A Step that is already done is left as it is, with its Actions. An AI Step no longer waits
    for the owner's attention, since the Task it belongs to is done.
    """

    open_steps, open_actions = open_with_actions(steps, actions_by_step)
    return StepsChanged(
        tuple(
            step.update(
                now=now,
                status=TaskStatus.COMPLETED,
                attention_requested=False if step.performer is Performer.AI else UNSET,
            )
            for step in open_steps
        ),
        tuple(action.complete(now=now) for action in open_actions),
    )


def reopen_with_task(
    steps: Sequence[Step],
    actions_by_step: Mapping[UUID, Sequence[Action]],
    *,
    completed_at: datetime,
    now: datetime,
) -> StepsChanged:
    """The Steps and Actions that were done at `completed_at` opened again.

    What was done earlier, or later by hand, stays done. Each Step comes back with the status it
    had before the completion closed it (to do when none was recorded).
    """

    reopened_steps: list[Step] = []
    reopened_actions: list[Action] = []
    for step in steps:
        if step.status is not TaskStatus.COMPLETED or step.completed_at != completed_at:
            continue
        reopened_steps.append(step.reopen(now=now))
        reopened_actions.extend(
            action.update(now=now, status=ActionStatus.OPEN)
            for action in actions_by_step.get(step.id, ())
            if action.status is ActionStatus.COMPLETED and action.updated_at == completed_at
        )
    return StepsChanged(tuple(reopened_steps), tuple(reopened_actions))


def reset_for_next_run(
    steps: Sequence[Step], actions_by_step: Mapping[UUID, Sequence[Action]], *, now: datetime
) -> StepsChanged:
    """Every Step to do again and every Action open again, for a repeating Task's next run.

    An AI Step no longer waits for the owner's attention: the run it was waiting on belongs
    to the run of the Task that just ended.
    """

    reset_steps: list[Step] = []
    reset_actions: list[Action] = []
    for step in steps:
        fresh = step.update(
            now=now,
            status=TaskStatus.TODO,
            attention_requested=False if step.performer is Performer.AI else UNSET,
        )
        if fresh is not step:
            reset_steps.append(fresh)
        reset_actions.extend(
            action.update(now=now, status=ActionStatus.OPEN)
            for action in actions_by_step.get(step.id, ())
            if action.status is ActionStatus.COMPLETED
        )
    return StepsChanged(tuple(reset_steps), tuple(reset_actions))


def restore_closed(
    steps: Sequence[Step],
    actions_by_step: Mapping[UUID, Sequence[Action]],
    *,
    open_steps: Sequence[OpenStep],
    open_action_ids: Sequence[UUID],
    now: datetime,
) -> StepsChanged:
    """The Steps and Actions a completion closed, with exactly the state they had before.

    Unlike `reopen_with_task` this works from what was recorded, so an AI Step also gets back
    that it waited for the owner's attention.
    """

    recorded = {state.id: state for state in open_steps}
    action_ids = set(open_action_ids)
    restored_steps = tuple(
        replace(
            step,
            status=state.status,
            completed_at=state.completed_at,
            status_before_completion=state.status_before_completion,
            attention_requested=state.attention_requested,
            updated_at=now,
            version=step.version + 1,
        )
        for step in steps
        if (state := recorded.get(step.id)) is not None
    )
    restored_actions = tuple(
        action.update(now=now, status=ActionStatus.OPEN)
        for step in steps
        for action in actions_by_step.get(step.id, ())
        if action.id in action_ids
    )
    return StepsChanged(restored_steps, restored_actions)
