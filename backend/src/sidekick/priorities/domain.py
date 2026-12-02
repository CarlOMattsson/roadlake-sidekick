"""Priorities: the rules of the owner's board of what matters most right now.

The board has three tiers (`top`, `important`, `not_now`) of at most three priorities each. A
priority is a short title, an optional note and at most one link to an area, project, process or
contact. These are plain values and pure functions: nothing here knows storage, a clock or a
transport.

The board is one aggregate with one version. A write is a short list of changes that all succeed
or none does. Rewording and reordering change a row in place. Ending a priority (removing,
moving to another tier, relinking) closes its row and, for a move or a relink, opens a new one, so
the closed rows are the history and `board_as_of` can say what a past day looked like.

The words and limits that may change later are the constants at the top.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta, tzinfo
from enum import StrEnum
from typing import Final, Literal
from uuid import UUID

from sidekick.automations.domain.text import normalise_line
from sidekick.shared.errors import NotFoundError, ValidationError
from sidekick.shared.types import UNSET, UnsetType

MAX_PER_TIER: Final = 3
"""In-force priorities one tier holds. The same number is a database rule (migration 128)."""
MAX_CHANGES_PER_CALL: Final = 3
MAX_TITLE_CHARS: Final = 80
MAX_NOTE_CHARS: Final = 280
MAX_INTERPRETATION_CHARS: Final = 120
MAX_LINKS: Final = 3
MAX_HISTORY_ROWS: Final = 20
CONTACT_ALLOWED_IN_NOT_NOW: Final = False
"""Whether a person may be linked from the `not_now` tier. Owner's question 2 in the design: no,
because a named person would stand as set aside in a block that follows many answers."""

WrittenBy = Literal["you", "claude"]
"""Who worded a priority: the owner in the app, or the assistant (Claude) through a tool."""

Ended = Literal["removed", "moved", "relinked"]


class Tier(StrEnum):
    TOP = "top"
    IMPORTANT = "important"
    NOT_NOW = "not_now"


TIER_ORDER: Final = (Tier.TOP, Tier.IMPORTANT, Tier.NOT_NOW)


def tier_sort_rank(tier: Tier | None) -> int:
    """Where a task's derived tier stands in a list: top, important, none, then not now.

    A task that belongs to nothing on the board stands between what matters and what the owner
    set aside on purpose, so `not_now` sorts after it. Used only to break ties between equal dates.
    """

    if tier is None:
        return len(TIER_ORDER) - 1
    return TIER_ORDER.index(tier) if tier is not Tier.NOT_NOW else len(TIER_ORDER)


class LinkKind(StrEnum):
    DOMAIN = "domain"
    PROJECT = "project"
    PROCESS = "process"
    CONTACT = "contact"
    TASK = "task"


LinkStatus = Literal["unverified", "verified"]


@dataclass(frozen=True, slots=True)
class LinkRef:
    """A record a priority may point to, as a change names it."""

    kind: LinkKind
    id: UUID


@dataclass(frozen=True, slots=True)
class Link:
    """A link of a priority: the record and whether the owner confirmed it."""

    kind: LinkKind
    id: UUID
    status: LinkStatus = "unverified"

    @property
    def ref(self) -> LinkRef:
        return LinkRef(self.kind, self.id)


def effective_status(link: Link, *, live: bool) -> LinkStatus:
    """The status a reader sees: a verified link whose record is trashed, archived or completed
    reads as unverified, because the owner confirmed it for a record that was alive."""

    return "verified" if link.status == "verified" and live else "unverified"


@dataclass(frozen=True, slots=True)
class Priority:
    """One period a priority was in force; the one in force has no `active_until`."""

    id: UUID
    owner_id: UUID
    tier: Tier
    position: int
    title: str
    note: str | None
    links: tuple[Link, ...]
    written_by: WrittenBy
    active_from: datetime
    interpretation: str | None = None
    active_until: datetime | None = None
    ended_reason: Ended | None = None
    succeeded_by: UUID | None = None


@dataclass(frozen=True, slots=True)
class Board:
    """The board as one aggregate: its version and the priorities in force, best first."""

    version: int
    reviewed_at: datetime | None
    active: tuple[Priority, ...]

    def tier(self, tier: Tier) -> tuple[Priority, ...]:
        return tuple(row for row in self.active if row.tier is tier)


EMPTY_VERSION: Final = 1
"""The version of an owner who has never written a board: the first write names it."""


def written_by_of(source: str | None) -> WrittenBy:
    """`you` for a change the app made as the owner's, else `claude` (also when unknown)."""

    return "you" if source == "you" else "claude"


