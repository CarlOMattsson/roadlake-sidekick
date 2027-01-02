"""A database of release 0.3.0 with data in it is upgraded to the newest schema without loss.

The release drill cannot show this: both of its images have the same schema. Here the chain stops
at the last migration of 0.3.0, invented rows are written, and every later migration is applied to
them. Every row and column of the old schema stays as it was, a column added to a table with rows
holds the value listed in `ADDED_TO_EXISTING_ROWS` (a new migration that adds one lists it there),
and the application reads and continues the old records.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection

from sidekick.api.app import Container, create_container
from sidekick.communications.delivery_service import Decision
from sidekick.communications.domain import DraftChange, DraftState, SourceKind, draft_digest
from sidekick.shared.change_source import change_source
from sidekick.shared.types import Actor
from tests.db import (
    MIGRATIONS_PATH,
    create_test_session_factory,
    migration_ids,
    require_test_database_url,
)
from tests.support import release_rows
from tests.support.migration_baseline import (
    PRIORITIES,
    _admin_url,
    _applied_ids,
    _apply,
    _reset_schema,
    chain_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)
from tests.support.settings import make_settings

# The newest migration of release 0.3.0.
RELEASE_HEAD = PRIORITIES

# What the migrations after the release put into the rows that were already there, for each column
# they add to a table of the release.
ADDED_TO_EXISTING_ROWS: dict[str, dict[str, Any]] = {
    "automations": {"reads_priorities": False},
    "communication_drafts": {
        "provider": None,
        "account_label": None,
        "recipients": [],
        "subject": None,
        "reply_reference_id": None,
        "approved_digest": None,
        "approved_at": None,
        "body_purged_at": None,
        "approval_withdrawn_at": None,
        "approval_withdrawn_fields": None,
        "approval_withdrawn_recipients": None,
        "approval_withdrawn_attachments": None,
        "delivery_mode": "send",
        "attachments": [],
    },
    "push_reminders": {"review_due": None},
    "review_log": {"supersedes": None},
    "steps": {"status_before_completion": None},
    "tasks": {"flexible": None},
}

# Table privileges of the runtime role on the tables created after the release, and on the altered
# ones: S(elect), I(nsert), U(pdate), D(elete).
RUNTIME_PRIVILEGES = {
    "automations": "SIU",
    "communication_deliveries": "SI",
    "communication_drafts": "SIUD",
    "companion_pairing_requests": "SID",
    "companion_pairing_window": "SIU",
    "day_pace": "SIUD",
    "health_checkin_answers": "SIUD",
    "health_consents": "SIUD",
    "health_daily_summaries": "SIUD",
    "health_deletions": "SIUD",
    "health_guard": "SIU",
    "health_holds": "SIUD",
    "library_facts": "SIUD",
    "library_item_pages": "SID",
    "library_items": "SIUD",
    "library_page_revisions": "SID",
    "library_pages": "SIUD",
    "library_settings": "SIU",
    "library_vault_files": "SIUD",
    "personal_access_tokens": "SIUD",
    "push_reminders": "SIU",
    "review_log": "SI",
    "steps": "SIUD",
    "tasks": "SIUD",
    "triage_decisions": "SIU",
    "triage_items": "SIU",
    "triage_runs": "SIU",
    "web_open_views": "SIUD",
}
# Updates the runtime role may make of single columns of tables it may not otherwise update.
RUNTIME_COLUMN_UPDATES = {
    "communication_deliveries": (
        "digest",
        "outcome",
        "outcome_at",
        "evidence",
        "message_reference_id",
        "error_code",
        "drafted_at",
    ),
    "companion_pairing_requests": ("approved_at", "pairing_id"),
}


def _rows(connection: Connection) -> dict[str, list[dict[str, Any]]]:
    tables = connection.scalars(
        text("SELECT tablename FROM pg_tables WHERE schemaname = 'sidekick'")
    ).all()
    return {
        table: [
            json.loads(value)
            for value in connection.scalars(
                text(f"SELECT to_jsonb(t)::text FROM sidekick.{table} t")  # noqa: S608
            )
        ]
        for table in tables
    }


def _sorted(rows: list[dict[str, Any]]) -> list[str]:
    return sorted(json.dumps(row, sort_keys=True) for row in rows)


def _assert_nothing_lost(
    before: dict[str, list[dict[str, Any]]], after: dict[str, list[dict[str, Any]]]
) -> None:
    assert set(before) <= set(after)
    for table, rows in before.items():
        if not rows:
            assert after[table] == [], table
            continue
        old = set(rows[0])
        assert _sorted([{k: row[k] for k in old} for row in after[table]]) == _sorted(rows), table
        added = ADDED_TO_EXISTING_ROWS.get(table, {})
        for row in after[table]:
            assert {k: v for k, v in row.items() if k not in old} == added, table


def _assert_constraints_and_privileges(connection: Connection) -> None:
    unchecked = connection.scalars(
        text(
            "SELECT conname FROM pg_constraint "
            "WHERE connamespace = 'sidekick'::regnamespace AND NOT convalidated"
        )
    ).all()
    assert unchecked == []
    unusable = connection.scalars(
        text(
            "SELECT i.indexrelid::regclass::text FROM pg_index i "
            "JOIN pg_class c ON c.oid = i.indrelid "
            "WHERE c.relnamespace = 'sidekick'::regnamespace "
            "AND NOT (i.indisvalid AND i.indisready)"
        )
    ).all()
    assert unusable == []
    words = {"S": "SELECT", "I": "INSERT", "U": "UPDATE", "D": "DELETE"}
    for table, expected in RUNTIME_PRIVILEGES.items():
        held = "".join(
            letter
            for letter, word in words.items()
            if connection.execute(
                text("SELECT has_table_privilege('sidekick_app', :table, :word)"),
                {"table": f"sidekick.{table}", "word": word},
            ).scalar_one()
        )
        assert held == expected, table
    for table, columns in RUNTIME_COLUMN_UPDATES.items():
        for column in columns:
            assert connection.execute(
                text("SELECT has_column_privilege('sidekick_app', :table, :column, 'UPDATE')"),
                {"table": f"sidekick.{table}", "column": column},
            ).scalar_one(), f"{table}.{column}"


def _assert_application_continues(container: Container, seeded: release_rows.Seeded) -> None:
    """Today's use cases, as the runtime role, on the records of the release."""

    actor = Actor(
        seeded.owner,
        frozenset(
            {
                "communications:read",
                "communications:write",
                "communications:deliver",
                "contacts:read",
                "journal:read",
                "projects:read",
                "shopping:read",
                "tasks:read",
                "tasks:write",
            }
        ),
    )

    # The paired phone and the assistant's token still sign in.
    phone = container.auth.verify_companion_token(release_rows.PHONE_TOKEN)
    assert phone is not None and phone.device_id == seeded.phone
    assert container.auth.verify_personal_token(release_rows.MCP_TOKEN) is not None
    pending = container.reminders.pending(seeded.owner)
    assert pending.summary is not None and len(pending.items) == 2

    # Tasks, their steps and the records around them.
    listed = {task.id for task in container.tasks.list(actor).items}
    assert {seeded.task, seeded.recurring_task, seeded.completed_task} <= listed
    assert container.tasks.get(actor, seeded.recurring_task).recurrence is not None
    steps = container.steps.list_steps(actor, seeded.task).items
    assert [step.id for step in steps] == [seeded.done_step, seeded.open_step]
    assert container.contacts.get(actor, seeded.contact).display_name == "Alex Example"
    assert container.journal.get_entry(actor, seeded.entry).title == "A quiet day"
    assert len(container.shopping.get_list(actor, seeded.shopping_list).items) == 2

    task = container.tasks.get(actor, seeded.task)
    closed = container.tasks.complete(
        actor, task.id, version=task.version, idempotency_key=uuid4().hex
    )
    assert closed.completed_at is not None

    # The matters and replies read as before, and the waiting reply goes on to be approved and
    # taken for sending, which the release could not do.
    communications = container.communications
    assert len(communications.list_queue(actor).items) == 2
    detail = communications.get_item(actor, seeded.matter)
    [draft] = [entry.view.draft for entry in detail.drafts]
    assert (draft.id, draft.body, draft.state) == (
        seeded.ready_draft,
        release_rows.REPLY,
        DraftState.READY_FOR_REVIEW,
    )
    assert [note.content for note in detail.context] != []
    with change_source("claude"):
        addressed = communications.save_draft(
            actor,
            item_id=None,
            draft_id=draft.id,
            expected_version=draft.version,
            change=DraftChange(
                provider=SourceKind.GMAIL,
                recipients=("alex@example.test",),
                state=DraftState.READY_FOR_REVIEW,
            ),
            idempotency_key=uuid4().hex,
        ).draft.draft
    digest = draft_digest(addressed)
    with change_source("you"):
        communications.delivery.decide(
            actor,
            draft_id=draft.id,
            digest=digest,
            decision=Decision.APPROVE,
            idempotency_key=uuid4().hex,
        )
    with change_source("claude"):
        begun = communications.delivery.begin(
            actor,
            draft_id=draft.id,
            digest=digest,
            source_checked=True,
            client_id="client-1",
            idempotency_key=uuid4().hex,
        )
    assert begun.delivery.draft_id == draft.id
    assert begun.approved is not None and begun.approved.body == release_rows.REPLY


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_data_of_release_0_3_0_survives_the_upgrade(tmp_path: Path) -> None:
    settings = make_settings()
    _reset_schema()
    _apply(chain_through(tmp_path, RELEASE_HEAD))
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            seeded = release_rows.seed(connection, settings.token_pepper)
        with engine.connect() as connection:
            before = _rows(connection)
        # A table that later migrations alter, and left empty, would prove nothing.
        assert all(before[table] for table in ADDED_TO_EXISTING_ROWS)

        _apply(MIGRATIONS_PATH)

        assert _applied_ids() == set(migration_ids())
        with engine.connect() as connection:
            _assert_nothing_lost(before, _rows(connection))
            _assert_constraints_and_privileges(connection)
    finally:
        engine.dispose()

    factory = create_test_session_factory(require_test_database_url())
    _assert_application_continues(create_container(settings, factory), seeded)
