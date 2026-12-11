"""Migration 129 adds the seven library tables and the foreign key of the fact cards, and its
constraints hold.

The upgrade keeps every existing row, the rollback returns the schema to exactly what migration 128
built, and the rows the application writes are bound by the closed value sets, the limits, the
coherence rules and the owner-scoped foreign keys. The row tests run as the runtime role in a
transaction that is rolled back.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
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
from tests.support.library_rows import (
    URL_KEY,
    insert_fact,
    insert_item,
    insert_item_page,
    insert_library_settings,
    insert_page,
    insert_revision,
    insert_vault_file,
)
from tests.support.migration_baseline import (
    LIBRARY,
    PRIORITIES,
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
from tests.support.review_rows import insert_card

NEW_TABLES = {
    "library_facts",
    "library_item_pages",
    "library_items",
    "library_page_revisions",
    "library_pages",
    "library_settings",
    "library_vault_files",
}
OWNER = "00000000-0000-4000-8000-000000000001"
URL = {"url": "https://example.com/a", "url_key": URL_KEY, "source_domain": "example.com"}
Insert = Callable[..., Any]


@contextmanager
def _admin_connection() -> Iterator[Connection]:
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            yield connection
    finally:
        engine.dispose()


def _keep_an_owner() -> None:
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_tables_are_added_empty_and_every_existing_row_is_kept(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, PRIORITIES))
    _keep_an_owner()
    with _admin_connection() as connection:
        before = _tables(connection)
    assert NEW_TABLES.isdisjoint(before)

    _apply(chain_through(tmp_path, LIBRARY))

    assert _applied_ids() == ids_through(LIBRARY)
    with _admin_connection() as connection:
        assert _tables(connection) == before | NEW_TABLES
        assert connection.scalar(text("SELECT count(*) FROM sidekick.users")) == 1


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_drops_the_tables_and_the_fact_cards_and_can_be_applied_again(
    tmp_path: Path,
) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, PRIORITIES))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, LIBRARY)
    _apply(through)
    _keep_an_owner()
    with _admin_connection() as connection:
        insert_library_settings(connection, OWNER)
        insert_item(connection, OWNER)
        insert_card(connection, OWNER)
    backend = get_backend(_migration_url())
    migration = next(item for item in read_migrations(str(through)) if item.id == LIBRARY)

    with backend.lock():
        backend.rollback_one(migration)

    assert _snapshot() == expected
    assert _applied_ids() == ids_through(PRIORITIES)
    with _admin_connection() as connection:
        assert connection.scalar(text("SELECT count(*) FROM sidekick.review_cards")) == 0
        assert connection.scalar(text("SELECT count(*) FROM sidekick.users")) == 1
    _apply(through)
    with _admin_connection() as connection:
        assert _tables(connection) >= NEW_TABLES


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


def _refused(insert: Insert, values: dict[str, Any]) -> None:
    with _owner() as (connection, owner), pytest.raises((IntegrityError, DataError)):
        insert(connection, owner, **values)


@pytest.mark.integration
def test_the_library_and_the_mirror_are_off_until_the_owner_turns_them_on() -> None:
    with _owner() as (connection, owner):
        insert_library_settings(connection, owner)
        row = connection.execute(
            text("SELECT enabled, vault_mirror, guide_note FROM sidekick.library_settings")
        ).one()
    assert tuple(row) == (False, False, None)


@pytest.mark.integration
@pytest.mark.parametrize(
    "values",
    [
        {"title": "  "},
        {"title": "x" * 201},
        {**URL, "url": "ftp://example.com"},
        {**URL, "url": "javascript:alert(1)"},
        {"url": URL["url"]},
        {"url_key": URL_KEY},
        {"processing": "done"},
        {"processing": "unprocessed", "body_markdown": "Body"},
        {"processing": "processed", "capture_text": "Raw"},
        {"processing": "unprocessed", "capture_text": "x" * 200_001},
        {"body_markdown": "x" * 60_001},
        {"captured_via": "readwise"},
        {"reading_state": "memorised"},
        {"reading_state": "read"},
        {"reading_state": "skimmed"},
        {"read_at": Sql("now()")},
        {"read_next": True},
        {"read_next_at": Sql("now()")},
        {"reading_minutes": 0},
        {"reading_minutes": 601},
        {"vault_slug": "../etc"},
        {"vault_slug": ""},
        {"version": 0},
    ],
)
def test_a_source_that_breaks_a_rule_of_the_table_is_refused(values: dict[str, Any]) -> None:
    _refused(insert_item, values)


@pytest.mark.integration
def test_one_untrashed_source_holds_an_address_and_one_source_in_all_an_imported_file() -> None:
    with _owner() as (connection, owner):
        insert_item(connection, owner, **URL, trashed_at=Sql("now()"))
        insert_item(connection, owner, **URL)
        with pytest.raises(IntegrityError, match="uq_library_items_url_key"):
            insert_item(connection, owner, **URL)
    with _owner() as (connection, owner):
        insert_item(connection, owner, import_sha=URL_KEY, trashed_at=Sql("now()"))
        with pytest.raises(IntegrityError, match="uq_library_items_import_sha"):
            insert_item(connection, owner, import_sha=URL_KEY)


@pytest.mark.integration
@pytest.mark.parametrize(
    "values",
    [
        {"title": " "},
        {"title_key": ""},
        {"body_markdown": "x" * 40_001},
        {"written_by": "system"},
        {"revision": 0},
        {"vault_slug": "Å"},
    ],
)
def test_a_page_that_breaks_a_rule_of_the_table_is_refused(values: dict[str, Any]) -> None:
    _refused(insert_page, values)


@pytest.mark.integration
def test_two_pages_in_use_never_share_a_title_key() -> None:
    with _owner() as (connection, owner):
        insert_page(connection, owner, title="Sleep", trashed_at=Sql("now()"))
        insert_page(connection, owner, title="Sleep")
        with pytest.raises(IntegrityError, match="uq_library_pages_title_key"):
            insert_page(connection, owner, title="SLEEP")


@pytest.mark.integration
def test_a_page_has_one_row_per_revision() -> None:
    with _owner() as (connection, owner):
        page = insert_page(connection, owner)
        insert_revision(connection, owner, page)
        with pytest.raises(IntegrityError, match="uq_library_page_revisions_page_revision"):
            insert_revision(connection, owner, page)


@pytest.mark.integration
@pytest.mark.parametrize(
    "values",
    [
        {"prompt": " "},
        {"answer": ""},
        {"prompt": "x" * 201},
        {"answer": "x" * 301},
        {"position": 20},
        {"state": "accepted"},
        {"state": "learned", "decided_at": Sql("now()")},
        {"decided_at": Sql("now()")},
        {"source_url": "https://example.com"},
        {"source_key": URL_KEY},
        {"source_url": "file:///etc/passwd", "source_key": URL_KEY},
        {"written_by": "web"},
    ],
)
def test_a_fact_that_breaks_a_rule_of_the_table_is_refused(values: dict[str, Any]) -> None:
    _refused(insert_fact, values)


@pytest.mark.integration
@pytest.mark.parametrize(
    "values",
    [
        {"record_kind": "item"},
        {"record_kind": "index", "record_id": str(uuid4())},
        {"record_kind": "note"},
        {"state": "lost"},
    ],
)
def test_a_vault_file_that_breaks_a_rule_is_refused(values: dict[str, Any]) -> None:
    _refused(insert_vault_file, values)


@pytest.mark.integration
def test_links_facts_and_cards_stay_with_one_owner() -> None:
    other = str(uuid4())
    with _owner() as (connection, owner):
        insert_owner(connection, other)
        item = insert_item(connection, owner)
        page = insert_page(connection, owner)
        theirs = insert_fact(connection, other)
        attempts: tuple[Callable[[], object], ...] = (
            lambda: insert_item_page(connection, other, item, page),
            lambda: insert_fact(connection, other, item_id=item),
            lambda: insert_revision(connection, other, page),
            lambda: insert_card(connection, owner, library_fact_id=theirs),
        )
        for attempt in attempts:
            savepoint = connection.begin_nested()
            with pytest.raises(IntegrityError, match="foreign key"):
                attempt()
            savepoint.rollback()
