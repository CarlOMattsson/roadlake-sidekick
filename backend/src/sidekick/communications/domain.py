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

A draft moves through the states of `DRAFT_TRANSITIONS` and no others, and only the performer each
action names may take it there: the owner alone approves and reopens, the assistant alone begins a
delivery and reports it, the worker alone gives up waiting. What an approval is bound to and what an
attempt may become is in `delivery`. Sidekick itself never sends anything (ADR-015).
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import date, datetime
from enum import StrEnum
from typing import Final, Literal, cast
from uuid import UUID

from sidekick.shared.errors import (
    ConflictError,
    FieldValidationError,
    PermissionDeniedError,
    ValidationError,
)
from sidekick.shared.types import UNSET, UnsetType

MAX_TITLE_CHARS: Final = 120
MAX_NOTE_CHARS: Final = 4000
MAX_BODY_CHARS: Final = 10_000
MAX_DESTINATION_CHARS: Final = 120
MAX_ACCOUNT_LABEL_CHARS: Final = 60
MAX_RECIPIENTS: Final = 20
MAX_RECIPIENT_CHARS: Final = 320
"""A display name with an address; the address alone may be 254 characters."""
MAX_SUBJECT_CHARS: Final = 200
WithdrawnField = Literal["recipients", "account", "subject", "thread", "body"]
WITHDRAWN_FIELDS: Final[tuple[WithdrawnField, ...]] = (
    "recipients",
    "account",
    "subject",
    "thread",
    "body",
)
"""The parts of a reply whose change takes an approval away, in the order a reader is told them:
who it goes to, which service and account (and the destination label) it goes through, the
subject, the message it answers, and the text."""
_WITHDRAWING_UPDATE: Final[Mapping[str, WithdrawnField]] = {
    "recipients": "recipients",
    "provider": "account",
    "account_label": "account",
    "destination_label": "account",
    "subject": "subject",
    "reply_target": "thread",
    "body": "body",
}
MAX_ITEMS_PER_CALL: Final = 10
"""Matters one `save_communication_items` call may create or change."""
MAX_MODEL_STATE_CHANGES: Final = 3
"""Rows in one call whose `state` the model may change; the owner's own app has no such cap."""
MAX_LIVE_ITEMS: Final = 1000
"""Matters one owner may hold that are not resolved and not in the trash."""
MAX_CLOSED_DRAFTS: Final = 20
"""Cancelled drafts kept per matter; older ones are deleted when a new draft is opened. A draft
that was sent, or that a delivery was ever attempted for, is never one of them."""
DETAIL_DRAFTS: Final = 2
"""Drafts `get_communication_item` returns: the open one and the latest closed one."""
DIGEST_VERSION: Final = "v1"
"""The digest of a draft that names no service to send through."""
DESTINATION_DIGEST_VERSION: Final = "v2"

Editor = Literal["owner", "assistant"]
"""Who made a change: the owner in the app, or the assistant (Claude) through a tool."""
Performer = Literal["owner", "assistant", "worker"]
"""Who takes a draft from one state to the next; the worker only gives up on a silent attempt."""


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


SUBJECT_SERVICES: Final = frozenset({SourceKind.GMAIL, SourceKind.OUTLOOK, SourceKind.OTHER})
"""The services whose replies may carry a subject; `other` may be another e-mail service."""


class Resolution(StrEnum):
    """How a resolved matter ended."""

    ANSWERED = "answered"
    NO_REPLY_NEEDED = "no_reply_needed"
    HANDED_OVER = "handed_over"
    OTHER = "other"


class DraftState(StrEnum):
    """Where a draft stands, from the first words to an honest outcome."""

    EDITING = "editing"
    READY_FOR_REVIEW = "ready_for_review"
    APPROVED = "approved"
    DELIVERY_PENDING = "delivery_pending"
    SENT = "sent"
    FAILED = "failed"
    DELIVERY_UNKNOWN = "delivery_unknown"
    CANCELLED = "cancelled"


