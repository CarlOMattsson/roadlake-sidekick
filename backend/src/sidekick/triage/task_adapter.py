"""The Tasks as a triage run sees them, through the Task use cases and their store.

A flat module beside the use cases, as `automations/effect_applier.py` is: the application names
what it needs (`application/ports.py`) and this is where another context's use cases meet it.
Every write is `TaskDecisionService` in the caller's transaction, so the Task, its audit rows and
the triage row commit or roll back together.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from datetime import datetime, tzinfo
from typing import Any, Protocol, cast
from uuid import UUID

from sidekick.automations.domain.fingerprints import keyed_hash
from sidekick.contacts.domain.contact import Contact
from sidekick.priorities.domain import Tier
from sidekick.shared.errors import NotFoundError
from sidekick.shared.types import Actor, TxSession
from sidekick.tasks.application.decisions import (
    AppliedDecision,
    DecisionSnapshot,
    TaskDecisionService,
)
from sidekick.tasks.application.models import ReviewDecisionItem
from sidekick.tasks.application.review import MAX_REVIEW_CANDIDATES
from sidekick.tasks.application.service import TaskService
from sidekick.tasks.domain import Task
from sidekick.triage.application.ports import AppliedChange, TaskChange, TaskState
from sidekick.triage.domain.basis import TriageKeys
from sidekick.work.domain import Action

MAX_LINKED_CONTACTS = 20
_PROJECTS_READ = "projects:read"
_CONTACTS_READ = "contacts:read"


class ContactReader(Protocol):
    def get_contact(
        self, session: TxSession, owner_id: UUID, contact_id: UUID, include_archived: bool = False
    ) -> Contact: ...
    def list_task_contacts(
        self, session: TxSession, owner_id: UUID, task_id: UUID, limit: int
    ) -> list[Contact]: ...


class ActionReader(Protocol):
    def list_actions_for_steps(
        self, session: TxSession, owner_id: UUID, step_ids: tuple[UUID, ...]
    ) -> dict[UUID, list[Action]]: ...


class TriageTaskAdapter:
    def __init__(
        self, tasks: TaskService, contacts: ContactReader, actions: ActionReader, keys: TriageKeys
    ) -> None:
        self.actions = actions
        self.tasks = tasks
        self.store = tasks.store
        self.contacts = contacts
        self.decisions = TaskDecisionService(
            tasks, digest=lambda content: keyed_hash(keys.basis, "triage_decision", content)
        )

    @property
    def timezone(self) -> tzinfo:
        return self.tasks.owner_timezone

    @property
    def open_task_limit(self) -> int:
        return MAX_REVIEW_CANDIDATES

    def open_tasks(
        self, session: TxSession, actor: Actor, *, reviewed_before: datetime
    ) -> tuple[list[Task], bool]:
        # One more than a listing holds, to tell a full one from a cut one.
        candidates = self.store.list_review_candidates(
            session,
            actor.user_id,
            reviewed_before=reviewed_before,
            limit=MAX_REVIEW_CANDIDATES + 1,
        )
        tasks = self.tasks.with_derived_domains(
            session, actor, [candidate.task for candidate in candidates[:MAX_REVIEW_CANDIDATES]]
        )
        return tasks, len(candidates) > MAX_REVIEW_CANDIDATES

    def readable(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
        ids = tuple(set(task_ids))
        return {task.id for task in self.store.list_tasks_by_ids(session, actor.user_id, ids)}

    def hold(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> set[UUID]:
        # Not `lock`: that one is for a write, and recording a verdict writes no Task.
        return self.store.lock_tasks(session, actor.user_id, task_ids)

    def require_place(
        self,
        session: TxSession,
        actor: Actor,
        *,
        project_id: UUID | None,
        domain_id: UUID | None,
    ) -> None:
        if project_id is not None:
            self.store.get_project(session, actor.user_id, project_id, include_archived=True)
        if domain_id is not None:
            self.store.get_domain(session, actor.user_id, domain_id)

    def read(
        self, session: TxSession, actor: Actor, task_ids: Collection[UUID]
    ) -> dict[UUID, TaskState]:
        ids = tuple(set(task_ids))
        steps = self.store.list_steps_for_tasks(session, actor.user_id, ids, include_archived=True)
        live = tuple(
            step.id for of_task in steps.values() for step in of_task if step.archived_at is None
        )
        actions = self.actions.list_actions_for_steps(session, actor.user_id, live)
        return {
            task.id: TaskState(
                task,
                tuple(steps.get(task.id, ())),
                tuple(
                    action for step in steps.get(task.id, ()) for action in actions.get(step.id, ())
                ),
            )
            for task in self.store.list_tasks_by_ids(session, actor.user_id, ids)
        }

    def names(
        self, session: TxSession, actor: Actor, tasks: Sequence[Task]
    ) -> tuple[dict[UUID, str], dict[UUID, str]]:
        if _PROJECTS_READ not in actor.scopes or not tasks:
            return {}, {}
        placed = self.tasks.with_derived_domains(session, actor, tasks)
        titles = self.store.project_titles(
            session,
            actor.user_id,
            tuple({task.project_id for task in placed if task.project_id is not None}),
        )
        domains = self.store.domain_names(
            session,
            actor.user_id,
            tuple({task.derived_domain_id for task in placed if task.derived_domain_id}),
        )
        by_task = {
            task.id: domains[task.derived_domain_id]
            for task in placed
            if task.derived_domain_id is not None and task.derived_domain_id in domains
        }
        return titles, by_task

    def on_priority_board(
        self, session: TxSession, actor: Actor, task_ids: Collection[UUID]
    ) -> set[UUID]:
        tiers = self.store.priority_tiers(session, actor.user_id, list(task_ids))
        return {task_id for task_id, tier in tiers.items() if tier is not Tier.NOT_NOW}

    def linked_contacts(
        self, session: TxSession, actor: Actor, task_id: UUID
    ) -> list[tuple[UUID, str]]:
        if _CONTACTS_READ not in actor.scopes:
            return []
        linked = self.contacts.list_task_contacts(
            session, actor.user_id, task_id, MAX_LINKED_CONTACTS
        )
        return [(contact.id, contact.display_name) for contact in linked]

    def contact_name(self, session: TxSession, actor: Actor, contact_id: UUID) -> str | None:
        if _CONTACTS_READ not in actor.scopes:
            return None
        try:
            contact = self.contacts.get_contact(
                session, actor.user_id, contact_id, include_archived=True
            )
        except NotFoundError:
            return None
        return contact.display_name

    def contact_exists(self, session: TxSession, actor: Actor, contact_id: UUID) -> bool:
        return self.store.contact_exists(session, actor.user_id, contact_id)

    def lock(self, session: TxSession, actor: Actor, task_ids: Collection[UUID]) -> None:
        self.decisions.lock_in_session(session, actor, task_ids)

    def apply(
        self,
        session: TxSession,
        actor: Actor,
        change: TaskChange,
        *,
        correlation_id: str | None,
    ) -> AppliedChange:
        applied = self.decisions.apply_in_session(
            session,
            actor,
            ReviewDecisionItem(
                task_id=change.task_id,
                expected_version=change.expected_version,
                decision=change.decision,
                due_day=change.due_day,
                follow_up_at=change.follow_up_at,
                waiting_on_contact_id=change.waiting_on_contact_id,
            ),
            correlation_id=correlation_id,
        )
        return AppliedChange(applied.task.version, applied.snapshot.to_data(), applied)

    def record_kept(
        self,
        session: TxSession,
        actor: Actor,
        changes: Sequence[AppliedChange],
        *,
        correlation_id: str | None,
    ) -> None:
        self.decisions.record_kept_in_session(
            session,
            actor,
            [cast(AppliedDecision, change.record) for change in changes],
            correlation_id=correlation_id,
        )

    def changed_since(self, session: TxSession, actor: Actor, previous: dict[str, Any]) -> bool:
        return self.decisions.changed_since(session, actor, DecisionSnapshot.from_data(previous))

    def undo(
        self,
        session: TxSession,
        actor: Actor,
        previous: dict[str, Any],
        *,
        correlation_id: str | None,
    ) -> None:
        self.decisions.undo_in_session(
            session,
            actor,
            DecisionSnapshot.from_data(previous),
            correlation_id=correlation_id,
        )
