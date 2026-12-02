"""The text of a priority is the owner's private working text and goes nowhere but the board.

A title and a note are written, changed, moved, refused and read, and then every place the text
could go is searched for it: the logs, the audit rows, the replay records, the domain events, the
activity entries, the change feed, the assistant activity, search, the day's brief, the metric
attributes and the spans. They are in the owner export (the board is the owner's own data) and in
the answers of the two priority tools and `get_start`, and nowhere else. They are also never read
into memory.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from sqlalchemy import text

import sidekick.memory
from sidekick.api.app import create_container
from sidekick.memory.domain import MemoryKind
from sidekick.shared.observability import OpenTelemetryAdapter
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)
from tests.support.settings import make_settings

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 1, 12, 0, tzinfo=ZONE)
TITLE = "PRIORITY-TITLE-SENTINEL-7d2f"
NOTE = "PRIORITY-NOTE-SENTINEL-91ab"
REWORDED = "PRIORITY-REWORDED-SENTINEL-55c0"
INTERPRETATION = "PRIORITY-READING-SENTINEL-3e9d"
SENTINELS = (TITLE, NOTE, REWORDED, INTERPRETATION)
SCOPES = frozenset(
    {
        "priorities:read",
        "priorities:write",
        "tasks:read",
        "projects:read",
        "contacts:read",
        "journal:read",
        "shopping:read",
        "start:read",
        "start:write",
    }
)
READY_CADENCE = {"frequency": "daily", "local_time": "06:00"}


class FixedClock:
    def __init__(self, now: datetime) -> None:
        self.current = now

    def now(self) -> datetime:
        return self.current


async def _call(server: SwitchableServer, actor: Actor, name: str, **arguments: Any) -> Any:
    if name in ("set_priorities", "save_ready_conversation", "start_ready_conversation"):
        arguments.setdefault("idempotency_key", f"leak-{uuid4().hex}")
    async with server.client(actor) as client:
        return await client.call_tool(name, arguments, meta=APP_ORIGIN, raise_on_error=False)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_text_of_a_priority_reaches_a_log_a_record_a_feed_a_metric_or_a_span(
    all_logs: _Collector, monkeypatch: pytest.MonkeyPatch
) -> None:
    spans = InMemorySpanExporter()
    tracer_provider = TracerProvider()
    tracer_provider.add_span_processor(SimpleSpanProcessor(spans))
    reader = InMemoryMetricReader()
    meter_provider = MeterProvider(metric_readers=[reader])
    # The adapter gets providers of its own: the process-wide ones can be set only once, so on a
    # worker where another test set them first the exporters here would stay empty.
    monkeypatch.setattr(
        trace, "get_tracer", lambda name, *_, **__: tracer_provider.get_tracer(name)
    )
    monkeypatch.setattr(metrics, "get_meter", lambda name, *_, **__: meter_provider.get_meter(name))

    container = create_container(
        make_settings(), database_factory(), telemetry=OpenTelemetryAdapter()
    )
    owner = container.auth.provision_user("prio-leak-owner", "Prio Leak Owner")
    clock = FixedClock(NOON)
    container.priorities.clock = clock
    claude = Actor(owner, SCOPES)
    server = SwitchableServer.build(container, claude)

    first = await _call(
        server,
        claude,
        "set_priorities",
        expected_version=1,
        changes=[
            {
                "op": "add",
                "tier": "top",
                "title": TITLE,
                "note": NOTE,
                "interpretation": INTERPRETATION,
            },
            {"op": "add", "tier": "top", "title": "Second"},
            {"op": "add", "tier": "top", "title": "Third"},
        ],
    )
    assert not first.is_error, first.structured_content
    board = first.structured_content
    assert board is not None
    await _call(  # a refused write: the tier is full
        server,
        claude,
        "set_priorities",
        expected_version=board["version"],
        changes=[{"op": "add", "tier": "top", "title": REWORDED, "note": NOTE}],
    )
    await _call(  # a stale write
        server,
        claude,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "important", "title": REWORDED}],
    )
    await _call(
        server,
        claude,
        "set_priorities",
        expected_version=board["version"],
        changes=[
            {
                "op": "reword",
                "id": board["top"][0]["id"],
                "title": REWORDED,
                "interpretation": INTERPRETATION,
            },
            {"op": "move", "id": board["top"][0]["id"], "tier": "important"},
        ],
    )
    for name in ("get_priorities", "get_start", "get_today_brief", "search", "list_recent_changes"):
        await _call(server, claude, name, **({"query": "PRIORITY"} if name == "search" else {}))
    await _call(server, claude, "get_priorities", include_history=True)
    # The review queue carries the compact block and a past Journal day one line of the titles;
    # both are read here so the searches below cover them.
    container.journal.clock = FixedClock(NOON + timedelta(days=5))
    queue = await _call(server, claude, "get_review_queue")
    assert REWORDED in json.dumps(queue.structured_content["priorities"])
    day = await _call(server, claude, "get_journal_day", journal_date="2026-12-01")
    assert REWORDED in day.structured_content["priorities_then"]
    # A ready conversation that starts with the block in front of it, and an old board that makes
    # the insight on Start say something: neither may put a title anywhere but the answer.
    saved = await _call(
        server,
        claude,
        "save_ready_conversation",
        changes={"title": "Leak review", "cadence": READY_CADENCE},
    )
    assert not saved.is_error, saved.structured_content
    started = await _call(
        server,
        claude,
        "start_ready_conversation",
        conversation_id=saved.structured_content["conversation"]["id"],
    )
    assert not started.is_error, started.structured_content
    assert REWORDED in json.dumps(started.structured_content)
    with container.session_factory.begin() as session:
        session.execute(
            text("UPDATE sidekick.priority_boards SET reviewed_at = now() - interval '60 days'")
        )
    stale = await _call(server, claude, "get_start")
    assert stale.structured_content["insight"]["code"] == "priorities_stale"
    assert not any(
        sentinel in stale.structured_content["insight"]["text"] for sentinel in SENTINELS
    )

    with container.session_factory.begin() as session:
        searched = {
            "audit": "SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.audit_events t",
            "replays": "SELECT coalesce(string_agg(result::text, ' '), '') "
            "FROM sidekick.idempotency_operations",
            "events": "SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.domain_events t",
            "activity": "SELECT coalesce(string_agg(t::text, ' '), '') "
            "FROM sidekick.activity_entries t",
        }
        found = {name: session.execute(text(sql)).scalar_one() for name, sql in searched.items()}
    assert "priority.add" in found["audit"]
    assert "priority.move" in found["audit"]
    rendered = all_logs.rendered()
    assert all(record.exc_info is None for record in all_logs.records)
    metric_text = ""
    data = reader.get_metrics_data()
    if data is not None:
        metric_text = json.dumps(data.to_json(), default=str)
    span_text = " ".join(
        json.dumps(dict(span.attributes or {}), default=str) + span.name
        for span in spans.get_finished_spans()
    )
    # Not vacuous: the recorders did see the calls, so an absent sentinel means something.
    assert spans.get_finished_spans()
    assert "sidekick.priorities.changes" in metric_text
    for sentinel in SENTINELS:
        for name, where in (
            ("logs", rendered),
            ("metrics", metric_text),
            ("spans", span_text),
            *found.items(),
        ):
            assert sentinel not in where, (sentinel, name)

    # The change feed and the assistant activity do not name a priority either.
    for tool in ("list_recent_changes", "list_assistant_activity"):
        feed = await _call(server, claude, tool)
        assert not feed.is_error, tool
        assert "PRIORITY" not in json.dumps(feed.structured_content)
        assert all("PRIORITY" not in str(getattr(block, "text", "")) for block in feed.content)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_answers_of_the_priority_tools_carry_the_text_to_the_owner_only() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("prio-leak-owner-2", "Prio Leak Owner Two")
    stranger = container.auth.provision_user("prio-leak-stranger", "Prio Leak Stranger")
    claude = Actor(owner, SCOPES)
    server = SwitchableServer.build(container, claude)
    await _call(
        server,
        claude,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": TITLE, "note": NOTE}],
    )
    mine = await _call(server, claude, "get_start")
    assert TITLE in json.dumps(mine.structured_content)
    container.journal.clock = FixedClock(datetime.now(ZONE) + timedelta(days=3))
    today = datetime.now(ZONE).date().isoformat()
    assert TITLE in str((await _call(server, claude, "get_review_queue")).structured_content)
    assert TITLE in str(
        (await _call(server, claude, "get_journal_day", journal_date=today)).structured_content
    )
    brief = await _call(server, claude, "get_today_brief")
    assert TITLE in json.dumps(brief.structured_content)
    conversation = await _call(
        server,
        claude,
        "save_ready_conversation",
        changes={"title": "Mine only", "cadence": READY_CADENCE},
    )
    conversation_id = conversation.structured_content["conversation"]["id"]
    started = await _call(
        server, claude, "start_ready_conversation", conversation_id=conversation_id
    )
    assert TITLE in json.dumps(started.structured_content)
    theirs = Actor(stranger, SCOPES)
    for name, arguments in (
        ("get_priorities", {}),
        ("get_start", {}),
        ("get_today_brief", {}),
        ("get_review_queue", {}),
        ("get_journal_day", {"journal_date": today}),
    ):
        other = await _call(server, theirs, name, **arguments)
        assert not other.is_error
        assert TITLE not in json.dumps(other.structured_content)
        assert all(TITLE not in str(getattr(block, "text", "")) for block in other.content)
    without = Actor(owner, SCOPES - {"priorities:read"})
    for name, arguments in (
        ("get_start", {}),
        ("get_review_queue", {}),
        ("get_journal_day", {"journal_date": today}),
        ("get_today_brief", {}),
        ("start_ready_conversation", {"conversation_id": conversation_id}),
    ):
        blind = await _call(server, without, name, **arguments)
        assert not blind.is_error, name
        assert TITLE not in json.dumps(blind.structured_content), name
        assert all(TITLE not in str(getattr(block, "text", "")) for block in blind.content), name


def test_memory_never_names_the_priority_board() -> None:
    """The board is not a memory source: the set of kinds is closed and no memory code names it."""

    assert {kind.value for kind in MemoryKind} == {"journal_entry", "contact", "project", "task"}
    package = Path(sidekick.memory.__file__).parent
    sources = sorted(package.rglob("*.py"))
    assert sources
    for path in sources:
        lowered = path.read_text(encoding="utf-8").lower()
        assert "priorityboard" not in lowered and "priorityrow" not in lowered, path
        assert "priorities" not in lowered, path