class DraftAction(StrEnum):
    """What can happen to a draft. `DRAFT_PERFORMERS` says who may do it and `DRAFT_TRANSITIONS`
    from which states."""

    EDIT = "edit"
    SUBMIT = "submit"
    CANCEL = "cancel"
    APPROVE = "approve"
    REVOKE = "revoke"
    BEGIN = "begin"
    REPORT_SENT = "report_sent"
    REPORT_FAILED = "report_failed"
    REPORT_UNKNOWN = "report_unknown"
    TIME_OUT = "time_out"
    REOPEN = "reopen"


_EITHER: Final[frozenset[Performer]] = frozenset({"owner", "assistant"})
_OWNER: Final[frozenset[Performer]] = frozenset({"owner"})
_ASSISTANT: Final[frozenset[Performer]] = frozenset({"assistant"})
_WORKER: Final[frozenset[Performer]] = frozenset({"worker"})

DRAFT_PERFORMERS: Final[Mapping[DraftAction, frozenset[Performer]]] = {
    DraftAction.EDIT: _EITHER,
    DraftAction.SUBMIT: _EITHER,
    DraftAction.CANCEL: _EITHER,
    DraftAction.APPROVE: _OWNER,
    DraftAction.REVOKE: _OWNER,
    DraftAction.BEGIN: _ASSISTANT,
    DraftAction.REPORT_SENT: _ASSISTANT,
    DraftAction.REPORT_FAILED: _ASSISTANT,
    DraftAction.REPORT_UNKNOWN: _ASSISTANT,
    DraftAction.TIME_OUT: _WORKER,
    DraftAction.REOPEN: _OWNER,
}

# Every transition there is; a pair that is not here is refused. `sent` and `cancelled` lead
# nowhere, and nothing but `begin` leads to `delivery_pending`, so nothing is ever sent again
# without a new approval by the owner.
DRAFT_TRANSITIONS: Final[Mapping[tuple[DraftState, DraftAction], DraftState]] = {
    (DraftState.EDITING, DraftAction.EDIT): DraftState.EDITING,
    (DraftState.EDITING, DraftAction.SUBMIT): DraftState.READY_FOR_REVIEW,
    (DraftState.EDITING, DraftAction.CANCEL): DraftState.CANCELLED,
    (DraftState.READY_FOR_REVIEW, DraftAction.EDIT): DraftState.EDITING,
    (DraftState.READY_FOR_REVIEW, DraftAction.SUBMIT): DraftState.READY_FOR_REVIEW,
    (DraftState.READY_FOR_REVIEW, DraftAction.CANCEL): DraftState.CANCELLED,
    (DraftState.READY_FOR_REVIEW, DraftAction.APPROVE): DraftState.APPROVED,
    (DraftState.APPROVED, DraftAction.EDIT): DraftState.EDITING,
    (DraftState.APPROVED, DraftAction.SUBMIT): DraftState.READY_FOR_REVIEW,
    (DraftState.APPROVED, DraftAction.CANCEL): DraftState.CANCELLED,
    (DraftState.APPROVED, DraftAction.REVOKE): DraftState.READY_FOR_REVIEW,
    (DraftState.APPROVED, DraftAction.BEGIN): DraftState.DELIVERY_PENDING,
    (DraftState.DELIVERY_PENDING, DraftAction.REPORT_SENT): DraftState.SENT,
    (DraftState.DELIVERY_PENDING, DraftAction.REPORT_FAILED): DraftState.FAILED,
    (DraftState.DELIVERY_PENDING, DraftAction.REPORT_UNKNOWN): DraftState.DELIVERY_UNKNOWN,
    (DraftState.DELIVERY_PENDING, DraftAction.TIME_OUT): DraftState.DELIVERY_UNKNOWN,
    (DraftState.DELIVERY_UNKNOWN, DraftAction.REPORT_SENT): DraftState.SENT,
    (DraftState.DELIVERY_UNKNOWN, DraftAction.REPORT_FAILED): DraftState.FAILED,
    (DraftState.DELIVERY_UNKNOWN, DraftAction.REOPEN): DraftState.EDITING,
    (DraftState.FAILED, DraftAction.CANCEL): DraftState.CANCELLED,
    (DraftState.FAILED, DraftAction.REOPEN): DraftState.EDITING,
}

