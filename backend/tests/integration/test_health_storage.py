"""Health data stays deleted, also through a restore, and ages out after a year (ADR-018:
HD-05, HD-06 and HD-08 at the storage level)."""

import os
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import TextClause, text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container
from sidekick.backup.bundle import OwnerBackupService, verify_backup_file
from sidekick.backup.health_guard_copy import (
    LEGACY_COPY_NAME,
    guard_copies,
    guard_copy_name,
    read_guard_copies,
    read_guard_copy,
    set_aside_copies,
    write_guard_copy,
)
from sidekick.composition_health import check_health_guard
from sidekick.health.application.summaries import Batch
from sidekick.health.domain.categories import MEASURES, Category, Purpose
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.health.domain.guard import Deletion, GuardState, decode
from sidekick.health.domain.records import DaySummary
from sidekick.health.infrastructure.guard_file import GUARD_FILE_NAME, FileGuard
from sidekick.owner_export.document import verify_export
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService, RestoreResult
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.shared.errors import ConflictError
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import clean_database, create_test_session_factory, database_factory
from tests.support.health import HealthWorld, health_world

pytestmark = pytest.mark.integration

_STEPS_BASIS = next(iter(MEASURES[Category.STEPS].bases))


@pytest.fixture
def factory() -> Iterator[sessionmaker[Session]]:
    factory = database_factory()
    clean_database(factory)
    yield factory
    clean_database(factory)


@pytest.fixture
def world(factory: sessionmaker[Session], tmp_path: Path) -> HealthWorld:
    return health_world(factory, tmp_path)


def _file(world: HealthWorld) -> GuardState:
    return decode((world.state / GUARD_FILE_NAME).read_bytes())


def _held(world: HealthWorld, owner: UUID | None = None) -> bool:
    actor = world.actor if owner is None else Actor(owner, world.actor.scopes)
    return world.container.health.consents.overview(actor).held is not None


def _export(world: HealthWorld) -> dict[str, Any]:
    return OwnerExportService(StoreBase(world.factory)).export(Actor(world.owner, frozenset()))


def _restore(
    world: HealthWorld, document: dict[str, Any], copied: GuardState | None = None
) -> tuple[UUID, RestoreResult]:
    target = world.container.auth.provision_user(f"target-{uuid4().hex[:8]}", "Restored")
    plan = build_restore_plan(document, target)
    assert plan.status == "ready", plan.unresolved_references
    result = OwnerRestoreService(
        StoreBase(world.factory), health=world.container.health.restore
    ).restore(
        document,
        target_owner_id=target,
        expected_plan_checksum=plan.plan_checksum,
        health_guard_copy=copied,
    )
    return target, result


def _all_of(table: str) -> TextClause:
    return text(f"SELECT * FROM sidekick.{table}")  # noqa: S608 - fixed names


def _copy_health_rows(world: HealthWorld) -> list[tuple[str, list[Any]]]:
    tables = ("health_consents", "health_daily_summaries", "health_deletions", "health_guard")
    with world.factory() as session:
        return [(table, list(session.execute(_all_of(table)).mappings())) for table in tables]


