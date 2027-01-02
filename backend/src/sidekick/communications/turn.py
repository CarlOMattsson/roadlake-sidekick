"""Whose move a matter is: one rule for the queue, the inline card and Start (ADR-015).

It is derived at each read from the matter, its open draft as it reads now, the replies that have
left or may still have, and what was last noted of the matter: whom it was given to and when it was
put off. None of it is stored, so a corrected outcome corrects the turn, and a lapsed approval or a
follow-up day changes it without a write.

Pure values and functions: nothing here knows storage or a clock.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta, tzinfo
from enum import StrEnum
from typing import Final
from uuid import UUID

from sidekick.communications.delivery import DraftView, Outcome
from sidekick.communications.domain import (
    Attention,
    DraftState,
    Item,
    ItemState,
    Responsibility,
    effective_state,
)


class TurnSide(StrEnum):
    ME = "me"
    THEM = "them"


class TurnNote(StrEnum):
    """What is noted of a matter, with its time, for the turn to be derived from."""

    GIVEN_ME = "given_me"
    """The owner set the responsibility to anything but `other`."""
    ASSISTANT_GIVEN_ME = "given_me_by_assistant"
    """The assistant did, or opened a resolved matter."""
    GIVEN_THEM = "given_them"
    """The responsibility became `other`."""
    DEFERRED = "deferred"
    """Someone chose to take the matter up later."""


# A comment, not a docstring, keeps the tool schema short. The order is the precedence of the
# reasons: the first that applies holds.
class TurnReason(StrEnum):
    DELIVERY_FAILED = "delivery_failed"
    DELIVERY_UNKNOWN = "delivery_unknown"
    APPROVAL_LAPSED = "approval_lapsed"
    APPROVAL_WITHDRAWN = "approval_withdrawn"
    APPROVED_NOT_SENT = "approved_not_sent"
    """The approval holds and no attempt was taken: the owner has to ask for the send."""
    FOLLOW_UP_OVERDUE = "follow_up_overdue"
    DRAFT_TO_REVIEW = "draft_to_review"
    DRAFT_AT_SERVICE = "draft_at_service"
    REPLY_SENT = "reply_sent"
    SET = "set"
    """Nothing else applies: the responsibility that was set."""


_RANK: Final = {
    TurnReason.DELIVERY_FAILED: 0,
    TurnReason.DELIVERY_UNKNOWN: 1,
    TurnReason.APPROVAL_LAPSED: 2,
    TurnReason.APPROVAL_WITHDRAWN: 2,
    TurnReason.APPROVED_NOT_SENT: 3,
    TurnReason.FOLLOW_UP_OVERDUE: 4,
    TurnReason.DRAFT_TO_REVIEW: 5,
    TurnReason.DRAFT_AT_SERVICE: 6,
}
_REST_RANK: Final = 7
# After every real day and moment.
_NO_DAY: Final = date.max.toordinal() + 1
_NO_MOMENT: Final = 2**62
_EPOCH: Final = datetime(1970, 1, 1, tzinfo=UTC)


@dataclass(frozen=True, slots=True)
class TurnFacts:
    """What the turn needs of a matter's history: times only."""

    sent_at: datetime | None = None
    """When the last reply that was reported or verified sent left."""
    reported_at: datetime | None = None
    """When the last reply was reported or verified sent."""
    sent_from: datetime | None = None
    """The earliest it can have left: when its attempt was taken, or when it was saved at its
    service for the owner to send there."""
    attempted_from: datetime | None = None
    """The same of the last attempt that has not failed, so that a report may still say sent."""
    given_me_at: datetime | None = None
    """When the owner gave the matter back."""
    assistant_given_me_at: datetime | None = None
    """The same of the assistant."""
    discarded_unknown_at: datetime | None = None
    """When an attempt at a reply that is now discarded was left with an unknown outcome."""
    given_them_at: datetime | None = None
    deferred_at: datetime | None = None


NO_FACTS: Final = TurnFacts()


@dataclass(frozen=True, slots=True)
class Turn:
    side: TurnSide
    reason: TurnReason
    state: ItemState
    """The state the matter reads as: a deferred one is open when its day has come, and when a
    delivery failed or became unknown after it was put off."""
    follow_up_due: bool = False
    waiting_since: datetime | None = None
    """With `them` only, when it is known."""
    returns_on: date | None = None
    """The follow-up day, while it is still to come."""


def turn_of(
    item: Item,
    draft: DraftView | None,
    facts: TurnFacts,
    *,
    now: datetime,
    zone: tzinfo,
) -> Turn:
    """The turn of a matter with its open draft, if any, as of `now` for an owner in `zone`."""

    state = effective_state(item, now)
    if state is ItemState.DEFERRED and _failed_since_put_off(item, draft, facts):
        state = ItemState.OPEN
    today = now.astimezone(zone).date()
    due = _follow_up_due(item, facts, today, zone)
    # Discarding the draft says nothing about whether the reply went.
    if facts.discarded_unknown_at is not None:
        reason: TurnReason | None = TurnReason.DELIVERY_UNKNOWN
    else:
        reason = _draft_before_follow_up(draft)
    if reason is None and due:
        reason = TurnReason.FOLLOW_UP_OVERDUE
    if reason is None and draft is not None:
        if draft.state is DraftState.READY_FOR_REVIEW:
            reason = TurnReason.DRAFT_TO_REVIEW
        elif draft.state is DraftState.PROVIDER_DRAFT:
            reason = TurnReason.DRAFT_AT_SERVICE
    side, since = TurnSide.ME, None
    if reason is None:
        reason = TurnReason.SET
        if sent_stands(facts):
            side, reason, since = TurnSide.THEM, TurnReason.REPLY_SENT, facts.sent_at
        elif item.responsibility is Responsibility.OTHER:
            side, since = TurnSide.THEM, facts.given_them_at
    day = item.follow_up_on
    ahead = day if day is not None and day > today else None
    return Turn(side, reason, state, due, since, ahead)