UNAPPROVED_STATES: Final = frozenset(
    {DraftState.EDITING, DraftState.READY_FOR_REVIEW, DraftState.CANCELLED}
)
"""The states in which a draft holds no approval at all; entering one clears what it held."""


def check_performer(action: DraftAction, by: Performer) -> None:
    if by not in DRAFT_PERFORMERS[action]:
        raise PermissionDeniedError(f"the {by} may not take the step {action.value} for a draft")


def next_draft_state(state: DraftState, action: DraftAction, by: Performer) -> DraftState:
    """The state `action` takes a draft to. Refused when `by` may not do it, whatever the state,
    and when a draft in `state` has no such step."""

    check_performer(action, by)
    following = DRAFT_TRANSITIONS.get((state, action))
    if following is None:
        raise ConflictError(f"a draft that is {state.value} cannot take the step {action.value}")
    return following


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
class ReplyTarget:
    """The thread or message a reply answers, as the pointer names it right now.

    A pointer row is refreshed in place, so what it points at can change under the same
    `reference_id`. The digest therefore covers the other six fields and never the id.
    """

    reference_id: UUID
    kind: str
    provider: str
    account_ref: str
    external_id: str
    instance_ref: str | None
    url: str | None

    @property
    def covered(self) -> tuple[str | None, ...]:
        """What an approval covers of it, in the order the digest takes it."""

        return (
            self.kind,
            self.provider,
            self.account_ref,
            self.external_id,
            self.instance_ref,
            self.url,
        )


@dataclass(frozen=True, slots=True)
class RecipientChange:
    """Recipients added to and removed from a reply, each as written, in the order they came."""

    added: tuple[str, ...] = ()
    removed: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Draft:
    """A reply. `approved_digest` and `approved_at` are written by the owner's approval only and
    mean nothing on their own: `delivery.approval_is_valid` is the one test of an approval."""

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
    provider: SourceKind | None = None
    """The service the reply goes through; without one there is no other destination field."""
    account_label: str | None = None
    recipients: tuple[str, ...] = ()
    subject: str | None = None
    reply_target: ReplyTarget | None = None
    approved_digest: str | None = None
    approved_at: datetime | None = None
    body_purged_at: datetime | None = None
    approval_withdrawn_at: datetime | None = None
    approval_withdrawn_fields: tuple[WithdrawnField, ...] = ()
    """When an edit took the owner's approval away, and which parts of the reply it changed. Kept
    until the owner approves the draft again; an edit of a draft that was never approved sets
    neither."""
    approval_withdrawn_recipients: RecipientChange | None = None
    """Who the edits since the approval added to and removed from the recipients, netted: someone
    added and removed again, or removed and added back, is in neither list. None when no edit has
    touched the recipients (or the trace was written before this was kept); cleared with the
    rest of the trace by the next approval."""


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
    provider: SourceKind | UnsetType | None = UNSET
    account_label: str | UnsetType | None = UNSET
    recipients: tuple[str, ...] | UnsetType = UNSET
    subject: str | UnsetType | None = UNSET
    reply_target: ReplyTarget | UnsetType | None = UNSET


def digest(body: str, destination_label: str | None) -> str:
    """The digest of a draft: sha256 over canonical JSON `["v1", body, destination_label]`.

    Computed when the draft is read and never stored. Clients treat it as an opaque string of 64
    hexadecimal characters; it changes when the text or the destination does, and only then.
    """

    return _canonical_digest([DIGEST_VERSION, body, destination_label])


def _canonical_digest(value: list[object]) -> str:
    canonical = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def draft_digest(draft: Draft) -> str:
    """The digest of everything that would be sent, computed from the draft as it is now.

    A draft that names a service has version `v2`: sha256 over canonical JSON of
    `["v2", body, provider, account_label, recipients, subject, reply_target]`, where
    `recipients` keeps the order the room shows and `reply_target` is `null` or the list
    `[kind, provider, account_ref, external_id, instance_ref, url]`. One without a service keeps
    `v1`. An approval is bound to this value, so its composition changes only with a new version.
    """

    if draft.provider is None:
        return digest(draft.body, draft.destination_label)
    target = draft.reply_target
    return _canonical_digest(
        [
            DESTINATION_DIGEST_VERSION,
            draft.body,
            draft.provider.value,
            draft.account_label,
            list(draft.recipients),
            draft.subject,
            None if target is None else list(target.covered),
        ]
    )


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


