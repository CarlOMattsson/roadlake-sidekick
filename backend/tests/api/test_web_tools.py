"""The reviewed tool table of the browser workspace, and the decisions taken through it."""

from __future__ import annotations

from typing import Any, get_args
from uuid import UUID, uuid4

import pytest
from fastmcp import Client
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from sidekick.api.companion_tools import refusal_problem
from sidekick.companion.device_tools import NEVER_ON_DEVICES
from sidekick.mcp.decision_ticket import TICKET_ARGUMENT
from sidekick.mcp.in_process import ToolRefusal
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.auth import MCP_SCOPES, WEB_SCOPES
from sidekick.shared.errors.core import SidekickErrorReason
from sidekick.shared.types import Actor
from sidekick.web.tool_routes import web_refusal_problem
from sidekick.web.tools import WEB_TOOL_ORDER, WEB_TOOLS
from tests.mcp.harness import SwitchableServer
from tests.support.triage_mcp import (
    World,
    chapter,
    decide_ticket,
    decision_args,
    group_args,
    group_key,
    ready_run,
)
from tests.support.web import (
    WRITE_HEADERS,
    browser,
    sign_in,
    tool,
    web_app,
    web_owner,
)

pytestmark = pytest.mark.integration

# What no browser may ever do, whatever is added to the table later.
_NEVER = (
    "run_ai_plan",
    "start_ai_step",
    "approve_automation",
    "run_automation_now",
    "approve_communication_draft",
    "deliver_communication_draft",
    "decide_suggestions",
    "list_connections",
    "revoke_connection",
    "enter_license_key",
    "set_priorities",
    "start_triage_run",
    "submit_triage_verdicts",
)
_KEEP = {"verdict": "keep", "reason": None}
_WIDE_SCOPES = NEVER_ON_DEVICES | {"license:write", "communications:write", "automation:write"}


def _key() -> str:
    return f"web-{uuid4().hex}"


def _surfaces(app: Any) -> list[tuple[str, str | None]]:
    store = app.state.container.tasks.store
    return store.transaction(
        lambda session: [
            (row[0], row[1])
            for row in session.execute(
                text("SELECT kind, surface FROM sidekick.triage_decisions ORDER BY decided_at, id")
            )
        ]
    )


def _claude(app: Any, user_id: UUID) -> World:
    """Claude on the same instance as the workspace."""

    owner = Actor(user_id, frozenset(MCP_SCOPES))
    server = SwitchableServer.build(app.state.container, owner)
    return World(app.state.container, server, Client(server.server), owner, owner)


def _chapter(client: Any, run_id: str, name: str = "stays", **arguments: Any) -> dict[str, Any]:
    status, body = tool(
        client, "get_triage_chapter", {"run_id": run_id, "chapter": name, "part": 1, **arguments}
    )
    assert status == 200, body
    return body


async def _run_of_keeps(world: World, count: int = 3) -> str:
    tasks = [world.task(f"Row {number}") for number in range(count)]
    return await ready_run(world, {task.title: _KEEP for task in tasks})


def _group_args(shown: dict[str, Any], tickets: dict[str, str]) -> dict[str, Any]:
    """The group call without the key, which the page sends as a header."""

    arguments = group_args(shown, tickets)
    del arguments["idempotency_key"]
    return arguments


# --- the table ----------------------------------------------------------------------------------


def test_the_table_is_registered_tools_within_the_sessions_scopes() -> None:
    assert len(WEB_TOOL_ORDER) == len(WEB_TOOLS)
    assert not WEB_TOOLS & set(_NEVER)
    assert not WEB_SCOPES & _WIDE_SCOPES
    for name in WEB_TOOLS:
        named = TOOL_SCOPES[name]
        assert set(named.requires) <= WEB_SCOPES, name
        assert not named.any_of or set(named.any_of) & WEB_SCOPES, name


@pytest.mark.asyncio
async def test_every_row_of_the_table_is_a_tool_of_the_server() -> None:
    container = web_app().state.container
    server = SwitchableServer.build(container, Actor(uuid4(), frozenset(MCP_SCOPES)))
    async with Client(server.server) as client:
        registered = {item.name for item in await client.list_tools()}
    assert registered >= WEB_TOOLS
    assert {name for name in _NEVER if name in registered}  # the denied names are real tools


