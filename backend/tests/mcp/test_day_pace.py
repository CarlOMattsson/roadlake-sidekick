"""Today's pace (ADR-018, section 10): chosen by the owner, one day long, and kept nowhere else.

The same use case answers Claude and the paired phone. The last tests run one scenario twice with
different choices and compare every log record, telemetry call, error body and table except
`day_pace`: nothing outside that table may tell which choice was made. Only the fields named in
`_RANDOM_FIELDS` are hidden before the comparison, and a leak planted in a log line, an idempotency
hash or a telemetry label is shown to be seen.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Callable
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from fastmcp import Client
from sqlalchemy import text

from sidekick.api.app import create_app
from sidekick.companion.operations import START_READ
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from sidekick.start.application import pace as pace_use_case
from sidekick.start.application.pace import DayPaceService
from tests.db import clean_database, create_test_session_factory, database_factory
from tests.support.companion import FixedClock, bearer, owner, owner_actor, paired_token
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)
from tests.support.settings import make_settings
from tests.support.telemetry import CaptureTelemetry

pytestmark = pytest.mark.integration

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 11, 23, 12, 0, tzinfo=ZONE)
TOOL = "/companion/v1/tools/set_day_pace"
PHONE = {
    "companion:start:read",
    "companion:tasks:read",
    "companion:ready:read",
    "companion:ready:write",
}
CLAUDE = frozenset({"tasks:read", "projects:read", "start:read", "start:write"})


def _app(telemetry: CaptureTelemetry | None = None) -> FastAPI:
    settings = make_settings().model_copy(update={"companion_enabled": True})
    app = create_app(settings, database_factory(), telemetry)
    _at(app, NOON)
    return app


def _at(app: FastAPI, now: datetime) -> None:
    app.state.container.work_lists.clock = FixedClock(now)
    app.state.container.day_pace.clock = FixedClock(now)


def _task(app: FastAPI, user_id: UUID, title: str, **fields: Any) -> None:
    app.state.container.tasks.create(
        owner_actor(user_id), title=title, idempotency_key=f"seed-{title}", **fields
    )


def _seed(app: FastAPI) -> UUID:
    """One overdue Task and four that are due at the same moment today, in this order of age."""

    user_id = owner(app)
    # A day without a time of day, so that a calmer start also has moves to offer.
    today = NOON.replace(hour=23, minute=59)

    def seed(title: str, due_at: datetime = today, **fields: Any) -> None:
        _task(app, user_id, title, due_at=due_at, flexible=True, **fields)

    seed("overdue", today - timedelta(days=1), estimated_minutes=240)
    seed("thirty", estimated_minutes=30)
    seed("ten", estimated_minutes=10)
    seed("unknown")
    seed("ninety", estimated_minutes=90)
    return user_id


async def _call(app: FastAPI, actor: Actor, name: str, **arguments: Any) -> Any:
    server = create_mcp_server(app.state.container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        return await client.call_tool(name, arguments, raise_on_error=False)


def _tool(app: FastAPI, actor: Actor, name: str, **arguments: Any) -> dict[str, Any]:
    result = asyncio.run(_call(app, actor, name, **arguments))
    assert not result.is_error, result.structured_content
    return dict(result.structured_content or {})


def _choose(app: FastAPI, actor: Actor, pace: str, key: str | None = None) -> dict[str, Any]:
    return _tool(
        app, actor, "set_day_pace", pace=pace, idempotency_key=key or f"pace-{uuid4().hex}"
    )


def _headlines(start: dict[str, Any]) -> list[str]:
    return [item["headline"] for item in start["next_step"]["items"]]


def _rows(app: FastAPI, table: str) -> list[Any]:
    with app.state.container.tasks.store._session_factory() as session:
        return list(session.execute(text(f"SELECT * FROM sidekick.{table}")).mappings())  # noqa: S608


def test_a_choice_orders_the_next_step_the_same_for_claude_and_the_phone() -> None:
    app = _app()
    user_id = _seed(app)
    claude = Actor(user_id, CLAUDE)
    before = _rows(app, "tasks")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=PHONE)
        phone = Actor(user_id, START_READ.application_scopes)

        def both() -> dict[str, Any]:
            response = client.get("/companion/v1/start", headers=bearer(token))
            assert response.status_code == 200, response.text
            assert response.json() == _tool(app, phone, "get_start")
            return dict(response.json())

        none = both()
        assert none["pace"] == "usual"
        assert _headlines(none) == ["overdue", "thirty", "ten"]

        chosen = client.post(
            TOOL,
            headers={**bearer(token), "Idempotency-Key": f"pace-{uuid4().hex}"},
            json={"pace": "calmer"},
        )
        assert chosen.status_code == 200, chosen.text
        assert chosen.json()["structured"] == {"day": "2026-11-23", "pace": "calmer"}
        calmer = both()
        assert calmer["pace"] == "calmer"
        assert _headlines(calmer) == ["overdue", "ten", "thirty"]

        _choose(app, claude, "extra")
        # The estimate that is unknown keeps its place; the largest known one moves up.
        assert _headlines(both()) == ["overdue", "ninety", "thirty"]

        _choose(app, claude, "usual")
        assert both()["next_step"] == none["next_step"]
    assert _rows(app, "tasks") == before
    (row,) = _rows(app, "day_pace")
    assert (row["pace"], row["day"], row["version"]) == ("usual", date(2026, 11, 23), 3)


def test_a_reused_key_writes_nothing_and_answers_with_what_holds() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)

    assert _choose(app, actor, "calmer", "pace-key-0001")["pace"] == "calmer"
    assert _choose(app, actor, "extra", "pace-key-0002")["pace"] == "extra"
    assert _choose(app, actor, "calmer", "pace-key-0001")["pace"] == "extra"

    records = [row["result"] for row in _rows(app, "idempotency_operations")]
    assert sorted(records, key=lambda record: record["version"]) == [
        {"day": "2026-11-23", "version": 1},
        {"day": "2026-11-23", "version": 2},
    ]
    assert len({row["payload_hash"] for row in _rows(app, "idempotency_operations")}) == 1
    for table in ("audit_events", "domain_events", "activity_entries"):
        assert _rows(app, table) == []


def test_the_choice_ends_with_the_owners_day_not_with_utc() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    late = datetime(2026, 11, 23, 23, 30, tzinfo=ZONE)

    _at(app, late)
    _choose(app, actor, "calmer")
    _at(app, late + timedelta(minutes=29))
    assert _tool(app, actor, "get_start")["pace"] == "calmer"

    # 00:30 in Stockholm is still the 23rd in UTC.
    _at(app, late + timedelta(hours=1))
    after = _tool(app, actor, "get_start")
    assert (after["day"], after["pace"]) == ("2026-11-24", "usual")
    assert _rows(app, "day_pace") == []

    _choose(app, actor, "extra")
    assert [row["version"] for row in _rows(app, "day_pace")] == [1]
    _at(app, late + timedelta(days=2))
    assert app.state.container.day_pace.prune() == 1
    assert _rows(app, "day_pace") == []


def test_a_row_of_a_day_that_has_not_come_yet_is_left_alone() -> None:
    app = _app()
    actor = Actor(owner(app), CLAUDE)
    _at(app, NOON + timedelta(days=1))
    _choose(app, actor, "calmer")

    _at(app, NOON)
    assert _tool(app, actor, "get_start")["pace"] == "usual"
    assert app.state.container.day_pace.prune() == 0
    assert [row["day"] for row in _rows(app, "day_pace")] == [date(2026, 11, 24)]


def test_the_start_scopes_and_the_owner_decide_who_reads_and_chooses() -> None:
    app = _app()
    user_id = _seed(app)
    other = owner(app, "other")
    _choose(app, Actor(user_id, CLAUDE), "calmer")

    assert _tool(app, Actor(other, CLAUDE), "get_start")["pace"] == "usual"
    reader = Actor(user_id, frozenset({"tasks:read", "start:write"}))
    blind = _tool(app, reader, "get_start")
    assert "pace" not in blind and "unavailable" not in blind
    assert _headlines(blind) == ["overdue", "thirty", "ten"]
    refused = asyncio.run(
        _call(
            app,
            Actor(user_id, frozenset({"start:read"})),
            "set_day_pace",
            pace="extra",
            idempotency_key="pace-refused-1",
        )
    )
    assert refused.is_error

    with TestClient(app) as client:
        watch = paired_token(client, app, user_id, scopes={"companion:today:read"})
        response = client.post(
            TOOL,
            headers={**bearer(watch), "Idempotency-Key": "pace-watch-0001"},
            json={"pace": "extra"},
        )
        assert response.status_code == 403, response.text
    assert [row["pace"] for row in _rows(app, "day_pace")] == ["calmer"]


# --- the two runs ------------------------------------------------------------------------------

# The columns and fields whose value is random or the time of the run, so that it differs between
# two runs that do the same. A value is hidden only where it stands under one of these names: a
# digest, an id or a hex string anywhere else is compared as it is.
_RANDOM_FIELDS = frozenset(
    {
        # ids made for the run, and the columns that point at them
        "actor_id",
        "aggregate_id",
        "command_id",
        "device_token_id",
        "domain_event_id",
        "id",
        "owner_id",
        "target_id",
        "task_id",
        "user_id",
        "correlation.id",
        "correlation_id",
        # digests of the random pairing secret and device token
        "secret_digest",
        "token_digest",
        # when the run happened
        "changed_at",
        "consumed_at",
        "created_at",
        "expires_at",
        "last_used_at",
        "occurred_at",
        "updated_at",
    }
)
# Of a log record, what is time, process or duration; the message is kept through `getMessage`.
_VOLATILE = frozenset(
    {
        "args",
        "created",
        "duration_ms",
        "message",
        "msecs",
        "msg",
        "process",
        "processName",
        "relativeCreated",
        "taskName",
        "thread",
        "threadName",
    }
)

Capture = dict[str, Any]


def _masked(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            str(name): "~" if name in _RANDOM_FIELDS and item is not None else _masked(item)
            for name, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_masked(item) for item in value]
    return str(value)


def _tables() -> dict[str, list[dict[str, Any]]]:
    """Every table of the schema but `day_pace`, from the database's own catalogue."""

    factory = create_test_session_factory(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    with factory() as session:
        names = session.scalars(
            text(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'sidekick' AND table_type = 'BASE TABLE' "
                "AND table_name <> 'day_pace' ORDER BY table_name"
            )
        ).all()
        found: dict[str, list[dict[str, Any]]] = {}
        for name in names:
            rows = session.execute(text(f"SELECT * FROM sidekick.{name}")).mappings()  # noqa: S608
            found[name] = [dict(row) for row in rows]
    return found


def _mcp_error(app: FastAPI, actor: Actor, **arguments: Any) -> dict[str, Any]:
    result = asyncio.run(_call(app, actor, "set_day_pace", **arguments))
    assert result.is_error
    return {
        "structured": result.structured_content,
        "content": [
            json.loads(c.text) if c.text.startswith("{") else c.text for c in result.content
        ],
    }


def _scenario(all_logs: _Collector, first: str, second: str) -> Capture:
    """Choose, read, replay, fail and choose again, and return everything that was captured."""

    clean_database(database_factory())
    all_logs.records.clear()
    telemetry = CaptureTelemetry()
    app = _app(telemetry)
    user_id = _seed(app)
    actor = Actor(user_id, CLAUDE)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=PHONE)

        def post(pace: str, key: str | None) -> Any:
            keyed = {} if key is None else {"Idempotency-Key": key}
            return client.post(TOOL, headers={**bearer(token), **keyed}, json={"pace": pace})

        _choose(app, actor, first, "pace-run-0001")
        offered = _tool(app, actor, "get_start")["workload"]["proposals"]
        assert bool(offered) is (first == "calmer")
        _choose(app, actor, first, "pace-run-0001")
        assert post(second, "pace-run-0002").status_code == 200
        invalid = post("SENTINEL-PACE", "pace-run-0003")
        keyless = post(second, None)
        assert (invalid.status_code, keyless.status_code) == (422, 422)
        assert "SENTINEL-PACE" not in invalid.text
        errors = [invalid.json(), keyless.json(), _mcp_error(app, actor, pace=second)]
        client.get("/companion/v1/start", headers=bearer(token))
    logs = [
        {
            "text": record.getMessage(),
            **{
                name: str(value) for name, value in record.__dict__.items() if name not in _VOLATILE
            },
        }
        for record in all_logs.records
    ]
    assert not any("SENTINEL-PACE" in str(line) for line in logs)
    return {"logs": logs, "telemetry": telemetry.records, "errors": errors, "tables": _tables()}


