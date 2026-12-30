"""What the health services ask of the storage of one group of categories.

Measured days are stored by `sidekick.health`, check-ins by `sidekick.checkins`. Both delete,
count and age out the same way, so withdrawal, restore and retention treat them alike.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from sidekick.health.domain.categories import Category
from sidekick.shared.types import TxSession


@dataclass(frozen=True, slots=True)
class Stored:
    """How much of one category is stored for an owner."""

    category: Category
    rows: int
    newest_day: date


class CategoryData(Protocol):
    """The rows of the categories in `categories`, deleted for real: no trash, no tombstone."""

    @property
    def categories(self) -> tuple[Category, ...]: ...

    def delete_category(self, session: TxSession, owner_id: UUID, category: Category) -> None: ...

    def delete_day(self, session: TxSession, owner_id: UUID, category: Category, day: date) -> bool:
        """Delete one day; True when something was there."""
        ...

    def delete_stored_before(
        self,
        session: TxSession,
        owner_id: UUID,
        category: Category,
        day: date | None,
        cut_off: datetime,
    ) -> int:
        """Delete the rows stored at or before `cut_off`, of one day or of every day."""
        ...

    def stored(self, session: TxSession, owner_id: UUID) -> list[Stored]: ...

    def owners(self, session: TxSession) -> set[UUID]:
        """The owners that have any row."""
        ...

    def prune(self, session: TxSession, last_expired: date) -> int:
        """Delete every owner's rows of `last_expired` and earlier."""
        ...
