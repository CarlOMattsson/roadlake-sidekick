"""Every category is kept 365 days counted from its day, then removed (ADR-018, section 3)."""

from __future__ import annotations

from datetime import date, timedelta, tzinfo

from sidekick.health.application.data import HealthData
from sidekick.health.domain.categories import RETENTION_DAYS
from sidekick.shared.types import Clock, TransactionalStore


def last_expired_day(today: date) -> date:
    """The newest day that is too old to show, keep or restore."""

    return today - timedelta(days=RETENTION_DAYS)


def first_open_day(today: date) -> date:
    """The oldest day that is still shown and accepted."""

    return last_expired_day(today) + timedelta(days=1)


def today_in(clock: Clock, zone: tzinfo) -> date:
    """The owner's calendar day."""

    return clock.now().astimezone(zone).date()


class HealthRetention:
    def __init__(
        self, store: TransactionalStore, data: HealthData, clock: Clock, zone: tzinfo
    ) -> None:
        self._store = store
        self._data = data
        self._clock = clock
        self._zone = zone

    def prune(self) -> int:
        """Delete the expired rows of every owner; returns how many went."""

        today = today_in(self._clock, self._zone)
        return self._store.transaction(
            lambda session: self._data.prune(session, last_expired_day(today))
        )
