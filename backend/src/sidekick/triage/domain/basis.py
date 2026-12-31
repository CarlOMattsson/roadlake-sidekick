"""Keyed digests: what a row remembers of a Task and of a source without keeping either.

The keys come from the instance secret, one per purpose (`automations.domain.fingerprints`), so a
digest of one kind cannot stand for another.
"""

import json
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlsplit
from uuid import UUID

from sidekick.automations.domain.fingerprints import derive_key, keyed_hash
from sidekick.library.domain.naming import normalise_url
from sidekick.tasks.domain.task import Task
from sidekick.work.domain.steps import Action, Step

BASIS_PURPOSE = "triage_basis"
SOURCE_PURPOSE = "triage_source"
_FRAGMENT_DIRECTIVE = ":~:"
"""What follows it in a fragment only tells a browser what to highlight (`:~:text=`)."""


@dataclass(frozen=True, slots=True)
class TriageKeys:
    basis: bytes
    source: bytes

    @classmethod
    def from_secret(cls, secret: str) -> "TriageKeys":
        return cls(
            basis=derive_key(secret, BASIS_PURPOSE), source=derive_key(secret, SOURCE_PURPOSE)
        )


def _moment(value: datetime | None) -> str | None:
    return None if value is None else value.astimezone(UTC).isoformat()


def _identifier(value: UUID | None) -> str | None:
    return None if value is None else str(value)


def task_basis(
    key: bytes, task: Task, *, trashed: bool, steps: Iterable[Step], actions: Iterable[Action]
) -> str:
    """Digest of what a verdict was about: the Task's content, its Steps and their Actions.

    A row is fresh while this is unchanged. The version is no substitute: a new Step leaves it
    alone, and a card dragged on the board raises it although nothing changed. Board rank, review
    marks, reminders and `updated_at` are therefore left out, and so is the order of Steps and
    Actions. Whether the Task is flexible is left out too: it says when the Task may be done, not
    what a verdict was about. `steps` are the Task's Steps that are not in the trash; `actions`
    are the Actions of those of them that are not archived, the ones in the trash or the archive
    left out. Closing the Task closes these, so one added or reworded since makes the row stale.
    """

    content = {
        "task": str(task.id),
        "title": task.title,
        "note": task.description,
        "status": task.status.value,
        "priority": task.priority.value,
        "due_at": _moment(task.due_at),
        "not_before": _moment(task.not_before),
        "completed_at": _moment(task.completed_at),
        "last_completed_at": _moment(task.last_completed_at),
        "recurrence": None if task.recurrence is None else task.recurrence.to_data(),
        "ambition": task.ambition_since is not None,
        "waiting_since": _moment(task.waiting_since),
        "follow_up_at": _moment(task.follow_up_at),
        "waiting_on": _identifier(task.waiting_on_contact_id),
        "domain": _identifier(task.domain_id),
        "process": _identifier(task.process_id),
        "project": _identifier(task.project_id),
        "archived": task.archived_at is not None,
        "trashed": trashed,
        "steps": sorted(
            [str(step.id), step.status.value, step.archived_at is not None, step.title]
            for step in steps
        ),
        "actions": sorted(
            [str(action.id), str(action.step_id), action.status.value, action.title]
            for action in actions
        ),
    }
    canonical = json.dumps(content, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return keyed_hash(key, canonical)


def seen_mark(key: bytes, item_id: UUID, pass_number: int, basis: str) -> str:
    """What a batch hands out with a row and a verdict sends back. It holds the row and the pass,
    so a later pass needs its own batch: the mark of an earlier one does not fit."""

    return keyed_hash(key, "triage_seen", str(item_id), str(pass_number), basis)


def source_digest(key: bytes, owner_id: UUID, url: str) -> str:
    """Digest of a source link: the form the library compares pages in (`normalise_url`: host in
    lower case, no tracking parameters) with the fragment kept, since mail services address a
    message by it. A text fragment is dropped, so that a highlight does not make a new source."""

    comparable = normalise_url(url)
    fragment = urlsplit(url).fragment.split(_FRAGMENT_DIRECTIVE, 1)[0]
    if fragment:
        comparable = f"{comparable}#{fragment}"
    return keyed_hash(key, str(owner_id), comparable)
