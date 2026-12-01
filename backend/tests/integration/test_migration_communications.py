"""Migration 125 adds the two communication tables and nothing else, and its constraints hold.

The upgrade keeps every existing row, the rollback returns the schema to exactly what migration 124
built, and the rows the application writes are bound by the limits, the coherence rules and the
owner-scoped foreign keys of the tables. The row tests run as the runtime role in a transaction
that is rolled back.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import DataError, IntegrityError
from yoyo import get_backend, read_migrations

from tests.db import database_factory, require_test_database_url
from tests.support.automation_rows import Sql, insert_owner
from tests.support.communication_rows import insert_draft, insert_item
from tests.support.migration_baseline import (
    ATTACHMENT_DETAILS,
    COMMUNICATIONS,
    _admin_url,
    _applied_ids,
    _apply,
    _migration_url,
    _reset_schema,
    _run,
    _snapshot,
    _tables,
    chain_through,
    ids_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)

NEW_TABLES = {"communication_items", "communication_drafts"}
OWNER = "00000000-0000-4000-8000-000000000001"
INDEXES = {
    "ix_communication_items_owner_changed",
    "ix_communication_items_owner_state",
    "ix_communication_items_trashed",
    "ix_communication_items_contact",
    "ix_communication_items_project",
    "ix_communication_items_task",
    "uq_communication_drafts_open_item",
    "ix_communication_drafts_item",
    "ix_communication_drafts_owner_updated",
}


def _tables_now() -> set[str]:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return _tables(connection)
    finally:
        engine.dispose()


def _users() -> int:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return connection.execute(text("SELECT count(*) FROM sidekick.users")).scalar_one()
    finally:
        engine.dispose()


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_tables_are_added_empty_and_every_existing_row_is_kept(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, ATTACHMENT_DETAILS))
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    before = _tables_now()
    assert NEW_TABLES.isdisjoint(before)

    _apply(chain_through(tmp_path, COMMUNICATIONS))

    assert _tables_now() == before | NEW_TABLES
    assert _applied_ids() == ids_through(COMMUNICATIONS)
    assert _users() == 1
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            counts = [
                connection.execute(text(f"SELECT count(*) FROM sidekick.{table}")).scalar_one()  # noqa: S608
                for table in sorted(NEW_TABLES)
            ]
            indexes = set(
                connection.scalars(
                    text(
                        "SELECT indexname FROM pg_indexes WHERE schemaname = 'sidekick' "
                        "AND tablename LIKE 'communication_%'"
                    )
                )
            )
    finally:
        engine.dispose()
    assert counts == [0] * len(NEW_TABLES)
    assert indexes >= INDEXES


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_returns_the_schema_to_what_migration_124_built(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, ATTACHMENT_DETAILS))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, COMMUNICATIONS)
    _apply(through)
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_draft(connection, OWNER, insert_item(connection, OWNER))
    finally:
        engine.dispose()
    backend = get_backend(_migration_url())
    migration = next(item for item in read_migrations(str(through)) if item.id == COMMUNICATIONS)

    with backend.lock():
        backend.rollback_one(migration)

    assert _snapshot() == expected
    assert _applied_ids() == ids_through(COMMUNICATIONS) - {COMMUNICATIONS}
    assert _users() == 1
    # The migration applies again.
    _apply(through)
    assert _tables_now() >= NEW_TABLES


@contextmanager
def _owner_connection() -> Iterator[tuple[Connection, str]]:
    """An owner written by the runtime role; nothing is committed."""

    database_factory()
    engine = create_engine(require_test_database_url())
    owner = str(uuid4())
    try:
        with engine.connect() as connection:
            try:
                insert_owner(connection, owner)
                yield connection, owner
            finally:
                connection.rollback()
    finally:
        engine.dispose()


def _insert_linkable(connection: Connection, owner: str) -> dict[str, str]:
    """A contact, a project (with its domain) and a task of the owner."""

    ids = {name: str(uuid4()) for name in ("contact", "domain", "project", "task")}
    connection.execute(
        text(
            "INSERT INTO sidekick.contacts "
            "(id, owner_id, display_name, display_name_key, archived, created_at, updated_at, "
            "version) VALUES (:id, :owner, 'Landlord', 'landlord', false, now(), now(), 1)"
        ),
        {"id": ids["contact"], "owner": owner},
    )
    connection.execute(
        text(
            "INSERT INTO sidekick.domains (id, owner_id, name, status, created_at, updated_at, "
            "version) VALUES (:id, :owner, 'Home', 'active', now(), now(), 1)"
        ),
        {"id": ids["domain"], "owner": owner},
    )
    connection.execute(
        text(
            "INSERT INTO sidekick.projects (id, owner_id, domain_id, title, status, created_at, "
            "updated_at, version) "
            "VALUES (:id, :owner, :domain, 'Move', 'active', now(), now(), 1)"
        ),
        {"id": ids["project"], "owner": owner, "domain": ids["domain"]},
    )
    connection.execute(
        text(
            "INSERT INTO sidekick.tasks (id, owner_id, title, status, priority, created_at, "
            "updated_at, version) VALUES (:id, :owner, 'Pay rent', 'todo', 'normal', now(), "
            "now(), 1)"
        ),
        {"id": ids["task"], "owner": owner},
    )
    return ids


def _count(connection: Connection, table: str, column: str, value: str) -> int:
    return connection.execute(
        text(f"SELECT count(*) FROM sidekick.{table} WHERE {column} = :value"),  # noqa: S608
        {"value": value},
    ).scalar_one()


@pytest.mark.integration
def test_a_matter_and_its_draft_start_with_the_documented_defaults() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        draft = insert_draft(connection, owner, item)
        item_row = (
            connection.execute(
                text(
                    "SELECT attention, responsibility, state, note, deferred_until, resolved_at, "
                    "follow_up_on, trashed_at FROM sidekick.communication_items WHERE id = :id"
                ),
                {"id": item},
            )
            .tuples()
            .one()
        )
        draft_row = (
            connection.execute(
                text(
                    "SELECT state, closed_at, destination_label "
                    "FROM sidekick.communication_drafts WHERE id = :id"
                ),
                {"id": draft},
            )
            .tuples()
            .one()
        )

    assert item_row == ("unknown", "unknown", "open", None, None, None, None, None)
    assert draft_row == ("editing", None, None)


@pytest.mark.integration
def test_the_open_draft_index_is_unique_and_partial() -> None:
    with _owner_connection() as (connection, _):
        definition = connection.execute(
            text(
                "SELECT indexdef FROM pg_indexes WHERE schemaname = 'sidekick' "
                "AND indexname = 'uq_communication_drafts_open_item'"
            )
        ).scalar_one()

    assert "UNIQUE" in definition
    assert "(item_id)" in definition
    assert "WHERE (closed_at IS NULL)" in definition


@pytest.mark.integration
def test_a_matter_has_at_most_one_open_draft_but_may_keep_closed_ones() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        insert_draft(connection, owner, item)

        # A closed draft beside the open one, and a second closed one, are allowed.
        insert_draft(connection, owner, item, closed_at=Sql("now()"), state="cancelled")
        insert_draft(connection, owner, item, closed_at=Sql("now()"), state="cancelled")
        assert _count(connection, "communication_drafts", "item_id", item) == 3

        with pytest.raises(IntegrityError):
            insert_draft(connection, owner, item)
        connection.rollback()


@pytest.mark.integration
def test_a_second_open_draft_is_allowed_once_the_first_is_closed() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        first = insert_draft(connection, owner, item)
        connection.execute(
            text("UPDATE sidekick.communication_drafts SET closed_at = now() WHERE id = :id"),
            {"id": first},
        )

        insert_draft(connection, owner, item)

        assert _count(connection, "communication_drafts", "item_id", item) == 2


@pytest.mark.integration
@pytest.mark.parametrize(
    "item",
    [
        {"title": ""},
        {"title": "   "},
        {"note": ""},
        # `deferred_until` is set exactly when the state is deferred.
        {"state": "deferred"},
        {"state": "open", "deferred_until": Sql("now()")},
        {"state": "resolved", "resolved_at": Sql("now()"), "deferred_until": Sql("now()")},
        # `resolved_at` is set exactly when the state is resolved.
        {"state": "resolved"},
        {"state": "open", "resolved_at": Sql("now()")},
        {"state": "deferred", "deferred_until": Sql("now()"), "resolved_at": Sql("now()")},
        {"version": 0},
    ],
)
def test_a_matter_that_breaks_a_rule_of_the_table_is_refused(item: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_item(connection, owner, **item)


@pytest.mark.integration
@pytest.mark.parametrize(
    "item", [{"title": "t" * 121}, {"note": "n" * 4001}], ids=["title", "note"]
)
def test_a_matter_longer_than_its_column_is_refused(item: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(DataError):
        insert_item(connection, owner, **item)


@pytest.mark.integration
def test_a_matter_may_sit_at_every_limit_and_in_every_coherent_state() -> None:
    with _owner_connection() as (connection, owner):
        insert_item(connection, owner, title="t" * 120, note="n" * 4000)
        insert_item(connection, owner, state="deferred", deferred_until=Sql("now()"))
        insert_item(connection, owner, state="resolved", resolved_at=Sql("now()"))
        insert_item(connection, owner, state="open", trashed_at=Sql("now()"))


@pytest.mark.integration
@pytest.mark.parametrize(
    "draft",
    [
        {"destination_label": ""},
        {"destination_label": "   "},
        {"version": 0},
    ],
)
def test_a_draft_that_breaks_a_rule_of_the_table_is_refused(draft: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_draft(connection, owner, insert_item(connection, owner), **draft)


@pytest.mark.integration
def test_a_draft_label_longer_than_its_column_is_refused() -> None:
    with _owner_connection() as (connection, owner), pytest.raises(DataError):
        insert_draft(connection, owner, insert_item(connection, owner), destination_label="d" * 121)


@pytest.mark.integration
def test_a_draft_may_have_a_label_at_the_limit_and_an_empty_body() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        insert_draft(connection, owner, item, destination_label="d" * 120, body="")


@pytest.mark.integration
def test_a_draft_is_erased_with_its_matter() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        draft = insert_draft(connection, owner, item)

        connection.execute(
            text("DELETE FROM sidekick.communication_items WHERE id = :id"), {"id": item}
        )

        assert _count(connection, "communication_drafts", "id", draft) == 0


@pytest.mark.integration
def test_a_draft_cannot_name_a_matter_of_another_owner() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        stranger = str(uuid4())
        insert_owner(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_draft(connection, stranger, item)
        connection.rollback()


@pytest.mark.integration
@pytest.mark.parametrize("link", ["contact", "project", "task"])
def test_a_link_is_cleared_when_the_record_is_erased_and_nothing_else_changes(link: str) -> None:
    table = {"contact": "contacts", "project": "projects", "task": "tasks"}[link]
    with _owner_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)
        item = insert_item(
            connection,
            owner,
            contact_id=ids["contact"],
            project_id=ids["project"],
            task_id=ids["task"],
        )

        connection.execute(
            text(f"DELETE FROM sidekick.{table} WHERE id = :id"),  # noqa: S608
            {"id": ids[link]},
        )

        row = (
            connection.execute(
                text(
                    "SELECT owner_id::text, contact_id::text, project_id::text, task_id::text "
                    "FROM sidekick.communication_items WHERE id = :id"
                ),
                {"id": item},
            )
            .tuples()
            .one()
        )

    expected: dict[str, str | None] = {
        "contact": ids["contact"],
        "project": ids["project"],
        "task": ids["task"],
    }
    expected[link] = None
    assert row == (owner, expected["contact"], expected["project"], expected["task"])


@pytest.mark.integration
@pytest.mark.parametrize("link", ["contact", "project", "task"])
def test_a_matter_cannot_link_to_a_record_of_another_owner(link: str) -> None:
    with _owner_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = _insert_linkable(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_item(connection, owner, **{f"{link}_id": theirs[link]})
        connection.rollback()


@pytest.mark.integration
def test_a_matter_may_link_to_records_of_its_own_owner() -> None:
    with _owner_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)

        insert_item(
            connection,
            owner,
            contact_id=ids["contact"],
            project_id=ids["project"],
            task_id=ids["task"],
        )


@pytest.mark.integration
def test_erasing_the_owner_removes_their_matters_and_drafts() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        draft = insert_draft(connection, owner, item)

        connection.execute(text("DELETE FROM sidekick.users WHERE id = :id"), {"id": owner})

        assert _count(connection, "communication_items", "id", item) == 0
        assert _count(connection, "communication_drafts", "id", draft) == 0
