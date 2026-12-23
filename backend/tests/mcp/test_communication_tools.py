"""The Communications tools through a real FastMCP client and a real database.

The owner and Claude work on the same matters and drafts: separate versions, a stale version is a
conflict, the model may move at most three matters to another state per call, the open room polls
what changed, a matter goes to the trash with its draft, and no text of a matter or a draft reaches
a log, an audit row or a replay record. The clock is fixed so the day and the poll are exact.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastmcp import Client
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.communications import application as communications_application
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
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
TITLE = "SENTINEL-TITLE reply to the supplier"
NOTE = "SENTINEL-NOTE waiting for their price"
BODY = "SENTINEL-BODY thank you, we accept the offer"
LABEL = "SENTINEL-LABEL Anna, e-mail"
WRITES = {
    "save_communication_items",
    "save_communication_draft",
    "move_to_trash",
    "restore_from_trash",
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
    owner_id: UUID
    claude: Actor
    stranger: Actor
    reader: Actor


def _world() -> World:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("comm-owner", "Comm Owner")
    other = container.auth.provision_user("comm-other", "Comm Other")
    clock = FixedClock(NOON)
    container.communications.clock = clock
    container.lifecycle.clock = clock
    both = frozenset({"communications:read", "communications:write"})
    claude = Actor(owner, both | {"contacts:read", "contacts:write"})
    return World(
        container,
        SwitchableServer.build(container, claude),
        clock,
        owner,
        claude=claude,
        stranger=Actor(other, both),
        reader=Actor(owner, frozenset({"communications:read"})),
    )


async def _call(
    world: World, actor: Actor, name: str, /, app: bool = False, **arguments: Any
) -> CallToolResult:
    if "idempotency_key" not in arguments and name in WRITES:
        arguments["idempotency_key"] = f"comm-{uuid4().hex}"
    async with world.server.client(actor) as client:
        return await client.call_tool(
            name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
        )


async def _ok(
    world: World, actor: Actor, name: str, /, app: bool = False, **arguments: Any
) -> dict[str, Any]:
    result = await _call(world, actor, name, app, **arguments)
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    return result.structured_content


def _code(result: CallToolResult) -> str:
    assert result.is_error and result.structured_content is not None
    return str(result.structured_content["code"])


async def _create(world: World, *rows: dict[str, Any], app: bool = False) -> list[dict[str, Any]]:
    saved = await _ok(
        world,
        world.claude,
        "save_communication_items",
        app,
        items=[{"changes": row} for row in rows],
    )
    return [entry["item"] for entry in saved["items"]]


async def _draft(world: World, item: dict[str, Any], **fields: Any) -> dict[str, Any]:
    saved = await _ok(world, world.claude, "save_communication_draft", item_id=item["id"], **fields)
    return saved["draft"]


# --- the room is opt-in ------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_room_and_its_tools_are_absent_unless_the_instance_names_it() -> None:
    settings = make_settings().model_copy(update={"enabled_rooms": DEFAULT_ENABLED_ROOMS})
    server = create_mcp_server(create_container(settings, database_factory()), enable_auth=False)
    names = {tool.name for tool in await server.list_tools()}
    assert not names & {
        "get_communications",
        "get_communication_item",
        "save_communication_items",
        "save_communication_draft",
        "poll_communications",
    }
    assert "get_start" in names


@pytest.mark.asyncio
@pytest.mark.integration
async def test_only_the_poll_and_the_owners_decision_are_app_only_for_the_host() -> None:
    world = _world()
    async with world.server.client(world.claude) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}
    assert {"get_communications", "get_communication_item"} <= set(listed)
    visibility = {
        name: (tool.meta or {}).get("ui", {}).get("visibility", [])
        for name, tool in listed.items()
        if name.endswith(("communications", "communication_item", "communication_draft"))
        or name == "save_communication_items"
    }
    assert visibility.pop("poll_communications") == ["app"]
    assert visibility.pop("decide_communication_draft") == ["app"]
    assert all("app" not in value for value in visibility.values())


# --- matters -----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_matters_are_created_listed_counted_and_changed_at_their_version() -> None:
    world = _world()
    created = await _create(
        world,
        {"title": TITLE, "note": NOTE, "attention": "needs_reply", "responsibility": "me"},
        {"title": "Chase the invoice", "attention": "needs_follow_up", "responsibility": "other"},
    )

    assert [(item["version"], item["created_by"], item["state"]) for item in created] == [
        (1, "assistant", "open"),
        (1, "assistant", "open"),
    ]
    queue = await _ok(world, world.claude, "get_communications")
    assert {item["id"] for item in queue["items"]} == {item["id"] for item in created}
    counts = queue["counts"]
    assert counts["open_total"] == 2
    assert counts["open_by_attention"]["needs_reply"] == 1
    assert counts["open_by_responsibility"]["other"] == 1
    assert queue["poll_cursor"]
    # The server clock in UTC, so a card can say how old what it shows is.
    assert datetime.fromisoformat(queue["issued_at"]) == NOON
    assert queue["issued_at"].endswith(("Z", "+00:00"))
    assert all("note" not in item for item in queue["items"])

    changed = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": created[0]["id"],
                "expected_version": 1,
                "changes": {"attention": "needs_decision"},
            }
        ],
    )
    assert changed["items"][0]["outcome"] == "updated"
    assert changed["items"][0]["item"]["version"] == 2

    same = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": created[0]["id"],
                "expected_version": 2,
                "changes": {"attention": "needs_decision"},
            }
        ],
    )
    assert same["items"][0]["outcome"] == "unchanged"
    assert same["items"][0]["item"]["version"] == 2


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_stale_or_missing_version_is_refused_and_nothing_is_overwritten() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    row = {"item_id": item["id"], "changes": {"title": "Changed"}}

    missing = await _call(world, world.claude, "save_communication_items", items=[row])
    assert _code(missing) == "validation_error"

    stale = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{**row, "expected_version": 7}],
    )
    assert _code(stale) == "conflict"
    assert stale.structured_content is not None
    assert stale.structured_content["reason"] == "stale_version"
    # The refusal names the version the matter has now (a bare number, no text), so the room can
    # read once and retry.
    assert stale.structured_content["current_version"] == item["version"]
    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    assert detail["item"]["title"] == TITLE


@pytest.mark.asyncio
@pytest.mark.integration
async def test_ten_matters_are_created_in_one_call_and_eleven_are_refused() -> None:
    world = _world()
    ten = await _create(world, *({"title": f"Matter {n}"} for n in range(10)))
    assert len(ten) == 10
    refused = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{"changes": {"title": f"Extra {n}"}} for n in range(11)],
    )
    assert refused.is_error
    queue = await _ok(world, world.claude, "get_communications")
    assert queue["counts"]["open_total"] == 10


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_deferred_matter_needs_its_day_and_is_open_again_when_the_day_comes() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})

    bare = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{"item_id": item["id"], "expected_version": 1, "changes": {"state": "deferred"}}],
    )
    assert _code(bare) == "validation_error"

    deferred = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": 1,
                "changes": {"state": "deferred", "deferred_until": "2026-12-03"},
            }
        ],
    )
    assert deferred["items"][0]["item"]["state"] == "deferred"
    default = await _ok(world, world.claude, "get_communications")
    assert default["counts"]["deferred"] == 1 and default["counts"]["open_total"] == 0

    world.clock.current = NOON + timedelta(days=3)
    later = await _ok(world, world.claude, "get_communications")
    assert later["items"][0]["state"] == "open"
    assert later["counts"]["open_total"] == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_model_moves_three_matters_to_another_state_per_call_and_the_app_any_number() -> (
    None
):
    world = _world()
    items = await _create(world, *({"title": f"Matter {n}"} for n in range(5)))

    def resolve(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {"item_id": item["id"], "expected_version": 1, "changes": {"state": "resolved"}}
            for item in rows
        ]

    refused = await _call(world, world.claude, "save_communication_items", items=resolve(items[:4]))
    assert _code(refused) == "validation_error"
    unchanged = await _ok(world, world.claude, "get_communications")
    assert unchanged["counts"]["open_total"] == 5

    allowed = await _ok(world, world.claude, "save_communication_items", items=resolve(items[:3]))
    assert [entry["outcome"] for entry in allowed["items"]] == ["updated"] * 3

    by_app = await _ok(
        world, world.claude, "save_communication_items", True, items=resolve(items[3:])
    )
    assert len(by_app["items"]) == 2
    # Matters the model did not move to another state do not count, whatever else it changes.
    [other] = await _create(world, {"title": "Another"})
    await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": other["id"],
                "expected_version": 1,
                "changes": {"attention": "fyi", "state": "open"},
            }
        ],
    )


# --- drafts ------------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_draft_has_its_own_version_and_never_raises_the_matters() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    before = (await _ok(world, world.claude, "get_communication_item", item_id=item["id"]))["item"]
    world.clock.current = NOON + timedelta(minutes=5)

    created = await _draft(world, item, body=BODY, destination={"label": LABEL})
    assert (created["version"], created["state"], created["last_edited_by"]) == (
        1,
        "editing",
        "assistant",
    )
    assert created["destination"] == {
        "label": LABEL,
        "provider": None,
        "account_label": None,
        "delivery_mode": "send",
    }
    assert len(created["digest"]) == 64 and created["body_length"] == len(BODY)

    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    assert detail["item"]["version"] == before["version"]
    assert detail["item"]["changed_at"] > before["changed_at"]
    assert [draft["body"] for draft in detail["drafts"]] == [BODY]
    assert detail["drafts"][0]["digest"] == created["digest"]

    updated = await _ok(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=created["id"],
        expected_version=1,
        body=BODY + " and thanks",
    )
    assert updated["draft"]["version"] == 2
    assert updated["draft"]["digest"] != created["digest"]
    assert updated["item_version"] == before["version"]

    same = await _ok(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=created["id"],
        expected_version=2,
        body=BODY + " and thanks",
    )
    assert same["outcome"] == "unchanged"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_draft_that_exists_is_changed_only_at_its_version_and_text_resets_review() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    draft = await _draft(world, item, body="First", state="ready_for_review")
    assert draft["state"] == "ready_for_review"

    blind = await _call(world, world.claude, "save_communication_draft", item_id=item["id"])
    assert _code(blind) == "validation_error"
    stale = await _call(
        world,
        world.claude,
        "save_communication_draft",
        item_id=item["id"],
        expected_version=9,
        body="Overwrite",
    )
    assert _code(stale) == "conflict"
    assert stale.structured_content is not None
    assert stale.structured_content["current_version"] == draft["version"]
    assert "SENTINEL" not in json.dumps(stale.structured_content)
    both = await _call(
        world,
        world.claude,
        "save_communication_draft",
        item_id=item["id"],
        draft_id=draft["id"],
        expected_version=1,
    )
    assert _code(both) == "validation_error"

    edited = await _ok(
        world,
        world.claude,
        "save_communication_draft",
        item_id=item["id"],
        expected_version=1,
        body="Second",
    )
    assert edited["draft"]["state"] == "editing"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_refused_hidden_character_is_named_to_the_model_and_the_text_is_not() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})

    async def refusal(**fields: Any) -> str:
        refused = await _call(
            world, world.claude, "save_communication_draft", item_id=item["id"], **fields
        )
        assert _code(refused) == "validation_error"
        return " ".join(block.text for block in refused.content if block.type == "text")

    body = await refusal(body="I will pay\u200b 100\u202e kr")
    assert "body: remove the invisible characters" in body
    assert "U+200B ZERO WIDTH SPACE, U+202E RIGHT-TO-LEFT OVERRIDE" in body
    assert "pay" not in body and "\u200b" not in body and "\u202e" not in body

    to = {"provider": "gmail", "recipients": ["anna\u200b@example.test"]}
    recipients = await refusal(body="Hi", destination=to)
    assert "recipients: remove the invisible characters U+200B ZERO WIDTH SPACE" in recipients
    assert "anna" not in recipients
    subject = await refusal(
        body="Hi", destination={**to, "recipients": ["a@example.test"], "subject": "Fee\u2060"}
    )
    assert "subject: remove the invisible characters U+2060 WORD JOINER" in subject
    assert "Fee" not in subject


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_cancelled_draft_is_closed_and_a_new_one_can_follow() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    first = await _draft(world, item, body="First")
    cancelled = await _ok(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=first["id"],
        expected_version=1,
        state="cancelled",
    )
    assert cancelled["draft"]["closed_at"] is not None

    reopen = await _call(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=first["id"],
        expected_version=2,
        body="Again",
    )
    assert reopen.is_error
    second = await _draft(world, item, body="Second")
    assert second["id"] != first["id"]

    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    assert [draft["id"] for draft in detail["drafts"]] == [second["id"], first["id"]]
    assert detail["item"]["draft"]["id"] == second["id"]


# --- the poll ----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_poll_reports_changes_since_its_cursor_without_any_draft_text() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    start = await _ok(world, world.claude, "poll_communications", True)
    assert start["items"] == [] and start["drafts"] == [] and start["resync"] is False

    world.clock.current = NOON + timedelta(seconds=4)
    draft = await _draft(world, item, body=BODY)
    polled = await _ok(world, world.claude, "poll_communications", True, cursor=start["cursor"])

    assert [row["id"] for row in polled["items"]] == [item["id"]]
    assert polled["items"][0]["version"] == item["version"]
    assert [row["id"] for row in polled["drafts"]] == [draft["id"]]
    assert polled["drafts"][0]["digest"] == draft["digest"]
    assert BODY not in json.dumps(polled)
    assert polled["cursor"] != start["cursor"]

    # The poll looks a few seconds back from its cursor, so a quiet poll comes one after the next.
    world.clock.current = NOON + timedelta(seconds=60)
    again = await _ok(world, world.claude, "poll_communications", True, cursor=polled["cursor"])
    world.clock.current = NOON + timedelta(seconds=120)
    quiet = await _ok(world, world.claude, "poll_communications", True, cursor=again["cursor"])
    assert quiet["items"] == [] and quiet["drafts"] == [] and quiet["removed"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_poll_names_a_trashed_matter_as_removed_and_a_restored_one_as_changed() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    await _draft(world, item, body=BODY)
    start = await _ok(world, world.claude, "poll_communications", True)

    world.clock.current = NOON + timedelta(seconds=4)
    trashed = await _ok(
        world,
        world.claude,
        "move_to_trash",
        kind="communication_item",
        record_id=item["id"],
        version=item["version"],
    )
    after_trash = await _ok(
        world, world.claude, "poll_communications", True, cursor=start["cursor"]
    )
    assert after_trash["removed"] == [item["id"]]
    assert after_trash["items"] == [] and after_trash["drafts"] == []
    gone = await _call(world, world.claude, "get_communication_item", item_id=item["id"])
    assert _code(gone) == "not_found"
    assert (await _ok(world, world.claude, "get_communications"))["items"] == []

    world.clock.current = NOON + timedelta(seconds=8)
    await _ok(
        world,
        world.claude,
        "restore_from_trash",
        kind="communication_item",
        record_id=item["id"],
        version=trashed["version"],
    )
    after_restore = await _ok(
        world, world.claude, "poll_communications", True, cursor=after_trash["cursor"]
    )
    assert [row["id"] for row in after_restore["items"]] == [item["id"]]
    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    assert detail["drafts"][0]["body"] == BODY


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_item_read_carries_the_server_clock_of_that_read() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    world.clock.current = NOON + timedelta(minutes=7)

    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])

    # The clock that decides which context rows live is the one the room is told, in UTC.
    assert datetime.fromisoformat(detail["server_now"]) == world.clock.current
    assert detail["server_now"].endswith(("Z", "+00:00"))
    # It sits at the top level of the answer, beside `item` and `drafts`, not inside the matter.
    assert set(detail) == {"item", "drafts", "server_now"}
    assert "server_now" not in detail["item"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_too_many_changes_ask_the_room_to_read_again(monkeypatch: pytest.MonkeyPatch) -> None:
    world = _world()
    monkeypatch.setattr(communications_application, "POLL_LIMIT", 2)
    start = await _ok(world, world.claude, "poll_communications", True)
    world.clock.current = NOON + timedelta(seconds=4)
    await _create(world, *({"title": f"Matter {n}"} for n in range(3)))

    polled = await _ok(world, world.claude, "poll_communications", True, cursor=start["cursor"])

    assert polled["resync"] is True
    assert polled["items"] == [] and polled["drafts"] == []
    assert polled["counts"]["open_total"] == 3


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_poll_cursor_of_another_owner_or_a_forged_one_is_refused() -> None:
    world = _world()
    mine = await _ok(world, world.claude, "poll_communications", True)
    theirs = await _call(world, world.stranger, "poll_communications", True, cursor=mine["cursor"])
    forged = await _call(world, world.claude, "poll_communications", True, cursor="forged")
    assert _code(theirs) == "validation_error"
    assert _code(forged) == "validation_error"


# --- who may, and whose -------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_scopes_and_owners_are_enforced() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    await _draft(world, item, body=BODY)

    read_only = await _call(
        world, world.reader, "save_communication_items", items=[{"changes": {"title": "No"}}]
    )
    assert _code(read_only) == "forbidden"
    no_scope = Actor(world.owner_id, frozenset({"tasks:read"}))
    for name, arguments in (
        ("get_communications", {}),
        ("get_communication_item", {"item_id": item["id"]}),
        ("poll_communications", {}),
    ):
        assert _code(await _call(world, no_scope, name, **arguments)) == "forbidden"

    foreign = await _call(world, world.stranger, "get_communication_item", item_id=item["id"])
    assert _code(foreign) == "not_found"
    foreign_write = await _call(
        world,
        world.stranger,
        "save_communication_items",
        items=[{"item_id": item["id"], "expected_version": 1, "changes": {"title": "Mine"}}],
    )
    assert _code(foreign_write) == "not_found"
    foreign_draft = await _call(
        world,
        world.stranger,
        "save_communication_draft",
        item_id=item["id"],
        expected_version=1,
        body="Mine",
    )
    assert _code(foreign_draft) == "not_found"
    assert (await _ok(world, world.stranger, "get_communications"))["items"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_link_to_another_owners_contact_is_refused() -> None:
    world = _world()
    contact = await _ok(
        world,
        Actor(world.stranger.user_id, world.claude.scopes),
        "create_contact",
        display_name="Not yours",
        idempotency_key=f"comm-{uuid4().hex}",
    )
    mine = await _ok(
        world,
        world.claude,
        "create_contact",
        display_name="Mine",
        idempotency_key=f"comm-{uuid4().hex}",
    )

    refused = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{"changes": {"title": TITLE, "contact_id": contact["contact"]["id"]}}],
    )
    assert _code(refused) == "not_found"
    linked = await _create(world, {"title": TITLE, "contact_id": mine["contact"]["id"]})
    assert linked[0]["contact_id"] == mine["contact"]["id"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_same_key_replays_once_and_a_changed_request_with_it_is_refused() -> None:
    world = _world()
    key = f"comm-{uuid4().hex}"
    args = {"items": [{"changes": {"title": TITLE}}], "idempotency_key": key}
    first = await _ok(world, world.claude, "save_communication_items", **args)
    second = await _ok(world, world.claude, "save_communication_items", **args)
    assert second["items"][0]["item"]["id"] == first["items"][0]["item"]["id"]
    assert (await _ok(world, world.claude, "get_communications"))["counts"]["open_total"] == 1

    changed = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{"changes": {"title": "Another"}}],
        idempotency_key=key,
    )
    assert _code(changed) == "conflict"


# --- privacy -----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_text_of_a_matter_or_draft_reaches_a_log_audit_row_or_replay_record(
    all_logs: _Collector,
) -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE, "note": NOTE})
    draft = await _draft(world, item, body=BODY, destination={"label": LABEL})
    await _ok(world, world.claude, "get_communications")
    await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    await _ok(world, world.claude, "poll_communications", True)
    await _ok(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=1,
        body=BODY + "!",
    )
    await _call(world, world.stranger, "get_communication_item", item_id=item["id"])
    await _ok(
        world,
        world.claude,
        "move_to_trash",
        kind="communication_item",
        record_id=item["id"],
        version=item["version"],
    )

    rendered = all_logs.rendered()
    assert all(record.exc_info is None for record in all_logs.records)
    with world.container.session_factory.begin() as session:
        audit = session.execute(
            text("SELECT string_agg(t::text, ' ') FROM sidekick.audit_events t")
        ).scalar_one()
        replays = session.execute(
            text(
                "SELECT coalesce(string_agg(result::text, ' '), '') "
                "FROM sidekick.idempotency_operations"
            )
        ).scalar_one()
        events = session.execute(
            text("SELECT coalesce(string_agg(t::text, ' '), '') FROM sidekick.domain_events t")
        ).scalar_one()
    for sentinel in (TITLE, NOTE, BODY, LABEL):
        assert sentinel not in rendered
        assert sentinel not in audit
        assert sentinel not in replays
        assert sentinel not in events
    assert "communication_draft.created" in audit


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_matter_is_not_in_search_the_brief_or_the_change_list() -> None:
    world = _world()
    everything = Actor(
        world.owner_id,
        frozenset(
            {
                "communications:read",
                "communications:write",
                "tasks:read",
                "projects:read",
                "contacts:read",
                "journal:read",
                "shopping:read",
            }
        ),
    )
    [item] = await _create(world, {"title": TITLE})
    await _draft(world, item, body=BODY)

    found = await _call(world, everything, "search", query="SENTINEL")
    brief = await _call(world, everything, "get_today_brief")
    changes = await _call(world, everything, "list_recent_changes")
    for result in (found, brief, changes):
        assert not result.is_error
        assert "SENTINEL" not in json.dumps(result.structured_content)
        assert all("SENTINEL" not in str(getattr(block, "text", "")) for block in result.content)
    async with Client(world.server.server) as client:
        assert "get_communications" in {tool.name for tool in await client.list_tools()}


# --- locks, bounds and tolerance -----------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_matter_is_locked_before_its_draft_on_both_paths(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    draft = await _draft(world, item, body="First")
    store = world.container.communications.store
    seen: list[str] = []

    def spy(name: str) -> Any:
        original = getattr(store, name)

        def call(*args: Any, **kwargs: Any) -> Any:
            if kwargs.get("lock"):
                seen.append(name)
            return original(*args, **kwargs)

        return call

    for name in ("get_item", "get_draft", "open_draft"):
        monkeypatch.setattr(store, name, spy(name))

    await _ok(
        world,
        world.claude,
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=1,
        body="By id",
    )
    by_draft = list(seen)
    seen.clear()
    await _ok(
        world,
        world.claude,
        "save_communication_draft",
        item_id=item["id"],
        expected_version=2,
        body="By matter",
    )

    assert by_draft[0] == "get_item" and "get_draft" in by_draft
    assert seen[0] == "get_item" and "open_draft" in seen


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_closed_drafts_of_a_matter_are_bounded_and_the_oldest_go_first() -> None:
    world = _world()
    [item] = await _create(world, {"title": TITLE})
    first_id = None
    for number in range(23):
        world.clock.current = NOON + timedelta(minutes=number)
        draft = await _draft(world, item, body=f"Draft {number}")
        first_id = first_id or draft["id"]
        if number < 22:
            await _ok(
                world,
                world.claude,
                "save_communication_draft",
                draft_id=draft["id"],
                expected_version=1,
                state="cancelled",
            )

    with world.container.session_factory.begin() as session:
        rows = session.execute(
            text(
                "SELECT count(*) FILTER (WHERE closed_at IS NOT NULL), "
                "count(*) FILTER (WHERE closed_at IS NULL), "
                "count(*) FILTER (WHERE id = :first) "
                "FROM sidekick.communication_drafts"
            ),
            {"first": first_id},
        ).one()
    assert tuple(rows) == (20, 1, 0)
    detail = await _ok(world, world.claude, "get_communication_item", item_id=item["id"])
    assert [draft["body"] for draft in detail["drafts"]] == ["Draft 22", "Draft 21"]
    queue = await _ok(world, world.claude, "get_communications")
    assert queue["items"][0]["draft"]["id"] == detail["drafts"][0]["id"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_stored_value_this_build_does_not_know_does_not_break_the_queue() -> None:
    world = _world()
    items = await _create(world, {"title": TITLE}, {"title": "Fine"}, {"title": "Odd state"})
    with world.container.session_factory.begin() as session:
        session.execute(
            text(
                "UPDATE sidekick.communication_items SET attention = 'from_the_future' "
                "WHERE id = :id"
            ),
            {"id": items[0]["id"]},
        )
        session.execute(
            text("UPDATE sidekick.communication_items SET state = 'archived' WHERE id = :id"),
            {"id": items[2]["id"]},
        )

    queue = await _ok(world, world.claude, "get_communications", states=["open"])
    by_id = {row["id"]: row for row in queue["items"]}
    assert by_id[items[0]["id"]]["attention"] == "unknown"
    assert items[1]["id"] in by_id
    detail = await _ok(world, world.claude, "get_communication_item", item_id=items[2]["id"])
    assert detail["item"]["state"] == "open"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_poll_is_refused_by_name_without_the_apps_proof() -> None:
    world = _world()
    refused = await _call(world, world.claude, "poll_communications")
    assert refused.is_error


# --- links name the records they point to -------------------------------------------------------

FULL = frozenset(
    {
        "communications:read",
        "communications:write",
        "contacts:read",
        "contacts:write",
        "projects:read",
        "projects:write",
        "tasks:read",
        "tasks:write",
        "lifecycle:write",
    }
)


async def _records(world: World, actor: Actor, tag: str) -> dict[str, str]:
    """A contact, a project and a task of the actor's owner, each named after `tag`."""

    async def make(tool: str, **arguments: Any) -> dict[str, Any]:
        return await _ok(world, actor, tool, idempotency_key=f"comm-{uuid4().hex}", **arguments)

    domain = await make("create_domain", name=f"Domain {tag}")
    project = await make("create_project", domain_id=domain["domain"]["id"], title=f"Project {tag}")
    task = await make("create_task", title=f"Task {tag}")
    contact = await make("create_contact", display_name=f"Contact {tag}")
    return {
        "contact_id": contact["contact"]["id"],
        "project_id": project["project"]["id"],
        "task_id": task["task"]["id"],
    }


