"""What the worker erases of triage, against the real database, and that it logs counts only."""

from __future__ import annotations

import logging
from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from sidekick.shared.errors import ConflictError
from sidekick.triage import retention
from sidekick.triage.domain.codes import ItemState, RunState
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.run import PURGE_AFTER, RUN_TTL, TriageRun
from sidekick.triage.retention import TriageCounts, purge
from sidekick.work import worker
from tests.db import require_test_database_url
from tests.support.triage import NOW, source
from tests.support.triage_world import TriageWorld

pytestmark = pytest.mark.integration

CANARY = "canary-private-text"


@pytest.fixture
def world() -> TriageWorld:
    return TriageWorld()


def _filled(world: TriageWorld, owner: UUID | None = None) -> tuple[TriageRun, TriageItem]:
    """A run with one approved row that holds every kind of text."""

    task = world.task(f"{CANARY} title", owner)
    run, rows = world.run([task], owner=owner)
    row = world.propose(
        rows[0],
        short=f"{CANARY} short",
        evidence=f"{CANARY} evidence",
        person_label=f"{CANARY} person",
        next_step=f"{CANARY} next",
        sources=[source(f"https://mail.example.com/{CANARY}", title=f"{CANARY} title")],
        doubts=["other"],
    )
    _, approved = world.decide(row)
    return run, approved


def _purge(world: TriageWorld, after: timedelta) -> TriageCounts:
    return purge(world.store, lambda: NOW + after)


def _run(world: TriageWorld, run: TriageRun) -> TriageRun:
    return world.store.transaction(
        lambda session: world.store.get_run(session, run.owner_id, run.id)
    )


def test_an_open_run_expires_and_its_text_goes_30_days_after_that(world: TriageWorld) -> None:
    run, row = _filled(world)

    assert _purge(world, RUN_TTL - timedelta(seconds=1)) == TriageCounts(0, 0, 0)
    assert _purge(world, RUN_TTL) == TriageCounts(1, 0, 0)

    expired = _run(world, run)
    assert (expired.state, expired.closed_at, expired.version) == (
        RunState.EXPIRED,
        run.expires_at,
        2,
    )
    assert world.read(row) == row
    assert _purge(world, RUN_TTL + PURGE_AFTER - timedelta(seconds=1)) == TriageCounts(0, 0, 0)
    assert _purge(world, RUN_TTL + PURGE_AFTER) == TriageCounts(0, 1, 1)
    assert _purge(world, RUN_TTL + PURGE_AFTER) == TriageCounts(0, 0, 0)