def draft_is_current(
    source_kind: SourceKind, last_checked_at: datetime | None, draft_updated_at: datetime
) -> bool:
    """Whether a draft was written against the source as it was last read.

    A matter with no source (`manual`) has nothing outside Sidekick that could have moved on, so its
    draft is current. A matter that lives in a service is current only when the draft was last
    written at or after the source's last review: a later review may have seen a new message the
    draft does not answer. A matter that was never reviewed cannot be judged and counts as not
    current. Nothing here reads the text of the source or of the draft.
    """

    if source_kind is SourceKind.MANUAL:
        return True
    return last_checked_at is not None and draft_updated_at >= last_checked_at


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
    _check_seen("account_label", label, _EMOJI_STYLE)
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
    _check_seen("label", label, _EMOJI_STYLE)
    return label


_EMOJI_STYLE: Final = frozenset("\ufe0e\ufe0f")
"""The variation selectors that show a symbol as text or as an emoji; allowed where text is."""
_JOINERS: Final = _EMOJI_STYLE | frozenset("\u200c\u200d")
"""Zero-width characters that emoji and some scripts need; allowed in a subject and
the text."""
_BODY_ALLOWED: Final = _JOINERS | frozenset("\n\t")
MAX_NAMED_CHARACTERS: Final = 3
"""Hidden characters a refusal names."""
_BLANK: Final = frozenset(
    "\u034f\u115f\u1160\u17b4\u17b5\u2065\u2800\u3164\uffa0"
    + "".join(
        map(
            chr,
            (
                *range(0x180B, 0x1810),
                *range(0xFE00, 0xFE10),
                *range(0xFFF0, 0xFFF9),
                *range(0xE0000, 0xE1000),
            ),
        )
    )
)
"""Characters that show nothing although Unicode does not file them as controls: the Hangul
fillers, the empty braille cell, the variation selectors, and the code points it sets aside to be
ignored, with the whole block of the tag characters."""


def _hidden_in(value: str, allowed: frozenset[str]) -> tuple[str, ...]:
    """The control, zero-width, blank and direction-changing characters of a text, each once, in
    the order they come: the owner cannot see them, so what the room shows would not be what is
    sent."""

    return tuple(dict.fromkeys(c for c in value if _is_hidden(c) and c not in allowed))


def _is_hidden(character: str) -> bool:
    return character in _BLANK or unicodedata.category(character) in {"Cc", "Cf"}


def _refuse_hidden(field: str, hidden: tuple[str, ...]) -> None:
    """Refuse a field with hidden characters, naming them: nobody can look for what does not show.

    The row reaches the caller (`FieldValidationError`), so it holds the names of the characters
    and nothing else of the text.
    """

    if hidden:
        names = ", ".join(
            f"U+{ord(c):04X} {unicodedata.name(c, 'CONTROL CHARACTER')}"
            for c in hidden[:MAX_NAMED_CHARACTERS]
        )
        raise FieldValidationError([f"{field}: remove the invisible characters {names}"])


def _check_seen(field: str, value: str, allowed: frozenset[str] = frozenset()) -> None:
    _refuse_hidden(field, _hidden_in(value, allowed))


def hidden_in_body(body: str) -> tuple[str, ...]:
    """The characters of a reply's text its owner cannot see, each once, in the order they come.

    Line breaks (also as Windows writes them), tabs, and what emoji and some scripts are joined
    with are part of ordinary text. Everything else that shows nothing, or turns the direction the
    text is read in, would be sent without the owner having seen it.
    """

    return _hidden_in(body.replace("\r\n", "\n"), _BODY_ALLOWED)


def check_body(body: str) -> None:
    """Refuse a text its owner cannot see all of."""

    _refuse_hidden("body", hidden_in_body(body))