def _unresolved(draft: DraftView) -> Outcome | None:
    """`failed` or `unknown` when that is what became of the last attempt at this reply, also
    after the owner has opened the draft again."""

    if draft.latest is None or draft.latest.outcome not in {Outcome.FAILED, Outcome.UNKNOWN}:
        return None
    return draft.latest.outcome


def _failed_since_put_off(item: Item, draft: DraftView | None, facts: TurnFacts) -> bool:
    """Whether the news of a failed or unknown delivery is later than the choice to take the
    matter up later. A choice made before it was noted is as old as the matter's last change."""

    news = [facts.discarded_unknown_at]
    if draft is not None and draft.latest is not None and _unresolved(draft) is not None:
        news.append(draft.latest.outcome_at)
    since = facts.deferred_at or item.updated_at
    return any(at is not None and at > since for at in news)


def _draft_before_follow_up(draft: DraftView | None) -> TurnReason | None:
    """What about the open draft outranks everything else about the matter: a delivery or an
    approval that did not hold, and an approved reply that has not been asked for."""

    if draft is None:
        return None
    unresolved = _unresolved(draft)
    # Nothing can be sent while an outcome is unknown, whatever was done to the draft since.
    if draft.state is DraftState.DELIVERY_UNKNOWN or unresolved is Outcome.UNKNOWN:
        return TurnReason.DELIVERY_UNKNOWN
    if draft.state is DraftState.FAILED:
        return TurnReason.DELIVERY_FAILED
    if draft.approval_lapsed_at is not None:
        return TurnReason.APPROVAL_LAPSED
    # An attempt under way has moved the draft out of `approved`.
    if draft.state is DraftState.APPROVED:
        return TurnReason.APPROVED_NOT_SENT
    # An approval that is stored and does not hold, though its time has not run out, was taken
    # away by a change to what it covers, as is one that an edit removed.
    removed = draft.draft.state is DraftState.APPROVED or draft.draft.approval_withdrawn_at
    if removed and draft.state in {DraftState.EDITING, DraftState.READY_FOR_REVIEW}:
        return TurnReason.APPROVAL_WITHDRAWN
    # A failed attempt on a draft opened again: a newer approval, above, says more than it does.
    return TurnReason.DELIVERY_FAILED if unresolved is Outcome.FAILED else None


def sent_stands(facts: TurnFacts) -> bool:
    """Whether a reply was sent and the matter was not given back since. The owner's word counts
    from when the reply can have left: a report that comes later does not undo it. The
    assistant's counts from the report, since it also says whose the matter is while the reply
    is being written and sent."""

    if facts.sent_at is None:
        return False
    if facts.given_me_at is not None and facts.given_me_at > (facts.sent_from or facts.sent_at):
        return False
    said = facts.assistant_given_me_at
    return said is None or said <= (facts.reported_at or facts.sent_at)


def _follow_up_due(item: Item, facts: TurnFacts, today: date, zone: tzinfo) -> bool:
    """A follow-up day that has come and that no later reply has answered: a reply sent on that
    day or after it was the follow-up."""

    day = item.follow_up_on
    if day is None or day > today:
        return False
    if not sent_stands(facts) or facts.sent_at is None:
        return True
    return day > facts.sent_at.astimezone(zone).date()


def needs_nothing(item: Item, turn: Turn) -> bool:
    """A matter for information only with nothing about it that asks for a move: it is in
    neither count."""

    return item.attention is Attention.FYI and turn.reason in {
        TurnReason.SET,
        TurnReason.REPLY_SENT,
    }


QueueKey = tuple[int, int, int, int, int, UUID]


def queue_key(item: Item, turn: Turn) -> QueueKey:
    """The queue's order, ascending: the owner's move first (by reason, an overdue follow-up by its
    day), then the others', then for information, then deferred. What only waits on the owner or
    on others comes by the nearest follow-up day to come, none last; of the others' without one,
    the longest wait first. The newest change first between equals."""

    rank = day = since = 0
    returns = _NO_DAY if turn.returns_on is None else turn.returns_on.toordinal()
    if turn.state is ItemState.DEFERRED:
        group = 3
    elif needs_nothing(item, turn):
        group = 2
    elif turn.side is TurnSide.THEM:
        group = 1
        day = returns
        if turn.returns_on is None:
            since = _NO_MOMENT if turn.waiting_since is None else _micros(turn.waiting_since)
    else:
        group = 0
        rank = _RANK.get(turn.reason, _REST_RANK)
        if turn.reason is TurnReason.FOLLOW_UP_OVERDUE and item.follow_up_on is not None:
            day = item.follow_up_on.toordinal()
        elif turn.reason is TurnReason.SET:
            day = returns
    return (group, rank, day, since, -_micros(item.changed_at), item.id)


def _micros(moment: datetime) -> int:
    return (moment - _EPOCH) // timedelta(microseconds=1)


__all__ = [
    "NO_FACTS",
    "QueueKey",
    "Turn",
    "TurnFacts",
    "TurnNote",
    "TurnReason",
    "TurnSide",
    "needs_nothing",
    "queue_key",
    "sent_stands",
    "turn_of",
]
