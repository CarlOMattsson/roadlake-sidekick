"""Communications: the rules of a matter that waits on the owner and of the reply drafted for it.

A matter (`Item`) is something the owner follows that lives somewhere else: a message to answer, a
decision to make, a person to chase. Sidekick holds only the owner's working state of it: a short
title, a work note in the owner's or Claude's own words, who has to act, where it stands and an
optional reply draft. It never holds the message itself. These are plain values and pure
functions: nothing here knows storage, a clock or a transport.

A matter and its draft have separate versions. Changing the draft never raises the matter's
`version`, so "Claude sorts the queue" and "the owner types in the draft" do not collide; only
`changed_at` of the matter moves with both, which is what a poll reads.

The modes are plain strings in storage; the closed lists here are the one place that says which
values exist, so a later phase adds values without a database type change.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, replace
from datetime import date, datetime
from enum import StrEnum
from typing import Final, Literal
from uuid import UUID

from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.types import UNSET, UnsetType

MAX_TITLE_CHARS: Final = 120
MAX_NOTE_CHARS: Final = 4000
MAX_BODY_CHARS: Final = 10_000
MAX_DESTINATION_CHARS: Final = 120
MAX_ACCOUNT_LABEL_CHARS: Final = 60
MAX_ITEMS_PER_CALL: Final = 10
"""Matters one `save_communication_items` call may create or change."""
MAX_MODEL_STATE_CHANGES: Final = 3
"""Rows in one call whose `state` the model may change; the owner's own app has no such cap."""
MAX_LIVE_ITEMS: Final = 1000
"""Matters one owner may hold that are not resolved and not in the trash."""
MAX_CLOSED_DRAFTS: Final = 20
"""Cancelled drafts kept per matter; older ones are deleted when a new draft is opened."""
DETAIL_DRAFTS: Final = 2
"""Drafts `get_communication_item` returns: the open one and the latest closed one."""
DIGEST_VERSION: Final = "v1"

Editor = Literal["owner", "assistant"]
"""Who made a change: the owner in the app, or the assistant (Claude) through a tool."""


class Attention(StrEnum):
    NEEDS_REPLY = "needs_reply"
    NEEDS_DECISION = "needs_decision"
    NEEDS_FOLLOW_UP = "needs_follow_up"
    FYI = "fyi"
    UNKNOWN = "unknown"


class Responsibility(StrEnum):
    ME = "me"
    OTHER = "other"
    SHARED = "shared"
    UNKNOWN = "unknown"


class ItemState(StrEnum):
    OPEN = "open"
    DEFERRED = "deferred"
    RESOLVED = "resolved"


class SourceKind(StrEnum):
    """Where a matter lives. `manual` is a matter with no source; the others name a service."""

    MANUAL = "manual"
    SLACK = "slack"
    GMAIL = "gmail"
    OUTLOOK = "outlook"
    TEAMS = "teams"
    OTHER = "other"


class Resolution(StrEnum):
    """How a resolved matter ended."""

    ANSWERED = "answered"
    NO_REPLY_NEEDED = "no_reply_needed"
    HANDED_OVER = "handed_over"
    OTHER = "other"


class DraftState(StrEnum):
    """The states a draft can be given in phase 1; later phases add the states after review."""

    EDITING = "editing"
    READY_FOR_REVIEW = "ready_for_review"
    CANCELLED = "cancelled"


def editor_of(source: str | None) -> Editor:
    """`owner` for a change the app made as the owner's, else `assistant` (also when unknown)."""

    return "owner" if source == "you" else "assistant"


@dataclass(frozen=True, slots=True)
class Item:
    id: UUID
    owner_id: UUID
    title: str
    note: str | None
    attention: Attention
    responsibility: Responsibility
    state: ItemState
    deferred_until: datetime | None
    resolved_at: datetime | None
    follow_up_on: date | None
    contact_id: UUID | None
    project_id: UUID | None
    task_id: UUID | None
    created_by: Editor
    version: int
    created_at: datetime
    updated_at: datetime
    changed_at: datetime
    trashed_at: datetime | None = None
    source_kind: SourceKind = SourceKind.MANUAL
    account_label: str | None = None
    source_reference_id: UUID | None = None
    last_checked_at: datetime | None = None
    review_id: UUID | None = None
    resolution: Resolution | None = None


