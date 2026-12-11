"""The memory worker's failure line names the step and the exception class, never the message."""

import asyncio
import io
import logging
from collections.abc import Iterator
from typing import cast

import pytest

from sidekick.memory import worker
from sidekick.memory.application.lifecycle import BankCheckResult
from sidekick.shared.observability import configure_worker_logging

PERSONAL = "anna.svensson@example.com ringde om Johans tandrot"


@pytest.fixture
def worker_output(monkeypatch: pytest.MonkeyPatch) -> Iterator[io.StringIO]:
    monkeypatch.setattr(logging.root, "handlers", [])
    monkeypatch.setattr(logging.root, "level", logging.root.level)
    monkeypatch.setattr(logging.getLogger("sidekick"), "handlers", [])
    monkeypatch.setattr(logging.getLogger("sidekick"), "propagate", True)
    configure_worker_logging()
    (installed,) = logging.root.handlers
    handler = cast("logging.StreamHandler[io.StringIO]", installed)
    stream = io.StringIO()
    handler.setStream(stream)  # root handlers are restored by monkeypatch after the test
    yield stream


def test_a_failed_bank_check_line_names_the_step_and_the_exception_class(
    worker_output: io.StringIO, monkeypatch: pytest.MonkeyPatch
) -> None:
    def failing_check(_store: object, _provider: object) -> BankCheckResult:
        raise RuntimeError(PERSONAL)

    monkeypatch.setattr(worker, "verify_banks_after_start", failing_check)

    ran = asyncio.run(
        worker._guarded(failing_check, None, None)  # pyright: ignore[reportPrivateUsage,reportArgumentType]
    )

    line = worker_output.getvalue()
    assert ran is False
    assert "memory lifecycle task failed" in line
    assert 'worker_step="memory bank check"' in line
    assert 'error_type="RuntimeError"' in line
    for fragment in ("anna", "example.com", "Johan", "tandrot"):
        assert fragment not in line
