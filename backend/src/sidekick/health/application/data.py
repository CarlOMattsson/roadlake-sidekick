"""One view over the storages that hold health rows, by category."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date, datetime
from uuid import UUID

from sidekick.health.domain.categories import Category, stored_category
from sidekick.health.domain.data import CategoryData, Stored
from sidekick.health.domain.guard import Deletion
from sidekick.shared.types import TxSession


class HealthData:
    def __init__(self, stores: Sequence[CategoryData]) -> None:
        self._stores = tuple(stores)
        self._by_category = {
            category: store for store in self._stores for category in store.categories
        }
        if set(self._by_category) != set(Category):
            raise ValueError("every health category needs a storage")

    def delete_category(self, session: TxSession, owner_id: UUID, category: Category) -> None:
        self._by_category[category].delete_category(session, owner_id, category)

    def delete_day(self, session: TxSession, owner_id: UUID, category: Category, day: date) -> bool:
        return self._by_category[category].delete_day(session, owner_id, category, day)

    def apply(
        self, session: TxSession, deletion: Deletion, owner_id: UUID, cut_off: datetime
    ) -> int:
        """Delete again what a recorded deletion deleted, from an older copy's rows."""

        category = stored_category(deletion.purpose)
        if category is None:
            return 0
        return self._by_category[category].delete_stored_before(
            session, owner_id, category, deletion.day, cut_off
        )

    def stored(self, session: TxSession, owner_id: UUID) -> list[Stored]:
        return [item for store in self._stores for item in store.stored(session, owner_id)]

    def owners(self, session: TxSession) -> set[UUID]:
        found: set[UUID] = set()
        for store in self._stores:
            found |= store.owners(session)
        return found

    def prune(self, session: TxSession, last_expired: date) -> int:
        return sum(store.prune(session, last_expired) for store in self._stores)
