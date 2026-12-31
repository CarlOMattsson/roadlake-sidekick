"""`sidekick-automation-worker --once` exits non-zero when its single iteration fails."""

import asyncio
import logging
import sys
from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace

import pytest

from sidekick.communications.retention import PurgeCounts
from sidekick.library.vault.records import VaultRefusal
from sidekick.shared.cli_errors import EXIT_FAILED
from sidekick.shared.config import Settings
from sidekick.shared.db_timeouts import DatabaseTimeouts
from sidekick.work import worker as process_run_worker
from tests.support.automation_worker import stub_automation_worker

BUILD_VAULT_PASS = process_run_worker.build_vault_pass
SECRET = "row-value-that-must-not-be-printed"


class FakeProcessRuns:
    """Stands in for the process-run service; `fail` makes the single iteration raise."""

    def __init__(self) -> None:
        self.fail = False
        self.day_pace = FakeDayPace()

    def recover_stalled_outbox(self) -> None:
        return None

    def run_due(self, _worker_id: str) -> list[object]:
        if self.fail:
            raise RuntimeError(f"database said {SECRET}")
        return []


class FakeDayPace:
    def __init__(self) -> None:
        self.prunes = 0

    def prune(self) -> int:
        self.prunes += 1
        return 0


class FakeHeartbeat:
    def __init__(self, _worker: str) -> None:
        pass

    def beat(self, _sleep_seconds: float = 0) -> None:
        return None

    def succeeded(self) -> None:
        return None


@pytest.fixture(name="process_runs")
def _process_runs(monkeypatch: pytest.MonkeyPatch) -> FakeProcessRuns:
    runs = FakeProcessRuns()
    settings = SimpleNamespace(
        database_url="postgresql+psycopg://unused", database_timeouts=DatabaseTimeouts()
    )
    container = stub_automation_worker(monkeypatch, settings=settings, process_runs=runs)
    container.day_pace = runs.day_pace
    monkeypatch.setattr(process_run_worker, "WorkerHeartbeat", FakeHeartbeat)
    monkeypatch.setattr(process_run_worker, "configure_worker_logging", lambda: None)
    monkeypatch.setattr(sys, "argv", ["sidekick-automation-worker", "--once"])
    return runs


PRUNED = 41729


