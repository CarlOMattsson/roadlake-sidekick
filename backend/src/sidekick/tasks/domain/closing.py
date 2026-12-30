"""The port through which completing or reopening a Task carries its Steps and Actions along.

Task use cases depend on this protocol, not on the Work application layer; the composition root
injects the implementation, which runs in the command's own transaction.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from sidekick.shared.types import TxSession

from .task import Task, TaskStatus


@dataclass(frozen=True, slots=True)
class StepsMoved:
    """How many Steps and Actions a command closed, opened again or reset, and which Steps."""

    steps: int = 0
    actions: int = 0
    step_ids: tuple[UUID, ...] = ()

    def __bool__(self) -> bool:
        return bool(self.steps or self.actions)


@dataclass(frozen=True, slots=True)
class OpenStep:
    """What a completion changes on an open Step, as it is before."""

    id: UUID
    status: TaskStatus
    completed_at: datetime | None
    status_before_completion: TaskStatus | None
    attention_requested: bool


@dataclass(frozen=True, slots=True)
class StepsCheckpoint:
    """A Task's live Steps and Actions at one moment.

    `open_steps` and `open_action_ids` are what completing the Task would close; `digest` covers
    the ids and versions of all of them, so it differs as soon as any is added, changed or removed.
    """

    open_steps: tuple[OpenStep, ...] = ()
    open_action_ids: tuple[UUID, ...] = ()
    digest: str = ""


class TaskStepCloser(Protocol):
    def close(
        self,
        session: TxSession,
        /,
        *,
        actor_id: UUID,
        task: Task,
        now: datetime,
        correlation_id: str | None = None,
    ) -> StepsMoved:
        """Complete the open Steps of `task`, and their open Actions, as of `now`."""
        ...

    def reopen(
        self,
        session: TxSession,
        /,
        *,
        actor_id: UUID,
        task: Task,
        now: datetime,
        correlation_id: str | None = None,
    ) -> StepsMoved:
        """Open again what the completion of `task` (as it stood when completed) closed."""
        ...

    def reset(
        self,
        session: TxSession,
        /,
        *,
        actor_id: UUID,
        task: Task,
        now: datetime,
        correlation_id: str | None = None,
    ) -> StepsMoved:
        """Start the Steps and Actions of a repeating `task` over for its next run."""
        ...

    def lock(self, session: TxSession, /, *, task: Task) -> None:
        """Lock the Steps and Actions of `task`, whose row the caller has locked.

        Without it another session can change them between a read and the write built on it.
        """
        ...

    def checkpoint(self, session: TxSession, /, *, task: Task) -> StepsCheckpoint:
        """The live Steps and Actions of `task` as they are now."""
        ...

    def restore(
        self,
        session: TxSession,
        /,
        *,
        actor_id: UUID,
        task: Task,
        open_steps: tuple[OpenStep, ...],
        open_action_ids: tuple[UUID, ...],
        now: datetime,
        correlation_id: str | None = None,
    ) -> StepsMoved:
        """Give these Steps and Actions, closed by a completion, exactly their earlier state."""
        ...

    def has_active_run(self, session: TxSession, /, *, task: Task) -> bool:
        """Whether an AI Step of `task` has a queued or running run, which closing would cancel."""
        ...
