"""Migration 141 adds `ix_audit_events_communication_turn`.

The index holds only the events about Communications matters, the audit rows that exist stay, the
rollback drops only the index and returns the schema to what migration 140 built, and the migration
applies again afterwards.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import Engine, create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.automation_rows import insert_owner
from tests.support.migration_baseline import (
    AUDIT_TURN_INDEX,
    HEALTH_DATA,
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

INDEX = "ix_audit_events_communication_turn"


def _definition(engine: Engine) -> str | None:
    with engine.connect() as connection:
        return connection.scalar(
            text(
                "SELECT indexdef FROM pg_indexes "
                "WHERE schemaname = 'sidekick' AND indexname = :name"
            ),
            {"name": INDEX},
        )


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_index_is_added_over_the_rows_that_exist_and_the_rollback_drops_only_it(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, HEALTH_DATA))
    before = _snapshot()
    through = chain_through(tmp_path, AUDIT_TURN_INDEX)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            connection.execute(
                text(
                    "INSERT INTO sidekick.audit_events "
                    "(id, actor_id, event, outcome, target_type, target_id, occurred_at) "
                    "VALUES (gen_random_uuid(), :owner, 'communication_item.given_me', 'success', "
                    "'communication_item', gen_random_uuid(), now())"
                ),
                {"owner": owner},
            )
        assert _definition(engine) is None

        _apply(through)

        assert _applied_ids() == ids_through(AUDIT_TURN_INDEX)
        definition = _definition(engine) or ""
        assert "(actor_id, target_id, event, occurred_at)" in definition
        assert "WHERE ((target_type)::text = 'communication_item'::text)" in definition

        backend = get_backend(_migration_url())
        [migration] = [
            item for item in read_migrations(str(through)) if item.id == AUDIT_TURN_INDEX
        ]
        with backend.lock():
            backend.rollback_one(migration)

        assert _definition(engine) is None
        assert _snapshot() == before
        with engine.connect() as connection:
            left = connection.scalar(text("SELECT count(*) FROM sidekick.audit_events"))
        assert left == 1

        # The migration applies again.
        _apply(through)
        assert _applied_ids() == ids_through(AUDIT_TURN_INDEX)
        assert _definition(engine) is not None
    finally:
        engine.dispose()
