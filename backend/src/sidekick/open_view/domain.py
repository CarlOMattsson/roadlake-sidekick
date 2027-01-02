"""What a page of the browser workspace may say is open: closed words and ids, nothing typed.

There is no field for a title, a search or a draft, so none can be stored. The server keeps one
report per web session and reads it as absent once it is `SEEN_LIFETIME` old.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final, Literal
from uuid import UUID

Room = Literal["review", "work", "contacts"]
View = Literal[
    "review",
    "agenda",
    "board",
    "hierarchy",
    "unsorted",
    "task",
    "project",
    "process",
    "contacts",
    "contact",
    "other",
]
ObjectKind = Literal["task", "project", "process", "contact"]

MAX_MARKED_TASKS: Final = 25
SEEN_LIFETIME: Final = timedelta(minutes=5)
# A caller needs one of these to learn anything at all of what is open.
READ_SCOPES: Final = ("contacts:read", "projects:read", "tasks:read")


@dataclass(frozen=True, slots=True)
class OpenObject:
    kind: ObjectKind
    id: UUID


@dataclass(frozen=True, slots=True)
class OpenView:
    room: Room
    view: View
    object: OpenObject | None = None
    marked_task_ids: tuple[UUID, ...] = ()


@dataclass(frozen=True, slots=True)
class SeenView:
    view: OpenView
    seen_at: datetime
