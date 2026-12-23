"""Migration 137 adds the attachments and delivery mode of a reply and the time it was left as a
draft at the service.

A draft that exists stands as one to be sent, without attachments, and keeps its state. The
rollback returns the schema to what migration 136 built, and refuses while a reply holds what the
previous schema cannot keep.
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
    COMMUNICATION_ATTACHMENTS,
    DRAFT_WITHDRAWN_RECIPIENTS,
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


def _roll_back(chain: Path) -> None:
    backend = get_backend(_migration_url())
    [migration] = [
        item for item in read_migrations(str(chain)) if item.id == COMMUNICATION_ATTACHMENTS
    ]
    with backend.lock():
        backend.rollback_one(migration)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_existing_drafts_are_sent_without_attachments_and_the_rollback_restores_the_schema(
    tmp_path: Path,
) -> None:
    owner = str(uuid4())
    _reset_schema()
    _apply(chain_through(tmp_path, DRAFT_WITHDRAWN_RECIPIENTS))
    before = _snapshot()
    through = chain_through(tmp_path, COMMUNICATION_ATTACHMENTS)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            insert_draft(connection, owner, insert_item(connection, owner))

        _apply(through)

        assert _applied_ids() == ids_through(COMMUNICATION_ATTACHMENTS)
        with engine.connect() as connection:
            held = connection.execute(
                text(
                    "SELECT state, delivery_mode, attachments, approval_withdrawn_attachments "
                    "FROM sidekick.communication_drafts"
                )
            ).all()
        assert [tuple(row) for row in held] == [("editing", "send", [], None)]

        _roll_back(through)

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
    assert _applied_ids() == ids_through(COMMUNICATION_ATTACHMENTS)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_rollback_refuses_while_a_reply_holds_an_attachment(tmp_path: Path) -> None:
    owner = str(uuid4())
    _reset_schema()
    through = chain_through(tmp_path, COMMUNICATION_ATTACHMENTS)
    _apply(through)
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            insert_owner(connection, owner)
            draft = insert_draft(connection, owner, insert_item(connection, owner))
            connection.execute(
                text(
                    "UPDATE sidekick.communication_drafts SET provider = 'gmail', attachments = "
                    'CAST(\'[{"file_name": "a.pdf", "media_type": "application/pdf", '
                    '"size_bytes": 1, "sha256": null}]\' AS jsonb) WHERE id = :id'
                ),
                {"id": draft},
            )

        with pytest.raises(Exception, match="attachments or left as drafts"):
            _roll_back(through)

        assert _applied_ids() == ids_through(COMMUNICATION_ATTACHMENTS)
    finally:
        engine.dispose()
