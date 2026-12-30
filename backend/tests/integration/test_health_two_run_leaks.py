"""Nobody can learn a health value from anywhere but the health tables (ADR-018: HD-01).

The same scenario runs twice with different values: grant, upload, correct, remove a day, answer,
replay, fail validation, read, pause, delete, withdraw. Every log record, span, metric, error
answer and every table of the database but the health tables must be identical. A comparison
catches what a search for a planted value cannot: a hash, a length, a label or an extra row. The
last tests plant such leaks and show that the comparison sees them.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import random
import re
import traceback
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from sqlalchemy import text

from sidekick.api.app import create_app
from sidekick.health.application.summaries import Batch, SummaryService
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.health.persistence.store import SqlSummaryStore
from sidekick.shared.auth import MCP_SCOPES, RUNNER_SCOPES
from sidekick.shared.observability import OpenTelemetryAdapter
from sidekick.shared.types import Actor
from tests.db import clean_database, database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.companion import bearer, owner, paired_token
from tests.support.mcp_logging import _Collector
from tests.support.settings import make_settings

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

BASE = "/companion/v1/health"
HEALTH_TABLES = frozenset(
    {
        "health_consents",
        "health_daily_summaries",
        "health_checkin_answers",
        "health_deletions",
        "health_guard",
        "health_holds",
    }
)
# What the test client itself writes about the requests it sends is not the server's.
CLIENT_LOGGERS = ("httpx", "httpcore", "mcp.client", "fastmcp.client", "asyncio")


@dataclass(frozen=True)
class Values:
    """One run's health data. The two runs differ in every value and in the lengths."""

    sleep: int
    sleep_basis: str
    steps: int
    active: int
    sessions: int
    kind: str
    hrv: int
    source: str
    answers: tuple[int, int, int, int]
    refused: int


FIRST = Values(431, "session", 187654, 97, 3, "run", 77, "com.example.watch", (1, 2, 1, 5), 987654)
SECOND = Values(
    1433, "time_asleep", 52, 5, 1, "walk", 5, "com.another.wristband.app", (5, 4, 5, 1), 12345678
)


@dataclass
class Captured:
    logs: list[str] = field(default_factory=list[str])
    spans: list[str] = field(default_factory=list[str])
    metrics: list[str] = field(default_factory=list[str])
    errors: list[str] = field(default_factory=list[str])
    tables: dict[str, list[str]] = field(default_factory=dict[str, list[str]])

    def sinks(self) -> dict[str, list[str]]:
        return {
            "logs": self.logs,
            "spans": self.spans,
            "metrics": self.metrics,
            "errors": self.errors,
            **{f"table:{name}": rows for name, rows in self.tables.items()},
        }


