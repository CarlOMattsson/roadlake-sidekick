"""The cross-owner digests ignore credential usage stamps and nothing else.

`last_used_at` is rewritten whenever a token authenticates, so a digest that counted it made the
isolation test fail on bookkeeping. It must still notice every other change to the same rows.
"""

from __future__ import annotations

import os
from datetime import timedelta

import pytest
from sqlalchemy import text

from sidekick.api.app import create_container
from sidekick.shared.types.core import utc_now
from tests.db import _cleanup_factory_for, database_factory
from tests.support.cross_owner_support import owner_digest, owner_tables, whole_digest
from tests.support.settings import make_settings

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ("statement", "noticed"),
    [
        ("UPDATE sidekick.personal_access_tokens SET last_used_at = now() WHERE id = :id", False),
        ("UPDATE sidekick.personal_access_tokens SET revoked_at = now() WHERE id = :id", True),
        (
            "UPDATE sidekick.personal_access_tokens "
            "SET scopes = '[\"tasks:read\"]'::jsonb WHERE id = :id",
            True,
        ),
        ("UPDATE sidekick.personal_access_tokens SET label = 'renamed' WHERE id = :id", True),
        (
            "UPDATE sidekick.personal_access_tokens "
            "SET expires_at = now() + interval '1 day' WHERE id = :id",
            True,
        ),
    ],
)
def test_digest_ignores_only_usage_stamps(statement: str, noticed: bool) -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("digest_owner", "Digest Owner")
    container.auth.create_personal_token(
        owner, "digest", frozenset({"tasks:write"}), utc_now() + timedelta(days=30)
    )
    admin = _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    with admin() as session:
        token_id = session.execute(
            text("SELECT id FROM sidekick.personal_access_tokens WHERE user_id = :u"),
            {"u": owner},
        ).scalar_one()
    tables = owner_tables(admin)
    before_owner = owner_digest(admin, tables, owner)
    before_all = whole_digest(admin)

    with admin.begin() as session:
        session.execute(
            text(statement),
            {"id": token_id},
        )

    assert (owner_digest(admin, tables, owner) != before_owner) is noticed
    assert (whole_digest(admin) != before_all) is noticed