def test_one_pass_expires_and_purges_no_more_runs_than_its_batch(
    world: TriageWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    for owner in (world.owner, world.other):
        _filled(world, owner)
    monkeypatch.setattr(retention, "RUN_BATCH", 1)

    assert [_purge(world, RUN_TTL).runs_expired for _ in range(3)] == [1, 1, 0]
    later = RUN_TTL + PURGE_AFTER
    assert [_purge(world, later).runs_purged for _ in range(3)] == [1, 1, 0]


def test_purging_erases_text_and_links_and_keeps_codes_and_digests(world: TriageWorld) -> None:
    run, row = _filled(world)
    other_run, other_row = _filled(world, world.other)
    closed = run.cancel(now=NOW, expected_version=1)
    world.store.transaction(
        lambda session: world.store.save_run(session, closed, expected_version=1)
    )

    # The other owner's run was left open, so it expires now and keeps its text 30 days more.
    assert _purge(world, PURGE_AFTER) == TriageCounts(1, 1, 1)
    after = world.read(row)

    assert after.assessment is not None and row.assessment is not None
    erased = after.assessment
    assert (erased.short, erased.evidence, erased.person_label, erased.next_step) == (None,) * 4
    assert (erased.sources, after.passes, after.previous) == ((), (), None)
    assert (erased.verdict, erased.reason, erased.doubts) == (
        row.assessment.verdict,
        row.assessment.reason,
        row.assessment.doubts,
    )
    assert erased.source_digests == row.assessment.source_digests != ()
    assert after.task_basis == row.task_basis
    assert (after.state, after.decision_id) == (ItemState.APPROVED, row.decision_id)
    assert after.version == row.version + 1
    assert _run(world, run).version == closed.version + 1
    assert _run(world, run).purged_at == NOW + PURGE_AFTER
    engine = create_engine(require_test_database_url())
    try:
        with engine.connect() as connection:
            left = connection.scalar(
                text(
                    "SELECT count(*) FROM sidekick.triage_items i "
                    "WHERE i.run_id = :run AND i::text LIKE :canary"
                ),
                {"run": run.id, "canary": f"%{CANARY}%"},
            )
    finally:
        engine.dispose()
    assert left == 0
    assert _run(world, other_run).purged_at is None
    assert world.read(other_row).passes == other_row.passes


def test_a_write_from_before_the_purge_is_refused_and_brings_no_text_back(
    world: TriageWorld,
) -> None:
    run, row = _filled(world)
    closed = run.cancel(now=NOW, expected_version=1)
    world.store.transaction(
        lambda session: world.store.save_run(session, closed, expected_version=1)
    )
    held_run, held_row = _run(world, run), world.read(row)
    _purge(world, PURGE_AFTER)

    with pytest.raises(ConflictError):
        world.save(held_row, held_row.version)
    with pytest.raises(ConflictError):
        world.store.transaction(
            lambda session: world.store.save_run(
                session, held_run, expected_version=held_run.version
            )
        )

    assert world.read(row).passes == ()
    assert _run(world, run).purged_at == NOW + PURGE_AFTER


def test_the_worker_runs_the_purge_and_logs_counts_only(
    world: TriageWorld,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    run, row = _filled(world)
    closed = run.cancel(now=NOW, expected_version=1)
    world.store.transaction(
        lambda session: world.store.save_run(session, closed, expected_version=1)
    )
    monkeypatch.setattr(worker, "utc_now", lambda: NOW + PURGE_AFTER)
    logger = logging.getLogger("sidekick")
    logger.addHandler(caplog.handler)
    try:
        with caplog.at_level(logging.DEBUG, "sidekick"):
            worker.tend_triage(world.store)
    finally:
        logger.removeHandler(caplog.handler)

    [record] = [r for r in caplog.records if r.getMessage() == "triage runs tended"]
    assert (record.triage_runs_expired, record.triage_runs_purged, record.triage_items_purged) == (
        0,
        1,
        1,
    )
    assert CANARY not in caplog.text
    assert CANARY not in str([vars(r) for r in caplog.records])
    assert world.read(row).passes == ()


@pytest.mark.parametrize("table", ["triage_runs", "triage_items", "triage_decisions"])
def test_the_application_role_deletes_no_triage_row(world: TriageWorld, table: str) -> None:
    _filled(world)

    def delete(session: Session) -> None:
        session.execute(text(f"DELETE FROM sidekick.{table}"))  # noqa: S608

    with pytest.raises(ProgrammingError, match="permission denied"):
        world.store.transaction(delete)


def test_removing_the_owner_takes_every_triage_row(world: TriageWorld) -> None:
    _filled(world, world.other)
    engine = create_engine(require_test_database_url("SIDEKICK_TEST_ADMIN_DATABASE_URL"))
    try:
        with engine.begin() as connection:
            connection.execute(text("SET LOCAL ROLE sidekick_owner"))
            connection.execute(
                text("DELETE FROM sidekick.users WHERE id = :id"), {"id": world.other}
            )
            for table in ("triage_runs", "triage_items", "triage_decisions"):
                assert connection.scalar(text(f"SELECT count(*) FROM sidekick.{table}")) == 0  # noqa: S608
    finally:
        engine.dispose()