# Ids and times differ between runs whatever the values are.
_VOLATILE = (
    (re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"), "<uuid>"),
    (re.compile(r"\b[0-9a-f]{32}\b"), "<id>"),
    (
        re.compile(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)?"),
        "<time>",
    ),
    (re.compile(r" at 0x[0-9a-f]+"), " at <address>"),
    (re.compile(r"\d+(\.\d+)? ?ms\b"), "<duration>"),
)
_RECORD_VOLATILE = frozenset(
    {
        "created",
        "msecs",
        "relativeCreated",
        "thread",
        "threadName",
        "process",
        "processName",
        "taskName",
        "msg",
        "args",
        "message",
    }
)


def _stable(value: str) -> str:
    for pattern, replacement in _VOLATILE:
        value = pattern.sub(replacement, value)
    return value


def _log_line(record: logging.LogRecord) -> str:
    extra = {
        key: value
        for key, value in record.__dict__.items()
        if key not in _RECORD_VOLATILE
        and not any(part in key for part in ("duration", "elapsed", "latency", "exc_"))
    }
    trace_text = "".join(traceback.format_exception(*record.exc_info)) if record.exc_info else ""
    return _stable(f"{record.getMessage()} {sorted(extra.items())!r} {trace_text}")


def _metric_lines(reader: InMemoryMetricReader) -> list[str]:
    data = reader.get_metrics_data()
    if data is None:
        return []
    lines: list[str] = []
    for resource in data.resource_metrics:
        for scope in resource.scope_metrics:
            for metric in scope.metrics:
                for point in metric.data.data_points:
                    # A histogram here times something; only its labels and count are stable.
                    amount = getattr(point, "value", getattr(point, "count", None))
                    attributes = sorted((point.attributes or {}).items())
                    lines.append(_stable(f"{metric.name} {attributes!r} {amount}"))
    return sorted(lines)


def _span_lines(exporter: InMemorySpanExporter) -> list[str]:
    lines: list[str] = []
    for span in exporter.get_finished_spans():
        events = [(event.name, sorted((event.attributes or {}).items())) for event in span.events]
        attributes = sorted(
            (key, value) for key, value in (span.attributes or {}).items() if "duration" not in key
        )
        lines.append(
            _stable(f"{span.name} {attributes!r} {events!r} {span.status.description or ''}")
        )
    return sorted(lines)


class Scenario:
    """One run over the phone's routes and Claude's tools."""

    def __init__(
        self, client: TestClient, token: str, tools: SwitchableServer, actor: Actor, today: date
    ) -> None:
        self.client = client
        self.headers = bearer(token)
        self.tools = tools
        self.actor = actor
        self.today = today
        self.read_at = datetime.combine(today, datetime.min.time(), tzinfo=UTC) - timedelta(1)
        self.errors: list[str] = []
        self.consents: dict[str, str] = {}
        self.keys = 0

    def day(self, ago: int) -> str:
        return (self.today - timedelta(days=ago)).isoformat()

    def send(self, method: str, path: str, body: Any = None, key: str | None = None) -> Any:
        headers = dict(self.headers)
        if method == "PUT":
            self.keys += 1
            headers["Idempotency-Key"] = key or f"health-leak-key-{self.keys:04d}"
        answer = self.client.request(method, BASE + path, json=body, headers=headers)
        if answer.status_code >= 400:
            self.errors.append(_stable(f"{method} {path} {answer.status_code} {answer.text}"))
        return answer

    def ok(self, method: str, path: str, body: Any = None, key: str | None = None) -> Any:
        answer = self.send(method, path, body, key)
        assert answer.status_code < 300, answer.text
        return answer.json() if answer.content else None

    def grant(self, *purposes: str) -> None:
        for purpose in purposes:
            body = {"version": CONSENT_VERSION}
            answer = self.ok("PUT", f"/consents/{purpose}", body)
            self.consents[purpose] = answer["consent"]["consent_id"]

    def upload(
        self,
        category: str,
        values: list[tuple[int, int]],
        basis: str,
        source: str,
        *,
        removed: tuple[int, ...] = (),
        read_at: int = 0,
        key: str | None = None,
        **extra: Any,
    ) -> Any:
        rows = [
            {
                "day": self.day(ago),
                "value": value,
                "basis": basis,
                "source": source,
                "read_at": (self.read_at + timedelta(minutes=read_at)).isoformat(),
                **extra,
            }
            for ago, value in values
        ]
        body = {
            "consent_id": self.consents[category],
            "rows": rows,
            "removed": [self.day(ago) for ago in removed],
        }
        return self.send("PUT", f"/summaries/{category}", body, key)

    def check_in(
        self, instrument: str, ago: int, answers: dict[str, int], key: str | None = None
    ) -> Any:
        body = {
            "consent_id": self.consents["check_ins"],
            "instrument": instrument,
            "instrument_version": 1,
            "day": self.day(ago),
            "slot": instrument,
            "answers": answers,
        }
        return self.send("PUT", "/check-ins", body, key)

    def measure(self, values: Values) -> None:
        self.grant(
            "sleep",
            "steps",
            "exercise",
            "hrv",
            "check_ins",
            "claude_measured",
            "claude_own_answers",
        )
        for read_at, extra in enumerate((0, 1)):  # a reading, then a correction of it
            key = f"health-leak-sleep-{read_at}"
            for answer in (
                self.upload(
                    "sleep",
                    [(3, values.sleep - extra), (2, values.sleep)],
                    values.sleep_basis,
                    values.source,
                    read_at=read_at,
                    key=key,
                ),
                # The same request again: answered from the replay record.
                self.upload(
                    "sleep",
                    [(3, values.sleep - extra), (2, values.sleep)],
                    values.sleep_basis,
                    values.source,
                    read_at=read_at,
                    key=key,
                ),
            ):
                assert answer.status_code == 200, answer.text
        for answer in (
            self.upload("steps", [(2, values.steps), (1, values.steps)], "total", values.source),
            self.upload(
                "exercise",
                [(1, values.active)],
                "sessions",
                values.source,
                sessions=values.sessions,
                kinds=[values.kind],
            ),
            self.upload("hrv", [(1, values.hrv)], "rmssd", values.source),
            self.upload("steps", [], "total", values.source, removed=(2,)),
        ):
            assert answer.status_code == 200, answer.text

    def answer(self, values: Values) -> None:
        sleep, energy, wellbeing, stress = values.answers
        morning = {"sleep_quality": sleep, "energy": energy}
        for _ in range(2):
            answered = self.check_in("morning", 1, morning, key="health-leak-morning")
            assert answered.status_code == 200, answered.text
        evening = self.check_in("evening", 1, {"wellbeing": wellbeing, "stress": stress})
        assert evening.status_code == 200, evening.text

    def fail(self, values: Values) -> None:
        refused = values.refused
        assert self.upload("steps", [(1, refused)], "total", values.source).status_code == 422
        assert self.upload("steps", [(1, -refused)], "total", values.source).status_code == 422
        body = {"consent_id": self.consents["steps"], "rows": [{"value": f"x{refused}"}]}
        assert self.send("PUT", "/summaries/steps", body).status_code == 422
        assert self.check_in("morning", 1, {"energy": refused}).status_code == 422
        assert self.check_in("morning", 1, {f"k{refused}": 1}).status_code == 422

    async def ask_claude(self, values: Values) -> None:
        sleep, energy, _, _ = values.answers
        calls: tuple[tuple[str, dict[str, Any]], ...] = (
            ("get_health", {}),
            (
                "record_check_in",
                {
                    "idempotency_key": "health-leak-dictated",
                    "instrument": "morning",
                    "answers": {"sleep_quality": sleep, "energy": energy},
                },
            ),
            (
                "record_check_in",
                {
                    "idempotency_key": "health-leak-refused",
                    "instrument": "morning",
                    "answers": {"energy": values.refused},
                },
            ),
            (
                "record_check_in",
                {
                    "idempotency_key": "health-leak-mistyped",
                    "instrument": "morning",
                    "answers": {"energy": f"x{values.refused}"},
                },
            ),
        )
        async with self.tools.client(self.actor) as client:
            for name, arguments in calls:
                result = await client.call_tool(name, arguments, raise_on_error=False)
                if result.is_error:
                    structured = result.structured_content or {}
                    text_blocks = [getattr(block, "text", "") for block in result.content]
                    self.errors.append(_stable(f"{name} {structured} {text_blocks}"))

    def read(self) -> None:
        for path in ("/summaries/sleep", "/summaries/steps", "/check-ins", "/consents"):
            self.ok("GET", path)

    def stop(self, values: Values) -> None:
        self.ok("POST", "/consents/sleep/pause", {"paused": True})
        refused = self.upload("sleep", [(1, values.sleep)], values.sleep_basis, values.source)
        assert refused.status_code == 409, refused.text
        self.send("DELETE", f"/check-ins/{self.day(1)}")
        self.send("DELETE", "/categories/steps/data")
        self.send("DELETE", "/consents/exercise")
        self.send("DELETE", "/consents/hrv")


def _tables(app: Any) -> dict[str, list[str]]:
    """Every row of every table but the health tables, from the database's own catalogue."""

    with app.state.container.session_factory() as session:
        names = session.execute(
            text(
                "SELECT table_schema, table_name FROM information_schema.tables "
                "WHERE table_type = 'BASE TABLE' "
                "AND table_schema NOT IN ('pg_catalog', 'information_schema')"
            )
        ).all()
        return {
            f"{schema}.{name}": sorted(
                _stable(row)
                for row in session.scalars(text(f'SELECT t::text FROM "{schema}"."{name}" t'))  # noqa: S608
            )
            for schema, name in names
            if name not in HEALTH_TABLES
        }


Runner = Callable[[Values], Any]


@pytest.fixture
def run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Runner]:
    """Run the whole scenario with one set of values and return everything it left behind."""

    today = datetime.now(UTC).date()
    exporter = InMemorySpanExporter()
    tracer_provider = TracerProvider()
    tracer_provider.add_span_processor(SimpleSpanProcessor(exporter))
    reader: list[InMemoryMetricReader] = []
    meters: list[MeterProvider] = []
    # The process-wide providers can be set only once, so these are handed out instead.
    monkeypatch.setattr(
        trace, "get_tracer", lambda name, *_, **__: tracer_provider.get_tracer(name)
    )
    monkeypatch.setattr(metrics, "get_meter", lambda name, *_, **__: meters[-1].get_meter(name))
    collector = _Collector()
    loggers = [logging.getLogger()]
    loggers += [
        item
        for item in logging.root.manager.loggerDict.values()
        if isinstance(item, logging.Logger)
    ]
    levels = {logger: logger.level for logger in loggers}
    for logger in loggers:
        logger.addHandler(collector)
        logger.setLevel(logging.DEBUG)
    states = iter(range(100))

    async def scenario(values: Values) -> Captured:
        seeded = random.Random(18)  # noqa: S311 - ids that repeat, on purpose
        with monkeypatch.context() as patch:
            # The same ids and secrets in both runs, so that a digest of them is the same too.
            patch.setattr(os, "urandom", seeded.randbytes)
            patch.setattr(random, "_urandom", seeded.randbytes)
            clean_database(database_factory())
            reader.append(InMemoryMetricReader())
            meters.append(MeterProvider(metric_readers=[reader[-1]]))
            settings = make_settings(
                state_directory=tmp_path / f"state-{next(states)}", owner_timezone="UTC"
            ).model_copy(update={"companion_enabled": True})
            app = create_app(settings, database_factory(), OpenTelemetryAdapter())
            captured = Captured()
            with TestClient(app) as client:
                user_id: UUID = owner(app)
                token = paired_token(client, app, user_id)
                actor = Actor(user_id, frozenset(MCP_SCOPES) - RUNNER_SCOPES)
                tools = SwitchableServer.build(app.state.container, actor)
                collector.records.clear()
                exporter.clear()
                steps = Scenario(client, token, tools, actor, today)
                steps.measure(values)
                steps.answer(values)
                steps.fail(values)
                steps.read()
                await steps.ask_claude(values)
                # While the values are stored, and after they are deleted.
                captured.tables = {f"{k} (stored)": v for k, v in _tables(app).items()}
                steps.stop(values)
                captured.tables |= _tables(app)
            captured.errors = steps.errors
            captured.logs = sorted(
                _log_line(record)
                for record in collector.records
                if not record.name.startswith(CLIENT_LOGGERS)
            )
            captured.spans = _span_lines(exporter)
            captured.metrics = _metric_lines(reader[-1])
            return captured

    try:
        yield scenario
    finally:
        for logger in loggers:
            logger.removeHandler(collector)
            logger.setLevel(levels[logger])
        clean_database(database_factory())


