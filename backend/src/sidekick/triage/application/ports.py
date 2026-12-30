"""What the triage use cases need from storage and from the Task use cases."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date, datetime, tzinfo
from typing import Any, Protocol
from uuid import UUID

from sidekick.shared.types import (
    Actor,
    AuditingStore,
    IdempotentStore,
    TransactionalStore,
    TxSession,
)
from sidekick.tasks.domain import Task
from sidekick.tasks.domain.review import ReviewDecision
from sidekick.triage.domain.codes import Chapter, ItemState
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.run import TriageDecision, TriageRun
from sidekick.triage.domain.submission import RejectedProposal
from sidekick.work.domain import Action, Step


@dataclass(frozen=True, slots=True)
class TaskState:
    """A Task that can be read now, with its Steps that are not in the trash, archived included,
    and the live Actions of those that are not archived."""

    task: Task
    steps: tuple[Step, ...] = ()
    actions: tuple[Action, ...] = ()


@dataclass(frozen=True, slots=True)
class TaskChange:
    """One decision to carry out on a Task at the version read under lock."""

    task_id: UUID
    expected_version: int
    decision: ReviewDecision
    due_day: date | None = None
    follow_up_at: datetime | None = None
    waiting_on_contact_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class AppliedChange:
    task_version: int
    previous: dict[str, Any]
    """What undoes the change: ids, codes, times and flags, never text."""
    record: object
    """What `record_kept` needs, in the form of the Task side; only the adapter reads it."""


@dataclass(frozen=True, slots=True)
class ChangeEvent:
    """An audit row as the change poll reads it."""

    id: UUID
    target_type: str
    target_id: UUID
    occurred_at: datetime


class TriageStorePort(TransactionalStore, IdempotentStore, AuditingStore, Protocol):
    def add_run(self, session: TxSession, run: TriageRun) -> None: ...
    def get_run(
        self, session: TxSession, owner_id: UUID, run_id: UUID, *, lock: bool = False
    ) -> TriageRun: ...
    def find_open_run(
        self, session: TxSession, owner_id: UUID, *, lock: bool = False
    ) -> TriageRun | None: ...
    def latest_run(self, session: TxSession, owner_id: UUID) -> TriageRun | None: ...
    def save_run(self, session: TxSession, run: TriageRun, *, expected_version: int) -> None: ...
    def add_items(self, session: TxSession, items: Sequence[TriageItem]) -> None: ...
    def get_item(
        self, session: TxSession, owner_id: UUID, item_id: UUID, *, lock: bool = False
    ) -> TriageItem: ...
    def items_around(
        self,
        session: TxSession,
        owner_id: UUID,
        run_id: UUID,
        *,
        task_ids: Collection[UUID],
        merging_into: Collection[UUID],
    ) -> list[TriageItem]: ...
    def list_items(
        self,
        session: TxSession,
        owner_id: UUID,
        run_id: UUID,
        *,
        chapter: Chapter | None = None,
        part: int | None = None,
        decision_id: UUID | None = None,
        item_ids: Collection[UUID] | None = None,
        lock: bool = False,
    ) -> list[TriageItem]: ...
    def items_to_investigate(
        self,
        session: TxSession,
        owner_id: UUID,
        run_id: UUID,
        *,
        pass_number: int,
        limit: int | None,
    ) -> list[TriageItem]: ...
    def count_to_investigate(
        self, session: TxSession, owner_id: UUID, run_id: UUID, *, pass_number: int
    ) -> int: ...
    def save_item(self, session: TxSession, item: TriageItem, *, expected_version: int) -> None: ...
    def save_items(self, session: TxSession, items: Sequence[tuple[TriageItem, int]]) -> None: ...
    def state_counts(
        self, session: TxSession, owner_id: UUID, run_id: UUID
    ) -> dict[ItemState, int]: ...
    def rejected_proposals(
        self, session: TxSession, owner_id: UUID, task_ids: Collection[UUID]
    ) -> dict[UUID, list[RejectedProposal]]: ...
    def earlier_open_task_ids(
        self, session: TxSession, owner_id: UUID, run_id: UUID, task_ids: Collection[UUID]
    ) -> set[UUID]: ...
    def add_decision(self, session: TxSession, decision: TriageDecision) -> None: ...
    def get_decision(
        self, session: TxSession, owner_id: UUID, decision_id: UUID, *, lock: bool = False
    ) -> TriageDecision: ...
    def save_decision(
        self, session: TxSession, decision: TriageDecision, *, expected_version: int
    ) -> None: ...
    def changes_since(
        self, session: TxSession, owner_id: UUID, since: datetime, limit: int
    ) -> list[ChangeEvent]: ...


class TriageTasks(Protocol):
    """The Tasks as a run sees and changes them, in the caller's transaction.

    Every write goes through the Task use cases (`sidekick.triage.task_adapter`).
    """

    @property
    def timezone(self) -> tzinfo: ...
    @property
    def open_task_limit(self) -> int:
        """The most open Tasks one listing holds."""
        ...

    def open_tasks(
        self, session: TxSession, actor: Actor, *, reviewed_before: datetime
    ) -> tuple[list[Task], bool]:
        """The open Tasks not reviewed after the moment given, with their derived Domain, and
        whether there are more than the listing holds."""
        ...

    def readable(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
        """Which of the Tasks can be read now."""
        ...

    def hold(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
        """Keep these Tasks as they are until the commit, while a verdict on them is recorded.
        Answers which of them are the owner's, trashed ones included."""
        ...

    def require_place(
        self,
        session: TxSession,
        actor: Actor,
        *,
        project_id: UUID | None,
        domain_id: UUID | None,
    ) -> None:
        """Raise `NotFoundError` unless a Project or Domain named is the owner's."""
        ...

    def read(
        self, session: TxSession, actor: Actor, task_ids: Collection[UUID]
    ) -> dict[UUID, TaskState]:
        """Those of the Tasks that can be read now; a trashed or erased one is left out."""
        ...

    def names(
        self, session: TxSession, actor: Actor, tasks: Sequence[Task]
    ) -> tuple[dict[UUID, str], dict[UUID, str]]:
        """Project titles by Project id and Domain names by Task id; empty without
        `projects:read`."""
        ...

    def on_priority_board(
        self, session: TxSession, actor: Actor, task_ids: Collection[UUID]
    ) -> set[UUID]: ...
    def linked_contacts(
        self, session: TxSession, actor: Actor, task_id: UUID
    ) -> list[tuple[UUID, str]]: ...
    def contact_name(self, session: TxSession, actor: Actor, contact_id: UUID) -> str | None: ...
    def contact_exists(self, session: TxSession, actor: Actor, contact_id: UUID) -> bool: ...
    def lock(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> None: ...
    def apply(
        self,
        session: TxSession,
        actor: Actor,
        change: TaskChange,
        *,
        correlation_id: str | None,
    ) -> AppliedChange: ...
    def record_kept(
        self,
        session: TxSession,
        actor: Actor,
        changes: Sequence[AppliedChange],
        *,
        correlation_id: str | None,
    ) -> None:
        """One activity entry for the Tasks among `changes` that were kept as they were. Call it
        once for all the changes of one decision."""
        ...

    def changed_since(self, session: TxSession, actor: Actor, previous: dict[str, Any]) -> bool: ...
    def undo(
        self,
        session: TxSession,
        actor: Actor,
        previous: dict[str, Any],
        *,
        correlation_id: str | None,
    ) -> None: ...
