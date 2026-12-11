"""Insert helpers for the library tables: one valid row each, changed by keyword overrides.

The statements run on the connection they are given, so a test chooses the role.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy.engine import Connection

from tests.support.automation_rows import Sql, insert_row

URL_KEY = "a" * 64
_NOW = Sql("now()")


def _insert(
    connection: Connection, table: str, values: dict[str, Any], overrides: dict[str, Any]
) -> str:
    row = {"id": str(uuid4()), **values, **overrides}
    insert_row(connection, table, row)
    return str(row["id"])


def insert_library_settings(connection: Connection, owner_id: str, **overrides: Any) -> None:
    insert_row(
        connection,
        "library_settings",
        {
            "owner_id": owner_id,
            "version": 1,
            "created_at": _NOW,
            "updated_at": _NOW,
            **overrides,
        },
    )


def insert_item(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values = {
        "owner_id": owner_id,
        "title": "A source",
        "processing": "processed",
        "captured_via": "claude",
        "vault_slug": "a-source",
        "version": 1,
        "created_at": _NOW,
        "updated_at": _NOW,
    }
    return _insert(connection, "library_items", values, overrides)


def insert_page(connection: Connection, owner_id: str, **overrides: Any) -> str:
    title = str(overrides.get("title", f"Topic {uuid4().hex[:8]}"))
    values = {
        "owner_id": owner_id,
        "title": title,
        "title_key": title.casefold(),
        "written_by": "claude",
        "revision": 1,
        "vault_slug": "a-topic",
        "version": 1,
        "created_at": _NOW,
        "updated_at": _NOW,
    }
    return _insert(connection, "library_pages", values, overrides)


def insert_revision(connection: Connection, owner_id: str, page_id: str, **overrides: Any) -> str:
    values = {
        "owner_id": owner_id,
        "page_id": page_id,
        "revision": 1,
        "title": "Topic",
        "body_markdown": "Text",
        "written_by": "claude",
        "created_at": _NOW,
    }
    return _insert(connection, "library_page_revisions", values, overrides)


def insert_item_page(connection: Connection, owner_id: str, item_id: str, page_id: str) -> None:
    insert_row(
        connection,
        "library_item_pages",
        {"owner_id": owner_id, "item_id": item_id, "page_id": page_id},
    )


def insert_fact(connection: Connection, owner_id: str, **overrides: Any) -> str:
    values = {
        "owner_id": owner_id,
        "proposal_id": str(uuid4()),
        "position": 0,
        "prompt": "What is it?",
        "answer": "An answer",
        "written_by": "claude",
        "version": 1,
        "created_at": _NOW,
    }
    return _insert(connection, "library_facts", values, overrides)


def insert_vault_file(connection: Connection, owner_id: str, **overrides: Any) -> None:
    insert_row(
        connection,
        "library_vault_files",
        {
            "owner_id": owner_id,
            "rel_path": "Sidekick/Index.md",
            "record_kind": "index",
            "written_sha": "b" * 64,
            "written_at": _NOW,
            "state": "ok",
            **overrides,
        },
    )
