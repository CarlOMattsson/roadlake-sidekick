"""Communication matters and their drafts survive an export and a restore into another owner: the
links to a contact, a project and a task follow the restored records, a trashed matter stays
trashed, and a link to a record that is not in the export comes back empty. A restore of a format 12
export leaves the target with none."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container, create_container
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.owner_export.document import export_checksum
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.shared.persistence.models import (
    CommunicationDraftRow,
    CommunicationItemRow,
    ContactRow,
    ProjectRow,
    TaskRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.communication_rows import insert_draft, insert_item
from tests.support.older_export_formats import as_format_12
from tests.support.settings import make_settings

SCOPES = frozenset(
    {
        "contacts:read",
        "contacts:write",
        "tasks:read",
        "tasks:write",
        "projects:read",
        "projects:write",
        "work:write",
    }
)
LINKED = "Answer the landlord"
TRASHED = "Chase the invoice"
PLAIN = "Ask about the parcel"
BODY = "Thanks, I will pay on Friday."
CHANGED = datetime(2026, 11, 29, 8, 30, tzinfo=UTC)
TRASH_STAMP = datetime(2026, 11, 30, 9, 0, tzinfo=UTC)


@dataclass
class Env:
    factory: sessionmaker[Session]
    owner: UUID
    target: UUID
    contact: UUID
    project: UUID
    task: UUID

    @property
    def store(self) -> StoreBase:
        return StoreBase(self.factory)

    def export(self) -> dict[str, Any]:
        return OwnerExportService(self.store).export(Actor(self.owner, frozenset()))

    def restore(self, document: dict[str, Any]) -> None:
        plan = build_restore_plan(document, self.target)
        assert plan.status == "ready", plan.unresolved_references
        OwnerRestoreService(self.store).restore(
            document,
            target_owner_id=self.target,
            expected_plan_checksum=plan.plan_checksum,
            refold=False,
        )

    def items(self, owner: UUID) -> dict[str, CommunicationItemRow]:
        def read(session: Session) -> dict[str, CommunicationItemRow]:
            rows = session.scalars(
                select(CommunicationItemRow).where(CommunicationItemRow.owner_id == owner)
            ).all()
            session.expunge_all()
            return {row.title: row for row in rows}

        return self.store.transaction(read)

    def drafts(self, owner: UUID) -> list[CommunicationDraftRow]:
        def read(session: Session) -> list[CommunicationDraftRow]:
            rows = list(
                session.scalars(
                    select(CommunicationDraftRow).where(CommunicationDraftRow.owner_id == owner)
                ).all()
            )
            session.expunge_all()
            return rows

        return self.store.transaction(read)

    def target_ids(self, row_type: Any) -> UUID:
        return self.store.transaction(
            lambda s: s.scalars(select(row_type.id).where(row_type.owner_id == self.target)).one()
        )


@pytest.fixture
def env() -> Env:
    factory = database_factory()
    container: Container = create_container(make_settings(), factory)
    owner = container.auth.provision_user("communications-restore-source", "Source")
    target = container.auth.provision_user("communications-restore-target", "Target")
    actor = Actor(owner, SCOPES)
    contact = container.contacts.create(
        actor, CreateContactCommand("Anna Svensson"), f"k-{uuid4()}"
    ).id
    domain = container.contexts.create_domain(
        actor, name="Home", description=None, idempotency_key=f"k-{uuid4()}"
    )
    project = container.projects.create(
        actor, title="Rent", domain_id=domain.id, idempotency_key=f"k-{uuid4()}"
    ).id
    task = container.tasks.create(
        actor, title="Pay deposit", project_id=project, idempotency_key=f"k-{uuid4()}"
    ).id

    def seed(session: Session) -> None:
        connection = session.connection()
        who = str(owner)
        linked = insert_item(
            connection,
            who,
            title=LINKED,
            note="Waiting on figures.",
            attention="owner",
            responsibility="owner",
            follow_up_on="2026-12-05",
            contact_id=str(contact),
            project_id=str(project),
            task_id=str(task),
            version=5,
            changed_at=CHANGED,
        )
        insert_draft(connection, who, linked, destination_label="Email", version=3)
        trashed = insert_item(connection, who, title=TRASHED, trashed_at=TRASH_STAMP)
        insert_draft(connection, who, trashed)
        insert_item(connection, who, title=PLAIN, state="resolved", resolved_at=CHANGED)

    StoreBase(factory).transaction(seed)
    return Env(factory, owner, target, contact, project, task)


@pytest.mark.integration
def test_a_restore_carries_each_matter_and_its_draft_with_the_links_remapped(env: Env) -> None:
    document = env.export()
    counts = document["manifest"]["collection_counts"]
    assert (counts["communication_items"], counts["communication_drafts"]) == (3, 2)

    env.restore(document)

    source, restored = env.items(env.owner), env.items(env.target)
    assert set(restored) == {LINKED, TRASHED, PLAIN}
    linked = restored[LINKED]
    assert linked.id != source[LINKED].id
    assert linked.owner_id == env.target
    assert linked.contact_id == env.target_ids(ContactRow) != env.contact
    assert linked.project_id == env.target_ids(ProjectRow) != env.project
    assert linked.task_id == env.target_ids(TaskRow) != env.task
    assert (linked.version, linked.changed_at) == (5, CHANGED)
    assert (linked.attention, linked.responsibility, linked.note) == (
        "owner",
        "owner",
        "Waiting on figures.",
    )
    assert restored[PLAIN].state == "resolved"
    assert restored[PLAIN].resolved_at == CHANGED
    # The source is as it was.
    assert len(env.items(env.owner)) == 3


@pytest.mark.integration
def test_each_restored_matter_has_its_one_draft_and_the_trash_stamp_is_kept(env: Env) -> None:
    env.restore(env.export())

    restored = env.items(env.target)
    drafts = env.drafts(env.target)
    assert sorted(draft.item_id for draft in drafts) == sorted(
        [restored[LINKED].id, restored[TRASHED].id]
    )
    by_item = {draft.item_id: draft for draft in drafts}
    draft = by_item[restored[LINKED].id]
    assert (draft.body, draft.destination_label, draft.version) == (BODY, "Email", 3)
    assert draft.owner_id == env.target
    assert restored[TRASHED].trashed_at == TRASH_STAMP
    assert restored[LINKED].trashed_at is None
    assert {d.id for d in drafts}.isdisjoint({d.id for d in env.drafts(env.owner)})


@pytest.mark.integration
def test_a_link_to_a_task_that_is_not_in_the_export_comes_back_empty(env: Env) -> None:
    document = env.export()
    linked = next(
        row for row in document["collections"]["communication_items"] if row["title"] == LINKED
    )
    linked["task_id"] = str(uuid4())
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)

    plan = build_restore_plan(document, env.target)
    assert plan.status == "ready", plan.unresolved_references
    assert any(warning.startswith("1 link(s)") for warning in plan.warnings)
    env.restore(document)

    restored = env.items(env.target)[LINKED]
    assert restored.task_id is None
    assert restored.contact_id == env.target_ids(ContactRow)
    assert restored.project_id == env.target_ids(ProjectRow)


@pytest.mark.integration
def test_a_format_12_export_restores_and_leaves_the_target_without_matters(env: Env) -> None:
    env.restore(as_format_12(env.export()))

    assert env.items(env.target) == {}
    assert env.drafts(env.target) == []
    assert len(env.items(env.owner)) == 3