@pytest.mark.parametrize("name", [*_NEVER, "no_such_tool", "list_tasks/extra"])
def test_a_tool_outside_the_table_is_unknown_and_nothing_runs(name: str) -> None:
    app = web_app()
    with browser(app) as client:
        sign_in(client, app, web_owner(app))
        assert tool(client, name, {})[0] == 404
        assert client.get("/tools/list_tasks").status_code == 404


def test_a_listed_tool_needs_the_session_before_the_body_is_read() -> None:
    app = web_app()
    with browser(app) as client:
        headers = {**WRITE_HEADERS, "Content-Type": "application/json"}
        response = client.post("/tools/create_task", headers=headers, content=b"not json at all")
        assert response.status_code == 401


def test_a_call_runs_as_the_owner_with_the_key_of_the_header() -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client:
        sign_in(client, app, user_id)
        key = _key()
        status, created = tool(client, "create_task", {"title": "Skriv offert"}, key)
        assert status == 200 and created["api_version"] == "web.v1"
        # The same key again replays: one Task, not two.
        assert tool(client, "create_task", {"title": "Skriv offert"}, key)[0] == 200
        status, listed = tool(client, "list_tasks", {})
        assert status == 200 and len(listed["structured"]["tasks"]) == 1
        status, refused = tool(client, "create_task", {"title": "x", "idempotency_key": key})
        assert status == 422 and refused["code"] == "validation_error"
        status, refused = tool(client, "get_task", {"task_id": str(uuid4())})
        assert status == 404 and refused["code"] == "not_found"
        # The change marker is read the same way.
        status, polled = tool(client, "poll_changes", {})
        assert status == 200, polled


def test_one_owner_never_reaches_anothers_records_through_a_session() -> None:
    app = web_app()
    owner_id, stranger_id = web_owner(app), web_owner(app, "stranger")
    theirs = app.state.container.tasks.create(
        Actor(stranger_id, frozenset(MCP_SCOPES)), title="Annans", idempotency_key=_key()
    )
    with browser(app) as client:
        sign_in(client, app, owner_id)
        assert tool(client, "get_task", {"task_id": str(theirs.id)})[0] == 404
        assert tool(client, "list_tasks", {})[1]["structured"]["tasks"] == []


# --- group approval and tickets ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_browser_is_a_desktop_and_its_decisions_say_so() -> None:
    app = web_app()
    user_id = web_owner(app)
    claude = _claude(app, user_id)
    async with claude.client:
        run_id = await _run_of_keeps(claude, 4)
    with browser(app) as client:
        sign_in(client, app, user_id)
        # Whatever the page says it is.
        read = _chapter(client, run_id, surface="other")
        shown, tickets = read["structured"], read["tickets"]
        assert shown["surface"] == "desktop" and shown["group"] is not None
        status, approved = tool(client, "approve_triage_group", _group_args(shown, tickets), _key())
        assert status == 200, approved
        status, _ = tool(
            client,
            "undo_triage_decision",
            {
                "decision_id": approved["structured"]["decision"]["id"],
                "expected_version": approved["structured"]["decision"]["version"],
                TICKET_ARGUMENT: approved["tickets"][
                    f"undo_triage_decision:{approved['structured']['decision']['id']}"
                ],
            },
            _key(),
        )
        assert status == 200
        read = _chapter(client, run_id)
        row = read["structured"]["rows"][0]
        arguments = decision_args(row, decide_ticket(read["tickets"], row))
        key = arguments.pop("idempotency_key")
        assert tool(client, "decide_triage_item", arguments, key)[0] == 200
    assert _surfaces(app) == [("group", "browser"), ("single", "browser")]


@pytest.mark.asyncio
async def test_a_ticket_of_the_browser_and_one_of_claude_are_not_each_others() -> None:
    app = web_app()
    user_id = web_owner(app)
    claude = _claude(app, user_id)
    with browser(app) as client:
        sign_in(client, app, user_id)
        async with claude.client:
            run_id = await _run_of_keeps(claude)
            theirs, their_tickets = await chapter(claude, run_id, "stays")
            read = _chapter(client, run_id)
            mine, my_tickets = read["structured"], read["tickets"]
            assert my_tickets[group_key(mine)] != their_tickets[group_key(theirs)]
            # The browser's ticket in Claude.
            result: CallToolResult = await claude.client.call_tool(
                "approve_triage_group", group_args(mine, my_tickets), raise_on_error=False
            )
            assert result.is_error and result.structured_content is not None
            assert result.structured_content["code"] == "forbidden"
            # Claude's ticket in the browser.
            status, refused = tool(
                client, "approve_triage_group", _group_args(theirs, their_tickets), _key()
            )
            assert status == 403 and refused["code"] == "forbidden"
            # Another browser session of the same owner.
            with browser(app) as other:
                sign_in(other, app, user_id)
                status, refused = tool(
                    other, "approve_triage_group", _group_args(mine, my_tickets), _key()
                )
                assert status == 403 and refused["code"] == "forbidden"
            assert _surfaces(app) == []
            # A group approved in Claude is recorded as a Claude desktop.
            approved = await claude.client.call_tool(
                "approve_triage_group", group_args(theirs, their_tickets)
            )
            assert not approved.is_error
    assert _surfaces(app) == [("group", "claude_desktop")]


