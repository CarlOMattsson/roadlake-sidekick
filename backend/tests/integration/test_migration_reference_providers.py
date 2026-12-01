"""Migration 126 lets an external reference name Slack or Microsoft, and nothing else.

The upgrade keeps every existing reference and accepts the two new providers; a provider outside
the list is still refused by the database. The rollback restores the narrower constraint, so the
schema is exactly what migration 125 built, and it refuses while a new-provider row still exists.
"""

from __future__ import annotations

from pathlib import Path

import psycopg.errors
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError
from yoyo import get_backend, read_migrations

from tests.support.migration_baseline import (
    COMMUNICATIONS,
    REFERENCE_PROVIDERS,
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


def _reference(provider: str, external_id: str) -> tuple[str, dict[str, str]]:
    return (
        "INSERT INTO sidekick.external_references (id, owner_id, kind, provider, account_ref, "
        "external_id, title, snapshot_at, source, version, created_at, updated_at) "
        "VALUES (gen_random_uuid(), :owner, 'document', :provider, 'owner@example.com', "
        ":external_id, 'A title', now(), 'manual', 1, now(), now())",
        {"owner": OWNER, "provider": provider, "external_id": external_id},
    )


def _add_reference(provider: str, external_id: str) -> None:
    statement, params = _reference(provider, external_id)
    _run(statement, params)


def _insert_owner() -> None:
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )


def _count() -> int:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return connection.execute(
                text("SELECT count(*) FROM sidekick.external_references")
            ).scalar_one()
    finally:
        engine.dispose()


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_new_providers_are_accepted_and_existing_references_are_kept(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, COMMUNICATIONS))
    _insert_owner()
    _add_reference("google_drive", "old")
    with pytest.raises(IntegrityError):
        _add_reference("slack", "refused-before")

    _apply(chain_through(tmp_path, REFERENCE_PROVIDERS))

    assert _applied_ids() == ids_through(REFERENCE_PROVIDERS)
    assert _count() == 1
    _add_reference("slack", "new-slack")
    _add_reference("microsoft", "new-microsoft")
    with pytest.raises(IntegrityError):
        _add_reference("microsoft_graph", "still-refused")
    assert _count() == 3


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_returns_the_schema_to_what_migration_125_built(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, COMMUNICATIONS))
    expected = _snapshot()

    _reset_schema()
    through = chain_through(tmp_path, REFERENCE_PROVIDERS)
    _apply(through)
    _insert_owner()
    _add_reference("google_gmail", "kept")
    backend = get_backend(_migration_url())
    migration = next(
        item for item in read_migrations(str(through)) if item.id == REFERENCE_PROVIDERS
    )

    with backend.lock():
        backend.rollback_one(migration)

    assert _snapshot() == expected
    assert _applied_ids() == ids_through(REFERENCE_PROVIDERS) - {REFERENCE_PROVIDERS}
    assert _count() == 1
    # The migration applies again.
    _apply(through)
    _add_reference("slack", "again")


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_refuses_while_a_new_provider_reference_exists(tmp_path: Path) -> None:
    _reset_schema()
    through = chain_through(tmp_path, REFERENCE_PROVIDERS)
    _apply(through)
    _insert_owner()
    _add_reference("slack", "in-use")
    backend = get_backend(_migration_url())
    migration = next(
        item for item in read_migrations(str(through)) if item.id == REFERENCE_PROVIDERS
    )

    with pytest.raises(psycopg.errors.CheckViolation), backend.lock():
        backend.rollback_one(migration)

    assert _count() == 1
    _add_reference("microsoft", "still-accepted")
