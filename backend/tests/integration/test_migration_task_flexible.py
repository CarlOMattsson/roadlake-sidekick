"""Migration 144 adds whether a Task is flexible.

A database at 142 upgrades through 143 to 144 and keeps its Tasks, each of unknown flexibility.
Rolling back 144 and then 143 returns the schema to what each of them found, and the upgrade applies
again.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.automation_rows import insert_owner
from tests.support.migration_baseline import (
    TASK_FLEXIBLE,
    TRIAGE_RUNS,
    WEB_SESSIONS,
    _admin_url,
    _applied_ids,
    _apply,
    _migration_url,
    _reset_schema,
    _snapshot,
    chain_through,
    ids_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_an_upgrade_from_142_adds_the_column_as_unknown_and_rolls_back_to_142(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, TRIAGE_RUNS))
    at_142 = _snapshot()
    through_143 = chain_through(tmp_path, WEB_SESSIONS)
    through = chain_through(tmp_path, TASK_FLEXIBLE)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            connection.execute(
                text(
                    "INSERT INTO sidekick.tasks (id, owner_id, title, status, priority, version, "
                    "attention_requested, created_at, updated_at) VALUES (:id, :owner, 'kept', "
                    "'todo', 'normal', 1, false, now(), now())"
                ),
                {"id": str(uuid4()), "owner": owner},
            )
        _apply(through_143)
        at_143 = _snapshot()

        _apply(through)

        assert _applied_ids() == ids_through(TASK_FLEXIBLE)
        with engine.connect() as connection:
            rows = connection.execute(text("SELECT title, flexible FROM sidekick.tasks")).all()
            assert [tuple(row) for row in rows] == [("kept", None)]

        _roll_back(through, TASK_FLEXIBLE)
        assert _snapshot() == at_143
        _roll_back(through, WEB_SESSIONS)
        assert _snapshot() == at_142
        assert _applied_ids() == ids_through(TRIAGE_RUNS)

        _apply(through)
        assert _applied_ids() == ids_through(TASK_FLEXIBLE)
        with engine.connect() as connection:
            assert connection.scalar(text("SELECT title FROM sidekick.tasks")) == "kept"
    finally:
        engine.dispose()


def _roll_back(through: Path, migration_id: str) -> None:
    backend = get_backend(_migration_url())
    [migration] = [item for item in read_migrations(str(through)) if item.id == migration_id]
    with backend.lock():
        backend.rollback_one(migration)