@pytest.mark.asyncio
async def test_a_single_row_decided_in_claude_says_nothing_of_the_screen() -> None:
    app = web_app()
    claude = _claude(app, web_owner(app))
    async with claude.client:
        run_id = await _run_of_keeps(claude, 1)
        shown, tickets = await chapter(claude, run_id, "stays", surface="other")
        row = shown["rows"][0]
        result = await claude.client.call_tool(
            "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        assert not result.is_error
    assert _surfaces(app) == [("single", None)]


# --- what a refusal says (the page draws the same views as Claude's app) --------------------------

_DECISION_REASONS = (
    "app_only",
    "changed_since_decision",
    *(reason for reason in get_args(SidekickErrorReason) if reason.startswith("triage_")),
)


@pytest.mark.parametrize("reason", _DECISION_REASONS)
def test_the_browser_is_told_why_a_decision_was_refused_and_a_phone_as_before(
    reason: str,
) -> None:
    code = "forbidden" if reason == "app_only" else "conflict"
    rows = ({"item_id": str(uuid4()), "why": "row_changed"},)
    refusal = ToolRefusal(code, reason, rows)
    web = web_refusal_problem(refusal)
    assert (web.code, web.reason, web.extra) == (code, reason, {"stopped_rows": list(rows)})
    phone = refusal_problem(refusal)
    assert (phone.code, phone.reason, phone.extra) == (code, None, None)


def test_only_a_closed_reason_reaches_the_browser() -> None:
    assert web_refusal_problem(ToolRefusal("forbidden")).reason is None
    assert web_refusal_problem(ToolRefusal("conflict", "Ring tandläkaren")).reason is None


@pytest.mark.asyncio
async def test_a_group_undo_that_is_stopped_names_the_rows_that_stopped_it() -> None:
    app = web_app()
    user_id = web_owner(app)
    claude = _claude(app, user_id)
    async with claude.client:
        tasks = [claude.task(f"Row {number}") for number in range(3)]
        run_id = await ready_run(claude, {task.title: _KEEP for task in tasks})
    with browser(app) as client:
        sign_in(client, app, user_id)
        read = _chapter(client, run_id)
        shown = read["structured"]
        status, approved = tool(
            client, "approve_triage_group", _group_args(shown, read["tickets"]), _key()
        )
        assert status == 200, approved
        decision = approved["structured"]["decision"]
        task_id = str(tasks[0].id)
        changed = next(row for row in shown["rows"] if row["task"]["title"] == tasks[0].title)
        status, task = tool(client, "get_task", {"task_id": task_id})
        assert status == 200, task
        status, updated = tool(
            client,
            "update_task",
            {
                "task_id": task_id,
                "version": task["structured"]["task"]["version"],
                "changes": {"title": "Changed after the approval"},
            },
            _key(),
        )
        assert status == 200, updated
        status, refused = tool(
            client,
            "undo_triage_decision",
            {
                "decision_id": decision["id"],
                "expected_version": decision["version"],
                TICKET_ARGUMENT: approved["tickets"][f"undo_triage_decision:{decision['id']}"],
            },
            _key(),
        )
        assert status == 409, refused
        assert refused["reason"] == "changed_since_decision"
        assert [row["item_id"] for row in refused["stopped_rows"]] == [changed["item_id"]]
        assert set(refused["stopped_rows"][0]) == {"item_id", "why"}
        # A ticket that does not hold is told apart from any other refusal.
        status, spent = tool(
            client, "approve_triage_group", _group_args(shown, read["tickets"]), _key()
        )
        assert status == 403 and spent["reason"] == "app_only"