@dataclass(frozen=True, slots=True)
class LinkNames:
    """The titles of linked records, by id: only the owner's live records, and only for a kind the
    actor may read. A record missing here (trashed, foreign, or no scope) has no title."""

    contacts: dict[UUID, str]
    projects: dict[UUID, str]
    tasks: dict[UUID, str]


NO_LINK_NAMES: Final = LinkNames({}, {}, {})


@dataclass(frozen=True, slots=True)
class LinkTitles:
    """The titles of one matter's links; `None` where there is no link or no title to show."""

    contact: str | None = None
    project: str | None = None
    task: str | None = None


NO_LINK_TITLES: Final = LinkTitles()


def link_titles_of(item: Item, names: LinkNames) -> LinkTitles:
    return LinkTitles(
        contact=names.contacts.get(item.contact_id) if item.contact_id else None,
        project=names.projects.get(item.project_id) if item.project_id else None,
        task=names.tasks.get(item.task_id) if item.task_id else None,
    )


@dataclass(frozen=True, slots=True)
class Draft:
    id: UUID
    owner_id: UUID
    item_id: UUID
    body: str
    destination_label: str | None
    state: DraftState
    last_edited_by: Editor
    closed_at: datetime | None
    version: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ItemChange:
    """The fields a caller sent. `UNSET` means not sent; `None` on a clearable field clears it."""

    title: str | UnsetType = UNSET
    note: str | UnsetType | None = UNSET
    attention: Attention | UnsetType = UNSET
    responsibility: Responsibility | UnsetType = UNSET
    state: ItemState | UnsetType = UNSET
    deferred_until: datetime | UnsetType = UNSET
    follow_up_on: date | UnsetType | None = UNSET
    contact_id: UUID | UnsetType | None = UNSET
    project_id: UUID | UnsetType | None = UNSET
    task_id: UUID | UnsetType | None = UNSET
    source_kind: SourceKind | UnsetType = UNSET
    account_label: str | UnsetType | None = UNSET
    source_reference_id: UUID | UnsetType | None = UNSET
    resolution: Resolution | UnsetType | None = UNSET


@dataclass(frozen=True, slots=True)
class DraftChange:
    body: str | UnsetType = UNSET
    destination_label: str | UnsetType | None = UNSET
    state: DraftState | UnsetType = UNSET