# --- changes -----------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Add:
    tier: Tier
    title: str
    note: str | None = None
    links: tuple[LinkRef, ...] = ()
    interpretation: str | None = None
    replaces_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class Reword:
    id: UUID
    title: str | UnsetType = UNSET
    note: str | UnsetType | None = UNSET
    interpretation: str | UnsetType | None = UNSET
    """`None` clears the note or the interpretation; leaving it unset keeps it. A new title makes
    every link of the entry unverified again."""


@dataclass(frozen=True, slots=True)
class Reorder:
    id: UUID
    position: int


@dataclass(frozen=True, slots=True)
class Move:
    id: UUID
    tier: Tier
    replaces_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class Relink:
    id: UUID
    links: tuple[LinkRef, ...]
    """The links the entry has from now on (none leaves it free text). A link it already had keeps
    its status; a new one starts as the call's `link_status`."""


@dataclass(frozen=True, slots=True)
class RemoveLink:
    """One link of an entry is wrong: take it off, keep the others as they are."""

    id: UUID
    link: LinkRef


@dataclass(frozen=True, slots=True)
class VerifyLink:
    """The owner confirms one link of an entry ("yes, that is what I meant")."""

    id: UUID
    link: LinkRef


@dataclass(frozen=True, slots=True)
class Remove:
    id: UUID


@dataclass(frozen=True, slots=True)
class Confirm:
    """The owner says the board is still right. No row changes."""


Change = Add | Reword | Reorder | Move | Relink | VerifyLink | RemoveLink | Remove | Confirm
OPS: Final = (
    "add",
    "reword",
    "reorder",
    "move",
    "relink",
    "remove",
    "confirm",
    "verify_link",
    "remove_link",
)
"""The closed vocabulary of operations, in the order a replay record stores them as numbers."""


def op_of(change: Change) -> str:
    return OPS[_OP_INDEX[type(change)]]


_OP_INDEX: Final[dict[type, int]] = {
    Add: 0,
    Reword: 1,
    Reorder: 2,
    Move: 3,
    Relink: 4,
    Remove: 5,
    Confirm: 6,
    VerifyLink: 7,
    RemoveLink: 8,
}


@dataclass(frozen=True, slots=True)
class Applied:
    """What one change did: the operation, the row it concerns and, for a move or a relink, the
    new row that took over."""

    op: str
    id: UUID | None
    tier: Tier | None
    succeeded_by: UUID | None = None


@dataclass(frozen=True, slots=True)
class Outcome:
    rows: tuple[Priority, ...]
    """Every row to store: new rows, rows changed in place and rows closed by this call."""
    applied: tuple[Applied, ...]


# --- cleaning ----------------------------------------------------------------------------------


def clean_title(value: str) -> str:
    """A title is one line in the caller's own words, at most `MAX_TITLE_CHARS` long."""

    title = normalise_line(value)
    if not title:
        raise ValidationError("title must not be blank")
    if len(title) > MAX_TITLE_CHARS:
        raise ValidationError(f"title must be at most {MAX_TITLE_CHARS} characters")
    return title


def clean_note(value: str | None) -> str | None:
    """A note is one line too; blank means none."""

    if value is None:
        return None
    note = normalise_line(value)
    if not note:
        return None
    if len(note) > MAX_NOTE_CHARS:
        raise ValidationError(f"note must be at most {MAX_NOTE_CHARS} characters")
    return note


def clean_interpretation(value: str | None) -> str | None:
    """One short line of what the assistant reads the entry as; blank means none."""

    if value is None:
        return None
    line = normalise_line(value)
    if not line:
        return None
    if len(line) > MAX_INTERPRETATION_CHARS:
        raise ValidationError(
            f"interpretation must be at most {MAX_INTERPRETATION_CHARS} characters"
        )
    return line


def check_refs(refs: Sequence[LinkRef]) -> tuple[LinkRef, ...]:
    """At most `MAX_LINKS` different records."""

    if len(refs) > MAX_LINKS:
        raise ValidationError(f"a priority has at most {MAX_LINKS} links")
    if len(set(refs)) != len(refs):
        raise ValidationError("a record is linked twice")
    return tuple(refs)


def check_links_in_tier(links: Sequence[LinkRef | Link], tier: Tier) -> None:
    if (
        tier is Tier.NOT_NOW
        and not CONTACT_ALLOWED_IN_NOT_NOW
        and any(link.kind is LinkKind.CONTACT for link in links)
    ):
        raise ValidationError(
            "a contact cannot be linked from the not_now tier", reason="contact_not_in_not_now"
        )


# --- applying a call ---------------------------------------------------------------------------


