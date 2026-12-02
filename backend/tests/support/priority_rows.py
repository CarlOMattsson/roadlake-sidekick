"""Insert helpers for the three priority tables: one valid row each, changed by overrides.

The statements run on the connection they are given, so a test chooses the role. `Sql` values are
put into the statement as written, the others are bound parameters.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import text
from sqlalchemy.engine import Connection

from tests.support.automation_rows import Sql


def _insert(connection: Connection, table: str, values: dict[str, Any]) -> None:
    placeholders = []
    params: dict[str, Any] = {}
    for column, value in values.items():
        if isinstance(value, Sql):
            placeholders.append(value.expression)
        else:
            placeholders.append(f":{column}")
            params[column] = value
    columns = ", ".join(f'"{column}"' for column in values)
    connection.execute(
        text(f"INSERT INTO sidekick.{table} ({columns}) VALUES ({', '.join(placeholders)})"),  # noqa: S608
        params,
    )


def insert_board(connection: Connection, owner_id: str, **overrides: Any) -> None:
    values: dict[str, Any] = {
        "owner_id": owner_id,
        "version": 1,
        "reviewed_at": Sql("now()"),
        "created_at": Sql("now()"),
        "updated_at": Sql("now()"),
        **overrides,
    }
    _insert(connection, "priority_boards", values)


def insert_priority(connection: Connection, owner_id: str, **overrides: Any) -> str:
    """An in-force priority in the `top` tier at position 1 unless the overrides say otherwise."""

    values: dict[str, Any] = {
        "id": str(uuid4()),
        "owner_id": owner_id,
        "tier": "top",
        "position": 1,
        "title": "Finish the move",
        "written_by": "you",
        "active_from": Sql("now()"),
        **overrides,
    }
    _insert(connection, "priorities", values)
    return str(values["id"])


def insert_link(connection: Connection, owner_id: str, priority_id: str, **overrides: Any) -> None:
    """A link of `priority_id` at position 1, unverified, unless the overrides say otherwise.

    The caller names the record (`domain_id`, `project_id`, `process_id`, `contact_id` or
    `task_id`).
    """

    values: dict[str, Any] = {
        "priority_id": priority_id,
        "position": 1,
        "owner_id": owner_id,
        "status": "unverified",
        **overrides,
    }
    _insert(connection, "priority_links", values)


def insert_closed_priority(
    connection: Connection, owner_id: str, ended_reason: str = "removed", **overrides: Any
) -> str:
    """A priority whose period has ended: it held its slot a day ago and no longer does."""

    values: dict[str, Any] = {
        "active_from": Sql("now() - interval '1 day'"),
        "active_until": Sql("now()"),
        "ended_reason": ended_reason,
        **overrides,
    }
    return insert_priority(connection, owner_id, **values)
