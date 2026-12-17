"""Pure rules of a Task update: ambition, AI marking, recurrence and the Steps a status moved.

The helpers `TaskService.update` and `TaskService.complete` apply to a Task and its command. They
read and write nothing, so they are tested and reused without a store or a transaction.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime
from typing import Any, NamedTuple
from uuid import UUID

from sidekick.shared.errors import ValidationError
from sidekick.shared.types import UnsetType
from sidekick.tasks.domain import RecurrenceRule, StepsMoved, Task, TaskStatus
from sidekick.tasks.domain.task import SCHEDULING_FIELDS


def completed_a_cycle(before: Task, after: Task, changed_at: datetime) -> bool:
    """Whether this change completed a repeating Task, which is open again for its next run."""

    return (
        after.recurrence is not None
        and before.status is not TaskStatus.COMPLETED
        and after.last_completed_at == changed_at
        and before.last_completed_at != after.last_completed_at
    )


class Moved(NamedTuple):
    """What a status change moved among the Task's Steps: `reset`, `closed` or `reopened`."""

    verb: str
    moved: StepsMoved


def moved_evidence(moved: Moved | None) -> dict[str, int] | None:
    if moved is None:
        return None
    return {
        f"steps_{moved.verb}": moved.moved.steps,
        f"actions_{moved.verb}": moved.moved.actions,
    }


def with_ambition(
    before: Task,
    ambition: bool,
    changes: dict[str, Any],
    now: datetime,
    reviewed_at: datetime | UnsetType | None,
) -> Task:
    """`before` with `changes` applied, kept as an ambition or made a task again, in one version.

    A command that both asks for an ambition and dates, flags or schedules the Task contradicts
    itself and is refused, rather than one half silently winning. A command that makes an
    ambition a task again clears the ambition first, so it can date or flag the Task in the same
    call. `changes` gains the fields this sets, for the activity entry.
    """

    if ambition:
        asked = {name for name, value in changes.items() if value not in (None, False)}
        if asked & (SCHEDULING_FIELDS | {"waiting_on_contact_id"}):
            raise ValidationError(
                "an ambition has no due date, start, waiting, flag, repeat or reminder"
            )
        updated = before.update(now=now, **changes) if changes else before
        fields = updated.ambition_change(True, now=now)
    else:
        fields = before.ambition_change(False, now=now)
        updated = replace(before, **fields) if fields else before
        updated = updated.update(now=now, **changes) if changes else updated
    if not fields:
        return updated
    changes["ambition_since"] = fields["ambition_since"]
    if not isinstance(reviewed_at, UnsetType):
        fields["last_reviewed_at"] = reviewed_at
        changes["last_reviewed_at"] = reviewed_at
    return replace(updated, **fields, updated_at=now, version=before.version + 1)


def with_ai_possible(
    before: Task, updated: Task, possible: bool, changes: dict[str, Any], now: datetime
) -> Task:
    """`updated` marked as possible with AI, or with the mark (and an approved plan) removed.

    The marking rides along with the command's other changes in one version; alone it is the
    version's only change. `changes` gains the fields this sets, for the activity entry.
    """

    fields = updated.ai_possible_change(possible, now=now)
    if not fields:
        return updated
    changes.update(fields)
    if updated is before:
        return replace(updated, **fields, updated_at=now, version=before.version + 1)
    return replace(updated, **fields)


def require_uuid(value: object) -> UUID:
    if not isinstance(value, UUID):
        raise TypeError(f"expected a UUID, got {type(value).__name__}")
    return value


def recurrence_rule(value: RecurrenceRule | dict[str, Any] | None) -> RecurrenceRule | None:
    """A command's recurrence as a domain rule: a rule stays, a dict is validated, null clears."""

    return value if isinstance(value, RecurrenceRule) else RecurrenceRule.from_data(value)
