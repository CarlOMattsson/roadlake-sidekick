"""Migration 134 adds `steps.status_before_completion`, and nothing else.

A Step that exists stands with the column empty (it reopens as to do, as it always did), the
rollback drops only the column and returns the schema to what migration 133 built, and the
migration applies again afterwards.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from yoyo import get_backend, read_migrations

from tests.support.automation_rows import insert_owner
from tests.support.migration_baseline import (
    REVIEW_SUPERSEDES,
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
def test_existing_steps_stand_empty_and_the_rollback_drops_only_the_column(tmp_path: Path) -> None:
    owner, task, step = (str(uuid4()) for _ in range(3))
    _reset_schema()
    _apply(chain_through(tmp_path, REVIEW_SUPERSEDES))
    before = _snapshot()
    through = chain_through(tmp_path, STEP_STATUS_BEFORE_COMPLETION)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            connection.execute(
                text(
                    "INSERT INTO sidekick.tasks (id, owner_id, title, status, priority, "
                    "created_at, updated_at, version) "
                    "VALUES (:task, :owner, 'Task', 'todo', 'normal', now(), now(), 1)"
                ),
                {"task": task, "owner": owner},
            )
            connection.execute(
                text(
                    "INSERT INTO sidekick.steps (id, owner_id, task_id, title, status, position, "
                    "created_at, updated_at, version) "
                    "VALUES (:step, :owner, :task, 'Step', 'completed', 0, now(), now(), 1)"
                ),
                {"step": step, "owner": owner, "task": task},
            )

        _apply(through)

        assert _applied_ids() == ids_through(STEP_STATUS_BEFORE_COMPLETION)
        with engine.connect() as connection:
            held = connection.execute(
                text("SELECT status, status_before_completion FROM sidekick.steps")
            ).all()
        assert [tuple(row) for row in held] == [("completed", None)]

        backend = get_backend(_migration_url())
        [migration] = [
            item
            for item in read_migrations(str(through))
            if item.id == STEP_STATUS_BEFORE_COMPLETION
        ]
        with backend.lock():
            backend.rollback_one(migration)

        assert _snapshot() == before
        with engine.connect() as connection:
            left = connection.execute(text("SELECT status FROM sidekick.steps")).scalars().all()
        assert left == ["completed"]
    finally:
        engine.dispose()
    # The migration applies again.
    _apply(through)
    assert _applied_ids() == ids_through(STEP_STATUS_BEFORE_COMPLETION)
