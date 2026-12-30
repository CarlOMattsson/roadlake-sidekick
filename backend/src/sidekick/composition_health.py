"""Wiring of the health use cases (ADR-018): the storages, the guard file and the services."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Protocol

from sqlalchemy.orm import Session, sessionmaker

from sidekick.checkins.persistence.store import SqlCheckinStore
from sidekick.health.application.checkins import CheckinService
from sidekick.health.application.consents import ConsentService
from sidekick.health.application.data import HealthData
from sidekick.health.application.guard import GuardService
from sidekick.health.application.restore import HealthRestore
from sidekick.health.application.retention import HealthRetention
from sidekick.health.application.summaries import SummaryService
from sidekick.health.infrastructure.guard_file import FileGuard
from sidekick.health.persistence.store import SqlSummaryStore
from sidekick.shared.config import Settings
from sidekick.shared.observability import TelemetryPort, log_failure
from sidekick.shared.types import Clock, SystemClock

_LOGGER = logging.getLogger("sidekick.health")


class HasHealth(Protocol):
    @property
    def health(self) -> HealthServices: ...


@dataclass(frozen=True, slots=True)
class HealthServices:
    guard: GuardService
    consents: ConsentService
    summaries: SummaryService
    checkins: CheckinService
    retention: HealthRetention
    restore: HealthRestore


def check_health_guard(container: HasHealth) -> None:
    """Compare the database with the guard file before the first answer.

    A failure is logged by class and never stops the server: every health operation runs the
    same comparison first, so nothing is served without it.
    """

    try:
        container.health.guard.reconcile()
    except Exception as error:  # startup must not depend on it; each operation repeats it
        log_failure(_LOGGER, "sidekick_health_guard_check_failed", error)  # class name only


def create_health(
    factory: sessionmaker[Session],
    settings: Settings,
    telemetry: TelemetryPort | None = None,
    clock: Clock | None = None,
) -> HealthServices:
    clock = clock or SystemClock()
    store = SqlSummaryStore(factory, telemetry)
    checkins = SqlCheckinStore(factory, telemetry)
    data = HealthData((store, checkins))
    files = FileGuard(settings.state_directory.absolute())
    guard = GuardService(
        store,
        data,
        files,
        clock,
        enabled=settings.health_enabled,
        neutral=settings.neutral_copy,
    )
    return HealthServices(
        guard=guard,
        consents=ConsentService(store, data, guard, clock, settings.owner_zone),
        summaries=SummaryService(
            store,
            data,
            guard,
            clock,
            settings.owner_zone,
            claude_may_read=settings.health_mcp_measured,
        ),
        checkins=CheckinService(checkins, store, data, guard, clock, settings.owner_zone),
        retention=HealthRetention(store, data, clock, settings.owner_zone),
        restore=HealthRestore(store, data, guard, files, clock, settings.owner_zone),
    )
