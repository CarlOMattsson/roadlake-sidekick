"""Migration 142 adds the triage tables.

A database at 141 keeps its rows, the runtime role may read, insert and update the three tables and
delete nothing, the rollback returns the schema to what 141 built, and the migration applies again.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.automation_rows import insert_owner
from tests.support.migration_baseline import (
    AUDIT_TURN_INDEX,
    TRIAGE_RUNS,
    _admin_url,
    _applied_ids,
    _apply,
    _migration_url,
    _reset_schema,
    _snapshot,
    _tables,
    chain_through,
    ids_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)

TABLES = ("triage_runs", "triage_items", "triage_decisions")
PRIVILEGES = text(
    "SELECT privilege FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) "
    "AS privilege WHERE has_table_privilege('sidekick_app', :relation, privilege)"
)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_tables_are_added_beside_the_rows_that_exist_and_rolled_back_alone(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, AUDIT_TURN_INDEX))
    before = _snapshot()
    through = chain_through(tmp_path, TRIAGE_RUNS)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)

        _apply(through)

        assert _applied_ids() == ids_through(TRIAGE_RUNS)
        with engine.connect() as connection:
            assert set(TABLES) <= _tables(connection)
            for table in TABLES:
                granted = set(connection.scalars(PRIVILEGES, {"relation": f"sidekick.{table}"}))
                assert granted == {"SELECT", "INSERT", "UPDATE"}, table
            assert connection.scalar(text("SELECT count(*) FROM sidekick.users")) == 1

        backend = get_backend(_migration_url())
        [migration] = [item for item in read_migrations(str(through)) if item.id == TRIAGE_RUNS]
        with backend.lock():
            backend.rollback_one(migration)

        assert _snapshot() == before
        _apply(through)
        assert _applied_ids() == ids_through(TRIAGE_RUNS)
    finally:
        engine.dispose()
