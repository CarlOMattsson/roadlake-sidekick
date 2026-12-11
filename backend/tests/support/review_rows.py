"""Insert helpers for the repetition tables: one valid row each, changed by keyword overrides.

A card made here names a library fact, which is made with it when the table of facts exists (the
schemas before migration 129 have none, and no foreign key either). The statements run on the
connection they are given, so a test chooses the role.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import Connection

from tests.support.automation_rows import Sql, insert_row
from tests.support.library_rows import insert_fact


def _ensure_fact(connection: Connection, owner_id: str, fact_id: str) -> None:
    if connection.execute(text("SELECT to_regclass('sidekick.library_facts')")).scalar() is None:
        return
    held = connection.execute(
        text("SELECT 1 FROM sidekick.library_facts WHERE id = :id"), {"id": fact_id}
    ).scalar()
    if held is None:
        insert_fact(connection, owner_id, id=fact_id)


def insert_card(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "source_kind": "library_fact",
        "library_fact_id": str(uuid4()),
        "scheduler_version": "fsrs-6.3.3/r0.90/s10m/v1",
        "version": 1,
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        **overrides,
    }
    if values["library_fact_id"] is not None:
        _ensure_fact(connection, owner_id, str(values["library_fact_id"]))
    insert_row(connection, "review_cards", values)
    return str(values["id"])


def insert_log(connection: Connection, owner_id: str, card_id: str, **overrides: Any) -> str:
    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "card_id": card_id,
        "rating": 3,
        "reviewed_at": Sql("now()"),
        "received_at": Sql("now()"),
        "client_review_id": str(uuid4()),
        "channel": "app",
        **overrides,
    }
    insert_row(connection, "review_log", values)
    return str(values["id"])


def insert_settings(connection: Connection, owner_id: str, **overrides: Any) -> None:
    values: dict[str, Any] = {
        "owner_id": owner_id,
        "version": 1,
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        **overrides,
    }
    insert_row(connection, "review_settings", values)
