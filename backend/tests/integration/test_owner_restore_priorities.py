"""The priority board and every priority, in force or closed, survive an export and a restore into
another owner: the board's version and review stamp are kept, the links to an area, a project, a
process and a contact follow the restored records with their position and status, a closed priority
keeps its period and its links and points at the restored successor, the slots of the priorities in
force are untouched, and a link to a record that was erased or is not in the export is not restored
(the priority becomes free text). A restore of a format 14 export leaves the target without a
board."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container, create_container
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.lifecycle.domain import RecordKind
from sidekick.owner_export.document import export_checksum
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.shared.auth import ALL_SCOPES
from sidekick.shared.persistence.models import (
    ContactRow,
    DomainRow,
    PriorityBoardRow,
    PriorityLinkRow,
    PriorityRow,
    ProcessRow,
    ProjectRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.automation_rows import Sql
from tests.support.older_export_formats import as_format_14
from tests.support.priority_rows import insert_board, insert_link, insert_priority
from tests.support.settings import make_settings

HOME = "Keep the home in order"
RENT = "Settle the rent"
MONTHLY = "Close the month on time"
ANNA = "Call Anna about the keys"
FREE = "Rest more"
OLD_FOCUS = "Finish the move"
DROPPED = "Learn the guitar"
NOTE = "Waiting on the landlord's figures."
READING = "Housing and the household"
STARTED = datetime(2026, 11, 20, 8, 0, tzinfo=UTC)
MOVED = datetime(2026, 11, 28, 9, 30, tzinfo=UTC)
REVIEWED = datetime(2026, 11, 29, 7, 15, tzinfo=UTC)


@dataclass
class Env:
    factory: sessionmaker[Session]
    container: Container
    actor: Actor
    owner: UUID
    target: UUID
    domain: UUID
    project: UUID
    process: UUID
    contact: UUID
    contact_version: int
    ids: dict[str, str]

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

    def priorities(self, owner: UUID) -> dict[str, PriorityRow]:
        def read(session: Session) -> dict[str, PriorityRow]:
            rows = session.scalars(select(PriorityRow).where(PriorityRow.owner_id == owner)).all()
            session.expunge_all()
            return {row.title: row for row in rows}

        return self.store.transaction(read)

    def board(self, owner: UUID) -> PriorityBoardRow | None:
        def read(session: Session) -> PriorityBoardRow | None:
            row = session.get(PriorityBoardRow, owner)
            session.expunge_all()
            return row

        return self.store.transaction(read)

    def links(self, owner: UUID) -> dict[tuple[str, int], PriorityLinkRow]:
        """The link rows of an owner, by the title of the priority and the position."""

        def read(session: Session) -> dict[tuple[str, int], PriorityLinkRow]:
            titles = {
                row.id: row.title
                for row in session.scalars(select(PriorityRow).where(PriorityRow.owner_id == owner))
            }
            rows = session.scalars(
                select(PriorityLinkRow).where(PriorityLinkRow.owner_id == owner)
            ).all()
            session.expunge_all()
            return {(titles[row.priority_id], row.position): row for row in rows}

        return self.store.transaction(read)

    def target_id(self, row_type: Any) -> UUID:
        return self.store.transaction(
            lambda s: s.scalars(select(row_type.id).where(row_type.owner_id == self.target)).one()
        )


@pytest.fixture
def env() -> Env:
    factory = database_factory()
    container: Container = create_container(make_settings(), factory)
    owner = container.auth.provision_user("priorities-restore-source", "Source")
    target = container.auth.provision_user("priorities-restore-target", "Target")
    actor = Actor(owner, ALL_SCOPES)
    contact = container.contacts.create(
        actor, CreateContactCommand("Anna Svensson"), f"k-{uuid4()}"
    )
    domain = container.contexts.create_domain(
        actor, name="Home", description=None, idempotency_key=f"k-{uuid4()}"
    )
    project = container.projects.create(
        actor, title="Rent", domain_id=domain.id, idempotency_key=f"k-{uuid4()}"
    )
    process = container.contexts.create_process(
        actor,
        domain_id=domain.id,
        name="Monthly close",
        description=None,
        idempotency_key=f"k-{uuid4()}",
    )
    ids: dict[str, str] = {}

    def seed(session: Session) -> None:
        connection = session.connection()
        who = str(owner)
        insert_board(connection, who, version=9, reviewed_at=REVIEWED)
        ids[HOME] = insert_priority(
            connection,
            who,
            title=HOME,
            note=NOTE,
            interpretation=READING,
            position=1,
            active_from=STARTED,
            written_by="claude",
        )
        insert_link(connection, who, ids[HOME], domain_id=str(domain.id), status="verified")
        ids[RENT] = insert_priority(connection, who, title=RENT, position=2, active_from=STARTED)
        insert_link(connection, who, ids[RENT], project_id=str(project.id))
        insert_link(connection, who, ids[RENT], position=2, domain_id=str(domain.id))
        ids[MONTHLY] = insert_priority(
            connection, who, title=MONTHLY, position=3, active_from=STARTED
        )
        insert_link(connection, who, ids[MONTHLY], process_id=str(process.id), status="verified")
        ids[ANNA] = insert_priority(
            connection, who, title=ANNA, tier="important", position=1, active_from=STARTED
        )
        insert_link(connection, who, ids[ANNA], contact_id=str(contact.id))
        ids[FREE] = insert_priority(
            connection, who, title=FREE, tier="not_now", position=1, active_from=STARTED
        )
        # The history: a priority that was moved up (and names the row that replaced it) and one
        # that was dropped while it linked to a contact.
        ids[OLD_FOCUS] = insert_priority(
            connection,
            who,
            title=OLD_FOCUS,
            tier="important",
            position=2,
            active_from=STARTED,
            active_until=MOVED,
            ended_reason="moved",
            succeeded_by=ids[HOME],
        )
        insert_link(connection, who, ids[OLD_FOCUS], project_id=str(project.id), status="verified")
        ids[DROPPED] = insert_priority(
            connection,
            who,
            title=DROPPED,
            tier="not_now",
            position=1,
            active_from=STARTED,
            active_until=Sql("now()"),
            ended_reason="removed",
        )
        insert_link(connection, who, ids[DROPPED], contact_id=str(contact.id))

    StoreBase(factory).transaction(seed)
    return Env(
        factory,
        container,
        actor,
        owner,
        target,
        domain.id,
        project.id,
        process.id,
        contact.id,
        contact.version,
        ids,
    )


def _reseal(document: dict[str, Any]) -> None:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)


@pytest.mark.integration
def test_a_restore_carries_the_board_and_every_priority(env: Env) -> None:
    document = env.export()
    counts = document["manifest"]["collection_counts"]
    assert (counts["priority_boards"], counts["priorities"], counts["priority_links"]) == (1, 7, 7)

    env.restore(document)

    board = env.board(env.target)
    assert board is not None
    assert (board.version, board.reviewed_at) == (9, REVIEWED)
    source, restored = env.priorities(env.owner), env.priorities(env.target)
    assert set(restored) == set(source) == {HOME, RENT, MONTHLY, ANNA, FREE, OLD_FOCUS, DROPPED}
    assert {row.id for row in restored.values()}.isdisjoint({row.id for row in source.values()})
    assert all(row.owner_id == env.target for row in restored.values())
    assert (restored[HOME].note, restored[HOME].written_by) == (NOTE, "claude")
    assert (restored[HOME].interpretation, restored[FREE].interpretation) == (READING, None)
    # The source is as it was.
    assert len(env.priorities(env.owner)) == 7
    assert len(env.links(env.owner)) == 7


@pytest.mark.integration
def test_the_links_follow_the_restored_records_with_their_position_and_status(env: Env) -> None:
    env.restore(env.export())

    source, restored = env.links(env.owner), env.links(env.target)
    priorities = env.priorities(env.target)
    assert (
        set(restored)
        == set(source)
        == {
            (HOME, 1),
            (RENT, 1),
            (RENT, 2),
            (MONTHLY, 1),
            (ANNA, 1),
            (OLD_FOCUS, 1),
            (DROPPED, 1),
        }
    )
    assert all(row.owner_id == env.target for row in restored.values())
    assert all(row.priority_id == priorities[title].id for (title, _), row in restored.items())
    for key, row in source.items():
        assert restored[key].status == row.status
    assert restored[(HOME, 1)].status == "verified"
    assert restored[(RENT, 1)].status == "unverified"
    domain, project = env.target_id(DomainRow), env.target_id(ProjectRow)
    assert restored[(HOME, 1)].domain_id == domain != env.domain
    assert restored[(RENT, 1)].project_id == project != env.project
    assert restored[(RENT, 2)].domain_id == domain
    assert restored[(MONTHLY, 1)].process_id == env.target_id(ProcessRow) != env.process
    assert restored[(ANNA, 1)].contact_id == env.target_id(ContactRow) != env.contact
    assert restored[(OLD_FOCUS, 1)].project_id == project
    # A closed priority keeps its link, and each link names exactly one record.
    assert restored[(DROPPED, 1)].contact_id == env.target_id(ContactRow)
    for row in restored.values():
        named = (row.domain_id, row.project_id, row.process_id, row.contact_id, row.task_id)
        assert sum(value is not None for value in named) == 1


@pytest.mark.integration
def test_the_slots_of_the_priorities_in_force_and_the_history_are_reproduced(env: Env) -> None:
    env.restore(env.export())

    source, restored = env.priorities(env.owner), env.priorities(env.target)
    for title, row in source.items():
        copy = restored[title]
        assert (copy.tier, copy.position) == (row.tier, row.position)
        assert (copy.active_from, copy.active_until) == (row.active_from, row.active_until)
        assert (copy.ended_reason, copy.written_by) == (row.ended_reason, row.written_by)
    in_force = {(row.tier, row.position) for row in restored.values() if row.active_until is None}
    assert in_force == {("top", 1), ("top", 2), ("top", 3), ("important", 1), ("not_now", 1)}
    assert restored[OLD_FOCUS].active_until == MOVED
    assert restored[OLD_FOCUS].ended_reason == "moved"


@pytest.mark.integration
def test_a_closed_priority_names_the_restored_successor(env: Env) -> None:
    env.restore(env.export())

    restored = env.priorities(env.target)
    assert restored[OLD_FOCUS].succeeded_by == restored[HOME].id
    assert restored[OLD_FOCUS].succeeded_by != UUID(env.ids[HOME])
    assert restored[DROPPED].succeeded_by is None
    assert restored[HOME].succeeded_by is None


@pytest.mark.integration
def test_a_link_to_a_record_that_is_not_in_the_export_is_dropped_and_the_priority_stays(
    env: Env,
) -> None:
    document = env.export()
    document["collections"]["contacts"] = []
    document["manifest"]["collection_counts"]["contacts"] = 0
    _reseal(document)

    plan = build_restore_plan(document, env.target)
    assert plan.status == "ready", plan.unresolved_references
    assert any(warning.startswith("2 priority link(s)") for warning in plan.warnings)
    env.restore(document)

    restored = env.priorities(env.target)
    links = env.links(env.target)
    assert (ANNA, 1) not in links and (DROPPED, 1) not in links
    assert len(links) == 5
    assert (restored[ANNA].title, restored[ANNA].tier, restored[ANNA].position) == (
        ANNA,
        "important",
        1,
    )
    assert restored[DROPPED].active_until is not None
    assert links[(HOME, 1)].domain_id == env.target_id(DomainRow)


@pytest.mark.integration
def test_a_link_to_a_record_that_was_erased_is_gone_in_the_export_and_after_a_restore(
    env: Env,
) -> None:
    # The database removes the link when the process is erased; the priority itself stays.
    def erase(session: Session) -> None:
        session.execute(text("DELETE FROM sidekick.processes WHERE id = :id"), {"id": env.process})

    env.store.transaction(erase)
    assert (MONTHLY, 1) not in env.links(env.owner)
    assert MONTHLY in env.priorities(env.owner)

    document = env.export()
    assert document["manifest"]["collection_counts"]["processes"] == 0
    assert document["manifest"]["collection_counts"]["priority_links"] == 6
    env.restore(document)

    assert (MONTHLY, 1) not in env.links(env.target)
    restored = env.priorities(env.target)[MONTHLY]
    assert (restored.tier, restored.position) == ("top", 3)


@pytest.mark.integration
def test_a_link_to_a_trashed_record_follows_the_restored_record_and_its_trash_stamp(
    env: Env,
) -> None:
    env.container.lifecycle.trash(
        env.actor,
        RecordKind.CONTACT,
        env.contact,
        version=env.contact_version,
        idempotency_key=f"k-{uuid4()}",
    )

    env.restore(env.export())

    [contact_id, trashed_at] = env.store.transaction(
        lambda s: tuple(
            s.execute(
                select(ContactRow.id, ContactRow.trashed_at).where(
                    ContactRow.owner_id == env.target
                )
            ).one()
        )
    )
    assert trashed_at is not None
    assert env.links(env.target)[(ANNA, 1)].contact_id == contact_id


@pytest.mark.integration
def test_a_format_14_export_restores_and_leaves_the_target_without_a_board(env: Env) -> None:
    env.restore(as_format_14(env.export()))

    assert env.board(env.target) is None
    assert env.priorities(env.target) == {}
    assert env.links(env.target) == {}
    assert len(env.priorities(env.owner)) == 7
    # The records it did carry are restored.
    assert env.target_id(DomainRow) != env.domain
