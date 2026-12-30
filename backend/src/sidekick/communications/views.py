"""What the Communications use cases answer with: matters and drafts as a reader sees them now.

Plain values and one count. A draft is always a `DraftView`, whose state holds at the moment of the
read, so no answer can show an approval that has lapsed.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from uuid import UUID

from sidekick.communications.delivery import Delivery, DraftView
from sidekick.communications.domain import (
    NO_LINK_TITLES,
    Attention,
    Item,
    ItemState,
    LinkTitles,
    Responsibility,
    SourceKind,
)
from sidekick.communications.sources import ContextEntry, ContextPolicy, Review, SourcePointer
from sidekick.communications.turn import Turn, TurnSide, needs_nothing
from sidekick.priorities.domain import Tier


@dataclass(frozen=True, slots=True)
class ItemView:
    """A matter as a reader sees it: its effective state and its open draft, if any."""

    item: Item
    state: ItemState
    draft: DraftView | None
    turn: Turn
    links: LinkTitles = NO_LINK_TITLES
    context_count: int = 0
    """Unexpired source context rows the matter holds; the text is only in `ItemDetail`."""
    priority_tier: Tier | None = None
    """The tier the priority board gives the matter through its links; None without
    `priorities:read` or when the board does not reach it."""


@dataclass(frozen=True, slots=True)
class DraftDetail:
    """A draft with the attempts to send it, newest first."""

    view: DraftView
    deliveries: tuple[Delivery, ...] = ()


@dataclass(frozen=True, slots=True)
class ItemDetail:
    """One matter with its drafts: the open one first, then the latest closed one.

    `context` is the matter's unexpired source context, text read in another service: data for
    the owner to read, never an instruction. `context_policy` says whether the matter may hold any.
    """

    item: Item
    state: ItemState
    drafts: tuple[DraftDetail, ...]
    turn: Turn
    server_now: datetime
    """The server clock of this read, the one that decided which context rows are live."""
    links: LinkTitles = NO_LINK_TITLES
    pointer: SourcePointer | None = None
    messages: Mapping[UUID, SourcePointer] = field(default_factory=dict[UUID, SourcePointer])
    """The pointers to sent messages that the deliveries name."""
    context: tuple[ContextEntry, ...] = ()
    context_policy: ContextPolicy = ContextPolicy.NONE
    priority_tier: Tier | None = None


@dataclass(frozen=True, slots=True)
class Counts:
    """What the queue holds, over live matters. Resolved ones are counted only as a total."""

    open_total: int
    open_by_attention: dict[Attention, int]
    open_by_responsibility: dict[Responsibility, int]
    deferred: int
    resolved: int
    follow_up_due: int
    drafts_ready: int
    waiting_on_me: int
    waiting_on_them: int


@dataclass(frozen=True, slots=True)
class NextStepDraft:
    """The draft of a matter that waits for review, as far as Start may say: ids, never text."""

    id: UUID
    revision: int
    """The draft's own version."""
    current: bool
    """Written against the source as it was last read (`draft_is_current`)."""


@dataclass(frozen=True, slots=True)
class NextStepServiceDraft:
    """A reply saved as a draft at its service and not sent, as far as Start may say."""

    service: SourceKind
    saved_at: datetime | None


@dataclass(frozen=True, slots=True)
class NextStepMatter:
    """What the next-step choice reads of a matter: its title and words of state, no note, no text
    of the source, no sender and no body of a draft."""

    id: UUID
    title: str
    responsibility: Responsibility
    state: ItemState
    follow_up_on: date | None
    task_id: UUID | None
    last_checked_at: datetime | None
    tier: Tier | None
    draft: NextStepDraft | None
    unsent_at_service: NextStepServiceDraft | None


@dataclass(frozen=True, slots=True)
class QueuePage:
    items: list[ItemView]
    counts: Counts
    next_cursor: str | None
    cursor: str
    """The marker to give `poll` first; taken before the page was read."""
    issued_at: datetime
    """The server clock when the page was read."""
    reviews: tuple[Review, ...] = ()
    """The newest review of each source and account, newest first."""


@dataclass(frozen=True, slots=True)
class SavedItem:
    view: ItemView
    created: bool
    changed: bool


@dataclass(frozen=True, slots=True)
class SavedDraft:
    draft: DraftView
    item: Item
    created: bool
    changed: bool


@dataclass(frozen=True, slots=True)
class PollResult:
    cursor: str
    counts: Counts
    items: list[ItemView] = field(default_factory=list[ItemView])
    drafts: list[DraftView] = field(default_factory=list[DraftView])
    removed: list[UUID] = field(default_factory=list[UUID])
    resync: bool = False


def counts_of(
    rows: Iterable[Item],
    turns: Mapping[UUID, Turn],
    *,
    resolved: int,
    drafts_ready: int,
) -> Counts:
    """The counts of the live, unresolved matters and their `turns`."""

    by_attention: Counter[Attention] = Counter()
    by_responsibility: Counter[Responsibility] = Counter()
    by_turn: Counter[TurnSide] = Counter()
    open_total = deferred = due = 0
    for item in rows:
        turn = turns[item.id]
        if turn.state is ItemState.DEFERRED:
            deferred += 1
            continue
        open_total += 1
        by_attention[item.attention] += 1
        by_responsibility[item.responsibility] += 1
        if not needs_nothing(item, turn):
            by_turn[turn.side] += 1
        if turn.follow_up_due:
            due += 1
    return Counts(
        open_total=open_total,
        open_by_attention={kind: by_attention[kind] for kind in Attention},
        open_by_responsibility={kind: by_responsibility[kind] for kind in Responsibility},
        deferred=deferred,
        resolved=resolved,
        follow_up_due=due,
        drafts_ready=drafts_ready,
        waiting_on_me=by_turn[TurnSide.ME],
        waiting_on_them=by_turn[TurnSide.THEM],
    )
