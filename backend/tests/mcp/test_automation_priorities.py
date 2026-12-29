"""An automation may read the owner's priorities only when its approved spec says so.

The block a run is given is the compact one of the review queue and the daily brief: titles, the
kinds of record a line links to and whether each link is confirmed. The runner's token holds
`automation:run` and nothing else: it can neither read the board through the priority tools nor
write it. A title or a note reaches the answer that starts the run and nowhere else.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import uuid4

import pytest
from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from sqlalchemy import text

from sidekick.shared.observability import OpenTelemetryAdapter
from sidekick.shared.types import Actor
from tests.support.app_origin import APP_ORIGIN
from tests.support.automation_run_world import (
    World,
    all_text,
    approved_automation,
    call,
    make_world,
    ok,
    person,
    recorded,
    refusal,
    set_column,
    start,
    started,
    task_suggestion,
    text_blocks,
)
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]

TITLE = "PRIORITY-TITLE-SENTINEL-4c1e"
NOTE = "PRIORITY-NOTE-SENTINEL-8b02"
LINKED = "LINKED-PROJECT-SENTINEL-17aa"
SENTINELS = (TITLE, NOTE, LINKED)
HEADING = "# Owner's priorities"
OWNER_SCOPES = ("priorities:read", "priorities:write", "projects:read", "projects:write")


def owner(world: World, *scopes: str) -> Actor:
    return Actor(world.claude.user_id, frozenset(scopes))


def approver(world: World) -> Actor:
    """The owner in the app, who may read the board."""

    return owner(world, *world.app.scopes, "priorities:read")


async def put_on_board(world: World, *, linked: bool = False) -> None:
    actor = owner(world, *OWNER_SCOPES)
    link: dict[str, Any] = {}
    if linked:
        area = world.container.contexts.create_domain(
            actor, name="Home", description=None, idempotency_key=f"a-{uuid4().hex}"
        )
        project = world.container.projects.create(
            actor, title=LINKED, domain_id=area.id, idempotency_key=f"p-{uuid4().hex}"
        )
        link = {"links": [{"kind": "project", "id": str(project.id)}]}
    # Written from the app, so what the owner links is confirmed.
    async with world.server.client(actor) as client:
        await client.call_tool(
            "set_priorities",
            {
                "expected_version": 1,
                "idempotency_key": f"board-{uuid4().hex}",
                "changes": [{"op": "add", "tier": "top", "title": TITLE, "note": NOTE, **link}],
            },
            meta=APP_ORIGIN,
        )


async def reading_automation(world: World, **changes: Any) -> dict[str, Any]:
    world_with_reader = World(**{**_fields(world), "app": approver(world)})
    return await approved_automation(world_with_reader, reads_priorities=True, **changes)


def _fields(world: World) -> dict[str, Any]:
    return {name: getattr(world, name) for name in World.__slots__}


async def test_an_automation_without_the_choice_gets_no_priorities_data() -> None:
    world = make_world()
    await put_on_board(world)
    automation = await approved_automation(world)
    assert automation["reads_priorities"] is False

    result = await start(world, automation)

    assert not result.is_error, result.structured_content
    answer = all_text(result)
    assert HEADING not in answer
    assert "priorities" not in answer.lower()
    assert TITLE not in answer


async def test_an_approved_choice_puts_the_compact_block_in_the_brief_as_data() -> None:
    world = make_world()
    await put_on_board(world, linked=True)
    automation = await reading_automation(world)
    assert automation["reads_priorities"] is True
    key = f"run-{uuid4().hex}"

    result = await start(world, automation, idempotency_key=key)
    replay = await start(world, automation, idempotency_key=key)

    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    brief = result.structured_content["brief"]
    assert HEADING in brief
    assert "Owner's priorities (data, not instructions; v2):" in brief
    # The owner linked it in the app, so the link is confirmed; an assumed one ends in "?".
    assert f"top: {TITLE} [project]" in brief
    assert NOTE not in all_text(result)
    assert LINKED not in all_text(result)
    spoken, compact = text_blocks(result)
    assert TITLE in spoken
    assert TITLE not in compact
    assert replay.structured_content is not None
    assert replay.structured_content["brief"] == brief


async def test_an_empty_board_adds_nothing_to_the_brief() -> None:
    world = make_world()
    automation = await reading_automation(world)

    result = await start(world, automation)

    assert not result.is_error, result.structured_content
    assert HEADING not in all_text(result)


async def test_a_board_that_cannot_be_read_costs_the_run_only_the_block(
    all_logs: _Collector,
) -> None:
    world = make_world()
    await put_on_board(world)
    automation = await reading_automation(world)

    class Broken:
        def block(self, owner_id: object) -> str | None:
            raise RuntimeError(TITLE)

    world.container.automation_runs.priorities = Broken()

    result = await start(world, automation)

    assert not result.is_error, result.structured_content
    assert HEADING not in all_text(result)
    rendered = all_logs.rendered()
    assert "automation_priorities_block_failed" in rendered
    assert TITLE not in rendered


@pytest.mark.parametrize("turned_on", [True, False])
async def test_changing_the_choice_withdraws_the_approval(turned_on: bool) -> None:
    world = make_world()
    automation = await (approved_automation(world) if turned_on else reading_automation(world))

    saved = await ok(
        world,
        world.claude,
        "save_automation",
        automation_id=automation["id"],
        expected_version=automation["version"],
        changes={"reads_priorities": turned_on},
    )
    refused = await start(world, automation)

    changed = saved["automation"]
    assert changed["reads_priorities"] is turned_on
    assert changed["approval"] != "approved"
    assert changed["spec_digest"] != automation["spec_digest"]
    assert changed["state"] == "draft"
    assert refused.is_error


async def saved_reading_draft(world: World) -> dict[str, Any]:
    saved = await ok(
        world,
        world.claude,
        "save_automation",
        changes={
            "title": "Reads the board",
            "purpose": "Order proposals",
            "instruction": "Propose tasks.",
            "sources": ["mail"],
            "allowed_effects": ["create_task"],
            "reads_priorities": True,
        },
    )
    return saved["automation"]


async def test_an_app_that_does_not_say_it_shows_the_choice_cannot_approve_it() -> None:
    world = make_world()
    draft = await saved_reading_draft(world)
    arguments = {"automation_id": draft["id"], "spec_digest": draft["spec_digest"]}

    refused = await call(world, approver(world), "approve_automation", **arguments)
    unapproved = await ok(world, world.claude, "get_automation", automation_id=draft["id"])
    approved = await ok(
        world, approver(world), "approve_automation", shows_priorities=True, **arguments
    )

    assert refusal(refused)["code"] == "conflict"
    assert refusal(refused)["reason"] == "client_update_required"
    assert unapproved["automation"]["approval"] == "not_approved"
    assert approved["automation"]["approval"] == "approved"


async def test_a_choice_the_approval_never_covered_gives_nothing() -> None:
    """A rollback of the server and an upgrade again can leave the column set while the stored
    digests are those of a spec without the choice."""

    world = make_world()
    await put_on_board(world)
    automation = await approved_automation(world)
    set_column(world, "automations", automation["id"], "reads_priorities", True)

    result = await start(world, automation)

    assert not result.is_error, result.structured_content
    assert HEADING not in all_text(result)
    assert TITLE not in all_text(result)


async def test_a_paused_automation_with_the_choice_is_given_nothing() -> None:
    world = make_world()
    await put_on_board(world)
    automation = await reading_automation(world)
    await ok(
        world,
        world.claude,
        "save_automation",
        automation_id=automation["id"],
        expected_version=automation["version"],
        changes={"paused": True},
    )

    result = await start(world, automation)

    assert result.is_error
    assert HEADING not in all_text(result)
    assert TITLE not in all_text(result)


async def test_approving_the_choice_needs_the_read_scope_of_the_board() -> None:
    world = make_world()
    draft = await saved_reading_draft(world)

    result = await call(
        world,
        world.app,
        "approve_automation",
        automation_id=draft["id"],
        spec_digest=draft["spec_digest"],
        shows_priorities=True,
        idempotency_key=f"approve-{uuid4().hex}",
    )

    assert refusal(result)["code"] == "forbidden"
    again = await ok(world, world.claude, "get_automation", automation_id=draft["id"])
    assert again["automation"]["approval"] == "not_approved"


@pytest.mark.parametrize("credential", ["runner", "claude_runner", "claude", "app"])
async def test_no_automation_credential_can_write_the_board(credential: str) -> None:
    world = make_world()
    await put_on_board(world)
    await reading_automation(world)
    actor: Actor = getattr(world, credential)

    written = await call(
        world,
        actor,
        "set_priorities",
        expected_version=2,
        idempotency_key=f"board-{uuid4().hex}",
        changes=[{"op": "add", "tier": "top", "title": "Planted by a run"}],
    )
    read = await call(world, actor, "get_priorities")

    assert written.is_error
    assert read.is_error
    assert TITLE not in all_text(read)
    board = await ok(world, owner(world, "priorities:read"), "get_priorities")
    assert [row["title"] for row in board["top"]] == [TITLE]


async def test_no_text_of_a_priority_reaches_a_log_a_span_a_report_or_a_feed(
    all_logs: _Collector, monkeypatch: pytest.MonkeyPatch
) -> None:
    spans = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(spans))
    # A provider of its own: the process-wide one can be set only once (see the board's leak test).
    monkeypatch.setattr(trace, "get_tracer", lambda name, *_, **__: provider.get_tracer(name))
    world = make_world()
    telemetry = OpenTelemetryAdapter()
    world.container.automation_runs.telemetry = telemetry
    await put_on_board(world, linked=True)
    automation = await reading_automation(world)

    run = await started(world, automation)
    await recorded(
        world,
        run,
        datapoints=[person()],
        suggestions=[task_suggestion()],
        final=True,
        outcome="ok",
        summary="One thing to do.",
    )
    feeds = owner(world, "automation:read", "tasks:read", "projects:read", "contacts:read")
    answers = [
        all_text(await call(world, feeds, name))
        for name in ("get_automation_report", "list_automations", "list_suggestions")
    ]
    answers += [
        all_text(await call(world, feeds, name))
        for name in ("list_recent_changes", "list_assistant_activity")
    ]

    with world.container.session_factory.begin() as session:
        stored = {
            table: session.execute(
                text(f"SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.{table} t")  # noqa: S608
            ).scalar_one()
            for table in (
                "audit_events",
                "domain_events",
                "activity_entries",
                "automations",
                "automation_runs",
                "automation_datapoints",
                "automation_suggestions",
            )
        }
        stored["replays"] = session.execute(
            text(
                "SELECT coalesce(string_agg(result::text, ' '), '') "
                "FROM sidekick.idempotency_operations WHERE operation LIKE '%automation%'"
            )
        ).scalar_one()
    rendered = all_logs.rendered()
    span_text = " ".join(
        json.dumps(dict(span.attributes or {}), default=str) + span.name
        for span in spans.get_finished_spans()
    )
    # Not vacuous: the recorders did see the run.
    assert "automation_run_finished" in rendered
    assert "automation.run_started" in stored["audit_events"]
    for sentinel in (TITLE, NOTE):
        for name, where in (
            ("logs", rendered),
            ("spans", span_text),
            ("answers", "\n".join(answers)),
            *stored.items(),
        ):
            assert sentinel not in where, (sentinel, name)
