"""Source text read in another service is kept in one unlogged table and nowhere else (ADR-015).

The text of a context row is hostile data from a host that Sidekick does not control. These tests
write a sentinel as context and then look in every place the text could go: every other table of
the database, the owner export, the replies of every read tool that is not `get_communication_item`,
the logs, the audit rows, the replay records, the poll, the trash, the journal's day, the search and
the change list. They also hold the one way in: only the Communications package, the trash and the
export catalogue may name the table at all, and what makes it temporary (unlogged, a server-set
expiry, the purge) is present.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastmcp.client.client import CallToolResult
from opentelemetry import metrics, trace
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from sqlalchemy import text

import sidekick
from sidekick.api.app import Container, create_container
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import purge
from sidekick.owner_export.export import OwnerExportService
from sidekick.shared.observability import OpenTelemetryAdapter, TelemetryPort
from sidekick.shared.persistence.stores.base import StoreBase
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
SENTINEL = "SOURCE-TEXT-SENTINEL-4c1e8a"
TABLE = "communication_source_context"
POINTER = {
    "provider": "google_gmail",
    "kind": "mail",
    "account_ref": "owner@example.test",
    "external_id": "thread-leak",
    "title": "About the lease",
    "url": "https://mail.google.com/mail/u/0/#inbox/thread-leak",
}
SCOPES = frozenset(
    {
        "communications:read",
        "communications:write",
        "tasks:read",
        "tasks:write",
        "contacts:read",
        "projects:read",
        "journal:read",
        "work:write",
    }
)
# The only modules that may name the temporary table or its row type: the Communications package
# (its store, its use cases and its retention job), the models, the trash (which erases its rows
# when a matter is trashed) and the export catalogue (which lists it as never exported).
MAY_NAME_THE_TABLE = {
    "communications/context_store.py",
    "communications/persistence.py",
    "communications/source_service.py",
    "communications/sources.py",
    "communications/retention.py",
    "shared/persistence/models/__init__.py",
    "shared/persistence/models/communications.py",
    "lifecycle/persistence.py",
    "owner_export/catalogue.py",
}


class FixedClock:
    def __init__(self, now: datetime) -> None:
        self.current = now

    def now(self) -> datetime:
        return self.current


@dataclass(frozen=True, slots=True)
class World:
    container: Container
    server: SwitchableServer
    clock: FixedClock
    owner: UUID
    claude: Actor
    item: dict[str, Any]


async def _call(world: World, name: str, /, app: bool = False, **arguments: Any) -> CallToolResult:
    if name in {
        "save_communication_items",
        "set_communication_context",
        "save_communication_draft",
    }:
        arguments.setdefault("idempotency_key", f"leak-{uuid4().hex}")
    async with world.server.client(world.claude) as client:
        return await client.call_tool(
            name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
        )


async def _world(telemetry: TelemetryPort | None = None) -> World:
    settings = make_settings().model_copy(update={"communications_context": "gmail"})
    container = create_container(settings, database_factory(), telemetry=telemetry)
    owner = container.auth.provision_user("leak-owner", "Leak Owner")
    clock = FixedClock(NOON)
    container.communications.clock = clock
    container.lifecycle.clock = clock
    claude = Actor(owner, SCOPES)
    server = SwitchableServer.build(container, claude)
    world = World(container, server, clock, owner, claude, {})
    saved = await _call(
        world,
        "save_communication_items",
        items=[
            {
                "changes": {
                    "title": "Answer the landlord",
                    "source_kind": "gmail",
                    "account_label": "Gmail private",
                    "source_reference": POINTER,
                }
            }
        ],
    )
    assert saved.structured_content is not None
    item = saved.structured_content["items"][0]["item"]
    return World(container, server, clock, owner, claude, item)


async def _write_context(world: World, **more: Any) -> dict[str, Any]:
    result = await _call(
        world,
        "set_communication_context",
        item_id=world.item["id"],
        text=SENTINEL,
        kind="excerpt",
        **more,
    )
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    return result.structured_content


async def _everything_the_room_and_claude_do(world: World) -> list[str]:
    """Run the workflow around a context row and return what every call answered, as text."""

    answers: list[str] = []

    async def record(name: str, /, **arguments: Any) -> CallToolResult:
        result = await _call(world, name, **arguments)
        answers.append(f"{name}: {result.structured_content!r} {result.content!r}")
        return result

    first = await _write_context(world)
    answers.append(f"set: {first!r}")
    answers.append(f"replace: {await _write_context(world, context_id=first['context_id'])!r}")
    await record(
        "save_communication_items",
        items=[
            {
                "item_id": world.item["id"],
                "expected_version": world.item["version"],
                "changes": {"note": "Waiting for the signed lease", "attention": "needs_reply"},
            }
        ],
    )
    await record("save_communication_draft", item_id=world.item["id"], body="Thanks, signed.")
    listed = await record("get_communications")
    assert listed.structured_content is not None
    await record("poll_communications", app=True, cursor=listed.structured_content["poll_cursor"])
    await record(
        "record_communication_review",
        source_kind="gmail",
        window_from=(NOON - timedelta(days=1)).isoformat(),
        window_to=NOON.isoformat(),
        scope_note="Inbox",
        item_ids=[world.item["id"]],
    )
    await record("search", query="landlord")
    await record("search", query=SENTINEL)
    await record("list_recent_changes")
    await record("list_assistant_activity")
    await record("get_today_brief")
    await record("get_start")
    await record("get_journal_day", date="2026-12-01")
    await record("list_trash")
    return answers


@pytest.fixture
def logs(all_logs: _Collector) -> _Collector:
    return all_logs


def _every_row_outside_the_context_table(world: World) -> str:
    """The text of every row of every table of the schema except the temporary one."""

    with world.container.session_factory.begin() as session:
        tables = [
            row[0]
            for row in session.execute(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema = 'sidekick' AND table_type = 'BASE TABLE' "
                    "AND table_name <> :context ORDER BY table_name"
                ),
                {"context": TABLE},
            )
        ]
        assert "communication_items" in tables
        assert "idempotency_operations" in tables
        parts = [
            str(
                session.execute(
                    text(f"SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.{name} t")  # noqa: S608
                ).scalar_one()
            )
            for name in tables
        ]
    return "\n".join(parts)


# --- the text is in one table, for the owner, and read back as data ----------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_text_is_in_the_context_table_and_is_returned_by_one_tool_only(
    logs: _Collector,
) -> None:
    world = await _world()
    answers = await _everything_the_room_and_claude_do(world)
    detail = await _call(world, "get_communication_item", item_id=world.item["id"])
    assert detail.structured_content is not None
    assert [row["text"] for row in detail.structured_content["item"]["context"]] == [SENTINEL]
    with world.container.session_factory() as session:
        stored = session.execute(text(f"SELECT content FROM sidekick.{TABLE}")).scalars().all()  # noqa: S608
    assert stored == [SENTINEL]
    # The other tools, the room's poll and the list never carried it.
    assert SENTINEL not in "\n".join(answers)
    assert logs.records, "the calls were not logged at all"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_other_table_holds_the_text_not_even_in_events_audit_or_replay_records() -> None:
    world = await _world()
    await _everything_the_room_and_claude_do(world)
    await _call(
        world, "move_to_trash", kind="communication_item", record_id=world.item["id"], version=3
    )
    scanned = _every_row_outside_the_context_table(world)
    assert SENTINEL not in scanned
    # The control: the scan does see a title the same workflow wrote.
    assert "Answer the landlord" in scanned
    with world.container.session_factory() as session:
        audit = session.execute(
            text("SELECT string_agg(t::text, ' ') FROM sidekick.audit_events t")
        ).scalar_one()
        replays = session.execute(
            text(
                "SELECT string_agg(result::text, ' ') FROM sidekick.idempotency_operations "
                "WHERE operation = 'set_communication_context'"
            )
        ).scalar_one()
    assert "communication_context.set" in audit
    assert SENTINEL not in audit
    assert replays and SENTINEL not in replays


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_text_is_in_no_log_record_not_even_a_failing_call(logs: _Collector) -> None:
    world = await _world()
    await _everything_the_room_and_claude_do(world)
    for arguments in (
        {"item_id": str(uuid4()), "text": SENTINEL},  # not found
        {"item_id": world.item["id"], "text": SENTINEL, "observed_at": "2099-01-01T00:00:00+00:00"},
        {"item_id": world.item["id"], "text": SENTINEL, "context_id": str(uuid4())},
    ):
        refused = await _call(world, "set_communication_context", **arguments)
        assert refused.is_error
        assert SENTINEL not in repr(refused.structured_content) + repr(refused.content)
    assert SENTINEL not in logs.rendered()


@dataclass(frozen=True, slots=True)
class _Telemetry:
    adapter: OpenTelemetryAdapter
    spans: InMemorySpanExporter
    metrics: InMemoryMetricReader

    def rendered(self) -> str:
        """Every span name, attribute, event and status, and every metric point, as one text."""

        parts: list[str] = []
        for span in self.spans.get_finished_spans():
            parts += [span.name, repr(dict(span.attributes or {})), str(span.status.description)]
            parts += [f"{event.name} {dict(event.attributes or {})!r}" for event in span.events]
        data = self.metrics.get_metrics_data()
        for resource in data.resource_metrics if data else ():
            for scope in resource.scope_metrics:
                for metric in scope.metrics:
                    parts.append(metric.name)
                    parts += [repr(point) for point in metric.data.data_points]
        return "\n".join(parts)


def _recording_telemetry(monkeypatch: pytest.MonkeyPatch) -> _Telemetry:
    """The real adapter, wired to providers of its own instead of the process-wide ones."""

    exporter = InMemorySpanExporter()
    tracer_provider = TracerProvider()
    tracer_provider.add_span_processor(SimpleSpanProcessor(exporter))
    reader = InMemoryMetricReader()
    meter_provider = MeterProvider(metric_readers=[reader])
    monkeypatch.setattr(
        trace, "get_tracer", lambda name, *_, **__: tracer_provider.get_tracer(name)
    )
    monkeypatch.setattr(metrics, "get_meter", lambda name, *_, **__: meter_provider.get_meter(name))
    return _Telemetry(OpenTelemetryAdapter(), exporter, reader)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_text_is_in_no_span_and_no_metric_not_even_a_failing_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    recorded = _recording_telemetry(monkeypatch)
    world = await _world(recorded.adapter)
    await _everything_the_room_and_claude_do(world)
    for arguments in (
        {"item_id": str(uuid4()), "text": SENTINEL},
        {"item_id": world.item["id"], "text": SENTINEL, "context_id": str(uuid4())},
    ):
        assert (await _call(world, "set_communication_context", **arguments)).is_error
    world.clock.current = NOON + timedelta(hours=25)
    purge(SqlCommunicationStore(world.container.session_factory), world.clock.now)

    assert recorded.spans.get_finished_spans(), "the run recorded no span, so this proves nothing"
    assert SENTINEL not in recorded.rendered()


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_reference_only_refusal_and_a_replay_never_echo_the_text() -> None:
    world = await _world()
    slack = await _call(
        world,
        "save_communication_items",
        items=[{"changes": {"title": "S", "source_kind": "slack"}}],
    )
    assert slack.structured_content is not None
    refused = await _call(
        world,
        "set_communication_context",
        item_id=slack.structured_content["items"][0]["item"]["id"],
        text=SENTINEL,
    )
    assert refused.is_error
    assert SENTINEL not in repr(refused.structured_content) + repr(refused.content)
    key = f"replay-{uuid4().hex}"
    first = await _write_context(world, idempotency_key=key)
    second = await _write_context(world, idempotency_key=key)
    assert first == second
    assert SENTINEL not in json.dumps(second)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_owner_export_never_carries_the_text_and_names_the_table_as_excluded() -> None:
    world = await _world()
    await _write_context(world)
    document = OwnerExportService(StoreBase(world.container.session_factory)).export(world.claude)
    assert SENTINEL not in json.dumps(document, ensure_ascii=False)
    assert TABLE in document["excluded"]
    assert TABLE not in document["collections"]
    # The matter itself is exported, with its source and without any context.
    exported = {row["title"]: row for row in document["collections"]["communication_items"]}
    assert exported["Answer the landlord"]["source_kind"] == "gmail"
    assert "context" not in " ".join(exported["Answer the landlord"])


@pytest.mark.asyncio
@pytest.mark.integration
async def test_trashing_resolving_and_expiry_each_leave_no_text_behind() -> None:
    world = await _world()
    await _write_context(world)
    resolved = await _call(
        world,
        "save_communication_items",
        items=[
            {
                "item_id": world.item["id"],
                "expected_version": world.item["version"],
                "changes": {"state": "resolved"},
            }
        ],
    )
    assert not resolved.is_error
    assert _stored(world) == []

    other = await _call(
        world,
        "save_communication_items",
        items=[{"changes": {"title": "Second", "source_kind": "gmail"}}],
    )
    assert other.structured_content is not None
    second = other.structured_content["items"][0]["item"]
    await _call(world, "set_communication_context", item_id=second["id"], text=SENTINEL)
    assert _stored(world) == [SENTINEL]
    world.clock.current = NOON + timedelta(hours=25)
    counts = purge(SqlCommunicationStore(world.container.session_factory), world.clock.now)
    assert counts.context_rows == 1
    assert _stored(world) == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_matter_restored_from_the_trash_has_no_source_text_back() -> None:
    world = await _world()
    await _write_context(world)
    assert _stored(world) == [SENTINEL]
    version = world.item["version"]

    trashed = await _call(
        world,
        "move_to_trash",
        kind="communication_item",
        record_id=world.item["id"],
        version=version,
        idempotency_key="leak-trash-restore-1",
    )
    assert not trashed.is_error
    assert _stored(world) == []
    assert trashed.structured_content is not None
    restored = await _call(
        world,
        "restore_from_trash",
        kind="communication_item",
        record_id=world.item["id"],
        version=trashed.structured_content["version"],
        idempotency_key="leak-trash-restore-2",
    )

    assert not restored.is_error, restored.structured_content
    assert _stored(world) == []
    detail = await _call(world, "get_communication_item", item_id=world.item["id"])
    assert detail.structured_content is not None
    assert detail.structured_content["item"]["context"] == []


def _stored(world: World) -> list[str]:
    with world.container.session_factory() as session:
        return list(session.execute(text(f"SELECT content FROM sidekick.{TABLE}")).scalars())  # noqa: S608


# --- what makes it temporary is there ------------------------------------------------------


@pytest.mark.integration
def test_the_context_table_is_unlogged_and_the_durable_tables_are_not() -> None:
    factory = database_factory()
    with factory() as session:
        persistence = {
            name: kind
            for name, kind in session.execute(
                text(
                    "SELECT c.relname, c.relpersistence FROM pg_class c "
                    "JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE n.nspname = 'sidekick' AND c.relkind = 'r' "
                    "AND c.relname LIKE 'communication_%'"
                )
            ).tuples()
        }
    assert persistence[TABLE] == "u"
    assert {name for name, kind in persistence.items() if kind == "p"} >= {
        "communication_items",
        "communication_drafts",
        "communication_reviews",
    }


def test_only_communications_trash_and_export_catalogue_name_the_context_table() -> None:
    root = Path(sidekick.__file__).parent
    names = ("communication_source_context", "CommunicationSourceContextRow")
    found = {
        path.relative_to(root).as_posix()
        for path in root.rglob("*.py")
        if any(name in path.read_text(encoding="utf-8") for name in names)
    }
    assert found <= MAY_NAME_THE_TABLE, sorted(found - MAY_NAME_THE_TABLE)
    assert "communications/context_store.py" in found


def test_no_projection_a_search_a_memory_source_or_a_start_part_reads_the_table() -> None:
    """Spelled out: none of these packages names the table or its row, so none can read it."""

    root = Path(sidekick.__file__).parent
    for package in ("search", "memory", "start", "journal", "activity", "push", "companion", "api"):
        directory = root / package
        if not directory.exists():
            continue
        for path in directory.rglob("*.py"):
            source = path.read_text(encoding="utf-8")
            assert "communication_source_context" not in source, path
            assert "CommunicationSourceContext" not in source, path


def _unused(_: Iterator[None]) -> None:  # pragma: no cover
    """Keeps `Iterator` imported for the fixture signature above."""