def clean_recipients(values: tuple[str, ...]) -> tuple[str, ...]:
    """The recipients in the order given, each one visible line: a name, an address or both."""

    if len(values) > MAX_RECIPIENTS:
        raise ValidationError(f"a reply has at most {MAX_RECIPIENTS} recipients")
    cleaned = tuple(" ".join(value.split()) for value in values)
    for recipient in cleaned:
        if not recipient:
            raise ValidationError("a recipient must not be blank")
        if len(recipient) > MAX_RECIPIENT_CHARS:
            raise ValidationError(f"a recipient must be at most {MAX_RECIPIENT_CHARS} characters")
        _check_seen("recipients", recipient)
    return cleaned


def clean_subject(value: str | None) -> str | None:
    if value is None:
        return None
    subject = " ".join(value.split())
    if not subject:
        return None
    if len(subject) > MAX_SUBJECT_CHARS:
        raise ValidationError(f"subject must be at most {MAX_SUBJECT_CHARS} characters")
    _check_seen("subject", subject, _JOINERS)
    return subject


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


_REQUESTED: Final[Mapping[DraftState, DraftAction]] = {
    DraftState.EDITING: DraftAction.EDIT,
    DraftState.READY_FOR_REVIEW: DraftAction.SUBMIT,
    DraftState.CANCELLED: DraftAction.CANCEL,
}
"""The states a change may ask for. Every later state is reached by its own step only."""


def apply_draft_change(
    current: Draft, change: DraftChange, *, editor: Editor, now: datetime
) -> Draft:
    """The draft after `change`; `current` when nothing differs.

    Changing the text or the destination takes a draft that was ready for review, or approved, back
    to editing, unless the same call sets the state. A draft that leaves `approved` this way loses
    its approval. Each later change to the text or destination, before the next approval, adds
    its parts to the trace of that withdrawal. A draft with a delivery under way, of unknown
    outcome or failed cannot be changed (the owner reopens it first), and one that is closed never
    can.
    """

    if current.closed_at is not None:
        raise ConflictError("the draft is closed", reason="stale_version")
    updates = _draft_content_updates(current, change)
    state = current.state
    if any(getattr(current, name) != value for name, value in updates.items()):
        state = next_draft_state(state, DraftAction.EDIT, editor)
    if not isinstance(change.state, UnsetType):
        action = _REQUESTED.get(change.state)
        if action is None:
            raise ValidationError("a draft is approved and delivered by steps of their own")
        if action is DraftAction.SUBMIT and "body" not in updates:
            check_body(current.body)  # a text written before this rule
        state = next_draft_state(state, action, editor)
    updates["state"] = state
    if state in UNAPPROVED_STATES:
        updates["approved_digest"] = None
        updates["approved_at"] = None
        if current.state is DraftState.APPROVED or current.approval_withdrawn_at is not None:
            withdrawn = _withdrawn_by(current, updates)
            if withdrawn:
                updates["approval_withdrawn_at"] = (
                    now if current.approval_withdrawn_at is None else current.approval_withdrawn_at
                )
                updates["approval_withdrawn_fields"] = _withdrawn_union(
                    current.approval_withdrawn_fields, withdrawn
                )
                # A row from before migration 136 has "recipients" in its fields but no trace
                # (None); laying this edit on it gives an incomplete trace, and the app reads
                # None as "who is unknown".
                if "recipients" in withdrawn:
                    updates["approval_withdrawn_recipients"] = net_recipient_change(
                        current.approval_withdrawn_recipients,
                        current.recipients,
                        cast("tuple[str, ...]", updates["recipients"]),
                    )
    if state is DraftState.CANCELLED:
        updates["closed_at"] = now
    changed = {name: value for name, value in updates.items() if getattr(current, name) != value}
    if not changed:
        return current
    return replace(
        current, **changed, last_edited_by=editor, version=current.version + 1, updated_at=now
    )


def _withdrawn_by(current: Draft, updates: Mapping[str, object]) -> tuple[WithdrawnField, ...]:
    """The parts of an approved reply that `updates` really change, in `WITHDRAWN_FIELDS` order."""

    touched = {
        _WITHDRAWING_UPDATE[name]
        for name, value in updates.items()
        if name in _WITHDRAWING_UPDATE and getattr(current, name) != value
    }
    return tuple(part for part in WITHDRAWN_FIELDS if part in touched)


