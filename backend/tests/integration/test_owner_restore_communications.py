"""Communication matters and their drafts survive an export and a restore into another owner: the
links to a contact, a project and a task follow the restored records, so do a matter's source
pointer and its review, a trashed matter stays trashed, and a link to a record that is not in the
export comes back empty. A restore of a format 12 export leaves the target with none, and the
temporary source text is never in the export."""

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container, create_container
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.owner_export.document import export_checksum
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.references.persistence import ExternalReferenceRow
from sidekick.shared.persistence.models import (
    CommunicationDraftRow,
    CommunicationItemRow,
    CommunicationReviewRow,
    ContactRow,
    ProjectRow,
    TaskRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.automation_rows import Sql, insert_row
from tests.support.communication_rows import (
    approve_draft,
    insert_delivery,
    insert_draft,
    insert_item,
)
from tests.support.older_export_formats import as_format_12, as_format_13, as_format_16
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
SCOPE = "Direct messages and two channels"
SENTINEL = "SOURCE-TEXT-SENTINEL-7f3a9c"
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
    reference: UUID
    review: UUID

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

    def reviews(self, owner: UUID) -> list[CommunicationReviewRow]:
        def read(session: Session) -> list[CommunicationReviewRow]:
            rows = list(
                session.scalars(
                    select(CommunicationReviewRow).where(CommunicationReviewRow.owner_id == owner)
                ).all()
            )
            session.expunge_all()
            return rows

        return self.store.transaction(read)

    def context_rows(self, owner: UUID) -> int:
        return self.store.transaction(
            lambda s: s.execute(
                text(
                    "SELECT count(*) FROM sidekick.communication_source_context "
                    "WHERE owner_id = :owner"
                ),
                {"owner": owner},
            ).scalar_one()
        )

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

    reference, review = uuid4(), uuid4()

    def seed(session: Session) -> None:
        connection = session.connection()
        who = str(owner)
        insert_row(
            connection,
            "external_references",
            {
                "id": str(reference),
                "owner_id": who,
                "kind": "mail",
                "provider": "google_gmail",
                "account_ref": "work",
                "external_id": "thread-1",
                "title": "Deposit thread",
                "snapshot_at": Sql("now()"),
                "source": "claude_connector",
                "version": 1,
                "created_at": Sql("now()"),
                "updated_at": Sql("now()"),
            },
        )
        insert_row(
            connection,
            "communication_reviews",
            {
                "id": str(review),
                "owner_id": who,
                "source_kind": "gmail",
                "account_label": "Gmail work",
                "started_at": CHANGED,
                "window_from": datetime(2026, 11, 22, 8, 0, tzinfo=UTC),
                "window_to": CHANGED,
                "scope_note": SCOPE,
                "item_count": 4,
            },
        )
        linked = insert_item(
            connection,
            who,
            title=LINKED,
            source_kind="gmail",
            account_label="Gmail work",
            source_reference_id=str(reference),
            last_checked_at=CHANGED,
            review_id=str(review),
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
        insert_item(
            connection,
            who,
            title=PLAIN,
            state="resolved",
            resolved_at=CHANGED,
            resolution="answered",
        )
        # The temporary source text sits in an unlogged table and is never exported.
        insert_row(
            connection,
            "communication_source_context",
            {
                "id": str(uuid4()),
                "owner_id": who,
                "item_id": linked,
                "kind": "excerpt",
                "content": SENTINEL,
                "source_kind": "gmail",
                "observed_at": Sql("now()"),
                "created_at": Sql("now()"),
                "expires_at": Sql("now() + interval '1 hour'"),
            },
        )

    StoreBase(factory).transaction(seed)
    return Env(factory, owner, target, contact, project, task, reference, review)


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
    assert restored[PLAIN].resolution == "answered"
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


@pytest.mark.integration
def test_the_source_pointer_and_the_review_of_a_matter_follow_the_restored_records(
    env: Env,
) -> None:
    document = env.export()
    counts = document["manifest"]["collection_counts"]
    assert (counts["communication_reviews"], counts["external_references"]) == (1, 1)

    env.restore(document)

    restored = env.items(env.target)[LINKED]
    [review] = env.reviews(env.target)
    assert restored.source_reference_id == env.target_ids(ExternalReferenceRow) != env.reference
    assert restored.review_id == review.id != env.review
    assert (restored.source_kind, restored.account_label) == ("gmail", "Gmail work")
    assert restored.last_checked_at == CHANGED
    assert review.owner_id == env.target
    assert (review.source_kind, review.scope_note, review.item_count) == ("gmail", SCOPE, 4)
    assert review.window_to == CHANGED
    # A matter without a source is a manual one.
    assert env.items(env.target)[TRASHED].source_kind == "manual"
    assert env.items(env.target)[TRASHED].review_id is None
    assert len(env.reviews(env.owner)) == 1


@pytest.mark.integration
def test_a_pointer_or_review_that_is_not_in_the_export_comes_back_empty_and_keeps_the_source(
    env: Env,
) -> None:
    document = env.export()
    document["collections"]["communication_reviews"] = []
    document["collections"]["external_references"] = []
    document["manifest"] = {
        "collection_counts": {
            **document["manifest"]["collection_counts"],
            "communication_reviews": 0,
            "external_references": 0,
        }
    }
    document["manifest"]["sha256"] = export_checksum(document)

    plan = build_restore_plan(document, env.target)
    assert plan.status == "ready", plan.unresolved_references
    assert any(warning.startswith("2 link(s)") for warning in plan.warnings)
    env.restore(document)

    restored = env.items(env.target)[LINKED]
    assert (restored.source_reference_id, restored.review_id) == (None, None)
    assert (restored.source_kind, restored.account_label) == ("gmail", "Gmail work")
    assert env.reviews(env.target) == []


@pytest.mark.integration
def test_the_temporary_source_text_is_never_in_the_export_document(env: Env) -> None:
    assert env.context_rows(env.owner) == 1

    document = env.export()

    assert SENTINEL not in json.dumps(document, ensure_ascii=False)
    assert "communication_source_context" not in document["collections"]
    assert "communication_source_context" in document["excluded"]
    env.restore(document)
    assert env.context_rows(env.target) == 0


@pytest.mark.integration
def test_a_format_13_export_restores_its_matters_as_manual_ones_without_reviews(env: Env) -> None:
    env.restore(as_format_13(env.export()))

    restored = env.items(env.target)
    assert set(restored) == {LINKED, TRASHED, PLAIN}
    assert {row.source_kind for row in restored.values()} == {"manual"}
    assert all(
        row.review_id is None and row.source_reference_id is None for row in restored.values()
    )
    assert env.reviews(env.target) == []
    assert restored[LINKED].contact_id == env.target_ids(ContactRow)


def _seed_replies(env: Env) -> dict[str, str]:
    """One reply that is approved, one under way and one sent, each on a matter of its own."""

    ids: dict[str, str] = {}

    def seed(session: Session) -> None:
        connection = session.connection()
        who = str(env.owner)
        for state in ("approved", "delivery_pending", "sent"):
            ids[state] = insert_draft(
                connection,
                who,
                insert_item(connection, who, title=state),
                provider="gmail",
                recipients=Sql("""'["landlord@example.test"]'::jsonb"""),
                reply_reference_id=str(env.reference),
                destination_label=state,
            )
            approve_draft(connection, ids[state])
            if state == "approved":
                continue
            attempt = insert_delivery(connection, who, ids[state])
            connection.execute(
                text(
                    "UPDATE sidekick.communication_drafts SET state = 'delivery_pending' "
                    "WHERE id = :id"
                ),
                {"id": ids[state]},
            )
            if state == "sent":
                connection.execute(
                    text(
                        "UPDATE sidekick.communication_deliveries SET outcome = 'sent', "
                        "outcome_at = now(), evidence = 'agent_reported', "
                        "message_reference_id = :ref WHERE id = :id"
                    ),
                    {"id": attempt, "ref": env.reference},
                )
                connection.execute(
                    text(
                        "UPDATE sidekick.communication_drafts SET state = 'sent', "
                        "closed_at = now() WHERE id = :id"
                    ),
                    {"id": ids[state]},
                )

    env.store.transaction(seed)
    return ids


@pytest.mark.integration
def test_a_restore_takes_no_approval_along_and_settles_a_delivery_under_way(env: Env) -> None:
    _seed_replies(env)

    env.restore(env.export())

    drafts = {draft.destination_label: draft for draft in env.drafts(env.target)}
    assert {name: drafts[name].state for name in ("approved", "delivery_pending", "sent")} == {
        "approved": "ready_for_review",
        "delivery_pending": "delivery_unknown",
        "sent": "sent",
    }
    assert drafts["approved"].approved_digest is None
    assert drafts["approved"].recipients == ["landlord@example.test"]
    reference = env.target_ids(ExternalReferenceRow)
    assert drafts["sent"].reply_reference_id == reference != env.reference
    attempts = env.store.transaction(
        lambda s: {
            (row.draft_id, row.outcome, row.message_reference_id)
            for row in s.execute(
                text(
                    "SELECT draft_id, outcome, message_reference_id "
                    "FROM sidekick.communication_deliveries WHERE owner_id = :owner"
                ),
                {"owner": env.target},
            )
        }
    )
    assert attempts == {
        (drafts["delivery_pending"].id, "unknown", None),
        (drafts["sent"].id, "sent", reference),
    }


@pytest.mark.integration
def test_a_format_16_export_restores_its_drafts_without_a_destination(env: Env) -> None:
    env.restore(as_format_16(env.export()))

    drafts = env.drafts(env.target)
    assert len(drafts) == 2
    for draft in drafts:
        assert (draft.provider, draft.recipients, draft.approved_at) == (None, [], None)


@pytest.mark.integration
def test_a_restored_saved_draft_stays_at_the_service_and_stays_live(env: Env) -> None:
    def seed(session: Session) -> None:
        connection = session.connection()
        who = str(env.owner)
        draft = insert_draft(
            connection,
            who,
            insert_item(connection, who),
            provider="gmail",
            recipients=Sql("""'["landlord@example.test"]'::jsonb"""),
            delivery_mode="provider_draft",
        )
        approve_draft(connection, draft)
        attempt = insert_delivery(connection, who, draft)
        for statement, identifier in (
            (
                "UPDATE sidekick.communication_drafts SET state = 'delivery_pending' "
                "WHERE id = :id",
                draft,
            ),
            (
                "UPDATE sidekick.communication_deliveries SET outcome = 'drafted', "
                "outcome_at = now(), drafted_at = now(), evidence = 'agent_reported' "
                "WHERE id = :id",
                attempt,
            ),
            (
                "UPDATE sidekick.communication_drafts SET state = 'provider_draft' WHERE id = :id",
                draft,
            ),
        ):
            connection.execute(text(statement), {"id": identifier})

    env.store.transaction(seed)

    env.restore(env.export())

    [restored] = [d for d in env.drafts(env.target) if d.state == "provider_draft"]
    assert restored.delivery_mode == "provider_draft"
    attempts = env.store.transaction(
        lambda s: [
            (row.outcome, row.drafted_at is not None)
            for row in s.execute(
                text(
                    "SELECT outcome, drafted_at FROM sidekick.communication_deliveries "
                    "WHERE owner_id = :owner AND draft_id = :draft"
                ),
                {"owner": env.target, "draft": restored.id},
            )
        ]
    )
    assert attempts == [("drafted", True)]