def apply_changes(
    active: Sequence[Priority],
    changes: Sequence[Change],
    *,
    now: datetime,
    written_by: WrittenBy,
    new_id: Callable[[], UUID],
    owner_id: UUID,
    link_status: LinkStatus = "unverified",
) -> Outcome:
    """Apply 1 to `MAX_CHANGES_PER_CALL` changes in order to the priorities in force.

    Each change sees the result of the ones before it. A link a change creates starts as
    `link_status`: `verified` for the owner's own call, `unverified` for the assistant's. Positions
    are packed afterwards (1, 2, 3 with no gap in each tier). Any refusal raises and the caller
    stores nothing.
    """

    if not 1 <= len(changes) <= MAX_CHANGES_PER_CALL:
        raise ValidationError(f"a call makes 1 to {MAX_CHANGES_PER_CALL} changes")
    run = _Run(active, now, written_by, new_id, owner_id, link_status)
    for change in changes:
        run.apply(change)
    return run.finish()


class _Run:
    def __init__(
        self,
        active: Sequence[Priority],
        now: datetime,
        written_by: WrittenBy,
        new_id: Callable[[], UUID],
        owner_id: UUID,
        link_status: LinkStatus,
    ) -> None:
        self._link_status: LinkStatus = link_status
        self._now = now
        self._written_by: WrittenBy = written_by
        self._new_id = new_id
        self._owner_id = owner_id
        self._working: dict[UUID, Priority] = {row.id: row for row in active}
        self._touched: dict[UUID, Priority] = {}
        self._applied: list[Applied] = []

    # -- helpers --

    def _row(self, row_id: UUID) -> Priority:
        row = self._working.get(row_id)
        if row is None:
            raise NotFoundError("priority not found")
        return row

    def _tier_rows(self, tier: Tier) -> list[Priority]:
        rows = [row for row in self._working.values() if row.tier is tier]
        return sorted(rows, key=lambda row: (row.position, row.active_from))

    def _put(self, row: Priority) -> None:
        self._working[row.id] = row
        self._touched[row.id] = row

    def _end(self, row: Priority, reason: Ended, successor: UUID | None = None) -> None:
        # A row closed within the instant it opened would break the period rule; the end is
        # then one microsecond later, which is invisible and keeps `active_until > active_from`.
        closed_at = max(self._now, row.active_from + timedelta(microseconds=1))
        self._touched[row.id] = replace(
            row, active_until=closed_at, ended_reason=reason, succeeded_by=successor
        )
        del self._working[row.id]

    def _make_room(self, tier: Tier, replaces_id: UUID | None, moving: UUID | None) -> None:
        if replaces_id is not None:
            if replaces_id == moving:
                raise ValidationError("a priority cannot replace itself")
            replaced = self._row(replaces_id)
            if replaced.tier is not tier:
                raise ValidationError("replaces_id must be in the tier that needs room")
            self._end(replaced, "removed")
            self._applied.append(Applied("remove", replaced.id, replaced.tier))
        taken = [row for row in self._tier_rows(tier) if row.id != moving]
        if len(taken) >= MAX_PER_TIER:
            raise ValidationError(
                f"the {tier.value} tier already holds {MAX_PER_TIER}", reason="tier_full"
            )

    # -- the changes --

    def apply(self, change: Change) -> None:
        match change:
            case Add():
                self._add(change)
            case Reword():
                self._reword(change)
            case Reorder():
                self._reorder(change)
            case Move():
                self._move(change)
            case Relink():
                self._relink(change)
            case VerifyLink():
                self._verify(change)
            case RemoveLink():
                self._remove_link(change)
            case Remove():
                self._remove(change)
            case Confirm():
                self._applied.append(Applied("confirm", None, None))

    def _new_links(self, refs: Sequence[LinkRef], kept: Sequence[Link] = ()) -> tuple[Link, ...]:
        """The links for `refs`: a record the entry already links keeps its status, a new one
        starts as the call's `link_status`."""

        known = {link.ref: link for link in kept}
        return tuple(known.get(ref) or Link(ref.kind, ref.id, self._link_status) for ref in refs)

    def _add(self, change: Add) -> None:
        title = clean_title(change.title)
        note = clean_note(change.note)
        interpretation = clean_interpretation(change.interpretation)
        refs = check_refs(change.links)
        check_links_in_tier(refs, change.tier)
        self._make_room(change.tier, change.replaces_id, None)
        row = Priority(
            id=self._new_id(),
            owner_id=self._owner_id,
            tier=change.tier,
            position=len(self._tier_rows(change.tier)) + 1,
            title=title,
            note=note,
            links=self._new_links(refs),
            written_by=self._written_by,
            active_from=self._now,
            interpretation=interpretation,
        )
        self._put(row)
        self._applied.append(Applied("add", row.id, row.tier))

    def _reword(self, change: Reword) -> None:
        row = self._row(change.id)
        title = row.title if isinstance(change.title, UnsetType) else clean_title(change.title)
        note = row.note
        if not isinstance(change.note, UnsetType):
            note = clean_note(change.note)
        interpretation = row.interpretation
        if not isinstance(change.interpretation, UnsetType):
            interpretation = clean_interpretation(change.interpretation)
        links = row.links
        if title != row.title:
            # The owner confirmed the links for another wording: they are assumptions again.
            links = tuple(replace(link, status="unverified") for link in row.links)
        if (title, note, interpretation, links) != (
            row.title,
            row.note,
            row.interpretation,
            row.links,
        ):
            self._put(
                replace(
                    row,
                    title=title,
                    note=note,
                    interpretation=interpretation,
                    links=links,
                    written_by=self._written_by,
                )
            )
        self._applied.append(Applied("reword", row.id, row.tier))

    def _reorder(self, change: Reorder) -> None:
        row = self._row(change.id)
        if not 1 <= change.position <= MAX_PER_TIER:
            raise ValidationError(f"position must be 1 to {MAX_PER_TIER}")
        others = [other for other in self._tier_rows(row.tier) if other.id != row.id]
        others.insert(min(change.position, len(others) + 1) - 1, row)
        for position, member in enumerate(others, start=1):
            if member.position != position:
                self._put(replace(member, position=position))
        self._applied.append(Applied("reorder", row.id, row.tier))

    def _move(self, change: Move) -> None:
        row = self._row(change.id)
        if change.tier is row.tier:
            raise ValidationError("the priority is already in that tier")
        check_links_in_tier(row.links, change.tier)
        self._make_room(change.tier, change.replaces_id, row.id)
        successor = replace(
            row,
            id=self._new_id(),
            tier=change.tier,
            position=len(self._tier_rows(change.tier)) + 1,
            active_from=self._now,
        )
        self._end(row, "moved", successor.id)
        self._put(successor)
        self._applied.append(Applied("move", row.id, successor.tier, successor.id))

    def _relink(self, change: Relink) -> None:
        row = self._row(change.id)
        refs = check_refs(change.links)
        check_links_in_tier(refs, row.tier)
        links = self._new_links(refs, row.links)
        if links == row.links:
            self._applied.append(Applied("relink", row.id, row.tier))
            return
        successor = replace(row, id=self._new_id(), links=links, active_from=self._now)
        self._end(row, "relinked", successor.id)
        self._put(successor)
        self._applied.append(Applied("relink", row.id, row.tier, successor.id))

    def _remove_link(self, change: RemoveLink) -> None:
        row = self._row(change.id)
        if change.link not in {link.ref for link in row.links}:
            raise NotFoundError("priority link not found", reason="link_not_found")
        kept = tuple(link.ref for link in row.links if link.ref != change.link)
        self._relink(Relink(row.id, kept))
        self._applied[-1] = replace(self._applied[-1], op="remove_link")

    def _verify(self, change: VerifyLink) -> None:
        row = self._row(change.id)
        if change.link not in {link.ref for link in row.links}:
            raise NotFoundError("priority link not found", reason="link_not_found")
        links = tuple(
            replace(link, status="verified") if link.ref == change.link else link
            for link in row.links
        )
        if links != row.links:
            self._put(replace(row, links=links))
        self._applied.append(Applied("verify_link", row.id, row.tier))

    def _remove(self, change: Remove) -> None:
        row = self._row(change.id)
        self._end(row, "removed")
        self._applied.append(Applied("remove", row.id, row.tier))

    def finish(self) -> Outcome:
        for tier in TIER_ORDER:
            for position, row in enumerate(self._tier_rows(tier), start=1):
                if row.position != position:
                    self._put(replace(row, position=position))
        return Outcome(tuple(self._touched.values()), tuple(self._applied))


# --- reading -----------------------------------------------------------------------------------


def ordered(rows: Sequence[Priority]) -> tuple[Priority, ...]:
    """Rows best first: by tier, then position."""

    rank = {tier: index for index, tier in enumerate(TIER_ORDER)}
    return tuple(sorted(rows, key=lambda row: (rank[row.tier], row.position)))


def board_as_of(rows: Sequence[Priority], day: date, zone: tzinfo) -> tuple[Priority, ...]:
    """The priorities in force at the end of `day` in the owner's zone, best first.

    A board changed during the day shows what it said when the day ended; a priority both added
    and ended the same day does not show.
    """

    end = datetime.combine(day + timedelta(days=1), time.min, tzinfo=zone)
    return ordered(
        [
            row
            for row in rows
            if row.active_from < end and (row.active_until is None or row.active_until >= end)
        ]
    )
