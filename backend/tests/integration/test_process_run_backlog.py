"""A worker starting after a long outage makes one Task per Process and records the skips."""

from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import create_app
from sidekick.composition import Container
from sidekick.shared.auth import ALL_SCOPES
from sidekick.shared.cadence import Cadence
from sidekick.shared.persistence.models import (
    ActivityEntryRow,
    ProcessRow,
    ProcessRunOutboxRow,
    TaskRow,
)
from sidekick.shared.types import Actor, TxSession, utc_now
from sidekick.tasks.domain import NewTaskPayload, Task
from sidekick.work.application.models import UpdateContextCommand
from sidekick.work.application.process_runs import ProcessRunService
from sidekick.work.domain import ProcessStatus
from sidekick.work.domain.run_ports import RunTaskCreator
from tests.db import database_factory
from tests.support.settings import make_settings


def _container(factory: sessionmaker[Session]) -> tuple[Container, Actor]:
    app = create_app(make_settings(), factory)
    container: Container = app.state.container
    actor = Actor(container.auth.provision_user("backlog-owner", "Owner"), ALL_SCOPES)
    return container, actor


def _overdue_process(
    factory: sessionmaker[Session],
    container: Container,
    actor: Actor,
    name: str,
    days: int,
    *,
    status: ProcessStatus = ProcessStatus.ACTIVE,
) -> UUID:
    domain = container.contexts.create_domain(
        actor, name=f"Hem {name}", description=None, idempotency_key=f"domain-{name}"
    )
    process = container.contexts.create_process(
        actor, domain_id=domain.id, name=name, description=None, idempotency_key=f"process-{name}"
    )
    process = container.contexts.update_process(
        actor,
        process.id,
        version=process.version,
        idempotency_key=f"cadence-{name}",
        command=UpdateContextCommand(cadence=Cadence.DAILY, status=status),
    )
    with factory.begin() as session:
        session.execute(
            update(ProcessRow)
            .where(ProcessRow.id == process.id)
            .values(next_expected_run_at=utc_now() - timedelta(days=days))
        )
        # The intent already queued for the first missed period.
        session.add(
            ProcessRunOutboxRow(
                id=process.id,
                owner_id=actor.user_id,
                process_id=process.id,
                scheduled_for=utc_now() - timedelta(days=days),
                status="queued",
                attempts=0,
                created_at=utc_now(),
            )
        )
    return process.id


def _process_overdue_by(
    factory: sessionmaker[Session], days: int, *, status: ProcessStatus = ProcessStatus.ACTIVE
) -> tuple[Container, Actor, UUID]:
    container, actor = _container(factory)
    return (
        container,
        actor,
        _overdue_process(factory, container, actor, "Daglig koll", days, status=status),
    )


def _count(factory: sessionmaker[Session], model: type) -> int:
    with factory() as session:
        return session.scalar(select(func.count()).select_from(model)) or 0


@pytest.mark.integration
def test_forty_missed_days_become_one_task_and_a_visible_skip_record() -> None:
    factory = database_factory()
    container, actor, process_id = _process_overdue_by(factory, 40)

    created = container.process_runs.run_due("worker-a")

    assert len(created) == 1
    assert _count(factory, TaskRow) == 1
    with factory() as session:
        process = session.get(ProcessRow, process_id)
        assert process is not None and process.next_expected_run_at > utc_now()
        outbox = {
            row.status: row
            for row in session.scalars(
                select(ProcessRunOutboxRow).where(ProcessRunOutboxRow.process_id == process_id)
            )
        }
        assert outbox["failed"].last_error == "skipped_overdue"
        assert outbox["delivered"].process_run_id == created[0].id
        assert "queued" in outbox  # the next, future period
        skipped = session.scalars(
            select(ActivityEntryRow).where(
                ActivityEntryRow.owner_id == actor.user_id,
                ActivityEntryRow.operation == "skip_process_runs",
            )
        ).all()
    assert len(skipped) == 1
    assert skipped[0].after_values["skipped_count"] >= 39
    assert str(created[0].task_id) == str(skipped[0].after_values["task_id"])


@pytest.mark.integration
def test_a_second_worker_after_the_first_creates_nothing_more() -> None:
    factory = database_factory()
    container, _, _ = _process_overdue_by(factory, 40)

    assert len(container.process_runs.run_due("worker-a")) == 1
    assert container.process_runs.run_due("worker-b") == []
    assert _count(factory, TaskRow) == 1


@pytest.mark.integration
def test_a_paused_process_gets_no_task_from_the_worker() -> None:
    factory = database_factory()
    container, _, _ = _process_overdue_by(factory, 40, status=ProcessStatus.PAUSED)

    assert container.process_runs.run_due("worker-a") == []
    assert _count(factory, TaskRow) == 0


class _BreaksFor:
    """The Task creator of a Process whose template is broken: it fails for one Process only."""

    def __init__(self, inner: RunTaskCreator, broken: UUID) -> None:
        self.inner = inner
        self.broken = broken

    def create_in_session(
        self,
        session: TxSession,
        actor: Actor,
        payload: NewTaskPayload,
        correlation_id: str | None,
        /,
        *,
        actor_type: str,
    ) -> Task:
        if payload["process_id"] == str(self.broken):
            raise RuntimeError(f"template said {payload['title']}")
        return self.inner.create_in_session(
            session, actor, payload, correlation_id, actor_type=actor_type
        )


@pytest.mark.integration
def test_a_broken_process_does_not_stop_the_healthy_ones_in_the_same_pass(
    caplog: pytest.LogCaptureFixture,
) -> None:
    factory = database_factory()
    container, actor = _container(factory)
    # The broken one is the oldest, so it is claimed first in every pass.
    broken = _overdue_process(factory, container, actor, "Trasig process", 60)
    healthy = [
        _overdue_process(factory, container, actor, "Frisk ett", 40),
        _overdue_process(factory, container, actor, "Frisk två", 20),
    ]
    live = container.process_runs
    service = ProcessRunService(
        live.store, _BreaksFor(live.task_service, broken), live.clock, live.activity_ledger
    )

    with caplog.at_level("ERROR"):
        created = service.run_due("worker-a", max_runs=3)
        again = service.run_due("worker-a", max_runs=3)

    assert sorted(run.process_id for run in created) == sorted(healthy)
    assert again == []
    assert _count(factory, TaskRow) == 2
    with factory() as session:
        stuck = session.get(ProcessRow, broken)
        assert stuck is not None and stuck.next_expected_run_at < utc_now()
    failures = [record for record in caplog.records if record.name == "sidekick.work.process_runs"]
    assert len(failures) == 2  # one per pass, never a title or a message
    assert all(getattr(record, "process_id", None) == str(broken) for record in failures)
    assert all(getattr(record, "error_type", None) == "RuntimeError" for record in failures)
    assert "Trasig process" not in caplog.text and "template said" not in caplog.text


@pytest.mark.integration
def test_a_pass_where_every_process_fails_ends_and_creates_nothing() -> None:
    factory = database_factory()
    container, actor = _container(factory)
    broken = _overdue_process(factory, container, actor, "Trasig process", 5)
    live = container.process_runs
    service = ProcessRunService(
        live.store, _BreaksFor(live.task_service, broken), live.clock, live.activity_ledger
    )

    assert service.run_due("worker-a", max_runs=3) == []
    assert _count(factory, TaskRow) == 0