def _differences(first: Captured, second: Captured) -> dict[str, list[str]]:
    """The sinks where the runs differ, with the lines that only one of them has."""

    a, b = first.sinks(), second.sinks()
    found: dict[str, list[str]] = {}
    for name in sorted(a.keys() | b.keys()):
        left, right = a.get(name, []), b.get(name, [])
        if left != right:
            found[name] = sorted(set(left) ^ set(right))[:6] or ["a different number of lines"]
    return found


async def test_two_runs_with_different_values_leave_the_same_traces(run: Runner) -> None:
    first = await run(FIRST)
    second = await run(SECOND)

    assert _differences(first, second) == {}
    # Not vacuous: the recorders saw the calls, the refusals happened and the rows are there.
    assert first.logs and first.spans and first.metrics
    assert len(first.errors) >= 8
    written = {name for name, rows in first.tables.items() if rows}
    assert {"sidekick.idempotency_operations", "sidekick.audit_events"} <= written
    everything = json.dumps([first.sinks(), second.sinks()])
    for planted in (FIRST.steps, FIRST.refused, SECOND.refused):
        assert str(planted) not in everything
    assert SECOND.source not in everything


def _leak_to_log(monkeypatch: pytest.MonkeyPatch) -> None:
    original = SqlSummaryStore.save_day

    def save_day(*args: Any, **kwargs: Any) -> None:
        logging.getLogger("sidekick.health").info("stored %s", args[3].value)
        original(*args, **kwargs)

    monkeypatch.setattr(SqlSummaryStore, "save_day", staticmethod(save_day))


