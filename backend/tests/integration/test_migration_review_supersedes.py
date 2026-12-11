"""Migration 133 lets an answer take the place of another, and nothing else.

The answers already in the log stand with no replacement, the rollback returns the schema to what
migration 132 built and leaves only the answers that counted, and the table itself refuses a
replacement of an answer that is replaced already, of another card, of another owner or of itself.
"""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError
from yoyo import get_backend, read_migrations

from tests.db import database_factory, require_test_database_url
from tests.support.automation_rows import insert_owner
from tests.support.migration_baseline import (
    COMMUNICATION_DELIVERIES,
    REVIEW_SUPERSEDES,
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
from tests.support.review_rows import insert_card, insert_log


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_every_answer_stands_after_the_upgrade_and_the_counted_ones_after_a_rollback(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, COMMUNICATION_DELIVERIES))
    before = _snapshot()
    through = chain_through(tmp_path, REVIEW_SUPERSEDES)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            card = insert_card(connection, owner)
            first = insert_log(connection, owner, card)
            other = insert_log(connection, owner, card)

        _apply(through)

        assert _applied_ids() == ids_through(REVIEW_SUPERSEDES)
        with engine.begin() as connection:
            held = connection.execute(text("SELECT id::text, supersedes FROM sidekick.review_log"))
            assert dict(held.tuples().all()) == {first: None, other: None}
            second = insert_log(connection, owner, card, supersedes=first)
            third = insert_log(connection, owner, card, supersedes=second)

        backend = get_backend(_migration_url())
        [migration] = [
            item for item in read_migrations(str(through)) if item.id == REVIEW_SUPERSEDES
        ]
        with backend.lock():
            backend.rollback_one(migration)

        assert _snapshot() == before
        with engine.connect() as connection:
            left = set(connection.scalars(text("SELECT id::text FROM sidekick.review_log")))
        assert left == {other, third}
    finally:
        engine.dispose()
    # The migration applies again.
    _apply(through)
    assert _applied_ids() == ids_through(REVIEW_SUPERSEDES)


@pytest.mark.integration
@pytest.mark.parametrize("wrong", ["replaced already", "other card", "other owner", "itself"])
def test_the_table_refuses_a_replacement_of_the_wrong_answer(wrong: str) -> None:
    database_factory()
    engine = create_engine(require_test_database_url())
    owner, stranger, own_id = (str(uuid4()) for _ in range(3))
    try:
        with engine.connect() as connection:
            insert_owner(connection, owner)
            insert_owner(connection, stranger)
            card = insert_card(connection, owner)
            replaced, alone = (insert_log(connection, owner, card) for _ in range(2))
            insert_log(connection, owner, card, supersedes=replaced)
            who, where, values = {
                "replaced already": (owner, card, {"supersedes": replaced}),
                "other card": (owner, insert_card(connection, owner), {"supersedes": alone}),
                "other owner": (stranger, insert_card(connection, stranger), {"supersedes": alone}),
                "itself": (owner, card, {"id": own_id, "supersedes": own_id}),
            }[wrong]

            with pytest.raises(IntegrityError, match="supersedes"):
                insert_log(connection, who, where, **values)
            connection.rollback()
    finally:
        engine.dispose()
