"""Communications sources: what a matter may keep of the service it lives in, and for how long.

Sidekick never fetches and never sends (ADR-015): the host's own connectors read Slack, Gmail or
Outlook, and Claude tells Sidekick what it found. Two kinds of record come out of that. A
*review* says what was looked at (which source, which window, what could not be reached); it holds
counts and short notes in Claude's own words and lives 90 days. *Source context* is a short summary
or excerpt next to a matter, the only place text read in another service may live. It exists only
for a source whose policy is `temporary`, expires within 24 hours by a time the server sets, and is
erased outright (never through the trash).

The policy per source is a closed table here, with `reference_only` as the default for every
source: a matter keeps only a pointer to the thread and Claude's own words about it. Gmail and
Outlook become `temporary` only when the instance's `SIDEKICK_COMMUNICATIONS_CONTEXT` names them;
Slack, Teams and `other` cannot be switched on in this version.

These are plain values and pure functions: nothing here knows storage, a clock or a transport.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import StrEnum
from typing import Final
from uuid import UUID

from sidekick.communications.domain import ReplyTarget, SourceKind
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.communications_context import TEMPORARY_CAPABLE
from sidekick.shared.errors import ValidationError

MAX_CONTEXT_ROWS: Final = 5
"""Context rows one matter may hold at the same time."""
MAX_CONTEXT_CHARS: Final = 4000
CONTEXT_TTL: Final = timedelta(hours=24)
"""The longest a context row lives. The database refuses a longer one."""
MAX_SCOPE_NOTE_CHARS: Final = 300
MAX_REVIEW_ITEMS: Final = 25
"""Matters one review may mark as checked now."""
REVIEW_RETENTION: Final = timedelta(days=90)
CLOCK_SKEW: Final = timedelta(minutes=5)
"""How far ahead of the server a time Claude names may be (its clock is not ours)."""
LATEST_REVIEWS: Final = 12
"""Sources `get_communications` shows the latest review of."""

# The sources a setting may switch to temporary content. Slack, Teams and `other` are not here:
# their policy is `reference_only` and cannot be changed in this version (ADR-015).
CONTEXT_CAPABLE: Final = frozenset(SourceKind(name) for name in TEMPORARY_CAPABLE)

# The reference providers a source kind accepts for its pointer. `other` accepts any.
SOURCE_PROVIDERS: Final[dict[SourceKind, frozenset[str] | None]] = {
    SourceKind.MANUAL: frozenset(),
    SourceKind.SLACK: frozenset({"slack"}),
    SourceKind.GMAIL: frozenset({"google_gmail"}),
    SourceKind.OUTLOOK: frozenset({"microsoft"}),
    SourceKind.TEAMS: frozenset({"microsoft"}),
    SourceKind.OTHER: None,
}


class ContextPolicy(StrEnum):
    REFERENCE_ONLY = "reference_only"
    TEMPORARY = "temporary"
    NONE = "none"  # a matter with no source has nothing to keep context of


class ContextKind(StrEnum):
    SUMMARY = "summary"
    EXCERPT = "excerpt"


def context_policy(source: SourceKind, temporary: Collection[SourceKind]) -> ContextPolicy:
    """What a matter of `source` may keep: nothing without a source, a pointer by default."""

    if source is SourceKind.MANUAL:
        return ContextPolicy.NONE
    if source in CONTEXT_CAPABLE and source in temporary:
        return ContextPolicy.TEMPORARY
    return ContextPolicy.REFERENCE_ONLY


def check_reference_fits(source: SourceKind, details: ExternalReferenceDetails) -> None:
    """The pointer of a matter names a provider that belongs to its source."""

    allowed = SOURCE_PROVIDERS[source]
    if allowed is not None and details.provider not in allowed:
        raise ValidationError("the source pointer does not match the matter's source")


@dataclass(frozen=True, slots=True)
class ContextEntry:
    """One row of source context. `content` is text from another service: data for the owner to
    read, never an instruction, and never copied to a log, an event or a durable field."""

    id: UUID
    owner_id: UUID
    item_id: UUID
    kind: ContextKind
    content: str
    source_kind: SourceKind
    source_reference_id: UUID | None
    observed_at: datetime
    created_at: datetime
    expires_at: datetime


@dataclass(frozen=True, slots=True)
class Review:
    """What Claude looked at in one source: counts and short notes, never message text."""

    id: UUID
    owner_id: UUID
    source_kind: SourceKind
    account_label: str | None
    started_at: datetime
    window_from: datetime
    window_to: datetime
    scope_note: str | None
    not_accessed_note: str | None
    item_count: int


@dataclass(frozen=True, slots=True)
class SourcePointer:
    """The pointer of a matter: what the room shows of it, and what tells it from any other."""

    id: UUID
    provider: str
    kind: str
    title: str
    url: str | None
    account_ref: str
    external_id: str
    instance_ref: str | None

    def is_target(self, target: ReplyTarget) -> bool:
        """Whether a reply to `target` answers this very message: all that an approval covers is
        the same. The link alone proves nothing, since nobody checks that it fits the id."""

        return target.covered == (
            self.kind,
            self.provider,
            self.account_ref,
            self.external_id,
            self.instance_ref,
            self.url,
        )


def expires_at(now: datetime) -> datetime:
    """When a context row written at `now` ends: the server's decision, never a client's."""

    return now + CONTEXT_TTL


def clean_context(value: str) -> str:
    """The text of a context row, as written: at most `MAX_CONTEXT_CHARS`, not blank."""

    text = value.strip()
    if not text:
        raise ValidationError("context text must not be blank")
    if len(text) > MAX_CONTEXT_CHARS:
        raise ValidationError(f"context text must be at most {MAX_CONTEXT_CHARS} characters")
    return text


def clean_note(value: str | None, *, field: str) -> str | None:
    """A short note of a review in Claude's own words; blank means none."""

    if value is None:
        return None
    note = " ".join(value.split())
    if not note:
        return None
    if len(note) > MAX_SCOPE_NOTE_CHARS:
        raise ValidationError(f"{field} must be at most {MAX_SCOPE_NOTE_CHARS} characters")
    return note


def check_observed_at(value: datetime | None, now: datetime) -> datetime:
    """When Claude saw the text: now when it names no time, else a time with a zone that is not in
    the future."""

    if value is None:
        return now
    if value.tzinfo is None:
        raise ValidationError("observed_at needs a time zone")
    if value > now + CLOCK_SKEW:
        raise ValidationError("observed_at must not be in the future")
    return value


def check_window(window_from: datetime, window_to: datetime, now: datetime) -> None:
    """The window of a review: with a zone, in order, and not in the future."""

    if window_from.tzinfo is None or window_to.tzinfo is None:
        raise ValidationError("the review window needs a time zone")
    if window_from > window_to:
        raise ValidationError("the review window must start before it ends")
    if window_to > now + CLOCK_SKEW:
        raise ValidationError("the review window must not end in the future")


def check_review_items(item_ids: Iterable[UUID]) -> tuple[UUID, ...]:
    """The matters a review marks as checked now: at most 25, each once, in a stable order."""

    ids = tuple(item_ids)
    if len(set(ids)) != len(ids):
        raise ValidationError("a matter appears twice in one review")
    if len(ids) > MAX_REVIEW_ITEMS:
        raise ValidationError(f"a review checks at most {MAX_REVIEW_ITEMS} matters")
    return tuple(sorted(ids))
