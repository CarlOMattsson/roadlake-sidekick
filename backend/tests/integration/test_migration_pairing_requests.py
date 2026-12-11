"""Migration 131: the pairing window and the requests, as the database itself guards them.

The checked-in catalogue shows table grants only (`relacl`), so the column grant on the requests is
proved here, with the runtime role.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.orm import Session, sessionmaker
from yoyo import get_backend, read_migrations

from sidekick.shared.auth import AuthService
from sidekick.shared.types import new_uuid7, utc_now
from tests.db import database_factory, invalidate_migration_head_cache, migration_ids
from tests.support.migration_baseline import (
    PAIRING_REQUESTS,
    _apply,
    _migration_url,
    _reset_schema,
    _snapshot,
    chain_through,
    rebuilt_schema,  # noqa: F401  (a fixture)
)

PEPPER = "token-pepper-for-tests-only-12345678"
DIGEST = "ab" * 32
TEN_MINUTES = timedelta(minutes=10)


@pytest.fixture(name="factory")
def _factory() -> Iterator[sessionmaker[Session]]:
    yield database_factory()


@pytest.fixture(name="user_id")
def _user_id(factory: sessionmaker[Session]) -> UUID:
    return AuthService(factory, PEPPER).provision_user("owner", "Owner")


def _insert_request(session: Session, user_id: UUID, **columns: object) -> UUID:
    now = utc_now()
    values: dict[str, object] = {
        "id": new_uuid7(),
        "user_id": user_id,
        "label": "Watch",
        "secret_digest": DIGEST,
        "code_digest": "cd" * 32,
        "created_at": now,
        "expires_at": now + TEN_MINUTES,
        "approved_at": None,
        "pairing_id": None,
        **columns,
    }
    names = ", ".join(values)
    marks = ", ".join(f":{name}" for name in values)
    session.execute(
        text(f"INSERT INTO sidekick.companion_pairing_requests ({names}) VALUES ({marks})"),  # noqa: S608
        values,
    )
    return UUID(str(values["id"]))


@pytest.mark.integration
@pytest.mark.parametrize(
    "assignment",
    [
        "label = 'Other'",
        f"secret_digest = '{'ef' * 32}'",
        f"code_digest = '{'ef' * 32}'",
        "expires_at = expires_at - interval '1 minute'",
        "created_at = created_at - interval '1 minute'",
        "user_id = user_id",
    ],
)
def test_the_runtime_role_cannot_change_what_a_device_sent(
    factory: sessionmaker[Session], user_id: UUID, assignment: str
) -> None:
    with factory.begin() as session:
        _insert_request(session, user_id)
    with pytest.raises(ProgrammingError, match="permission denied"), factory.begin() as session:
        session.execute(text(f"UPDATE sidekick.companion_pairing_requests SET {assignment}"))  # noqa: S608


@pytest.mark.integration
def test_the_runtime_role_can_lock_approve_and_delete_a_request(
    factory: sessionmaker[Session], user_id: UUID
) -> None:
    """`SELECT ... FOR UPDATE` needs the UPDATE right on one column only, which the role has."""

    pairing_id = new_uuid7()
    with factory.begin() as session:
        _insert_request(session, user_id)
        session.execute(
            text(
                "INSERT INTO sidekick.companion_pairings (id, user_id, label, scopes, "
                "secret_digest, device_lifetime_days, expires_at, created_at) VALUES "
                "(:id, :user_id, 'Watch', '[\"companion:today:read\"]', :digest, 30, "
                "now() + interval '1 minute', now())"
            ),
            {"id": pairing_id, "user_id": user_id, "digest": DIGEST},
        )
    with factory.begin() as session:
        locked = session.scalars(
            text("SELECT id FROM sidekick.companion_pairing_requests FOR UPDATE")
        ).all()
        assert len(locked) == 1
        session.execute(
            text(
                "UPDATE sidekick.companion_pairing_requests "
                "SET approved_at = created_at, pairing_id = :pairing_id"
            ),
            {"pairing_id": pairing_id},
        )
        session.execute(text("DELETE FROM sidekick.companion_pairing_requests"))


@pytest.mark.integration
def test_the_runtime_role_cannot_delete_the_window(factory: sessionmaker[Session]) -> None:
    with pytest.raises(ProgrammingError, match="permission denied"), factory.begin() as session:
        session.execute(text("DELETE FROM sidekick.companion_pairing_window"))


@pytest.mark.integration
@pytest.mark.parametrize(
    ("columns", "constraint"),
    [
        ({"label": "Wätch"}, "label"),
        ({"label": " Watch"}, "label"),
        ({"label": "Watch\n"}, "label"),
        ({"label": ""}, "label"),
        ({"secret_digest": "rspair_" + "A" * 57}, "digests"),
        ({"code_digest": "BDFG-HJKL"}, "digests"),
        ({"expires_at": datetime(2099, 1, 1).astimezone()}, "ttl"),
        ({"approved_at": utc_now()}, "approved"),
    ],
)
def test_the_database_refuses_a_malformed_request(
    factory: sessionmaker[Session], user_id: UUID, columns: dict[str, object], constraint: str
) -> None:
    with (
        pytest.raises(IntegrityError, match=f"ck_companion_pairing_requests_{constraint}"),
        factory.begin() as session,
    ):
        _insert_request(session, user_id, **columns)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("window_id", "minutes", "constraint"), [(2, 10, "single"), (1, 11, "period"), (1, 0, "period")]
)
def test_there_is_one_window_and_it_is_open_for_ten_minutes_at_most(
    factory: sessionmaker[Session], user_id: UUID, window_id: int, minutes: int, constraint: str
) -> None:
    now = utc_now()
    with (
        pytest.raises(IntegrityError, match=f"ck_companion_pairing_window_{constraint}"),
        factory.begin() as session,
    ):
        session.execute(
            text(
                "INSERT INTO sidekick.companion_pairing_window "
                "(id, user_id, opened_at, expires_at) VALUES (:id, :user_id, :now, :until)"
            ),
            {
                "id": window_id,
                "user_id": user_id,
                "now": now,
                "until": now + timedelta(minutes=minutes),
            },
        )


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_drops_only_the_two_tables_and_it_applies_again(tmp_path: Path) -> None:
    ids = migration_ids()
    previous = ids[ids.index(PAIRING_REQUESTS) - 1]
    _reset_schema()
    _apply(chain_through(tmp_path, previous))
    before = _snapshot()
    with_it = chain_through(tmp_path, PAIRING_REQUESTS)
    _apply(with_it)
    after = _snapshot()
    assert before != after

    backend = get_backend(_migration_url())
    (migration,) = [item for item in read_migrations(str(with_it)) if item.id == PAIRING_REQUESTS]
    with backend.lock():
        backend.rollback_one(migration)
    invalidate_migration_head_cache()
    assert _snapshot() == before
    _apply(with_it)
    assert _snapshot() == after