async def _trash_task(world: World, actor: Actor, task_id: str) -> None:
    task = (await _ok(world, actor, "get_task", task_id=task_id))["task"]
    await _ok(
        world,
        actor,
        "move_to_trash",
        kind="task",
        record_id=task["id"],
        version=task["version"],
    )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_links_carry_the_title_of_the_linked_record_in_every_read() -> None:
    world = _world()
    actor = Actor(world.owner_id, FULL)
    links = await _records(world, actor, "own")
    [item] = await _create(world, {"title": TITLE, **links})
    assert item["task_title"] is None  # world.claude may not read tasks or projects

    detail = await _ok(world, actor, "get_communication_item", item_id=item["id"])
    assert detail["item"]["contact_name"] == "Contact own"
    assert detail["item"]["project_title"] == "Project own"
    assert detail["item"]["task_title"] == "Task own"
    [row] = (await _ok(world, actor, "get_communications"))["items"]
    assert (row["contact_name"], row["project_title"], row["task_title"]) == (
        "Contact own",
        "Project own",
        "Task own",
    )
    saved = await _ok(
        world,
        actor,
        "save_communication_items",
        items=[{"item_id": item["id"], "expected_version": 1, "changes": {"title": "Again"}}],
    )
    assert saved["items"][0]["item"]["task_title"] == "Task own"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_title_needs_the_read_scope_of_its_kind_and_a_trashed_record_has_none() -> None:
    world = _world()
    actor = Actor(world.owner_id, FULL)
    links = await _records(world, actor, "own")
    [item] = await _create(world, {"title": TITLE, **links})

    only_tasks = Actor(world.owner_id, frozenset({"communications:read", "tasks:read"}))
    seen = (await _ok(world, only_tasks, "get_communication_item", item_id=item["id"]))["item"]
    assert (seen["contact_name"], seen["project_title"]) == (None, None)
    assert seen["task_title"] == "Task own"
    # The id stays: the room falls back to the kind's own label.
    assert seen["contact_id"] == links["contact_id"]

    plain = Actor(world.owner_id, frozenset({"communications:read"}))
    bare = (await _ok(world, plain, "get_communication_item", item_id=item["id"]))["item"]
    assert (bare["contact_name"], bare["project_title"], bare["task_title"]) == (None,) * 3

    await _trash_task(world, actor, links["task_id"])
    after = (await _ok(world, actor, "get_communication_item", item_id=item["id"]))["item"]
    assert after["task_title"] is None
    assert after["task_id"] == links["task_id"]
    assert after["contact_name"] == "Contact own"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_link_to_another_owners_or_a_trashed_record_is_refused_in_every_kind() -> None:
    world = _world()
    mine = Actor(world.owner_id, FULL)
    theirs = Actor(world.stranger.user_id, FULL)
    foreign = await _records(world, theirs, "foreign")
    own = await _records(world, mine, "own")
    [item] = await _create(world, {"title": TITLE})

    for field, value in foreign.items():
        refused = await _call(
            world,
            mine,
            "save_communication_items",
            items=[{"item_id": item["id"], "expected_version": 1, "changes": {field: value}}],
        )
        assert _code(refused) == "not_found", field
    current = (await _ok(world, mine, "get_communication_item", item_id=item["id"]))["item"]
    assert current["version"] == 1
    assert (current["contact_id"], current["project_id"], current["task_id"]) == (None,) * 3

    # The owner's own record, once in the trash, cannot be linked either.
    await _trash_task(world, mine, own["task_id"])
    gone = await _call(
        world,
        mine,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": 1,
                "changes": {"task_id": own["task_id"]},
            }
        ],
    )
    assert _code(gone) == "not_found"

    # A link is replaced and removed through the same call.
    swapped = await _ok(
        world,
        mine,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": 1,
                "changes": {"project_id": own["project_id"]},
            }
        ],
    )
    assert swapped["items"][0]["item"]["project_title"] == "Project own"
    cleared = await _ok(
        world,
        mine,
        "save_communication_items",
        items=[
            {"item_id": item["id"], "expected_version": 2, "changes": {}, "clear": ["project_id"]}
        ],
    )
    row = cleared["items"][0]["item"]
    assert row["project_id"] is None and row["project_title"] is None
