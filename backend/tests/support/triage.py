"""Builders for triage tests: a valid row, verdict or Task, changed by keyword arguments."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sidekick.shared.types import new_uuid7
from sidekick.tasks.domain.task import Priority, Task, TaskStatus
from sidekick.triage.domain.basis import TriageKeys
from sidekick.triage.domain.item import Assessment, TriageItem
from sidekick.triage.domain.submission import SourceInput, VerdictInput, build_assessment

NOW = datetime(2026, 7, 21, 12, 0, tzinfo=UTC)
OWNER = UUID("018af000-0000-7000-8000-0000000000a1")
KEYS = TriageKeys.from_secret("pepper" * 8)
BASIS = "a" * 64


def source(url: str = "https://mail.example.com/message/1", **changes: Any) -> SourceInput:
    return SourceInput(**{"title": "Reply about the frames", "url": url, "kind": "mail", **changes})


def verdict_input(**changes: Any) -> VerdictInput:
    """A `done` with one source and no doubt: the least risky closing verdict."""

    values: dict[str, Any] = {
        "verdict": "done",
        "reason": "already_answered",
        "short": "The frames were ordered",
        "evidence": "The reply says the frames are ordered.",
        "still_open": False,
        "doubts": [],
        "sources": [source()],
    }
    values.update(changes)
    if values["verdict"] in ("keep", "waiting", "question") and "reason" not in changes:
        values["reason"] = None
    return VerdictInput(**values)


def assessment(owner: UUID = OWNER, **changes: Any) -> Assessment:
    return build_assessment(verdict_input(**changes), owner_id=owner, source_key=KEYS.source)


def item(**changes: Any) -> TriageItem:
    values: dict[str, Any] = {
        "id": new_uuid7(),
        "run_id": new_uuid7(),
        "owner_id": OWNER,
        "task_id": new_uuid7(),
        "task_version": 1,
        "task_basis": BASIS,
        "queue_position": 0,
    }
    values.update(changes)
    return TriageItem(**values)


def proposed(**changes: Any) -> TriageItem:
    return item().propose(assessment(**changes), now=NOW)


def task(**changes: Any) -> Task:
    values: dict[str, Any] = {
        "id": UUID("018af000-0000-7000-8000-0000000000b1"),
        "owner_id": OWNER,
        "project_id": None,
        "title": "Order the frames",
        "description": "Two windows",
        "status": TaskStatus.TODO,
        "priority": Priority.NORMAL,
        "due_at": None,
        "completed_at": None,
        "created_at": NOW,
        "updated_at": NOW,
    }
    values.update(changes)
    return Task(**values)
