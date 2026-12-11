"""Insert helpers for the communication tables: one valid row each, changed by overrides.

The statements run on the connection they are given, so a test chooses the role.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import Connection

from tests.support.automation_rows import Sql, insert_row


def insert_item(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "title": "Answer the landlord",
        "created_by": "owner",
        "version": 1,
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        "changed_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "communication_items", values)
    return str(values["id"])


def insert_draft(connection: Connection, owner_id: str, item_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "item_id": item_id,
        "body": "Thanks, I will pay on Friday.",
        "last_edited_by": "assistant",
        "version": 1,
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "communication_drafts", values)
    return str(values["id"])


DIGEST = "a" * 64


def approve_draft(
    connection: Connection, draft_id: str, digest: str = DIGEST, *, age: str = "0 seconds"
) -> None:
    """Take a draft through review to an approval given `age` ago, as the guard of the table
    demands."""

    connection.execute(
        text("UPDATE sidekick.communication_drafts SET state = 'ready_for_review' WHERE id = :id"),
        {"id": draft_id},
    )
    connection.execute(
        text(
            "UPDATE sidekick.communication_drafts SET state = 'approved', "
            "approved_digest = :digest, approved_at = now() - CAST(:age AS interval) WHERE id = :id"
        ),
        {"id": draft_id, "digest": digest, "age": age},
    )


def insert_delivery(connection: Connection, owner_id: str, draft_id: str, **overrides: Any) -> str:
    """An attempt under way; a pending one needs an approved draft (`approve_draft`)."""

    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "draft_id": draft_id,
        "digest": DIGEST,
        "client_id": "client-1",
        "started_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "communication_deliveries", values)
    return str(values["id"])


def insert_review(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "source_kind": "slack",
        "account_label": "Slack work",
        "started_at": Sql("now()"),
        "window_from": Sql("now() - interval '1 day'"),
        "window_to": Sql("now()"),
        "scope_note": "Direct messages and mentions",
        "not_accessed_note": None,
        "item_count": 3,
        **overrides,
    }
    insert_row(connection, "communication_reviews", values)
    return str(values["id"])


def insert_reference(connection: Connection, owner_id: str, **overrides: Any) -> str:
    """An external reference (a pointer to a thread); it holds no content."""

    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "kind": "mail",
        "provider": "google_gmail",
        "account_ref": "owner@example.test",
        "external_id": f"thread-{uuid4().hex}",
        "title": "Rent for December",
        "snapshot_at": Sql("now()"),
        "source": "claude_connector",
        "version": 1,
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "external_references", values)
    return str(values["id"])


def insert_context(connection: Connection, owner_id: str, item_id: str, **overrides: Any) -> str:
    """A source-context row that lives one hour from now unless the overrides say otherwise."""

    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "item_id": item_id,
        "kind": "summary",
        "content": "The landlord asks for the rent before Friday.",
        "source_kind": "gmail",
        "observed_at": Sql("now()"),
        "created_at": Sql("now()"),
        "expires_at": Sql("now() + interval '1 hour'"),
        **overrides,
    }
    insert_row(connection, "communication_source_context", values)
    return str(values["id"])
