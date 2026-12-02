"""Migration 127 adds the source of a matter, the reviews and the temporary source context.

The upgrade keeps every existing matter (as a `manual` one), the rollback returns the schema to
exactly what migration 126 built, and the rows the application writes are bound by the coherence
rules, the limits and the owner-scoped foreign keys of the new columns and tables. The row tests run
as the runtime role in a transaction that is rolled back.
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
from tests.support.communication_rows import (
    insert_context,
    insert_draft,
    insert_item,
    insert_reference,
    insert_review,
)
from tests.support.migration_baseline import (
    COMMUNICATION_SOURCES,
    REFERENCE_PROVIDERS,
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

NEW_TABLES = {"communication_reviews", "communication_source_context"}
NEW_ITEM_COLUMNS = {
    "source_kind",
    "account_label",
    "source_reference_id",
    "last_checked_at",
    "review_id",
    "resolution",
}
OWNER = "00000000-0000-4000-8000-000000000001"
CREATED = Sql("timestamptz '2026-01-01 12:00:00+00'")


def _tables_now() -> set[str]:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return _tables(connection)
    finally:
        engine.dispose()


def _item_columns() -> set[str]:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return set(
                connection.scalars(
                    text(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_schema = 'sidekick' AND table_name = 'communication_items'"
                    )
                )
            )
    finally:
        engine.dispose()


def _insert_owner_and_matter() -> str:
    """The matter a 126 installation holds: an owner with one matter and its draft."""

    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            item = insert_item(connection, OWNER, title="Kept matter")
            insert_draft(connection, OWNER, item)
    finally:
        engine.dispose()
    return item


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_upgrade_keeps_every_existing_matter_as_a_manual_one(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, REFERENCE_PROVIDERS))
    item = _insert_owner_and_matter()
    before = _tables_now()
    assert NEW_TABLES.isdisjoint(before)
    assert NEW_ITEM_COLUMNS.isdisjoint(_item_columns())

    _apply(chain_through(tmp_path, COMMUNICATION_SOURCES))

    assert _tables_now() == before | NEW_TABLES
    assert _item_columns() >= NEW_ITEM_COLUMNS
    assert _applied_ids() == ids_through(COMMUNICATION_SOURCES)
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            row = (
                connection.execute(
                    text(
                        "SELECT title, source_kind, account_label, source_reference_id, "
                        "last_checked_at, review_id, resolution "
                        "FROM sidekick.communication_items WHERE id = :id"
                    ),
                    {"id": item},
                )
                .tuples()
                .one()
            )
            drafts = connection.execute(
                text("SELECT count(*) FROM sidekick.communication_drafts")
            ).scalar_one()
            counts = [
                connection.execute(text(f"SELECT count(*) FROM sidekick.{table}")).scalar_one()  # noqa: S608
                for table in sorted(NEW_TABLES)
            ]
    finally:
        engine.dispose()
    assert row == ("Kept matter", "manual", None, None, None, None, None)
    assert drafts == 1
    assert counts == [0] * len(NEW_TABLES)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_returns_the_schema_to_what_migration_126_built(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, REFERENCE_PROVIDERS))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, COMMUNICATION_SOURCES)
    _apply(through)
    item = _insert_owner_and_matter()
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            review = insert_review(connection, OWNER)
            reference = insert_reference(connection, OWNER)
            connection.execute(
                text(
                    "UPDATE sidekick.communication_items SET source_kind = 'gmail', "
                    "review_id = :review, source_reference_id = :reference WHERE id = :id"
                ),
                {"review": review, "reference": reference, "id": item},
            )
            insert_context(connection, OWNER, item)
    finally:
        engine.dispose()
    backend = get_backend(_migration_url())
    migration = next(
        entry for entry in read_migrations(str(through)) if entry.id == COMMUNICATION_SOURCES
    )

    with backend.lock():
        backend.rollback_one(migration)

    assert _snapshot() == expected
    assert _applied_ids() == ids_through(COMMUNICATION_SOURCES) - {COMMUNICATION_SOURCES}
    assert _tables_now().isdisjoint(NEW_TABLES)
    assert NEW_ITEM_COLUMNS.isdisjoint(_item_columns())
    # The matter survives the rollback, and the migration applies again.
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            kept = connection.execute(
                text("SELECT count(*) FROM sidekick.communication_items WHERE id = :id"),
                {"id": item},
            ).scalar_one()
    finally:
        engine.dispose()
    assert kept == 1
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


def _value(connection: Connection, table: str, column: str, row_id: str) -> Any:
    return connection.execute(
        text(f"SELECT {column} FROM sidekick.{table} WHERE id = :id"),  # noqa: S608
        {"id": row_id},
    ).scalar_one()


def _count(connection: Connection, table: str, row_id: str) -> int:
    return connection.execute(
        text(f"SELECT count(*) FROM sidekick.{table} WHERE id = :id"),  # noqa: S608
        {"id": row_id},
    ).scalar_one()


@pytest.mark.integration
def test_a_new_matter_is_manual_without_a_source_by_default() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner)
        row = (
            connection.execute(
                text(
                    "SELECT source_kind, account_label, source_reference_id, last_checked_at, "
                    "review_id, resolution FROM sidekick.communication_items WHERE id = :id"
                ),
                {"id": item},
            )
            .tuples()
            .one()
        )

    assert row == ("manual", None, None, None, None, None)


@pytest.mark.integration
def test_the_source_context_table_is_unlogged_and_the_other_communication_tables_are_not() -> None:
    with _owner_connection() as (connection, _):
        persistence = {
            name: kind
            for name, kind in connection.execute(
                text(
                    "SELECT c.relname, c.relpersistence::text FROM pg_class c "
                    "WHERE c.relnamespace = 'sidekick'::regnamespace AND c.relkind = 'r' "
                    "AND c.relname LIKE 'communication\\_%'"
                )
            )
        }

    assert persistence["communication_source_context"] == "u"
    others = {
        name: kind for name, kind in persistence.items() if name != "communication_source_context"
    }
    assert {"communication_items", "communication_drafts", "communication_reviews"} <= set(others)
    assert set(others.values()) == {"p"}


@pytest.mark.integration
def test_a_manual_matter_cannot_have_an_account_label() -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_item(connection, owner, source_kind="manual", account_label="Slack work")


@pytest.mark.integration
def test_a_manual_matter_cannot_have_a_pointer_even_to_an_existing_reference() -> None:
    with _owner_connection() as (connection, owner):
        reference = insert_reference(connection, owner)
        with pytest.raises(IntegrityError):
            insert_item(connection, owner, source_reference_id=reference)


@pytest.mark.integration
def test_a_sourced_matter_may_have_a_label_and_a_pointer() -> None:
    with _owner_connection() as (connection, owner):
        reference = insert_reference(connection, owner)
        item = insert_item(
            connection,
            owner,
            source_kind="gmail",
            account_label="a" * 60,
            source_reference_id=reference,
        )

        assert _value(connection, "communication_items", "source_reference_id", item) is not None


@pytest.mark.integration
def test_a_matter_cannot_point_to_a_reference_of_another_owner() -> None:
    with _owner_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = insert_reference(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_item(connection, owner, source_kind="gmail", source_reference_id=theirs)


@pytest.mark.integration
@pytest.mark.parametrize(
    "overrides",
    [
        {"state": "open", "resolution": "answered"},
        {"state": "deferred", "deferred_until": Sql("now()"), "resolution": "other"},
    ],
    ids=["open", "deferred"],
)
def test_a_resolution_needs_a_resolved_matter(overrides: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_item(connection, owner, **overrides)


@pytest.mark.integration
def test_a_resolved_matter_may_have_a_resolution_or_none() -> None:
    with _owner_connection() as (connection, owner):
        insert_item(
            connection, owner, state="resolved", resolved_at=Sql("now()"), resolution="answered"
        )
        insert_item(connection, owner, state="resolved", resolved_at=Sql("now()"))


@pytest.mark.integration
@pytest.mark.parametrize("label", ["", "   "], ids=["empty", "blank"])
def test_an_account_label_must_have_text(label: str) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_item(connection, owner, source_kind="slack", account_label=label)


@pytest.mark.integration
def test_an_account_label_longer_than_sixty_characters_is_refused() -> None:
    with _owner_connection() as (connection, owner), pytest.raises(DataError):
        insert_item(connection, owner, source_kind="slack", account_label="a" * 61)


@pytest.mark.integration
@pytest.mark.parametrize(
    "review",
    [
        {"source_kind": "manual"},
        {"account_label": ""},
        {"account_label": "   "},
        {
            "window_from": Sql("timestamptz '2026-01-02 00:00:00+00'"),
            "window_to": Sql("timestamptz '2026-01-01 00:00:00+00'"),
        },
        {"scope_note": ""},
        {"not_accessed_note": ""},
        {"item_count": -1},
    ],
    ids=[
        "manual",
        "empty_label",
        "blank_label",
        "window_reversed",
        "empty_scope_note",
        "empty_not_accessed_note",
        "negative_count",
    ],
)
def test_a_review_that_breaks_a_rule_of_the_table_is_refused(review: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_review(connection, owner, **review)


@pytest.mark.integration
@pytest.mark.parametrize(
    "review",
    [{"account_label": "a" * 61}, {"scope_note": "n" * 301}, {"not_accessed_note": "n" * 301}],
    ids=["label", "scope_note", "not_accessed_note"],
)
def test_a_review_longer_than_its_column_is_refused(review: dict[str, Any]) -> None:
    with _owner_connection() as (connection, owner), pytest.raises(DataError):
        insert_review(connection, owner, **review)


@pytest.mark.integration
def test_a_review_may_sit_at_every_limit() -> None:
    same = Sql("timestamptz '2026-01-01 00:00:00+00'")
    with _owner_connection() as (connection, owner):
        insert_review(
            connection,
            owner,
            account_label="a" * 60,
            scope_note="n" * 300,
            not_accessed_note="n" * 300,
            window_from=same,
            window_to=same,
            item_count=0,
        )
        insert_review(connection, owner, account_label=None, scope_note=None)


@pytest.mark.integration
def test_a_matter_cannot_name_a_review_of_another_owner() -> None:
    with _owner_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = insert_review(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_item(connection, owner, source_kind="slack", review_id=theirs)


@pytest.mark.integration
def test_erasing_a_review_clears_the_link_and_keeps_the_matter_and_its_check_time() -> None:
    with _owner_connection() as (connection, owner):
        review = insert_review(connection, owner)
        item = insert_item(
            connection,
            owner,
            source_kind="slack",
            review_id=review,
            last_checked_at=Sql("timestamptz '2026-01-01 12:00:00+00'"),
        )

        connection.execute(
            text("DELETE FROM sidekick.communication_reviews WHERE id = :id"), {"id": review}
        )

        assert _count(connection, "communication_items", item) == 1
        assert _value(connection, "communication_items", "review_id", item) is None
        assert _value(connection, "communication_items", "last_checked_at", item) is not None


@pytest.mark.integration
def test_erasing_a_reference_clears_the_pointers_and_keeps_the_matter() -> None:
    with _owner_connection() as (connection, owner):
        reference = insert_reference(connection, owner)
        item = insert_item(connection, owner, source_kind="gmail", source_reference_id=reference)
        context = insert_context(connection, owner, item, source_reference_id=reference)

        connection.execute(
            text("DELETE FROM sidekick.external_references WHERE id = :id"), {"id": reference}
        )

        assert _count(connection, "communication_items", item) == 1
        assert _value(connection, "communication_items", "source_reference_id", item) is None
        assert _count(connection, "communication_source_context", context) == 1
        assert (
            _value(connection, "communication_source_context", "source_reference_id", context)
            is None
        )


@pytest.mark.integration
@pytest.mark.parametrize(
    "context",
    [
        {"kind": "note"},
        {"content": ""},
        {"source_kind": "manual"},
        {"created_at": CREATED, "expires_at": CREATED},
        {"created_at": CREATED, "expires_at": Sql("timestamptz '2026-01-01 11:59:00+00'")},
        {"created_at": CREATED, "expires_at": Sql("timestamptz '2026-01-02 12:01:00+00'")},
        {"created_at": CREATED, "expires_at": None},
    ],
    ids=[
        "kind",
        "empty_content",
        "manual_source",
        "expires_at_created_at",
        "expires_before_created",
        "expires_after_24h01",
        "expires_null",
    ],
)
def test_source_context_that_breaks_a_rule_of_the_table_is_refused(
    context: dict[str, Any],
) -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        with pytest.raises(IntegrityError):
            insert_context(connection, owner, item, **context)


@pytest.mark.integration
def test_source_context_longer_than_its_column_is_refused() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        with pytest.raises(DataError):
            insert_context(connection, owner, item, content="c" * 4001)


@pytest.mark.integration
@pytest.mark.parametrize(
    "expires_at",
    [
        Sql("timestamptz '2026-01-01 12:00:01+00'"),
        Sql("timestamptz '2026-01-02 11:59:00+00'"),
        Sql("timestamptz '2026-01-02 12:00:00+00'"),
    ],
    ids=["one_second", "23h59", "exactly_24h"],
)
def test_source_context_may_live_up_to_twenty_four_hours(expires_at: Sql) -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        for kind in ("summary", "excerpt"):
            insert_context(
                connection,
                owner,
                item,
                kind=kind,
                content="c" * 4000,
                created_at=CREATED,
                expires_at=expires_at,
            )


@pytest.mark.integration
def test_source_context_cannot_name_a_matter_of_another_owner() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        stranger = str(uuid4())
        insert_owner(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_context(connection, stranger, item)


@pytest.mark.integration
def test_source_context_cannot_point_to_a_reference_of_another_owner() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = insert_reference(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_context(connection, owner, item, source_reference_id=theirs)


@pytest.mark.integration
def test_source_context_is_erased_with_its_matter() -> None:
    with _owner_connection() as (connection, owner):
        item = insert_item(connection, owner, source_kind="gmail")
        context = insert_context(connection, owner, item)

        connection.execute(
            text("DELETE FROM sidekick.communication_items WHERE id = :id"), {"id": item}
        )

        assert _count(connection, "communication_source_context", context) == 0


@pytest.mark.integration
def test_erasing_the_owner_removes_their_reviews_and_source_context() -> None:
    with _owner_connection() as (connection, owner):
        review = insert_review(connection, owner)
        context = insert_context(connection, owner, insert_item(connection, owner))

        connection.execute(text("DELETE FROM sidekick.users WHERE id = :id"), {"id": owner})

        assert _count(connection, "communication_reviews", review) == 0
        assert _count(connection, "communication_source_context", context) == 0
