"""Migration 128 adds the three priority tables and nothing else, and its constraints hold.

The upgrade keeps every existing row, the rollback returns the schema to exactly what migration 127
built, and the rows the application writes are bound by the three-per-tier rule, the three-links
rule (the primary key of `priority_links`), the limits, the coherence rules and the owner-scoped
foreign keys. The row tests run as the runtime role in a
transaction that is rolled back.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import DataError, IntegrityError, ProgrammingError
from yoyo import get_backend, read_migrations

from tests.db import database_factory, require_test_database_url
from tests.support.automation_rows import Sql, insert_owner
from tests.support.migration_baseline import (
    COMMUNICATION_SOURCES,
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
from tests.support.priority_rows import (
    insert_board,
    insert_closed_priority,
    insert_link,
    insert_priority,
)

NEW_TABLES = {"priority_boards", "priorities", "priority_links"}
OWNER = "00000000-0000-4000-8000-000000000001"
SLOT = "sidekick.uq_priorities_active_slot"
LINKS = ("domain", "project", "process", "contact", "task")
INDEXES = {
    "ix_priorities_owner_period",
    "ix_priority_links_domain",
    "ix_priority_links_project",
    "ix_priority_links_process",
    "ix_priority_links_contact",
    "ix_priority_links_task",
}
TABLE_OF = {
    "domain": "domains",
    "project": "projects",
    "process": "processes",
    "contact": "contacts",
    "task": "tasks",
}
CLOSED = {
    "active_from": Sql("now() - interval '1 day'"),
    "active_until": Sql("now()"),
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
    _apply(chain_through(tmp_path, COMMUNICATION_SOURCES))
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    before = _tables_now()
    assert NEW_TABLES.isdisjoint(before)

    _apply(chain_through(tmp_path, PRIORITIES))

    assert _tables_now() == before | NEW_TABLES
    assert _applied_ids() == ids_through(PRIORITIES)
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
                        "AND tablename IN ('priorities', 'priority_links')"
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
def test_a_rollback_drops_all_three_tables_and_returns_the_schema_to_what_migration_127_built(
    tmp_path: Path,
) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, COMMUNICATION_SOURCES))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, PRIORITIES)
    _apply(through)
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_board(connection, OWNER)
            priority = insert_priority(connection, OWNER)
            domain = _insert_linkable(connection, OWNER)["domain"]
            insert_link(connection, OWNER, priority, domain_id=domain)
    finally:
        engine.dispose()
    assert _tables_now() >= NEW_TABLES
    backend = get_backend(_migration_url())
    migration = next(item for item in read_migrations(str(through)) if item.id == PRIORITIES)

    with backend.lock():
        backend.rollback_one(migration)

    assert NEW_TABLES.isdisjoint(_tables_now())
    assert _snapshot() == expected
    assert _applied_ids() == ids_through(PRIORITIES) - {PRIORITIES}
    assert _users() == 1
    # The migration applies again.
    _apply(through)
    assert _tables_now() >= NEW_TABLES


@contextmanager
def _board_connection() -> Iterator[tuple[Connection, str]]:
    """An owner with a board, written by the runtime role; nothing is committed."""

    database_factory()
    engine = create_engine(require_test_database_url())
    owner = str(uuid4())
    try:
        with engine.connect() as connection:
            try:
                insert_owner(connection, owner)
                insert_board(connection, owner)
                yield connection, owner
            finally:
                connection.rollback()
    finally:
        engine.dispose()


def _insert_linkable(connection: Connection, owner: str) -> dict[str, str]:
    """A domain, a project and a process in it, a contact and a task of the owner."""

    ids = {name: str(uuid4()) for name in LINKS}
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
            "INSERT INTO sidekick.processes (id, owner_id, domain_id, name, status, created_at, "
            "updated_at, version) "
            "VALUES (:id, :owner, :domain, 'Monthly rent', 'active', now(), now(), 1)"
        ),
        {"id": ids["process"], "owner": owner, "domain": ids["domain"]},
    )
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
            "INSERT INTO sidekick.tasks (id, owner_id, title, status, priority, created_at, "
            "updated_at, version) VALUES (:id, :owner, 'Call', 'todo', 'normal', now(), now(), 1)"
        ),
        {"id": ids["task"], "owner": owner},
    )
    return ids


def _count(connection: Connection, table: str, owner: str) -> int:
    return connection.execute(
        text(f"SELECT count(*) FROM sidekick.{table} WHERE owner_id = :owner"),  # noqa: S608
        {"owner": owner},
    ).scalar_one()


def _positions(connection: Connection, owner: str, tier: str) -> dict[str, int]:
    return {
        title: position
        for title, position in connection.execute(
            text(
                'SELECT title, "position" FROM sidekick.priorities '
                "WHERE owner_id = :owner AND tier = :tier AND active_until IS NULL"
            ),
            {"owner": owner, "tier": tier},
        ).tuples()
    }


@pytest.mark.integration
def test_a_priority_starts_with_the_documented_defaults() -> None:
    with _board_connection() as (connection, owner):
        priority = insert_priority(connection, owner)
        row = (
            connection.execute(
                text(
                    "SELECT note, interpretation, active_until, ended_reason, succeeded_by "
                    "FROM sidekick.priorities WHERE id = :id"
                ),
                {"id": priority},
            )
            .tuples()
            .one()
        )

    assert row == (None, None, None, None, None)


@pytest.mark.integration
def test_a_tier_holds_three_in_force_priorities_and_refuses_a_fourth() -> None:
    with _board_connection() as (connection, owner):
        for position in (1, 2, 3):
            insert_priority(connection, owner, position=position, title=f"Priority {position}")

        # Every free position is taken, and a fourth row cannot name a position of its own.
        with pytest.raises(IntegrityError, match="uq_priorities_active_slot"):
            insert_priority(connection, owner, position=2, title="A fourth")
        connection.rollback()


@pytest.mark.integration
def test_the_three_slots_of_a_tier_do_not_use_up_those_of_another_tier_or_owner() -> None:
    with _board_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        insert_board(connection, stranger)
        for tier in ("top", "important", "not_now"):
            for position in (1, 2, 3):
                insert_priority(connection, owner, tier=tier, position=position)
        for position in (1, 2, 3):
            insert_priority(connection, stranger, position=position)

        assert _count(connection, "priorities", owner) == 9
        assert _count(connection, "priorities", stranger) == 3


@pytest.mark.integration
def test_a_closed_priority_frees_its_slot_and_any_number_of_closed_rows_may_share_it() -> None:
    with _board_connection() as (connection, owner):
        first = insert_priority(connection, owner, title="Old")
        connection.execute(
            text(
                "UPDATE sidekick.priorities SET active_from = now() - interval '1 day', "
                "active_until = now(), ended_reason = 'removed' WHERE id = :id"
            ),
            {"id": first},
        )

        insert_priority(connection, owner, title="New")
        insert_closed_priority(connection, owner, "moved", title="Older")
        insert_closed_priority(connection, owner, "relinked", title="Oldest")

        assert _count(connection, "priorities", owner) == 4
        assert _positions(connection, owner, "top") == {"New": 1}


@pytest.mark.integration
def test_two_priorities_swap_positions_in_one_statement_because_the_check_runs_at_its_end() -> None:
    swap = (
        'UPDATE sidekick.priorities SET "position" = 3 - "position" '
        "WHERE owner_id = :owner AND tier = 'top' AND active_until IS NULL "
        'AND "position" IN (1, 2)'
    )
    with _board_connection() as (connection, owner):
        insert_priority(connection, owner, position=1, title="First")
        insert_priority(connection, owner, position=2, title="Second")
        insert_priority(connection, owner, position=3, title="Third")

        connection.execute(text(swap), {"owner": owner})

        assert _positions(connection, owner, "top") == {"First": 2, "Second": 1, "Third": 3}


@pytest.mark.integration
def test_a_swap_in_two_statements_needs_the_slot_check_deferred() -> None:
    def move(connection: Connection, owner: str, title: str, position: int) -> None:
        connection.execute(
            text(
                'UPDATE sidekick.priorities SET "position" = :position '
                "WHERE owner_id = :owner AND title = :title AND active_until IS NULL"
            ),
            {"owner": owner, "title": title, "position": position},
        )

    # Checked at the end of each statement, the first move meets the row it swaps with.
    with _board_connection() as (connection, owner):
        insert_priority(connection, owner, position=1, title="First")
        insert_priority(connection, owner, position=2, title="Second")

        with pytest.raises(IntegrityError, match="uq_priorities_active_slot"):
            move(connection, owner, "First", 2)
        connection.rollback()

    with _board_connection() as (connection, owner):
        insert_priority(connection, owner, position=1, title="First")
        insert_priority(connection, owner, position=2, title="Second")

        connection.execute(text(f"SET CONSTRAINTS {SLOT} DEFERRED"))
        move(connection, owner, "First", 2)
        move(connection, owner, "Second", 1)
        connection.execute(text(f"SET CONSTRAINTS {SLOT} IMMEDIATE"))

        assert _positions(connection, owner, "top") == {"First": 2, "Second": 1}


@pytest.mark.integration
def test_a_deferred_slot_check_still_refuses_a_duplicate_when_it_runs() -> None:
    with _board_connection() as (connection, owner):
        insert_priority(connection, owner, position=1, title="First")
        insert_priority(connection, owner, position=2, title="Second")

        connection.execute(text(f"SET CONSTRAINTS {SLOT} DEFERRED"))
        connection.execute(
            text(
                'UPDATE sidekick.priorities SET "position" = 1 '
                "WHERE owner_id = :owner AND title = 'Second'"
            ),
            {"owner": owner},
        )
        with pytest.raises(IntegrityError, match="uq_priorities_active_slot"):
            connection.execute(text(f"SET CONSTRAINTS {SLOT} IMMEDIATE"))
        connection.rollback()


@pytest.mark.integration
@pytest.mark.parametrize(
    "priority",
    [
        {"position": 0},
        {"position": 4},
        {"position": -1},
        {"tier": "later"},
        {"tier": ""},
        {"title": ""},
        {"title": "   "},
        {"note": ""},
        {"interpretation": ""},
        {"written_by": "robot"},
        # A period must end after it starts.
        {"active_from": Sql("now()"), "active_until": Sql("now() - interval '1 second'")},
        {
            "active_from": Sql("timestamptz '2026-01-01 12:00:00+00'"),
            "active_until": Sql("timestamptz '2026-01-01 12:00:00+00'"),
            "ended_reason": "removed",
        },
        # A closed row needs a known reason, an open row must not have one.
        pytest.param(CLOSED, id="closed-without-reason"),
        {**CLOSED, "ended_reason": "finished"},
        {"ended_reason": "removed"},
        {"succeeded_by": Sql("gen_random_uuid()")},
        # A removed row has no successor.
        {**CLOSED, "ended_reason": "removed", "succeeded_by": Sql("gen_random_uuid()")},
    ],
    ids=lambda case: ",".join(sorted(case)),
)
def test_a_priority_that_breaks_a_rule_of_the_table_is_refused(priority: dict[str, Any]) -> None:
    with _board_connection() as (connection, owner), pytest.raises(IntegrityError):
        insert_priority(connection, owner, **priority)


@pytest.mark.integration
@pytest.mark.parametrize(
    "priority",
    [{"title": "t" * 81}, {"note": "n" * 281}, {"interpretation": "i" * 121}],
    ids=["title", "note", "interpretation"],
)
def test_a_priority_longer_than_its_column_is_refused(priority: dict[str, Any]) -> None:
    with _board_connection() as (connection, owner), pytest.raises(DataError):
        insert_priority(connection, owner, **priority)


@pytest.mark.integration
def test_a_priority_may_sit_at_every_limit_and_in_every_coherent_state() -> None:
    with _board_connection() as (connection, owner):
        insert_priority(
            connection,
            owner,
            position=1,
            title="t" * 80,
            note="n" * 280,
            interpretation="i" * 120,
        )
        insert_priority(connection, owner, position=3, tier="important", written_by="claude")
        successor = insert_priority(connection, owner, position=2)
        insert_closed_priority(connection, owner, "removed")
        insert_closed_priority(connection, owner, "moved", succeeded_by=successor)
        insert_closed_priority(connection, owner, "relinked", succeeded_by=successor)


@pytest.mark.integration
def test_a_board_must_have_a_version_of_at_least_one() -> None:
    with _board_connection() as (connection, _):
        stranger = str(uuid4())
        insert_owner(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_board(connection, stranger, version=0)
        connection.rollback()


@pytest.mark.integration
def test_a_priority_needs_a_board_of_its_owner() -> None:
    with _board_connection() as (connection, _):
        stranger = str(uuid4())
        insert_owner(connection, stranger)

        with pytest.raises(IntegrityError):
            insert_priority(connection, stranger)
        connection.rollback()


@pytest.mark.integration
@pytest.mark.parametrize("link", LINKS)
@pytest.mark.parametrize("status", ["unverified", "verified"])
def test_a_priority_may_link_to_a_record_of_its_own_owner(link: str, status: str) -> None:
    with _board_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)
        priority = insert_priority(connection, owner)

        insert_link(connection, owner, priority, status=status, **{f"{link}_id": ids[link]})

        assert _count(connection, "priority_links", owner) == 1


def _three_links(connection: Connection, owner: str) -> tuple[dict[str, str], str]:
    ids = _insert_linkable(connection, owner)
    priority = insert_priority(connection, owner)
    for position, link in enumerate(("domain", "project", "contact"), start=1):
        insert_link(connection, owner, priority, position=position, **{f"{link}_id": ids[link]})
    return ids, priority


@pytest.mark.integration
def test_a_priority_holds_three_links_and_refuses_a_fourth() -> None:
    # A fourth link has no position of its own: 4 is out of range ...
    with _board_connection() as (connection, owner):
        ids, priority = _three_links(connection, owner)
        assert _count(connection, "priority_links", owner) == 3

        with pytest.raises(IntegrityError, match="ck_priority_links_position"):
            insert_link(connection, owner, priority, position=4, process_id=ids["process"])
        connection.rollback()

    # ... and it cannot take one of the three that are used.
    with _board_connection() as (connection, owner):
        ids, priority = _three_links(connection, owner)

        with pytest.raises(IntegrityError, match="priority_links_pkey"):
            insert_link(connection, owner, priority, position=3, process_id=ids["process"])
        connection.rollback()


@pytest.mark.integration
def test_two_priorities_each_have_their_own_three_link_positions() -> None:
    with _board_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)
        first = insert_priority(connection, owner, position=1)
        second = insert_priority(connection, owner, position=2)

        for priority in (first, second):
            for position in (1, 2, 3):
                insert_link(connection, owner, priority, position=position, domain_id=ids["domain"])

        assert _count(connection, "priority_links", owner) == 6


@pytest.mark.integration
@pytest.mark.parametrize(
    ("records", "columns"),
    [
        pytest.param(("domain",), {"position": 0}, id="position-0"),
        pytest.param(("domain",), {"position": -1}, id="position-minus-1"),
        pytest.param(("domain",), {"status": "maybe"}, id="status-maybe"),
        pytest.param(("domain",), {"status": ""}, id="status-empty"),
        pytest.param(("domain", "project"), {}, id="two-records"),
        pytest.param(("domain", "project", "contact"), {}, id="three-records"),
        pytest.param(("contact", "task"), {}, id="record-and-task"),
        pytest.param((), {}, id="no-record"),
    ],
)
def test_a_link_that_breaks_a_rule_of_the_table_is_refused(
    records: tuple[str, ...], columns: dict[str, Any]
) -> None:
    with _board_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)
        priority = insert_priority(connection, owner)

        with pytest.raises(IntegrityError):
            insert_link(
                connection,
                owner,
                priority,
                **{f"{record}_id": ids[record] for record in records},
                **columns,
            )
        connection.rollback()


@pytest.mark.integration
def test_a_link_needs_a_priority_of_its_owner() -> None:
    with _board_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = _insert_linkable(connection, stranger)
        priority = insert_priority(connection, owner)

        # The record is the stranger's own; the priority is not.
        with pytest.raises(IntegrityError, match="fk_priority_links_priority_owner"):
            insert_link(connection, stranger, priority, domain_id=theirs["domain"])
        connection.rollback()


@pytest.mark.integration
@pytest.mark.parametrize("link", LINKS)
def test_a_priority_cannot_link_to_a_record_of_another_owner(link: str) -> None:
    with _board_connection() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = _insert_linkable(connection, stranger)
        priority = insert_priority(connection, owner)

        with pytest.raises(IntegrityError, match=f"fk_priority_links_{link}_owner"):
            insert_link(connection, owner, priority, **{f"{link}_id": theirs[link]})
        connection.rollback()


@pytest.mark.integration
@pytest.mark.parametrize("link", LINKS)
def test_erasing_a_linked_record_deletes_only_that_link_and_the_priority_stays(link: str) -> None:
    with _board_connection() as (connection, owner):
        ids = _insert_linkable(connection, owner)
        priority = insert_priority(connection, owner, note="Rent", interpretation="Housing")
        # Two links: one to the record that is erased, one to a record that stays.
        kept = "domain" if link == "contact" else "contact"
        insert_link(connection, owner, priority, position=1, **{f"{link}_id": ids[link]})
        insert_link(
            connection, owner, priority, position=2, status="verified", **{f"{kept}_id": ids[kept]}
        )
        if link == "domain":
            # A domain with projects or processes cannot be erased, so empty it first.
            for held in ("processes", "projects"):
                connection.execute(
                    text(f"DELETE FROM sidekick.{held} WHERE owner_id = :owner"),  # noqa: S608
                    {"owner": owner},
                )

        connection.execute(
            text(f"DELETE FROM sidekick.{TABLE_OF[link]} WHERE id = :id"),  # noqa: S608
            {"id": ids[link]},
        )

        links = (
            connection.execute(
                text(
                    'SELECT "position", status FROM sidekick.priority_links '
                    "WHERE priority_id = :id ORDER BY 1"
                ),
                {"id": priority},
            )
            .tuples()
            .all()
        )
        row = (
            connection.execute(
                text(
                    'SELECT owner_id::text, tier, "position", title, note, interpretation, '
                    "active_until FROM sidekick.priorities WHERE id = :id"
                ),
                {"id": priority},
            )
            .tuples()
            .one()
        )

    assert [tuple(item) for item in links] == [(2, "verified")]
    assert tuple(row) == (owner, "top", 1, "Finish the move", "Rent", "Housing", None)


@pytest.mark.integration
def test_erasing_the_owner_removes_their_board_priorities_and_links() -> None:
    with _board_connection() as (connection, owner):
        _three_links(connection, owner)
        insert_closed_priority(connection, owner, position=2)

        connection.execute(text("DELETE FROM sidekick.users WHERE id = :id"), {"id": owner})

        assert _count(connection, "priority_boards", owner) == 0
        assert _count(connection, "priorities", owner) == 0
        assert _count(connection, "priority_links", owner) == 0


@pytest.mark.integration
@pytest.mark.parametrize("table", ["priorities", "priority_boards", "priority_links"])
def test_the_runtime_role_cannot_delete_from_a_priority_table(table: str) -> None:
    with _board_connection() as (connection, owner):
        _three_links(connection, owner)

        with pytest.raises(ProgrammingError, match="permission denied"):
            connection.execute(
                text(f"DELETE FROM sidekick.{table} WHERE owner_id = :owner"),  # noqa: S608
                {"owner": owner},
            )
        connection.rollback()