def _leak_to_hash(monkeypatch: pytest.MonkeyPatch) -> None:
    checked = SummaryService._checked
    idempotent = SqlSummaryStore.idempotent
    latest: list[str] = [""]

    def remember(self: SummaryService, batch: Batch) -> Any:
        rows = checked(self, batch)
        latest[0] = hashlib.sha256(repr([row.value for row in rows]).encode()).hexdigest()
        return rows

    def with_digest(self: SqlSummaryStore, *args: Any, **kwargs: Any) -> Any:
        if str(kwargs["operation"]).startswith("health_put_"):
            kwargs["payload"] = {**kwargs["payload"], "values": latest[0]}
        return idempotent(self, *args, **kwargs)

    monkeypatch.setattr(SummaryService, "_checked", remember)
    monkeypatch.setattr(SqlSummaryStore, "idempotent", with_digest)


def _leak_to_label(monkeypatch: pytest.MonkeyPatch) -> None:
    original = SqlSummaryStore.save_day

    def save_day(*args: Any, **kwargs: Any) -> None:
        band = "high" if args[3].value > 1000 else "low"
        metrics.get_meter("sidekick").create_counter("sidekick.health.band").add(1, {"band": band})
        original(*args, **kwargs)

    monkeypatch.setattr(SqlSummaryStore, "save_day", staticmethod(save_day))


@pytest.mark.parametrize(
    ("plant", "sink"),
    [
        (_leak_to_log, "logs"),
        (_leak_to_hash, "table:sidekick.idempotency_operations"),
        (_leak_to_label, "metrics"),
    ],
    ids=["log", "hash", "label"],
)
async def test_a_planted_leak_is_seen(
    run: Runner,
    monkeypatch: pytest.MonkeyPatch,
    plant: Callable[[pytest.MonkeyPatch], None],
    sink: str,
) -> None:
    plant(monkeypatch)

    first = await run(FIRST)
    second = await run(SECOND)

    assert sink in _differences(first, second)