def test_the_idempotency_prune_logs_the_fact_and_never_the_count(
    process_runs: FakeProcessRuns,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    monkeypatch.setattr(process_run_worker, "prune_idempotency_records", lambda _store: PRUNED)
    sidekick_logger = logging.getLogger("sidekick")
    sidekick_logger.addHandler(caplog.handler)
    try:
        with caplog.at_level(logging.INFO, "sidekick"):
            assert asyncio.run(process_run_worker.run_worker(once=True)) is True
    finally:
        sidekick_logger.removeHandler(caplog.handler)

    records = [r for r in caplog.records if r.getMessage() == "idempotency records pruned"]
    assert len(records) == 1
    assert not hasattr(records[0], "idempotency_pruned_count")
    assert str(PRUNED) not in caplog.text


def test_the_prune_pass_also_drops_yesterdays_pace(process_runs: FakeProcessRuns) -> None:
    assert asyncio.run(process_run_worker.run_worker(once=True)) is True

    assert process_runs.day_pace.prunes == 1


PRUNE_FAILURES = ("idempotency prune failed", "day pace prune failed", "health retention failed")


@pytest.mark.parametrize("failing", PRUNE_FAILURES)
def test_a_prune_step_that_fails_is_logged_under_its_own_name_and_the_others_still_run(
    process_runs: FakeProcessRuns,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    failing: str,
) -> None:
    ran: list[str] = []

    def step(failure: str) -> Callable[..., int]:
        def run(*_args: object) -> int:
            ran.append(failure)
            if failure == failing:
                raise RuntimeError(f"database said {SECRET}")
            return 0

        return run

    idempotency, pace, health = PRUNE_FAILURES
    monkeypatch.setattr(process_run_worker, "prune_idempotency_records", step(idempotency))
    monkeypatch.setattr(process_runs.day_pace, "prune", step(pace))
    container = process_run_worker.create_container(None)
    monkeypatch.setattr(container.health.retention, "prune", step(health))

    assert asyncio.run(process_run_worker.run_worker(once=True)) is False
    assert ran == list(PRUNE_FAILURES)
    assert [name for name in PRUNE_FAILURES if name in caplog.text] == [failing]
    assert SECRET not in caplog.text


def test_once_returns_true_when_the_iteration_succeeds(process_runs: FakeProcessRuns) -> None:
    assert asyncio.run(process_run_worker.run_worker(once=True)) is True


def test_once_returns_false_when_the_iteration_fails(process_runs: FakeProcessRuns) -> None:
    process_runs.fail = True
    assert asyncio.run(process_run_worker.run_worker(once=True)) is False


COMMUNICATIONS_STEPS = ("purge_communications", "settle_silent_attempts", "purge_sent_texts")


@pytest.mark.parametrize("failing", COMMUNICATIONS_STEPS)
def test_a_communications_step_that_fails_is_a_failure_and_the_others_still_run(
    process_runs: FakeProcessRuns,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    failing: str,
) -> None:
    ran: list[str] = []

    def step(name: str) -> Callable[..., object]:
        def run(*_args: object) -> object:
            ran.append(name)
            if name == failing:
                raise RuntimeError(f"database said {SECRET}")
            return PurgeCounts(0, 0) if name == "purge_communications" else 0

        return run

    for name in COMMUNICATIONS_STEPS:
        monkeypatch.setattr(process_run_worker, name, step(name))

    assert asyncio.run(process_run_worker.run_worker(once=True)) is False
    assert ran == list(COMMUNICATIONS_STEPS)
    assert SECRET not in caplog.text


class FakeVaultPass:
    """Stands in for the library's vault pass; `error` makes the pass raise."""

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.calls: list[str] = []

    def check(self) -> None:
        self.calls.append("check")

    def run(self, beat: Callable[[], None]) -> VaultRefusal:
        beat()
        self.calls.append("run")
        if self.error is not None:
            raise self.error
        return VaultRefusal.MISSING


def test_the_vault_is_checked_at_start_and_a_refused_folder_is_no_failure(
    process_runs: FakeProcessRuns, monkeypatch: pytest.MonkeyPatch
) -> None:
    vault = FakeVaultPass()
    monkeypatch.setattr(process_run_worker, "build_vault_pass", lambda _container: vault)
    assert asyncio.run(process_run_worker.run_worker(once=True)) is True
    assert vault.calls == ["check", "run"]


def test_a_crash_in_the_vault_pass_is_a_failure_that_names_only_its_class(
    process_runs: FakeProcessRuns,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    vault = FakeVaultPass(RuntimeError(f"read {SECRET}"))
    monkeypatch.setattr(process_run_worker, "build_vault_pass", lambda _container: vault)
    assert asyncio.run(process_run_worker.run_worker(once=True)) is False
    assert "library vault pass failed" in caplog.text
    assert SECRET not in caplog.text


def test_without_a_configured_folder_there_is_no_vault_pass(tmp_path: Path) -> None:
    unset = Settings(_env_file=None, library_vault_dir="")
    assert unset.library_vault_dir is None
    library = SimpleNamespace(vault=object())
    assert BUILD_VAULT_PASS(SimpleNamespace(settings=unset, library=library)) is None
    chosen = Settings(_env_file=None, library_vault_dir=tmp_path)
    container = SimpleNamespace(settings=chosen, library=library)
    assert BUILD_VAULT_PASS(container) is not None


def test_once_exits_zero_when_the_iteration_succeeds(process_runs: FakeProcessRuns) -> None:
    process_run_worker.main()  # returns normally: exit status 0


def test_once_exits_nonzero_when_the_iteration_fails(
    process_runs: FakeProcessRuns, capsys: pytest.CaptureFixture[str]
) -> None:
    process_runs.fail = True
    with pytest.raises(SystemExit) as raised:
        process_run_worker.main()
    assert raised.value.code == EXIT_FAILED
    captured = capsys.readouterr()
    assert "Traceback" not in captured.err
    assert SECRET not in captured.out + captured.err