def _compared(capture: Capture) -> Capture:
    """The capture with the named fields hidden; a table's rows in an order of their own."""

    return {
        **{part: _masked(capture[part]) for part in ("logs", "telemetry", "errors")},
        "tables": {
            name: sorted(str(_masked(row)) for row in rows)
            for name, rows in capture["tables"].items()
        },
    }


def _two_runs(all_logs: _Collector) -> tuple[Capture, Capture]:
    return (
        _compared(_scenario(all_logs, "calmer", "extra")),
        _compared(_scenario(all_logs, "extra", "calmer")),
    )


def test_no_log_span_error_or_other_table_tells_which_pace_was_chosen(
    all_logs: _Collector,
) -> None:
    one, other = _two_runs(all_logs)

    for part in ("logs", "telemetry", "errors"):
        assert one[part] == other[part], part
    assert one["tables"] == other["tables"]
    # The runs did write, so the comparison is of something.
    assert len(one["tables"]["idempotency_operations"]) > 2 and one["logs"] and one["telemetry"]


def _leak_in_a_log(service: DayPaceService, pace: str, monkeypatch: pytest.MonkeyPatch) -> None:
    logging.getLogger("sidekick.leak").warning("chose %s", pace)


def _leak_in_the_idempotency_hash(
    service: DayPaceService, pace: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(pace_use_case._PAYLOAD, "pace", pace)


def _leak_in_a_telemetry_label(
    service: DayPaceService, pace: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    service.store._telemetry.count("sidekick.leak", {"kind": pace})  # type: ignore[attr-defined]


@pytest.mark.parametrize(
    ("plant", "seen_in"),
    [
        (_leak_in_a_log, "logs"),
        (_leak_in_the_idempotency_hash, "tables"),
        (_leak_in_a_telemetry_label, "telemetry"),
    ],
)
def test_the_comparison_sees_a_planted_leak(
    all_logs: _Collector,
    monkeypatch: pytest.MonkeyPatch,
    plant: Callable[[DayPaceService, str, pytest.MonkeyPatch], None],
    seen_in: str,
) -> None:
    choose = DayPaceService.choose

    def leaking(service: DayPaceService, actor: Actor, pace: Any, **keywords: Any) -> Any:
        plant(service, pace, monkeypatch)
        return choose(service, actor, pace, **keywords)

    monkeypatch.setattr(DayPaceService, "choose", leaking)

    one, other = _two_runs(all_logs)

    assert [part for part in one if one[part] != other[part]] == [seen_in]