def digest(body: str, destination_label: str | None) -> str:
    """The digest of a draft: sha256 over canonical JSON `["v1", body, destination_label]`.

    Computed when the draft is read and never stored. Clients treat it as an opaque string of 64
    hexadecimal characters; it changes when the text or the destination does, and only then.
    """

    canonical = json.dumps(
        [DIGEST_VERSION, body, destination_label], ensure_ascii=False, separators=(",", ":")
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def draft_digest(draft: Draft) -> str:
    return digest(draft.body, draft.destination_label)


def state_as_of(state: ItemState, deferred_until: datetime | None, now: datetime) -> ItemState:
    """The state a reader sees: a deferred matter whose time has passed is open again.

    Nothing is written when that happens; the stored state stays `deferred` until someone changes
    the matter. Takes the two stored fields so a read of raw rows can use the same rule.
    """

    if state is ItemState.DEFERRED and deferred_until is not None:
        return ItemState.OPEN if deferred_until <= now else ItemState.DEFERRED
    return state


def effective_state(item: Item, now: datetime) -> ItemState:
    """`state_as_of` for a matter."""

    return state_as_of(item.state, item.deferred_until, now)


def clean_title(value: str) -> str:
    """A title is one line in the caller's own words, at most `MAX_TITLE_CHARS` long."""

    title = " ".join(value.split())
    if not title:
        raise ValidationError("title must not be blank")
    if len(title) > MAX_TITLE_CHARS:
        raise ValidationError(f"title must be at most {MAX_TITLE_CHARS} characters")
    return title


def clean_note(value: str | None) -> str | None:
    if value is None:
        return None
    note = value.strip()
    if not note:
        return None
    if len(note) > MAX_NOTE_CHARS:
        raise ValidationError(f"note must be at most {MAX_NOTE_CHARS} characters")
    return note


def clean_account_label(value: str | None) -> str | None:
    """The short name of the account a matter lives in ("Slack work"); empty means none."""

    if value is None:
        return None
    label = " ".join(value.split())
    if not label:
        return None
    if len(label) > MAX_ACCOUNT_LABEL_CHARS:
        raise ValidationError(f"account label must be at most {MAX_ACCOUNT_LABEL_CHARS} characters")
    return label


def clean_label(value: str | None) -> str | None:
    if value is None:
        return None
    label = " ".join(value.split())
    if not label:
        return None
    if len(label) > MAX_DESTINATION_CHARS:
        raise ValidationError(
            f"destination label must be at most {MAX_DESTINATION_CHARS} characters"
        )
    return label


def create_item(
    *,
    item_id: UUID,
    owner_id: UUID,
    change: ItemChange,
    editor: Editor,
    now: datetime,
) -> Item:
    """A new matter. A title is required; a matter starts open unless the change says otherwise."""

    if isinstance(change.title, UnsetType):
        raise ValidationError("a new matter needs a title")
    blank = Item(
        id=item_id,
        owner_id=owner_id,
        title=clean_title(change.title),
        note=None,
        attention=Attention.UNKNOWN,
        responsibility=Responsibility.UNKNOWN,
        state=ItemState.OPEN,
        deferred_until=None,
        resolved_at=None,
        follow_up_on=None,
        contact_id=None,
        project_id=None,
        task_id=None,
        created_by=editor,
        version=1,
        created_at=now,
        updated_at=now,
        changed_at=now,
    )
    created = apply_item_change(blank, replace_title(change), now=now)
    return replace(created, version=1, updated_at=now, changed_at=now)


def replace_title(change: ItemChange) -> ItemChange:
    """The same change without the title, which `create_item` has already applied."""

    return replace(change, title=UNSET)


def apply_item_change(current: Item, change: ItemChange, *, now: datetime) -> Item:
    """The matter after `change`, with its version and times raised; `current` when nothing differs.

    State rules: `deferred` needs `deferred_until` (new or already stored) and any other state has
    none; `resolved` stamps `resolved_at` once and reopening clears it.
    """

    updates: dict[str, object] = {}
    if not isinstance(change.title, UnsetType):
        updates["title"] = clean_title(change.title)
    if not isinstance(change.note, UnsetType):
        updates["note"] = clean_note(change.note)
    if not isinstance(change.attention, UnsetType):
        updates["attention"] = change.attention
    if not isinstance(change.responsibility, UnsetType):
        updates["responsibility"] = change.responsibility
    if not isinstance(change.follow_up_on, UnsetType):
        updates["follow_up_on"] = change.follow_up_on
    for link in ("contact_id", "project_id", "task_id"):
        value = getattr(change, link)
        if not isinstance(value, UnsetType):
            updates[link] = value
    updates.update(_state_updates(current, change, now))
    updates.update(_source_updates(current, change))
    updates.update(_resolution_updates(current, change, updates))
    changed = {name: value for name, value in updates.items() if getattr(current, name) != value}
    if not changed:
        return current
    return replace(current, **changed, version=current.version + 1, updated_at=now, changed_at=now)


def _state_updates(current: Item, change: ItemChange, now: datetime) -> dict[str, object]:
    state = current.state if isinstance(change.state, UnsetType) else change.state
    until = (
        current.deferred_until
        if isinstance(change.deferred_until, UnsetType)
        else (change.deferred_until)
    )
    if isinstance(change.state, UnsetType) and isinstance(change.deferred_until, UnsetType):
        return {}
    if state is ItemState.DEFERRED:
        if until is None:
            raise ValidationError("a deferred matter needs deferred_until")
        return {"state": state, "deferred_until": until, "resolved_at": None}
    if not isinstance(change.deferred_until, UnsetType):
        raise ValidationError("deferred_until goes with state deferred only")
    resolved_at = (current.resolved_at or now) if state is ItemState.RESOLVED else None
    return {"state": state, "deferred_until": None, "resolved_at": resolved_at}


def _source_updates(current: Item, change: ItemChange) -> dict[str, object]:
    """The source fields after `change`. A matter with no source (`manual`) has no label and no
    pointer: changing to `manual` clears both; naming either for a `manual` matter is refused."""

    kind = current.source_kind if isinstance(change.source_kind, UnsetType) else change.source_kind
    updates: dict[str, object] = {}
    if not isinstance(change.source_kind, UnsetType):
        updates["source_kind"] = kind
    if not isinstance(change.account_label, UnsetType):
        updates["account_label"] = clean_account_label(change.account_label)
    if not isinstance(change.source_reference_id, UnsetType):
        updates["source_reference_id"] = change.source_reference_id
    if kind is SourceKind.MANUAL:
        if updates.get("account_label") or updates.get("source_reference_id"):
            raise ValidationError("a matter with no source has no account label and no pointer")
        if not isinstance(change.source_kind, UnsetType):
            updates["account_label"] = None
            updates["source_reference_id"] = None
    return updates


def _resolution_updates(
    current: Item, change: ItemChange, updates: dict[str, object]
) -> dict[str, object]:
    """How the matter ended: only a resolved matter has a resolution, and reopening clears it."""

    state = updates.get("state", current.state)
    if state is not ItemState.RESOLVED:
        if not isinstance(change.resolution, UnsetType) and change.resolution is not None:
            raise ValidationError("a resolution goes with state resolved only")
        return {"resolution": None}
    if isinstance(change.resolution, UnsetType):
        return {}
    return {"resolution": change.resolution}


def changes_state(current: Item, change: ItemChange, now: datetime) -> bool:
    """Whether `change` moves the matter to another state than the one a reader sees now."""

    return not isinstance(change.state, UnsetType) and change.state is not effective_state(
        current, now
    )


def state_change_for_new(change: ItemChange) -> bool:
    """Whether a new matter is created in another state than open."""

    return not isinstance(change.state, UnsetType) and change.state is not ItemState.OPEN


def create_draft(
    *,
    draft_id: UUID,
    item: Item,
    change: DraftChange,
    editor: Editor,
    now: datetime,
) -> Draft:
    """A first draft for a matter, or a new one after the earlier was cancelled."""

    if item.trashed_at is not None:
        raise ConflictError("the matter is in the trash")
    draft = Draft(
        id=draft_id,
        owner_id=item.owner_id,
        item_id=item.id,
        body="",
        destination_label=None,
        state=DraftState.EDITING,
        last_edited_by=editor,
        closed_at=None,
        version=1,
        created_at=now,
        updated_at=now,
    )
    if change.state is DraftState.CANCELLED:
        raise ValidationError("a new draft cannot be created cancelled")
    changed = apply_draft_change(draft, change, editor=editor, now=now)
    return replace(changed, version=1)


def apply_draft_change(
    current: Draft, change: DraftChange, *, editor: Editor, now: datetime
) -> Draft:
    """The draft after `change`; `current` when nothing differs.

    Changing the text or the destination takes a draft that was ready for review back to editing,
    unless the same call sets the state. A cancelled draft is closed and cannot change.
    """

    if current.closed_at is not None:
        raise ConflictError("the draft is closed", reason="stale_version")
    updates: dict[str, object] = {}
    if not isinstance(change.body, UnsetType):
        if len(change.body) > MAX_BODY_CHARS:
            raise ValidationError(f"body must be at most {MAX_BODY_CHARS} characters")
        updates["body"] = change.body
    if not isinstance(change.destination_label, UnsetType):
        updates["destination_label"] = clean_label(change.destination_label)
    text_changed = any(getattr(current, name) != value for name, value in updates.items())
    if not isinstance(change.state, UnsetType):
        updates["state"] = change.state
    elif text_changed and current.state is DraftState.READY_FOR_REVIEW:
        updates["state"] = DraftState.EDITING
    if updates.get("state") is DraftState.CANCELLED:
        updates["closed_at"] = now
    changed = {name: value for name, value in updates.items() if getattr(current, name) != value}
    if not changed:
        return current
    return replace(
        current, **changed, last_edited_by=editor, version=current.version + 1, updated_at=now
    )