_ADDRESS: Final = re.compile(r"<([^<>\s]+)>\s*$")


def _recipient_key(recipient: str) -> str:
    """The address a recipient goes to, compared without case: `Anna <a@x>` and `a@x` are one."""

    found = _ADDRESS.search(recipient)
    return (found.group(1) if found else recipient).strip().lower()


def net_recipient_change(
    earlier: RecipientChange | None, before: tuple[str, ...], after: tuple[str, ...]
) -> RecipientChange:
    """`earlier` with the move from `before` to `after` laid on top. Who an earlier edit added and
    this one removes (or the other way round) drops out, so the result always compares the
    recipients at the approval with the recipients now."""

    added = list((earlier or RecipientChange()).added)
    removed = list((earlier or RecipientChange()).removed)
    kept_before = {_recipient_key(one) for one in before}
    kept_after = {_recipient_key(one) for one in after}
    for one in after:
        key = _recipient_key(one)
        if key in kept_before:
            continue
        if any(_recipient_key(gone) == key for gone in removed):
            removed = [gone for gone in removed if _recipient_key(gone) != key]
        elif all(_recipient_key(came) != key for came in added):
            added.append(one)
    for one in before:
        key = _recipient_key(one)
        if key in kept_after:
            continue
        if any(_recipient_key(came) == key for came in added):
            added = [came for came in added if _recipient_key(came) != key]
        elif all(_recipient_key(gone) != key for gone in removed):
            removed.append(one)
    return RecipientChange(added=tuple(added), removed=tuple(removed))


def _withdrawn_union(
    earlier: Iterable[WithdrawnField], later: Iterable[WithdrawnField]
) -> tuple[WithdrawnField, ...]:
    """The parts named in either trace, each once, in `WITHDRAWN_FIELDS` order."""

    parts = {*earlier, *later}
    return tuple(part for part in WITHDRAWN_FIELDS if part in parts)


def _draft_content_updates(current: Draft, change: DraftChange) -> dict[str, object]:
    """What the change says about the text and where it goes, each value cleaned."""

    updates: dict[str, object] = {}
    if not isinstance(change.body, UnsetType):
        if len(change.body) > MAX_BODY_CHARS:
            raise ValidationError(f"body must be at most {MAX_BODY_CHARS} characters")
        check_body(change.body)
        updates["body"] = change.body
    if not isinstance(change.destination_label, UnsetType):
        updates["destination_label"] = clean_label(change.destination_label)
    updates.update(_destination_updates(current, change))
    return updates


def _destination_updates(current: Draft, change: DraftChange) -> dict[str, object]:
    """The service, account, recipients, subject and reply target after `change`.

    All of them belong to one service: naming another (or none) clears what the old one had, unless
    the same change names it anew, so a reply never keeps the recipients of a service it left.
    """

    provider = current.provider if isinstance(change.provider, UnsetType) else change.provider
    if provider is SourceKind.MANUAL:
        raise ValidationError("a reply goes through a service; manual is not one")
    updates: dict[str, object] = {}
    if provider is not current.provider:
        updates = {
            "provider": provider,
            "account_label": None,
            "recipients": (),
            "subject": None,
            "reply_target": None,
        }
    if not isinstance(change.account_label, UnsetType):
        updates["account_label"] = clean_account_label(change.account_label)
    if not isinstance(change.recipients, UnsetType):
        updates["recipients"] = clean_recipients(change.recipients)
    if not isinstance(change.subject, UnsetType):
        updates["subject"] = clean_subject(change.subject)
    if not isinstance(change.reply_target, UnsetType):
        updates["reply_target"] = change.reply_target
    if provider is None and any(value for name, value in updates.items() if name != "provider"):
        raise ValidationError("name the service the reply goes through")
    if provider not in SUBJECT_SERVICES and updates.get("subject"):
        raise ValidationError("only an e-mail has a subject")
    return updates
