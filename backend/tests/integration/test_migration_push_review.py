"""Migration 130 lets a push reminder be of kind `review` with a count of due cards, and its
constraints hold.

The upgrade keeps every existing reminder, the rollback returns the schema to exactly what
migration 129 built (after removing the rows of kind `review`), and the rows the application writes
are bound by the shape of each kind. The row tests run as the runtime role in a transaction that is
rolled back.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import IntegrityError
from yoyo import get_backend, read_migrations

from tests.db import database_factory, require_test_database_url
from tests.support.automation_rows import Sql, insert_owner, insert_row
from tests.support.migration_baseline import (
    LIBRARY,
    PUSH_REVIEW,
    _admin_url,
    _applied_ids,
    _apply,
    _migration_url,
    _reset_schema,
    _run,
    _snapshot,
    chain_through,
    ids_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)

OWNER = "00000000-0000-4000-8000-000000000001"


def _insert_reminder(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "user_id": owner_id,
        "kind": "review",
        "dedup_key": f"r:{uuid4().hex[:10]}",
        "review_due": 3,
        "scheduled_for": Sql("now()"),
        "created_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "push_reminders", values)
    return str(values["id"])


def _keep_a_summary() -> None:
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    _run(
        "INSERT INTO sidekick.push_reminders (id, user_id, kind, dedup_key, summary_today, "
        "summary_overdue, scheduled_for, created_at) "
        "VALUES (gen_random_uuid(), :id, 'summary', 's:2026-11-09', 2, 1, now(), now())",
        {"id": OWNER},
    )


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_column_is_added_and_every_existing_reminder_is_kept(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, LIBRARY))
    _keep_a_summary()

    _apply(chain_through(tmp_path, PUSH_REVIEW))

    assert _applied_ids() == ids_through(PUSH_REVIEW)
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            row = connection.execute(
                text("SELECT kind, summary_today, review_due FROM sidekick.push_reminders")
            ).one()
    finally:
        engine.dispose()
    assert tuple(row) == ("summary", 2, None)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_removes_review_reminders_restores_the_schema_and_can_be_applied_again(
    tmp_path: Path,
) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, LIBRARY))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, PUSH_REVIEW)
    _apply(through)
    _keep_a_summary()
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            _insert_reminder(connection, OWNER)
    finally:
        engine.dispose()
    backend = get_backend(_migration_url())
    migration = next(item for item in read_migrations(str(through)) if item.id == PUSH_REVIEW)

    with backend.lock():
        backend.rollback_one(migration)

    assert _snapshot() == expected
    assert _applied_ids() == ids_through(LIBRARY)
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            kinds = list(connection.scalars(text("SELECT kind FROM sidekick.push_reminders")))
    finally:
        engine.dispose()
    assert kinds == ["summary"]
    _apply(through)
    assert _applied_ids() == ids_through(PUSH_REVIEW)


@contextmanager
def _owner() -> Iterator[tuple[Connection, str]]:
    """An owner written by the runtime role; nothing is committed."""

    database_factory()
    engine = create_engine(require_test_database_url())
    owner = str(uuid4())
    try:
        with engine.connect() as connection:
            insert_owner(connection, owner)
            try:
                yield connection, owner
            finally:
                connection.rollback()
    finally:
        engine.dispose()


@pytest.mark.integration
def test_a_review_reminder_holds_a_count_and_one_a_day_per_owner() -> None:
    with _owner() as (connection, owner):
        _insert_reminder(connection, owner, dedup_key="r:2026-11-09", review_due=12)
        row = connection.execute(
            text("SELECT kind, review_due, payload_title FROM sidekick.push_reminders")
        ).one()
        assert tuple(row) == ("review", 12, None)
        with pytest.raises(IntegrityError):
            _insert_reminder(connection, owner, dedup_key="r:2026-11-09")


@pytest.mark.integration
@pytest.mark.parametrize(
    "values",
    [
        {"review_due": None},
        {"review_due": 0},
        {"review_due": -1},
        {"kind": "summary", "summary_today": 1, "summary_overdue": 0},
        {"kind": "test", "payload_title": "Test"},
        {"kind": "other"},
    ],
)
def test_a_reminder_that_breaks_the_shape_of_its_kind_is_refused(values: dict[str, Any]) -> None:
    with _owner() as (connection, owner), pytest.raises(IntegrityError):
        _insert_reminder(connection, owner, **values)
