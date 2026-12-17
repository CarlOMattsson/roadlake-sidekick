"""What the owner says about their reading of a source, and what they want to read next.

The three states are the owner's own bookkeeping, so they may move in either direction. That a
source is memorised is not a state: it is computed from the answers to its cards
(`sidekick.review.domain.memory_state`), and nothing can set it.
"""

from dataclasses import dataclass, replace
from datetime import datetime
from enum import StrEnum

from sidekick.library.domain.errors import LibraryRefusedError


class ReadingState(StrEnum):
    ADDED = "added"
    SKIMMED = "skimmed"
    READ = "read"


@dataclass(frozen=True, slots=True)
class Reading:
    """The state with its times, and the "read next" marker (set while `read_next_at` is)."""

    state: ReadingState = ReadingState.ADDED
    skimmed_at: datetime | None = None
    read_at: datetime | None = None
    read_next_at: datetime | None = None

    def __post_init__(self) -> None:
        consistent = {
            ReadingState.ADDED: self.skimmed_at is None and self.read_at is None,
            ReadingState.SKIMMED: self.skimmed_at is not None and self.read_at is None,
            ReadingState.READ: self.read_at is not None,
        }
        if not consistent[self.state]:
            raise LibraryRefusedError("reading_times_inconsistent")

    @property
    def read_next(self) -> bool:
        return self.read_next_at is not None


def with_state(reading: Reading, state: ReadingState, now: datetime) -> Reading:
    """`reading` moved to `state`.

    Each time is set when its state is reached and kept while it holds. A step back clears the
    times of the states that no longer hold. A source that was read is no longer next.
    """

    if state is reading.state:
        return reading
    if state is ReadingState.ADDED:
        return replace(reading, state=state, skimmed_at=None, read_at=None)
    if state is ReadingState.SKIMMED:
        return replace(reading, state=state, skimmed_at=reading.skimmed_at or now, read_at=None)
    return replace(reading, state=state, read_at=now, read_next_at=None)


def with_read_next(reading: Reading, read_next: bool, now: datetime) -> Reading:
    """`reading` marked as next, or not. Marking it again keeps its place in the queue."""

    if read_next is reading.read_next:
        return reading
    return replace(reading, read_next_at=now if read_next else None)


@dataclass(frozen=True, slots=True)
class ReadingTimes:
    """The times a source had before a change (its skim, its place in read next): the undo of it.

    Only a time that existed can be handed back. A time that did not exist is restored by the state
    change itself (a step back to unread clears them), so there is no null to send.
    """

    skimmed_at: datetime | None = None
    read_next_at: datetime | None = None

    @property
    def empty(self) -> bool:
        return self.skimmed_at is None and self.read_next_at is None


def with_restored_times(reading: Reading, restored: ReadingTimes, now: datetime) -> Reading:
    """`reading` with the earlier times given back, so an undo leaves the source exactly as it was.

    Apply it after `with_state` and `with_read_next`: a state or a place that the undo does not
    reach is refused rather than invented. A time in the future is refused, so an undo cannot claim
    something that has not happened; a skim after the read of the same source is refused as well.
    """

    if restored.empty:
        return reading
    for value in (restored.skimmed_at, restored.read_next_at):
        if value is not None and value > now:
            raise LibraryRefusedError("restored_time_in_future")
    if restored.read_next_at is not None and not reading.read_next:
        raise LibraryRefusedError("restored_time_without_state")
    changed = replace(
        reading,
        skimmed_at=restored.skimmed_at or reading.skimmed_at,
        read_next_at=restored.read_next_at or reading.read_next_at,
    )
    if changed.skimmed_at and changed.read_at and changed.skimmed_at > changed.read_at:
        raise LibraryRefusedError("restored_time_out_of_order")
    return changed
