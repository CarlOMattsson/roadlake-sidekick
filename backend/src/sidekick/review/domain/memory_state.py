"""Whether something is memorised, computed from the schedule of its cards and never stored.

Only the owner's own answers move a schedule, so nothing a model does can make a source memorised.
It can fall back: a card that is forgotten goes to `relearning` and takes the source with it until
the card matures again.
"""

from collections.abc import Iterable

from sidekick.review.domain.scheduling import Phase, SchedulableCard

MATURE_STABILITY_DAYS = 21.0
"""How many days a memory must be expected to last for its card to count as mature."""


def is_mature(card: SchedulableCard) -> bool:
    stability = card.state.stability
    return (
        card.state.phase is Phase.REVIEW
        and stability is not None
        and stability >= MATURE_STABILITY_DAYS
    )


def is_memorised(cards: Iterable[SchedulableCard]) -> bool:
    """True when there is at least one card in play and every card in play is mature.

    `cards` are the cards of the accepted facts of one source. A suspended or retired card is
    something the owner chose not to keep, so it neither helps nor hinders; a source with only
    such cards, or with none, is not memorised.
    """

    in_play = [card for card in cards if card.in_play]
    return bool(in_play) and all(is_mature(card) for card in in_play)
