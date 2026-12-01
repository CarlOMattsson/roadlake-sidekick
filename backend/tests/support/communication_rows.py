"""Insert helpers for the communication tables: one valid row each, changed by overrides.

The statements run on the connection they are given, so a test chooses the role.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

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