def _put_back(world: HealthWorld, copy: list[tuple[str, list[Any]]]) -> None:
    """What `pg_restore` of an older dump does to these tables."""

    admin = create_test_session_factory(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    with admin.begin() as session:
        for table, rows in copy:
            session.execute(text(f"DELETE FROM sidekick.{table}"))  # noqa: S608
            for row in rows:
                columns = ", ".join(row)
                values = ", ".join(f":{column}" for column in row)
                insert = f"INSERT INTO sidekick.{table} ({columns}) VALUES ({values})"  # noqa: S608
                session.execute(text(insert), dict(row))


def test_deleting_a_category_touches_nothing_else_and_is_recorded(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    world.seed_summaries("sleep", 1, 2)
    world.seed_summaries("steps", 1)
    other = world.other_tables()

    renewed = world.container.health.consents.delete_category(world.actor, Category.SLEEP)

    assert world.summary_days("sleep") == []
    assert world.summary_days("steps") == [1]
    assert world.other_tables() == other
    assert renewed is not None and renewed.state == "active"
    recorded = _file(world).deletions
    assert [(item.owner_id, item.purpose, item.day) for item in recorded] == [
        (world.owner, Purpose.SLEEP, None)
    ]


def test_an_import_drops_what_was_deleted_and_expired_and_holds_the_rest(
    world: HealthWorld,
) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS, Purpose.CLAUDE_MEASURED)
    world.seed_summaries("sleep", 1, 2, 400)
    world.seed_summaries("steps", 1, 2)
    document = _export(world)
    # The day older than a year is not exported.
    assert verify_export(document).collection_counts["health_daily_summaries"] == 4
    assert all("device_id" not in row for row in document["collections"]["health_consents"])
    world.container.health.consents.delete_category(world.actor, Category.STEPS)

    target, result = _restore(world, document)

    assert world.summary_days("sleep", target) == [2, 1]
    assert world.summary_days("steps", target) == []
    assert result.health_dropped == {"health_daily_summaries": 2}
    assert _held(world, target)
    with pytest.raises(ConflictError) as refused:
        world.grant(Purpose.SLEEP, owner=target)
    assert refused.value.reason == "held"


def test_a_withdrawal_recorded_after_the_copy_takes_the_consent_too(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.CLAUDE_MEASURED)
    world.seed_summaries("sleep", 1)
    document = _export(world)
    world.container.health.consents.withdraw(world.actor, Purpose.CLAUDE_MEASURED)
    world.container.health.consents.withdraw(world.actor, Purpose.SLEEP)

    target, result = _restore(world, document)

    assert world.summary_days("sleep", target) == []
    assert result.health_dropped == {"health_daily_summaries": 1, "health_consents": 2}
    assert not _held(world, target)


def test_the_copied_record_is_enough_on_another_machine(world: HealthWorld, tmp_path: Path) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    world.seed_summaries("sleep", 1)
    world.seed_summaries("steps", 1)
    document = _export(world)
    world.container.health.consents.delete_category(world.actor, Category.STEPS)
    sealed = world.container.health.guard.state()
    # Another machine: an empty database and an empty state directory.
    clean_database(world.factory)
    elsewhere = health_world(world.factory, tmp_path / "elsewhere")

    target, _ = _restore(elsewhere, document, copied=sealed)

    assert elsewhere.summary_days("sleep", target) == [1]
    assert elsewhere.summary_days("steps", target) == []
    assert _held(elsewhere, target)


def test_an_older_dump_is_brought_up_to_date_from_the_file(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    world.seed_summaries("sleep", 1)
    world.seed_summaries("steps", 1)
    dump = _copy_health_rows(world)
    world.container.health.consents.delete_category(world.actor, Category.STEPS)
    _put_back(world, dump)
    assert world.summary_days("steps") == [1]

    world.restart()
    world.container.health.guard.reconcile()

    assert world.summary_days("steps") == []
    assert world.summary_days("sleep") == [1]
    assert not _held(world)


@pytest.mark.parametrize("damage", ["missing", "foreign", "unreadable"])
def test_data_without_its_own_guard_file_is_held(world: HealthWorld, damage: str) -> None:
    world.grant(Purpose.SLEEP)
    world.seed_summaries("sleep", 1)
    path = world.state / GUARD_FILE_NAME
    if damage == "missing":
        path.unlink()
    elif damage == "foreign":
        path.unlink()
        FileGuard(world.state).merge(GuardState(uuid4(), 9, ()), datetime.now(UTC))
    else:
        path.write_bytes(b"not a guard file")

    world.restart()

    assert _held(world)
    # The next start finds its own file again and the data is still held until answered.
    world.restart()
    assert _held(world)


def test_a_phone_that_has_seen_more_deletions_holds_the_data(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP)
    world.seed_summaries("sleep", 1)
    guard = world.container.health.consents.guard_summary()
    assert (
        world.container.health.consents.overview(world.actor, (guard.instance_id, 0)).held is None
    )
    assert world.container.health.consents.overview(world.actor, (uuid4(), 99)).held is None

    overview = world.container.health.consents.overview(
        world.actor, (guard.instance_id, guard.sequence + 1)
    )

    assert overview.held is not None and overview.held.rows == 1


def test_keeping_held_data_turns_on_what_has_data_but_not_claude(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS, Purpose.CLAUDE_MEASURED)
    world.seed_summaries("sleep", 1)
    before = world.container.health.consents.overview(world.actor).consents
    (world.state / GUARD_FILE_NAME).unlink()
    world.restart()
    new_phone = uuid4()

    world.container.health.consents.answer_held(world.actor, new_phone, "keep")

    overview = world.container.health.consents.overview(world.actor)
    assert overview.held is None
    assert set(overview.consents) == {Purpose.SLEEP}
    kept = overview.consents[Purpose.SLEEP]
    assert kept.consent_id != before[Purpose.SLEEP].consent_id
    assert kept.device_id == new_phone
    assert world.summary_days("sleep") == [1]


def test_deleting_held_data_leaves_nothing(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.CHECK_INS)
    world.seed_summaries("sleep", 1)
    world.seed_answer(1)
    (world.state / GUARD_FILE_NAME).unlink()
    world.restart()

    world.container.health.consents.answer_held(world.actor, world.device, "delete")

    assert not _held(world)
    for table in ("health_consents", "health_daily_summaries", "health_checkin_answers"):
        assert world.count(table) == 0
    assert {item.purpose for item in _file(world).deletions} == {Purpose.SLEEP, Purpose.CHECK_INS}


def test_a_neutral_copy_stays_held(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP)
    world.seed_summaries("sleep", 1)
    world.restart(neutral_copy=True)

    assert _held(world)
    with pytest.raises(ConflictError):
        world.container.health.consents.answer_held(world.actor, world.device, "keep")
    assert _held(world)


def test_features_turned_off_hold_what_is_stored(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP)
    world.seed_summaries("sleep", 1)
    world.restart(health_enabled=False)
    world.container.health.guard.reconcile()
    world.restart()

    assert _held(world)
    assert world.summary_days("sleep") == [1]


def test_retention_removes_what_is_older_than_a_year(world: HealthWorld) -> None:
    world.seed_summaries("sleep", 364, 365, 800)
    world.seed_answer(364, 365)

    removed = world.container.health.retention.prune()

    assert removed == 3
    assert world.summary_days("sleep") == [364]
    assert world.count("health_checkin_answers") == 1


def test_a_phone_with_a_fast_clock_cannot_lock_a_day(world: HealthWorld) -> None:
    world.grant(Purpose.STEPS)
    consent = world.container.health.consents.overview(world.actor).consents[Purpose.STEPS]
    now = datetime.now(UTC)

    for value, read_at in ((100, now + timedelta(days=400)), (200, now + timedelta(minutes=1))):
        row = DaySummary(world.today(), value, _STEPS_BASIS, "com.example.watch", read_at)
        world.container.health.summaries.upload(
            world.actor,
            world.device,
            Batch(Category.STEPS, consent.consent_id, (row,)),
            key=f"upload-{value}-{uuid4().hex}",
        )

    (row,) = world.container.health.summaries.history(
        world.actor, Category.STEPS, world.today(), world.today()
    )
    assert row.value == 200


# --- only the API keeps the guard --------------------------------------------------------------


def _holds(world: HealthWorld) -> int:
    return world.count("health_holds")


def _read(container: Container, world: HealthWorld) -> list[DaySummary]:
    return container.health.summaries.history(
        world.actor, Category.STEPS, world.today() - timedelta(days=7), world.today()
    )


def test_a_local_process_started_elsewhere_holds_nothing(
    world: HealthWorld, tmp_path: Path
) -> None:
    world.grant(Purpose.STEPS)
    world.seed_summaries("steps", 1)
    stdio = world.process(state_directory=tmp_path / "elsewhere")

    check_health_guard(stdio)
    with pytest.raises(ConflictError) as refused:
        _read(stdio, world)

    assert refused.value.reason == "held"
    assert _holds(world) == 0
    assert not (tmp_path / "elsewhere" / GUARD_FILE_NAME).exists()
    assert len(_read(world.container, world)) == 1


def test_a_local_process_does_not_apply_an_older_dump(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    world.seed_summaries("sleep", 1)
    world.seed_summaries("steps", 1)
    dump = _copy_health_rows(world)
    world.container.health.consents.delete_category(world.actor, Category.STEPS)
    _put_back(world, dump)
    stdio = world.process()

    with pytest.raises(ConflictError) as refused:
        _read(stdio, world)

    assert refused.value.reason == "held"
    assert world.summary_days("steps") == [1]
    world.restart()
    assert _read(world.container, world) == []
    assert _holds(world) == 0


@pytest.mark.parametrize("keeper", [True, False])
def test_a_restored_dump_without_its_file_stays_unread_by_every_process(
    world: HealthWorld, keeper: bool
) -> None:
    world.grant(Purpose.STEPS)
    world.seed_summaries("steps", 1)
    (world.state / GUARD_FILE_NAME).unlink()
    container = world.restart() if keeper else world.process()

    with pytest.raises(ConflictError) as refused:
        _read(container, world)

    assert refused.value.reason == "held"
    # The API holds it for good; a local process only refuses.
    assert _holds(world) == (1 if keeper else 0)


@pytest.mark.parametrize("unusable", ["cannot write", "cannot read"])
def test_the_api_writes_no_lasting_hold_from_a_directory_it_cannot_use(
    world: HealthWorld, tmp_path: Path, unusable: str
) -> None:
    world.grant(Purpose.STEPS)
    world.seed_summaries("steps", 1)
    broken = tmp_path / "broken"
    broken.mkdir()
    if unusable == "cannot read":
        (broken / GUARD_FILE_NAME).write_bytes(b"{}")
        (broken / GUARD_FILE_NAME).chmod(0o000)
    else:
        broken.chmod(0o500)
    state = world.state
    api = world.restart(state_directory=broken)

    try:
        with pytest.raises(ConflictError) as refused:
            _read(api, world)
        with pytest.raises(ConflictError):
            api.health.consents.answer_held(world.actor, world.device, "keep")
    finally:
        broken.chmod(0o700)

    assert refused.value.reason == "held"
    assert _holds(world) == 0
    world.state = state
    assert len(_read(world.restart(state_directory=state), world)) == 1


# --- what an older copy and a year take away --------------------------------------------------


def test_a_pause_is_not_undone_by_an_older_dump(world: HealthWorld) -> None:
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    dump = _copy_health_rows(world)
    world.container.health.consents.pause(world.actor, Purpose.STEPS, paused=True)
    _put_back(world, dump)

    api = world.restart()
    consents = api.health.consents.overview(world.actor).consents

    assert consents[Purpose.STEPS].state == "paused"
    assert consents[Purpose.SLEEP].state == "active"
    assert not _held(world)


def test_neither_the_export_nor_the_held_overview_shows_a_day_older_than_a_year(
    world: HealthWorld,
) -> None:
    world.grant(Purpose.SLEEP)
    world.seed_summaries("sleep", 1, 400)
    assert verify_export(_export(world)).collection_counts["health_daily_summaries"] == 1
    (world.state / GUARD_FILE_NAME).unlink()

    held = world.restart().health.consents.overview(world.actor).held

    assert held is not None and held.rows == 1


def test_each_instance_writes_its_own_copy_beside_the_backups(
    world: HealthWorld, tmp_path: Path
) -> None:
    key = Fernet.generate_key()
    world.grant(Purpose.SLEEP, Purpose.STEPS)
    dump = _copy_health_rows(world)
    world.container.health.consents.delete_category(world.actor, Category.STEPS)
    # An older dump, backed up before the API has seen it: the guard file still knows.
    _put_back(world, dump)
    worker = world.process().health.guard
    record = worker.sealed_record()
    assert record is not None
    assert [item.purpose for item in record.deletions] == [Purpose.STEPS]
    assert _holds(world) == 0
    now = datetime.now(UTC)
    other = GuardState(uuid4(), 1, (Deletion(1, world.owner, Purpose.SLEEP, None, now, False),))

    write_guard_copy(tmp_path, key, record)
    write_guard_copy(tmp_path, key, other)
    write_guard_copy(tmp_path, key, GuardState(record.instance_id, 0, ()))

    own = tmp_path / guard_copy_name(record.instance_id)
    theirs = tmp_path / guard_copy_name(other.instance_id)
    assert [item.purpose for item in read_guard_copy(own, key).deletions] == [Purpose.STEPS]
    assert [item.purpose for item in read_guard_copy(theirs, key).deletions] == [Purpose.SLEEP]


def test_a_copy_that_cannot_be_read_is_set_aside_and_every_readable_one_is_merged(
    world: HealthWorld, tmp_path: Path
) -> None:
    old_key, key = Fernet.generate_key(), Fernet.generate_key()
    now = datetime.now(UTC)

    def deleted(purpose: Purpose) -> GuardState:
        return GuardState(uuid4(), 1, (Deletion(1, world.owner, purpose, None, now, False),))

    mine, theirs, old = deleted(Purpose.SLEEP), deleted(Purpose.STEPS), deleted(Purpose.HRV)
    write_guard_copy(tmp_path, old_key, mine)
    sealed = (tmp_path / guard_copy_name(mine.instance_id)).read_bytes()

    write_guard_copy(tmp_path, key, mine)
    write_guard_copy(tmp_path, key, theirs)
    write_guard_copy(tmp_path, key, old)
    (tmp_path / guard_copy_name(old.instance_id)).rename(tmp_path / LEGACY_COPY_NAME)

    (aside,) = set_aside_copies(tmp_path)
    assert aside.read_bytes() == sealed
    state, unreadable = read_guard_copies(guard_copies(tmp_path), key)
    assert unreadable == [aside.name]
    assert state is not None
    assert {item.purpose for item in state.deletions} == {
        Purpose.SLEEP,
        Purpose.STEPS,
        Purpose.HRV,
    }


@pytest.mark.parametrize("broken", ["another key", "no record"])
def test_a_guard_copy_never_stops_a_backup(world: HealthWorld, tmp_path: Path, broken: str) -> None:
    key = Fernet.generate_key()
    world.grant(Purpose.STEPS)
    record = world.process().health.guard.sealed_record
    if broken == "another key":
        state = record()
        assert state is not None
        write_guard_copy(tmp_path, Fernet.generate_key(), state)
    else:

        def record() -> GuardState | None:
            raise OSError("no record")

    service = OwnerBackupService(StoreBase(world.factory), health_record=record)

    result = service.create(directory=tmp_path, key=key, retention_count=5, retention_days=5)

    assert verify_backup_file(result.path, key) >= 1
    assert result.health_copy_failed is (broken == "no record")
    assert result.health_copies_unreadable == (1 if broken == "another key" else 0)


@pytest.mark.parametrize("seen", ["another directory", "an older dump"])
def test_a_process_that_cannot_vouch_can_still_turn_claude_off(
    world: HealthWorld, tmp_path: Path, seen: str
) -> None:
    world.grant(Purpose.STEPS, Purpose.CLAUDE_MEASURED, Purpose.SLEEP)
    world.seed_summaries("steps", 1)
    elsewhere = tmp_path / "elsewhere"
    if seen == "an older dump":
        dump = _copy_health_rows(world)
        world.container.health.consents.delete_category(world.actor, Category.SLEEP)
        _put_back(world, dump)
        stdio = world.process()
    else:
        stdio = world.process(state_directory=elsewhere)

    stdio.health.consents.share_with_claude(
        world.actor,
        Purpose.CLAUDE_MEASURED,
        on=False,
        version=CONSENT_VERSION,
        key="turn-off-1",
        correlation_id="turn-off",
    )

    assert stdio.health.consents.claude_sharing(world.actor) == frozenset()
    assert not (elsewhere / GUARD_FILE_NAME).exists()
    with pytest.raises(ConflictError):
        _read(stdio, world)
    consents = world.restart().health.consents.overview(world.actor).consents
    assert Purpose.CLAUDE_MEASURED not in consents
    recorded = {item.purpose for item in _file(world).deletions}
    # A database older than its file takes no new number; that would hide its age.
    expected = Purpose.SLEEP if seen == "an older dump" else Purpose.CLAUDE_MEASURED
    assert recorded == {expected}
