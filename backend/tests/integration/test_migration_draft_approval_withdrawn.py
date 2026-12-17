"""Migration 135 adds `communication_drafts.approval_withdrawn_at` and `approval_withdrawn_fields`.

A draft that exists stands with both columns empty (no trace of an approval taken away), the
rollback drops only the two columns and returns the schema to what migration 134 built, and the
migration applies again afterwards.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.automation_rows import insert_owner
from tests.support.communication_rows import insert_draft, insert_item
from tests.support.migration_baseline import (
    DRAFT_APPROVAL_WITHDRAWN,
    STEP_STATUS_BEFORE_COMPLETION,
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
def test_existing_drafts_stand_without_a_trace_and_the_rollback_drops_only_the_columns(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, STEP_STATUS_BEFORE_COMPLETION))
    before = _snapshot()
    through = chain_through(tmp_path, DRAFT_APPROVAL_WITHDRAWN)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            insert_draft(connection, owner, insert_item(connection, owner))

        _apply(through)

        assert _applied_ids() == ids_through(DRAFT_APPROVAL_WITHDRAWN)
        with engine.connect() as connection:
            held = connection.execute(
                text(
                    "SELECT state, approval_withdrawn_at, approval_withdrawn_fields "
                    "FROM sidekick.communication_drafts"
                )
            ).all()
        assert [tuple(row) for row in held] == [("editing", None, None)]

        backend = get_backend(_migration_url())
        [migration] = [
            item for item in read_migrations(str(through)) if item.id == DRAFT_APPROVAL_WITHDRAWN
        ]
        with backend.lock():
            backend.rollback_one(migration)

        assert _snapshot() == before
        with engine.connect() as connection:
            left = connection.execute(
                text("SELECT count(*) FROM sidekick.communication_drafts")
            ).scalar_one()
        assert left == 1
    finally:
        engine.dispose()
    # The migration applies again.
    _apply(through)
    assert _applied_ids() == ids_through(DRAFT_APPROVAL_WITHDRAWN)
