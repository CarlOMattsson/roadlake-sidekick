"""Two owners with their own Tasks and a triage store, on the migrated test database."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from sidekick.api.app import create_container
from sidekick.shared.types import Actor, new_uuid7
from sidekick.tasks.domain.task import Task
from sidekick.triage.domain.basis import task_basis
from sidekick.triage.domain.codes import DecisionKind, RunState, Scope
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.risk import RULES_VERSION
from sidekick.triage.domain.run import TriageDecision, TriageRun
from sidekick.triage.persistence import SqlTriageStore
from tests.db import database_factory
from tests.support.settings import make_settings
from tests.support.triage import KEYS, NOW, assessment


class TriageWorld:
    """Two owners with their own Tasks in the migrated test database, and a triage store."""

    def __init__(self) -> None:
        factory = database_factory()
        self.factory = factory
        self.container = create_container(make_settings(), factory)
        self.owner = self.container.auth.provision_user("triage-owner", "Owner")
        self.other = self.container.auth.provision_user("triage-other", "Other")
        self.store = SqlTriageStore(factory)

    def actor(self, owner: UUID | None = None) -> Actor:
        scopes = frozenset({"tasks:read", "tasks:write", "contacts:read", "contacts:write"})
        return Actor(owner or self.owner, scopes)

    def task(self, title: str, owner: UUID | None = None) -> Task:
        return self.container.tasks.create(
            self.actor(owner), title=title, idempotency_key=f"triage-{title}-{new_uuid7()}"
        )

    def run(
        self, tasks: Sequence[Task], *, owner: UUID | None = None, now: datetime = NOW
    ) -> tuple[TriageRun, list[TriageItem]]:
        """A new run over `tasks`, stored with one open row each."""

        owner_id = owner or self.owner
        run = TriageRun.start(
            owner_id=owner_id,
            scope=Scope.ALL_OPEN,
            task_total=len(tasks),
            rules_version=RULES_VERSION,
            now=now,
        )
        rows = [
            TriageItem(
                id=new_uuid7(),
                run_id=run.id,
                owner_id=owner_id,
                task_id=task.id,
                task_version=task.version,
                task_basis=task_basis(KEYS.basis, task, trashed=False, steps=[], actions=[]),
                queue_position=position,
            )
            for position, task in enumerate(tasks)
        ]

        def create(session: Session) -> None:
            self.store.add_run(session, run)
            self.store.add_items(session, rows)

        self.store.transaction(create)
        return run, rows

    def save(self, row: TriageItem, expected_version: int) -> TriageItem:
        self.store.transaction(
            lambda session: self.store.save_item(session, row, expected_version=expected_version)
        )
        return row

    def propose(self, row: TriageItem, **changes: Any) -> TriageItem:
        written = row.propose(assessment(row.owner_id, **changes), now=NOW)
        return self.save(written, row.version)

    def ready(self, row: TriageItem) -> TriageRun:
        """The row's run as it is stored, seen as ready: what the domain asks for a decision."""

        run = self.store.transaction(
            lambda session: self.store.get_run(session, row.owner_id, row.run_id)
        )
        return replace(run, state=RunState.READY)

    def decide(self, row: TriageItem, *, reject: bool = False) -> tuple[TriageDecision, TriageItem]:
        decision = TriageDecision(
            new_uuid7(), row.run_id, row.owner_id, DecisionKind.SINGLE, 1, NOW
        )
        run = self.ready(row)
        decided = (
            row.reject(
                run=run,
                now=NOW,
                decision_id=decision.id,
                expected_version=row.version,
                task_basis=row.task_basis,
            )
            if reject
            else row.approve(
                run=run,
                now=NOW,
                decision_id=decision.id,
                expected_version=row.version,
                applied_task_version=2,
                previous={"status": "todo"},
            )
        )

        def write(session: Session) -> None:
            self.store.add_decision(session, decision)
            self.store.save_item(session, decided, expected_version=row.version)

        self.store.transaction(write)
        return decision, decided

    def read(self, row: TriageItem) -> TriageItem:
        return self.store.transaction(
            lambda session: self.store.get_item(session, row.owner_id, row.id)
        )
