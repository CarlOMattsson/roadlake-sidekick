"""Migration 145 adds what the browser workspace has open.

A database at 144 upgrades to 145, where the application role may read, write and delete the new
table, and rolls back to what it was.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.migration_baseline import (
    TASK_FLEXIBLE,
    WEB_OPEN_VIEW,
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
def test_an_upgrade_from_144_adds_the_table_with_its_grants_and_rolls_back(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, TASK_FLEXIBLE))
    at_144 = _snapshot()
    through = chain_through(tmp_path, WEB_OPEN_VIEW)
    engine = create_engine(_admin_url())
    try:
        _apply(through)
        assert _applied_ids() == ids_through(WEB_OPEN_VIEW)
        with engine.connect() as connection:
            granted = {
                privilege: connection.scalar(
                    text(
                        "SELECT has_table_privilege("
                        "'sidekick_app', 'sidekick.web_open_views', :privilege)"
                    ),
                    {"privilege": privilege},
                )
                for privilege in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE")
            }
        assert granted == {
            "SELECT": True,
            "INSERT": True,
            "UPDATE": True,
            "DELETE": True,
            "TRUNCATE": False,
        }

        backend = get_backend(_migration_url())
        [migration] = [m for m in read_migrations(str(through)) if m.id == WEB_OPEN_VIEW]
        with backend.lock():
            backend.rollback_one(migration)
        assert _snapshot() == at_144
    finally:
        engine.dispose()
