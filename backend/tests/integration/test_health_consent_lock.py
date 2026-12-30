"""An upload and a withdrawal at the same moment have an order, on the real database (ADR-018:
HD-04)."""

from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor, TimeoutError
from datetime import UTC, datetime
from pathlib import Path
from threading import Event
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy.orm import Session, sessionmaker

from sidekick.health.application.summaries import Batch
from sidekick.health.domain.categories import Basis, Category, Purpose
from sidekick.health.domain.records import DaySummary
from sidekick.health.infrastructure.guard_file import GUARD_FILE_NAME
from sidekick.shared.errors import ConflictError
from tests.db import clean_database, database_factory
from tests.support.health import HealthWorld, health_world

pytestmark = pytest.mark.integration

WAIT_SECONDS = 10


@pytest.fixture
def factory() -> Iterator[sessionmaker[Session]]:
    factory = database_factory()
    clean_database(factory)
    yield factory
    clean_database(factory)


@pytest.fixture
def world(factory: sessionmaker[Session], tmp_path: Path) -> HealthWorld:
    world = health_world(factory, tmp_path)
    world.grant(Purpose.SLEEP)
    return world


def _upload(world: HealthWorld) -> Callable[[], Any]:
    consent = world.container.health.consents.overview(world.actor).consents[Purpose.SLEEP]
    day = DaySummary(world.today(), 400, Basis.SESSION, "com.example.watch", datetime.now(UTC))
    batch = Batch(Category.SLEEP, consent.consent_id, [day])
    return lambda: world.container.health.summaries.upload(
        world.actor, world.device, batch, key=str(uuid4())
    )


def _pause_at(monkeypatch: pytest.MonkeyPatch, target: object, name: str) -> tuple[Event, Event]:
    """Make `target.name` report that it was reached and wait to be let through."""

    reached, release = Event(), Event()
    original = getattr(target, name)

    def paused(*args: Any, **kwargs: Any) -> Any:
        reached.set()
        assert release.wait(WAIT_SECONDS)
        return original(*args, **kwargs)

    monkeypatch.setattr(target, name, paused)
    return reached, release


def _waits(future: Future[Any]) -> None:
    with pytest.raises(TimeoutError):
        future.result(timeout=0.5)


def test_an_upload_that_holds_the_lock_is_deleted_by_the_withdrawal_after_it(
    world: HealthWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    upload = _upload(world)
    reached, release = _pause_at(monkeypatch, world.container.health.summaries._store, "save_day")

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(upload)
        assert reached.wait(WAIT_SECONDS)
        second = pool.submit(world.container.health.consents.withdraw, world.actor, Purpose.SLEEP)
        _waits(second)
        release.set()
        first.result(timeout=WAIT_SECONDS)
        second.result(timeout=WAIT_SECONDS)

    assert world.summary_days("sleep") == []


def test_an_upload_behind_a_withdrawal_is_refused(
    world: HealthWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    upload = _upload(world)
    reached, release = _pause_at(monkeypatch, world.container.health.guard, "record")

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(world.container.health.consents.withdraw, world.actor, Purpose.SLEEP)
        assert reached.wait(WAIT_SECONDS)
        second = pool.submit(upload)
        _waits(second)
        release.set()
        first.result(timeout=WAIT_SECONDS)
        with pytest.raises(ConflictError) as refused:
            second.result(timeout=WAIT_SECONDS)

    assert refused.value.reason == "consent_changed"
    assert world.summary_days("sleep") == []


def test_a_withdrawal_during_keep_stays_a_withdrawal(
    world: HealthWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.seed_summaries("sleep", 1)
    (world.state / GUARD_FILE_NAME).unlink()
    consents = world.restart().health.consents
    reached, release = _pause_at(monkeypatch, consents._store, "save_consent")

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(consents.answer_held, world.actor, world.device, "keep")
        assert reached.wait(WAIT_SECONDS)
        second = pool.submit(consents.withdraw, world.actor, Purpose.SLEEP)
        _waits(second)
        release.set()
        first.result(timeout=WAIT_SECONDS)
        second.result(timeout=WAIT_SECONDS)

    assert Purpose.SLEEP not in consents.overview(world.actor).consents
    assert world.summary_days("sleep") == []


def test_a_withdrawal_waits_for_claudes_read_under_way(
    world: HealthWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    world.grant(Purpose.CLAUDE_MEASURED)
    world.seed_summaries("sleep", 1)
    summaries = world.container.health.summaries
    reached, release = _pause_at(monkeypatch, summaries._store, "days")

    with ThreadPoolExecutor(max_workers=2) as pool:
        days = world.today(), world.today()
        first = pool.submit(summaries.shared_with_claude, world.actor, [Category.SLEEP], *days)
        assert reached.wait(WAIT_SECONDS)
        second = pool.submit(
            world.container.health.consents.withdraw, world.actor, Purpose.CLAUDE_MEASURED
        )
        _waits(second)
        release.set()
        first.result(timeout=WAIT_SECONDS)
        second.result(timeout=WAIT_SECONDS)
