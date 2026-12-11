"""What a restore does with repetition: it refuses cards that name the wrong source and answers
that replace another card's, writes a replaced answer before the one that replaces it, and can check
that every card's schedule is what folding its answers gives.

A card must name exactly the source its kind says, and a changed answer one answer of its own card
that no other replaces: the same rules the tables hold, so the refusal comes with the plan and not
from the middle of the write. The refusal names the row position, never content.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from uuid import UUID

from sidekick.owner_export.catalogue import ExportRefused
from sidekick.review.domain.cards import CardSource, FoldReport
from sidekick.review.domain.scheduling import ReviewConfig
from sidekick.review.persistence import ReviewStore
from sidekick.shared.types import TxSession


def _names_its_source(row: Mapping[str, Any]) -> bool:
    contact, fact = row.get("contact_id"), row.get("library_fact_id")
    kind = row.get("source_kind")
    if kind == CardSource.CONTACT_FACE.value:
        return contact is not None and fact is None
    if kind == CardSource.LIBRARY_FACT.value:
        return fact is not None and contact is None
    return False


def require_consistent_cards(cards: list[Mapping[str, Any]]) -> None:
    """Refuse a card whose kind and source key disagree."""

    for position, row in enumerate(cards):
        if not _names_its_source(row):
            raise ExportRefused(
                f"export has a card that names the wrong source: review_cards[{position}]"
            )


def in_writing_order(log: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The answers with each replaced one before the one that replaces it, as the table needs them.
    One that is replaced twice, or is part of a ring, is not among them all."""

    ids = {row["id"] for row in log}
    later = {row["supersedes"]: row for row in log if row.get("supersedes") is not None}
    ordered: list[dict[str, Any]] = []
    for row in log:
        link = None if row.get("supersedes") in ids else row
        while link is not None:
            ordered.append(link)
            link = later.get(link["id"])
    return ordered


def require_consistent_answers(log: list[dict[str, Any]]) -> None:
    """Refuse an answer that replaces one of another card, and answers of which one is replaced
    twice or replaces itself. One that replaces an answer outside the export blocks the plan as an
    unresolved reference."""

    cards = {row["id"]: row["card_id"] for row in log}
    for position, row in enumerate(log):
        if cards.get(row.get("supersedes"), row["card_id"]) != row["card_id"]:
            raise ExportRefused(
                f"export has an answer that replaces another card's: review_log[{position}]"
            )
    if len(in_writing_order(log)) != len(log):
        raise ExportRefused("export has an answer that is replaced twice or by itself: review_log")


def refold_report(session: TxSession, owner_id: UUID) -> FoldReport:
    """Fold every restored card's answers again, under the owner's own settings, and count the
    cards whose stored schedule differs. Writes nothing."""

    settings = ReviewStore.get_settings(session, owner_id)
    config = ReviewConfig() if settings is None else settings.config
    return ReviewStore.verify_cards(session, owner_id, config)
