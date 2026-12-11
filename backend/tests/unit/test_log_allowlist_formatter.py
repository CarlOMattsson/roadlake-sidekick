"""The configured log formatter emits only reviewed fields, whatever a call site attaches."""

import io
import json
import logging
import sys
from pathlib import Path

import pytest

import sidekick
from sidekick.shared.observability import (
    SAFE_LOG_FIELDS,
    AllowlistJsonFormatter,
    WorkerLineFormatter,
    configure_worker_logging,
)

FORMAT = "%(levelname)s %(name)s %(message)s"


def render(**extra: object) -> dict[str, object]:
    record = logging.LogRecord("sidekick.test", logging.INFO, __file__, 1, "event_name", None, None)
    for key, value in extra.items():
        setattr(record, key, value)
    return json.loads(AllowlistJsonFormatter(FORMAT).format(record))


def test_allowed_fields_are_written() -> None:
    output = render(correlation_id="abc", http_status=200, duration_ms=1.5)
    assert output["message"] == "event_name"
    assert output["correlation_id"] == "abc"
    assert output["http_status"] == 200
    assert output["duration_ms"] == 1.5
    assert "dropped_field_count" not in output


def test_unknown_fields_with_personal_data_are_removed_and_counted() -> None:
    output = render(
        correlation_id="abc",
        owner_email="anna@example.com",
        task_title="Ring tandläkaren om Johans rot",
        outcome="success",
    )
    serialized = json.dumps(output)
    assert "anna@example.com" not in serialized
    assert "tandläkaren" not in serialized
    assert "owner_email" not in output
    assert output["dropped_field_count"] == 2
    assert output["correlation_id"] == "abc"
    assert output["outcome"] == "success"


def _configured_sidekick_handlers() -> list[logging.Handler]:
    """The handlers `configure_observability` installed, without pytest's capture handlers."""

    return [h for h in logging.getLogger("sidekick").handlers if type(h) is logging.StreamHandler]


def test_configured_sidekick_logger_applies_the_allowlist() -> None:
    """The handler `configure_observability` installs on the `sidekick` logger uses it."""

    formatters = [h.formatter for h in _configured_sidekick_handlers() if h.formatter]
    assert formatters
    assert all(isinstance(formatter, AllowlistJsonFormatter) for formatter in formatters)


def test_allowlist_holds_no_content_field_names() -> None:
    assert not {"password", "token", "title", "email"} & SAFE_LOG_FIELDS


PERSONAL = "anna.svensson@example.com ringde om Johans tandrot"
WORKER_MODULES = (
    "work/worker.py",
    "backup/worker.py",
    "companion/push_worker.py",
    "memory/worker.py",
)


def _raise_and_log(logger: logging.Logger) -> None:
    try:
        raise ValueError(PERSONAL)
    except ValueError:
        logger.exception("iteration failed", stack_info=True)


def _assert_only_exception_type(output: str) -> None:
    for fragment in ("anna", "example.com", "Johan", "tandrot", "Traceback", "raise ValueError"):
        assert fragment not in output
    assert "ValueError" in output


def test_exception_in_the_configured_sidekick_logger_is_reduced_to_its_type(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    (handler,) = _configured_sidekick_handlers()
    assert isinstance(handler, logging.StreamHandler)
    stream = io.StringIO()
    monkeypatch.setattr(handler, "stream", stream)
    _raise_and_log(logging.getLogger("sidekick.work.worker"))
    output = stream.getvalue()
    _assert_only_exception_type(output)
    record = json.loads(output)
    assert record["error_type"] == "ValueError"
    assert "exc_info" not in record
    assert "stack_info" not in record


def test_exception_in_a_worker_logger_is_reduced_to_its_type(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(logging.root, "handlers", [])
    monkeypatch.setattr(logging.root, "level", logging.root.level)
    # A worker process never runs `configure_observability`, so `sidekick` has no handler.
    monkeypatch.setattr(logging.getLogger("sidekick"), "handlers", [])
    monkeypatch.setattr(logging.getLogger("sidekick"), "propagate", True)
    configure_worker_logging()
    (handler,) = logging.root.handlers
    assert isinstance(handler, logging.StreamHandler)
    stream = io.StringIO()
    monkeypatch.setattr(handler, "stream", stream)
    _raise_and_log(logging.getLogger("sidekick.worker.test"))
    output = stream.getvalue()
    _assert_only_exception_type(output)
    assert "error_type=ValueError" in output
    assert "iteration failed" in output


@pytest.mark.policy
@pytest.mark.parametrize("module", WORKER_MODULES)
def test_worker_entry_points_use_the_safe_logging_setup(module: str) -> None:
    source = (Path(sidekick.__file__).parent / module).read_text(encoding="utf-8")
    assert "basicConfig" not in source
    assert "configure_worker_logging()" in source


# --- The worker's text line shows the reviewed fields -------------------------------------------


def _worker_line(logger_name: str, message: str, **extra: object) -> str:
    record = logging.LogRecord(logger_name, logging.ERROR, __file__, 1, message, None, None)
    for key, value in extra.items():
        setattr(record, key, value)
    return WorkerLineFormatter("%(levelname)s %(message)s").format(record)


def test_the_worker_line_shows_allowlisted_fields_and_nothing_else() -> None:
    line = _worker_line(
        "sidekick.memory.worker",
        "memory lifecycle task failed",
        worker_step="memory bank check",
        error_type="RuntimeError",
        owner_email=PERSONAL,
        title=PERSONAL,
    )
    assert line == (
        'ERROR memory lifecycle task failed error_type="RuntimeError" '
        'worker_step="memory bank check"'
    )


def test_the_worker_line_cannot_be_split_by_a_value_with_a_line_break() -> None:
    line = _worker_line("sidekick.test", "event", error_type="Bad\nERROR forged line")
    assert len(line.splitlines()) == 1


def test_the_worker_line_adds_nothing_to_a_record_without_fields() -> None:
    assert _worker_line("sidekick.test", "event") == "ERROR event"


def test_the_worker_line_adds_no_fields_to_a_third_party_record() -> None:
    assert _worker_line("somelibrary", "event", error_type="Leak") == "ERROR event"


def test_the_worker_line_survives_a_value_json_cannot_hold() -> None:
    mixed_keys = {1: "a", "b": 2}  # sort_keys raises TypeError on mixed key types
    line = _worker_line("sidekick.test", "event", hit_counts=mixed_keys, error_type="Kind")
    assert line == 'ERROR event error_type="Kind" hit_counts=<unserializable>'


def test_the_worker_line_keeps_the_fields_on_the_first_line_with_an_exception() -> None:
    record = logging.LogRecord("sidekick.test", logging.ERROR, __file__, 1, "failed", None, None)
    try:
        raise ValueError(PERSONAL)
    except ValueError:
        record.exc_info = sys.exc_info()
    record.worker_step = "step"
    line = WorkerLineFormatter("%(levelname)s %(message)s").format(record)
    assert line.splitlines()[0] == 'ERROR failed worker_step="step"'
    _assert_only_exception_type(line)
