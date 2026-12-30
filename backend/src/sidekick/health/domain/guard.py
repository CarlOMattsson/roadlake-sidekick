"""The deletion record and the guard file's content (ADR-018, section 6). No file or database here.

An entry says that something was deleted: whose, which purpose, optionally which day, and when.
It holds no value. Entries are numbered by one sequence per instance. A row of an older copy is
dropped when it was stored at or before an entry's cut-off for its category (and day).
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from typing import Any, Final, Protocol, cast
from uuid import UUID

from sidekick.health.domain.categories import Purpose
from sidekick.shared.errors.core import SidekickError

ENTRY_RETENTION: Final = timedelta(days=366)
"""After this an entry is moot: retention has removed whatever it named."""
_FORMAT: Final = "sidekick.health-guard"


@dataclass(frozen=True, slots=True)
class Deletion:
    sequence: int
    owner_id: UUID
    purpose: Purpose
    day: date | None
    cut_off: datetime
    withdrawn: bool
    """True when the consent ended with it, so a restored consent from before is dropped too."""

    @property
    def meaning(self) -> tuple[UUID, Purpose, date | None, datetime]:
        """What was deleted, whatever number it was recorded under."""

        return (self.owner_id, self.purpose, self.day, self.cut_off)

    def covers(self, day: date, stored_at: datetime) -> bool:
        """Whether a row of this purpose stored then, for that day, was deleted."""

        return (self.day is None or self.day == day) and stored_at <= self.cut_off


@dataclass(frozen=True, slots=True)
class GuardState:
    instance_id: UUID
    sequence: int
    deletions: tuple[Deletion, ...] = ()
    paused: tuple[tuple[UUID, Purpose], ...] = ()
    """The consents that are paused as of `sequence`."""


class GuardFileError(SidekickError):
    """The guard file cannot be read or written. The message holds no content of it."""


class GuardFiles(Protocol):
    """The guard file in the state directory, outside the database."""

    def read(self) -> GuardState | None:
        """The state on disk; None when there is no file. `GuardFileError` when it is damaged."""
        ...

    def merge(self, state: GuardState, now: datetime) -> None:
        """Write `state`, keeping every entry of the same instance that is already on disk."""
        ...

    def usable(self) -> bool:
        """Whether this process can read and write the guard directory."""
        ...

    def set_aside(self) -> None:
        """Rename a file that belongs to another instance, or is damaged, out of the way."""
        ...


def kept(deletions: Iterable[Deletion], now: datetime) -> tuple[Deletion, ...]:
    """Each deletion once, in the order of its number, without those that no row is left for."""

    by_meaning = {(item.meaning, item.withdrawn): item for item in deletions}
    return tuple(
        item
        for item in sorted(by_meaning.values(), key=lambda item: item.sequence)
        if item.cut_off > now - ENTRY_RETENTION
    )


def combined(on_disk: GuardState | None, state: GuardState, now: datetime) -> GuardState:
    """`state` with the entries of the same instance on disk; the sequence never goes down, and
    the pauses are those of the higher one."""

    if on_disk is None or on_disk.instance_id != state.instance_id:
        return replace(state, deletions=kept(state.deletions, now))
    return GuardState(
        state.instance_id,
        max(on_disk.sequence, state.sequence),
        kept((*on_disk.deletions, *state.deletions), now),
        on_disk.paused if on_disk.sequence > state.sequence else state.paused,
    )


def gathered(state: GuardState, others: Iterable[GuardState | None], now: datetime) -> GuardState:
    """`state` with every deletion the others know, whichever instance recorded it: a copy beside
    the backups never loses an entry."""

    deletions = list(state.deletions)
    for other in others:
        if other is None:
            continue
        if other.instance_id == state.instance_id:
            state = combined(other, state, now)
        deletions.extend(other.deletions)
    return replace(state, deletions=kept(deletions, now))


def encode(state: GuardState) -> bytes:
    document = {
        "format": _FORMAT,
        "instance_id": str(state.instance_id),
        "sequence": state.sequence,
        "deletions": [
            {
                "sequence": item.sequence,
                "owner_id": str(item.owner_id),
                "purpose": item.purpose.value,
                "day": None if item.day is None else item.day.isoformat(),
                "cut_off": item.cut_off.isoformat(),
                "withdrawn": item.withdrawn,
            }
            for item in state.deletions
        ],
        "paused": [[str(owner_id), purpose.value] for owner_id, purpose in state.paused],
    }
    return json.dumps(document, sort_keys=True, separators=(",", ":")).encode()


def _decode_deletion(raw: dict[str, Any]) -> Deletion:
    day = raw["day"]
    return Deletion(
        sequence=int(raw["sequence"]),
        owner_id=UUID(raw["owner_id"]),
        purpose=Purpose(raw["purpose"]),
        day=None if day is None else date.fromisoformat(day),
        cut_off=datetime.fromisoformat(raw["cut_off"]),
        withdrawn=bool(raw["withdrawn"]),
    )


def decode(data: bytes) -> GuardState:
    try:
        document = cast("dict[str, Any]", json.loads(data))
        if document["format"] != _FORMAT:
            raise GuardFileError("not a health guard file")
        return GuardState(
            UUID(document["instance_id"]),
            int(document["sequence"]),
            tuple(_decode_deletion(item) for item in document["deletions"]),
            tuple((UUID(owner), Purpose(purpose)) for owner, purpose in document.get("paused", [])),
        )
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise GuardFileError("damaged health guard file") from error
