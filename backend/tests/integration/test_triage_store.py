"""Triage rows against the real database: what comes back, and that each owner reaches only
their own."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from sidekick.contacts.application.models import CreateContactCommand
from sidekick.lifecycle.application.empty_trash import empty_owner_trash
from sidekick.lifecycle.domain import RecordKind
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.triage.domain.chapters import chapter_row, plan_chapters
from sidekick.triage.domain.codes import Chapter, ItemState, RunState
from sidekick.triage.domain.errors import RunAlreadyOpenError
from sidekick.triage.domain.risk import RiskFacts, assess_risk
from sidekick.triage.domain.run import PURGE_AFTER
from sidekick.triage.domain.submission import previously_rejected
from sidekick.triage.retention import purge
from tests.support.triage import NOW, assessment, source
from tests.support.triage_world import TriageWorld

pytestmark = pytest.mark.integration


@pytest.fixture
def world() -> TriageWorld:
    return TriageWorld()


def test_a_run_and_its_rows_come_back_as_written(world: TriageWorld) -> None:
    target = world.task("Frames")
    contact = world.container.contacts.create(
        world.actor(), CreateContactCommand(display_name="Robin Example"), "triage-contact"
    )
    run, rows = world.run([world.task("Order frames"), world.task("Call"), target])
    merged = world.propose(
        rows[0],
        verdict="merge",
        reason="replaced",
        merge_into_task_id=target.id,
        contact_id=contact.id,
        person_label="Robin Example",
        doubts=["old_evidence"],
        next_step="Check the invoice",
    )
    merged = world.propose(
        merged, verdict="merge", reason="replaced", merge_into_task_id=target.id, still_open=True
    )
    waiting = world.propose(rows[1], verdict="waiting", waiting_contact_id=contact.id)

    assert world.read(merged) == merged
    assert world.read(waiting) == waiting
    assert len(world.read(merged).passes) == 2

    def read(session: Session) -> None:
        assert world.store.get_run(session, world.owner, run.id) == run
        assert world.store.find_open_run(session, world.owner) == run
        assert world.store.latest_run(session, world.owner) == run
        assert world.store.state_counts(session, world.owner, run.id) == {
            ItemState.PROPOSED: 2,
            ItemState.OPEN: 1,
        }

    world.store.transaction(read)


def test_the_queue_gives_the_next_unwritten_rows_then_the_closing_ones_again(
    world: TriageWorld,
) -> None:
    run, rows = world.run([world.task(f"Task {number}") for number in range(4)])

    def next_rows(pass_number: int, limit: int = 25) -> list[int]:
        found = world.store.transaction(
            lambda session: world.store.items_to_investigate(
                session, world.owner, run.id, pass_number=pass_number, limit=limit
            )
        )
        return [row.queue_position for row in found]

    assert next_rows(1, limit=2) == [0, 1]
    first = world.propose(rows[0])
    world.propose(rows[1], verdict="keep")
    assert next_rows(1) == [2, 3]
    assert next_rows(2) == [0]
    world.propose(first)
    assert next_rows(2) == []
    assert next_rows(3) == [0]


def test_chapters_are_kept_as_planned_and_counted(world: TriageWorld) -> None:
    run, rows = world.run([world.task(f"Task {number}") for number in range(3)])
    written = [
        world.propose(world.propose(rows[0])),  # a closing row, judged twice
        world.propose(rows[1], verdict="keep"),
        world.propose(rows[2], verdict="question"),
    ]
    plan = plan_chapters(
        [
            chapter_row(row, assess_risk(row.assessment, row.passes, RiskFacts()))
            for row in written
            if row.assessment is not None
        ]
    )
    placements = {placement.item_id: placement for placement in plan}
    placed = [world.save(row.place(placements[row.id]), row.version) for row in written]

    def read(session: Session) -> None:
        listed = world.store.list_items(session, world.owner, run.id)
        assert [row.id for row in listed] == [placement.item_id for placement in plan]
        assert {row.id: row for row in listed} == {row.id: row for row in placed}
        stays = world.store.list_items(
            session, world.owner, run.id, chapter=Chapter.STAYS, part=1, lock=True
        )
        assert [row.id for row in stays] == [rows[1].id]
        counts = world.store.chapter_counts(session, world.owner, run.id)
        assert [(c.chapter, c.part, c.state, c.count) for c in counts] == [
            (Chapter.CHECK_YOURSELF, 1, ItemState.PROPOSED, 1),
            (Chapter.ALREADY_ANSWERED, 1, ItemState.PROPOSED, 1),
            (Chapter.STAYS, 1, ItemState.PROPOSED, 1),
        ]

    world.store.transaction(read)


def test_a_decision_is_written_read_and_undone(world: TriageWorld) -> None:
    _, rows = world.run([world.task("One")])
    decision, approved = world.decide(world.propose(rows[0]))

    assert world.read(approved) == approved

    ready = world.ready(approved)
    undone = approved.undo(run=ready, expected_version=approved.version)
    taken_back = decision.undo(run=ready, now=NOW, expected_version=1)

    def undo(session: Session) -> None:
        members = world.store.list_items(
            session, world.owner, decision.run_id, decision_id=decision.id, lock=True
        )
        assert members == [approved]
        world.store.save_item(session, undone, expected_version=approved.version)
        world.store.save_decision(session, taken_back, expected_version=1)
        assert world.store.get_decision(session, world.owner, decision.id) == taken_back

    world.store.transaction(undo)
    assert world.read(undone) == undone
    assert world.read(undone).previous is None


def test_an_owner_has_one_open_run(world: TriageWorld) -> None:
    run, _ = world.run([world.task("One")])

    with pytest.raises(RunAlreadyOpenError):
        world.run([])
    world.run([], owner=world.other)

    closed = run.cancel(now=NOW, expected_version=1)
    world.store.transaction(
        lambda session: world.store.save_run(session, closed, expected_version=1)
    )
    second, _ = world.run([], now=NOW + timedelta(minutes=1))

    def read(session: Session) -> None:
        assert world.store.find_open_run(session, world.owner) == second
        assert world.store.latest_run(session, world.owner) == second
        assert world.store.get_run(session, world.owner, run.id).state is RunState.CANCELLED

    world.store.transaction(read)


def test_a_stale_version_is_refused(world: TriageWorld) -> None:
    run, rows = world.run([world.task("One")])
    world.propose(rows[0])

    with pytest.raises(ConflictError) as stale:
        world.save(rows[0].propose(assessment(world.owner), now=NOW), expected_version=1)
    assert stale.value.current_version == 2
    with pytest.raises(ConflictError):
        world.store.transaction(
            lambda session: world.store.save_run(session, run, expected_version=7)
        )


def test_another_owner_reaches_nothing(world: TriageWorld) -> None:
    run, rows = world.run([world.task("One")])
    decision, row = world.decide(world.propose(rows[0]), reject=True)
    stranger = world.other

    def probe(session: Session) -> None:
        store = world.store
        for call in (
            lambda: store.get_run(session, stranger, run.id),
            lambda: store.get_item(session, stranger, row.id, lock=True),
            lambda: store.get_decision(session, stranger, decision.id),
            lambda: store.save_run(session, replace(run, owner_id=stranger), expected_version=1),
            lambda: store.save_item(
                session, replace(row, owner_id=stranger), expected_version=row.version
            ),
            lambda: store.save_decision(
                session, replace(decision, owner_id=stranger), expected_version=1
            ),
        ):
            with pytest.raises(NotFoundError):
                call()
        assert store.find_open_run(session, stranger) is None
        assert store.latest_run(session, stranger) is None
        assert store.list_items(session, stranger, run.id) == []
        assert store.items_to_investigate(session, stranger, run.id, pass_number=1, limit=25) == []
        assert store.state_counts(session, stranger, run.id) == {}
        assert store.chapter_counts(session, stranger, run.id) == []
        assert store.rejected_proposals(session, stranger, [row.task_id]) == {}
        assert store.earlier_open_task_ids(session, stranger, run.id, [row.task_id]) == set()

    world.store.transaction(probe)


def test_a_row_cannot_point_at_another_owners_records(world: TriageWorld) -> None:
    foreign = world.task("Theirs", world.other)

    with pytest.raises(IntegrityError):
        world.run([foreign])
    _, rows = world.run([world.task("Mine")])
    with pytest.raises(IntegrityError):
        world.propose(rows[0], verdict="merge", reason="replaced", merge_into_task_id=foreign.id)


def test_a_rejection_and_an_earlier_reading_are_found_in_a_later_run(
    world: TriageWorld,
) -> None:
    task, other = world.task("One"), world.task("Two")
    run, rows = world.run([task, other])
    _, rejected = world.decide(world.propose(rows[0]), reject=True)
    world.propose(rows[1], verdict="waiting")
    world.store.transaction(
        lambda session: world.store.save_run(
            session, run.cancel(now=NOW, expected_version=1), expected_version=1
        )
    )
    later, _ = world.run([task, other], now=NOW + timedelta(days=1))

    def read(session: Session) -> None:
        found = world.store.rejected_proposals(session, world.owner, [task.id, other.id])
        assert list(found) == [task.id]
        listed = rows[0].task_basis
        assert previously_rejected(assessment(world.owner), found[task.id], task_basis=listed)
        new_source = [source("https://mail.example.com/message/9")]
        assert not previously_rejected(
            assessment(world.owner, sources=new_source), found[task.id], task_basis=listed
        )
        assert not previously_rejected(assessment(world.owner), found[task.id], task_basis="b" * 64)
        assert world.store.earlier_open_task_ids(
            session, world.owner, later.id, [task.id, other.id]
        ) == {other.id}

    world.store.transaction(read)
    assert rejected.state is ItemState.REJECTED


def test_a_later_pass_does_not_take_back_that_a_task_was_read_as_open(
    world: TriageWorld,
) -> None:
    tasks = [world.task("Open first"), world.task("Waiting first"), world.task("Done")]
    run, rows = world.run(tasks)
    world.propose(world.propose(rows[0], verdict="keep", still_open=True))
    world.propose(world.propose(rows[1], verdict="waiting"))
    world.propose(rows[2])
    closed = run.cancel(now=NOW, expected_version=1)
    world.store.transaction(
        lambda session: world.store.save_run(session, closed, expected_version=1)
    )
    later, _ = world.run(tasks, now=NOW + timedelta(days=1))
    ids = [task.id for task in tasks]

    def seen_open() -> set[UUID]:
        return world.store.transaction(
            lambda session: world.store.earlier_open_task_ids(session, world.owner, later.id, ids)
        )

    assert seen_open() == {tasks[0].id, tasks[1].id}
    assert purge(world.store, lambda: NOW + PURGE_AFTER).items_purged == 3
    assert world.read(rows[0]).passes == ()
    assert seen_open() == {tasks[0].id, tasks[1].id}


def test_permanent_removal_takes_the_row_and_forgets_links(world: TriageWorld) -> None:
    kept, gone, target = world.task("Kept"), world.task("Gone"), world.task("Target")
    contact = world.container.contacts.create(
        world.actor(), CreateContactCommand(display_name="Kim Example"), "triage-contact-2"
    )
    _, rows = world.run([kept, gone])
    row = world.propose(
        rows[0],
        verdict="merge",
        reason="replaced",
        merge_into_task_id=target.id,
        contact_id=contact.id,
    )
    world.propose(rows[1])
    lifecycle = world.container.lifecycle
    for kind, record in (
        (RecordKind.TASK, gone),
        (RecordKind.TASK, target),
        (RecordKind.CONTACT, contact),
    ):
        lifecycle.trash(
            world.actor(),
            kind,
            record.id,
            version=record.version,
            idempotency_key=f"triage-trash-{record.id}",
        )

    removed = empty_owner_trash(
        lifecycle, world.actor(), kinds=frozenset({RecordKind.TASK, RecordKind.CONTACT})
    )

    assert removed.removed[RecordKind.TASK] == 2
    after = world.read(row)
    assert after.assessment is not None
    assert (after.assessment.merge_into_task_id, after.assessment.contact_id) == (None, None)
    with pytest.raises(NotFoundError):
        world.read(rows[1])
