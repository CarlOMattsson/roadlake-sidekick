"""The priority tools through a real FastMCP client and a real database.

The board is one aggregate: a write names the version it read, a stale one is a conflict that says
the version now, the same key answers the same way, a tier never holds more than three, a link is
checked against the owner's own records and named only to a reader of that kind, and an automation
runner can neither read nor write it.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest

from sidekick.api.app import Container, create_container
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.settings import make_settings

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 1, 12, 0, tzinfo=ZONE)
WRITES = {"set_priorities", "move_to_trash"}
BOARD = frozenset({"priorities:read", "priorities:write"})
WORK = frozenset(
    {
        "projects:read",
        "projects:write",
        "contacts:read",
        "contacts:write",
        "tasks:read",
        "tasks:write",
    }
)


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


def _world() -> World:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("prio-owner", "Prio Owner")
    other = container.auth.provision_user("prio-other", "Prio Other")
    clock = FixedClock(NOON)
    container.priorities.clock = clock
    container.lifecycle.clock = clock
    claude = Actor(owner, BOARD | WORK | {"lifecycle:write"})
    return World(
        container,
        SwitchableServer.build(container, claude),
        clock,
        owner,
        claude,
        Actor(other, BOARD | WORK),
    )


async def _call(
    world: World, actor: Actor, name: str, /, app: bool = False, **arguments: Any
) -> Any:
    if "idempotency_key" not in arguments and name in WRITES:
        arguments["idempotency_key"] = f"prio-{uuid4().hex}"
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


def _error(result: Any) -> dict[str, Any]:
    assert result.is_error and result.structured_content is not None
    return result.structured_content


async def _set(
    world: World, version: int, *changes: dict[str, Any], app: bool = False, **extra: Any
) -> dict[str, Any]:
    return await _ok(
        world,
        world.claude,
        "set_priorities",
        app,
        expected_version=version,
        changes=list(changes),
        **extra,
    )


def _titles(board: dict[str, Any], tier: str) -> list[str]:
    return [row["title"] for row in board[tier]]


async def _filled(world: World) -> dict[str, Any]:
    return await _set(
        world,
        1,
        {"op": "add", "tier": "top", "title": "Finish the thesis"},
        {"op": "add", "tier": "top", "title": "Family dinners"},
        {"op": "add", "tier": "important", "title": "Learn Spanish"},
    )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_owner_who_never_wrote_has_an_empty_board_at_version_one() -> None:
    world = _world()
    board = await _ok(world, world.claude, "get_priorities")
    assert board["version"] == 1
    assert (board["top"], board["important"], board["not_now"]) == ([], [], [])
    assert "reviewed_at" not in board


@pytest.mark.asyncio
@pytest.mark.integration
async def test_up_to_three_changes_are_applied_at_once_and_the_version_moves_on() -> None:
    world = _world()
    saved = await _filled(world)
    assert saved["version"] == 2
    assert [entry["op"] for entry in saved["applied"]] == ["add", "add", "add"]
    assert _titles(saved, "top") == ["Finish the thesis", "Family dinners"]
    assert _titles(saved, "important") == ["Learn Spanish"]
    assert saved["reviewed_at"] is not None
    again = await _ok(world, world.claude, "get_priorities")
    assert again["version"] == 2 and _titles(again, "top") == _titles(saved, "top")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_call_with_four_changes_is_refused_by_the_schema() -> None:
    world = _world()
    changes = [{"op": "add", "tier": "top", "title": f"P{index}"} for index in range(4)]
    result = await _call(world, world.claude, "set_priorities", expected_version=1, changes=changes)
    assert result.is_error
    board = await _ok(world, world.claude, "get_priorities")
    assert board["version"] == 1 and board["top"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_stale_version_is_refused_with_the_current_one_and_changes_nothing() -> None:
    world = _world()
    await _filled(world)
    result = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": "Too late"}],
    )
    error = _error(result)
    assert error["reason"] == "stale_version" and error["current_version"] == 2
    board = await _ok(world, world.claude, "get_priorities")
    assert "Too late" not in _titles(board, "top")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_same_key_answers_the_same_and_another_payload_is_a_conflict() -> None:
    world = _world()
    change = {"op": "add", "tier": "top", "title": "Once"}
    first = await _set(world, 1, change, idempotency_key="prio-same-key")
    second = await _set(world, 1, change, idempotency_key="prio-same-key")
    assert [entry["op"] for entry in second["applied"]] == ["add"]
    assert second["applied"][0]["id"] == first["applied"][0]["id"]
    assert second["version"] == 2 and _titles(second, "top") == ["Once"]
    other = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": "Different"}],
        idempotency_key="prio-same-key",
    )
    assert _error(other)["code"] == "conflict"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_full_tier_is_refused_as_tier_full_and_replaces_id_makes_room() -> None:
    world = _world()
    full = await _set(
        world, 1, *({"op": "add", "tier": "top", "title": f"P{index}"} for index in range(3))
    )
    refused = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=2,
        changes=[{"op": "add", "tier": "top", "title": "Fourth"}],
    )
    error = _error(refused)
    assert error["reason"] == "tier_full" and "Fourth" not in error["message"]
    gives_way = full["top"][0]["id"]
    saved = await _set(
        world, 2, {"op": "add", "tier": "top", "title": "Fourth", "replaces_id": gives_way}
    )
    assert _titles(saved, "top") == ["P1", "P2", "Fourth"]
    assert [entry["op"] for entry in saved["applied"]] == ["remove", "add"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_null_note_or_interpretation_is_refused_and_an_empty_string_clears() -> None:
    world = _world()
    board = await _set(world, 1, {"op": "add", "tier": "top", "title": "A", "note": "N"})
    entry = board["top"][0]["id"]
    for field in ("note", "interpretation"):
        refused = await _call(
            world,
            world.claude,
            "set_priorities",
            expected_version=board["version"],
            changes=[{"op": "reword", "id": entry, field: None}],
        )
        assert refused.is_error


@pytest.mark.asyncio
@pytest.mark.integration
async def test_reword_reorder_move_remove_and_confirm() -> None:
    world = _world()
    board = await _filled(world)
    thesis, dinners = board["top"][0]["id"], board["top"][1]["id"]
    version = board["version"]
    board = await _set(
        world,
        version,
        {"op": "reorder", "id": dinners, "position": 1},
        {"op": "reword", "id": thesis, "title": "Finish the thesis draft", "note": "Due in March"},
        {"op": "move", "id": board["important"][0]["id"], "tier": "not_now"},
    )
    assert _titles(board, "top") == ["Family dinners", "Finish the thesis draft"]
    assert board["top"][1]["note"] == "Due in March"
    assert _titles(board, "not_now") == ["Learn Spanish"] and board["important"] == []
    moved = next(entry for entry in board["applied"] if entry["op"] == "move")
    assert moved["succeeded_by"] == board["not_now"][0]["id"]
    board = await _set(world, board["version"], {"op": "remove", "id": dinners}, {"op": "confirm"})
    assert _titles(board, "top") == ["Finish the thesis draft"]
    assert board["top"][0]["id"] == thesis


@pytest.mark.asyncio
@pytest.mark.integration
async def test_ended_priorities_are_the_history_newest_first() -> None:
    world = _world()
    board = await _filled(world)
    world.clock.current = NOON + timedelta(days=1)
    board = await _set(world, board["version"], {"op": "remove", "id": board["top"][0]["id"]})
    world.clock.current = NOON + timedelta(days=2)
    board = await _set(
        world, board["version"], {"op": "move", "id": board["important"][0]["id"], "tier": "top"}
    )
    shown = await _ok(world, world.claude, "get_priorities", include_history=True, limit=5)
    assert [(row["title"], row["ended_reason"]) for row in shown["history"]] == [
        ("Learn Spanish", "moved"),
        ("Finish the thesis", "removed"),
    ]
    assert shown["history"][0]["tier"] == "important"
    assert "history" not in await _ok(world, world.claude, "get_priorities")


async def _records(world: World) -> dict[str, Any]:
    """An area, a project, a contact and a task of the owner."""

    async def make(tool: str, **arguments: Any) -> dict[str, Any]:
        return await _ok(
            world, world.claude, tool, idempotency_key=f"prio-{uuid4().hex}", **arguments
        )

    domain = await make("create_domain", name="Studies")
    project = await make("create_project", domain_id=domain["domain"]["id"], title="Thesis")
    contact = await make("create_contact", display_name="Anna")
    task = await make("create_task", title="Call the landlord")
    return {
        "task": task["task"]["id"],
        "task_version": task["task"]["version"],
        "domain": domain["domain"]["id"],
        "project": project["project"]["id"],
        "project_version": project["project"]["version"],
        "contact": contact["contact"]["id"],
    }


def _ref(kind: str, record_id: str) -> dict[str, str]:
    return {"kind": kind, "id": record_id}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_links_the_assistant_sets_are_unverified_and_named_only_to_a_reader() -> None:
    world = _world()
    records = await _records(world)
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "The supplier mess",
            "interpretation": "The Thesis project and Anna",
            "links": [_ref("project", records["project"]), _ref("contact", records["contact"])],
        },
    )
    row = board["top"][0]
    assert row["interpretation"] == "The Thesis project and Anna"
    assert row["links"] == [
        {
            "kind": "project",
            "id": records["project"],
            "label": "Thesis",
            "trashed": False,
            "status": "unverified",
        },
        {
            "kind": "contact",
            "id": records["contact"],
            "label": "Anna",
            "trashed": False,
            "status": "unverified",
        },
    ]
    reader = Actor(world.owner_id, frozenset({"priorities:read"}))
    blind = (await _ok(world, reader, "get_priorities"))["top"][0]["links"]
    assert [link["status"] for link in blind] == ["unverified", "unverified"]
    assert all("label" not in link for link in blind)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_links_the_owner_sets_in_the_app_are_verified() -> None:
    world = _world()
    records = await _records(world)
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "Thesis",
            "links": [_ref("project", records["project"])],
        },
        app=True,
    )
    assert board["top"][0]["links"][0]["status"] == "verified"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_verify_link_confirms_a_link_and_a_new_title_takes_the_confirmation_back() -> None:
    world = _world()
    records = await _records(world)
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "The supplier mess",
            "links": [_ref("project", records["project"]), _ref("contact", records["contact"])],
        },
    )
    entry = board["top"][0]["id"]
    board = await _set(
        world,
        board["version"],
        {"op": "verify_link", "id": entry, "link": _ref("project", records["project"])},
    )
    assert [link["status"] for link in board["top"][0]["links"]] == ["verified", "unverified"]
    assert board["applied"][0]["op"] == "verify_link"

    board = await _set(world, board["version"], {"op": "reword", "id": entry, "note": "Context"})
    assert board["top"][0]["links"][0]["status"] == "verified"
    board = await _set(
        world, board["version"], {"op": "reword", "id": entry, "title": "The supplier problem"}
    )
    assert [link["status"] for link in board["top"][0]["links"]] == ["unverified", "unverified"]

    refused = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=board["version"],
        changes=[{"op": "verify_link", "id": entry, "link": _ref("domain", records["domain"])}],
    )
    assert _error(refused)["reason"] == "link_not_found"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_confirmation_lapses_when_the_project_is_completed_or_trashed() -> None:
    world = _world()
    records = await _records(world)
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "Thesis",
            "links": [_ref("project", records["project"])],
        },
        app=True,
    )
    assert board["top"][0]["links"][0]["status"] == "verified"

    done = await _ok(
        world,
        world.claude,
        "update_project",
        project_id=records["project"],
        version=records["project_version"],
        idempotency_key=f"prio-{uuid4().hex}",
        changes={"status": "completed"},
    )
    shown = (await _ok(world, world.claude, "get_priorities"))["top"][0]["links"][0]
    assert (shown["status"], shown["trashed"]) == ("unverified", False)

    reopened = await _ok(
        world,
        world.claude,
        "update_project",
        project_id=records["project"],
        version=done["project"]["version"],
        idempotency_key=f"prio-{uuid4().hex}",
        changes={"status": "active"},
    )
    again = (await _ok(world, world.claude, "get_priorities"))["top"][0]["links"][0]
    assert again["status"] == "verified"

    current = await _ok(world, world.claude, "get_priorities")
    assert current["version"] == board["version"]
    await _ok(
        world,
        world.claude,
        "move_to_trash",
        kind="project",
        record_id=records["project"],
        version=reopened["project"]["version"],
    )
    trashed = (await _ok(world, world.claude, "get_priorities"))["top"][0]["links"][0]
    assert (trashed["status"], trashed["trashed"]) == ("unverified", True)
    assert "label" not in trashed


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_priority_takes_at_most_three_links_and_relink_replaces_them() -> None:
    world = _world()
    records = await _records(world)
    four = [
        _ref("domain", records["domain"]),
        _ref("project", records["project"]),
        _ref("contact", records["contact"]),
        _ref("project", str(uuid4())),
    ]
    too_many = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": "A", "links": four}],
    )
    assert too_many.is_error
    board = await _set(world, 1, {"op": "add", "tier": "top", "title": "A", "links": four[:3]})
    assert len(board["top"][0]["links"]) == 3
    kept = four[1]
    relinked = await _set(
        world,
        board["version"],
        {"op": "verify_link", "id": board["top"][0]["id"], "link": kept},
        {"op": "relink", "id": board["top"][0]["id"], "links": [kept]},
    )
    assert [link["id"] for link in relinked["top"][0]["links"]] == [records["project"]]
    assert relinked["top"][0]["links"][0]["status"] == "verified"
    unlinked = await _set(
        world, relinked["version"], {"op": "relink", "id": relinked["top"][0]["id"]}
    )
    assert unlinked["top"][0]["links"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_link_to_a_missing_or_foreign_record_is_refused() -> None:
    world = _world()
    foreign = await _ok(
        world,
        world.stranger,
        "create_contact",
        display_name="Elsewhere",
        idempotency_key=f"prio-{uuid4().hex}",
    )
    for link in (
        _ref("project", str(uuid4())),
        _ref("contact", foreign["contact"]["id"]),
    ):
        result = await _call(
            world,
            world.claude,
            "set_priorities",
            expected_version=1,
            changes=[{"op": "add", "tier": "top", "title": "Link", "links": [link]}],
        )
        assert _error(result)["reason"] == "link_not_found"
    assert (await _ok(world, world.claude, "get_priorities"))["version"] == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_person_cannot_be_linked_from_not_now() -> None:
    world = _world()
    records = await _records(world)
    refused = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=1,
        changes=[
            {
                "op": "add",
                "tier": "not_now",
                "title": "Anna",
                "links": [_ref("domain", records["domain"]), _ref("contact", records["contact"])],
            }
        ],
    )
    assert _error(refused)["reason"] == "contact_not_in_not_now"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_interpretation_is_set_changed_and_cleared() -> None:
    world = _world()
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "Make sure nobody is blocked",
            "interpretation": "Team Y",
        },
    )
    entry = board["top"][0]["id"]
    board = await _set(
        world,
        board["version"],
        {"op": "reword", "id": entry, "interpretation": "Team Y's open tasks"},
    )
    assert board["top"][0]["interpretation"] == "Team Y's open tasks"
    board = await _set(world, board["version"], {"op": "reword", "id": entry, "interpretation": ""})
    assert "interpretation" not in board["top"][0]
    too_long = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=board["version"],
        changes=[{"op": "reword", "id": entry, "interpretation": "x" * 121}],
    )
    assert too_long.is_error


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_change_that_names_a_field_it_does_not_use_or_misses_one_is_refused() -> None:
    world = _world()
    for change in (
        {"op": "add", "tier": "top"},
        {"op": "remove", "id": str(uuid4()), "title": "x"},
        {"op": "reword", "id": str(uuid4())},
    ):
        result = await _call(
            world, world.claude, "set_priorities", expected_version=1, changes=[change]
        )
        assert _error(result)["code"] == "validation_error"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_whoever_wrote_a_priority_follows_the_source_of_the_call() -> None:
    world = _world()
    by_claude = await _set(world, 1, {"op": "add", "tier": "top", "title": "From Claude"})
    by_owner = await _set(
        world, by_claude["version"], {"op": "add", "tier": "top", "title": "From you"}, app=True
    )
    assert [row["written_by"] for row in by_owner["top"]] == ["claude", "you"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owner_has_a_board_of_their_own() -> None:
    world = _world()
    await _filled(world)
    theirs = await _ok(world, world.stranger, "get_priorities")
    assert theirs["version"] == 1 and theirs["top"] == []
    await _ok(
        world,
        world.stranger,
        "set_priorities",
        expected_version=1,
        changes=[{"op": "add", "tier": "top", "title": "Theirs"}],
    )
    mine = await _ok(world, world.claude, "get_priorities")
    assert "Theirs" not in _titles(mine, "top") and mine["version"] == 2


@pytest.mark.asyncio
@pytest.mark.integration
async def test_scopes_a_reader_cannot_write_and_a_runner_can_neither_read_nor_write() -> None:
    world = _world()
    await _filled(world)
    reader = Actor(world.owner_id, frozenset({"priorities:read"}))
    writer_only = Actor(world.owner_id, frozenset({"priorities:write"}))
    runner = Actor(world.owner_id, frozenset({"automation:run", "ai:run", "automation:read"}))
    change = [{"op": "add", "tier": "top", "title": "Nope"}]
    for actor, tool in (
        (reader, "set_priorities"),
        (writer_only, "set_priorities"),
        (runner, "set_priorities"),
        (runner, "get_priorities"),
        (writer_only, "get_priorities"),
    ):
        args: dict[str, Any] = (
            {"expected_version": 2, "changes": change} if tool == "set_priorities" else {}
        )
        result = await _call(world, actor, tool, **args)
        assert result.is_error, (tool, actor.scopes)
    assert (await _ok(world, reader, "get_priorities"))["version"] == 2


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_empty_note_clears_the_note() -> None:
    world = _world()
    board = await _set(
        world, 1, {"op": "add", "tier": "top", "title": "Thesis", "note": "Due in March"}
    )
    assert board["top"][0]["note"] == "Due in March"

    cleared = await _set(
        world, board["version"], {"op": "reword", "id": board["top"][0]["id"], "note": ""}
    )

    assert "note" not in cleared["top"][0]
    assert cleared["top"][0]["title"] == "Thesis"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_remove_link_takes_one_link_off_and_keeps_the_others_and_their_status() -> None:
    world = _world()
    records = await _records(world)
    project = _ref("project", records["project"])
    contact = _ref("contact", records["contact"])
    board = await _set(
        world,
        1,
        {"op": "add", "tier": "top", "title": "The supplier mess", "links": [project, contact]},
    )
    entry = board["top"][0]["id"]
    board = await _set(world, board["version"], {"op": "verify_link", "id": entry, "link": project})

    board = await _set(world, board["version"], {"op": "remove_link", "id": entry, "link": contact})

    assert board["applied"][0]["op"] == "remove_link"
    links = board["top"][0]["links"]
    assert [(link["id"], link["status"]) for link in links] == [(records["project"], "verified")]

    gone = await _call(
        world,
        world.claude,
        "set_priorities",
        expected_version=board["version"],
        changes=[{"op": "remove_link", "id": board["top"][0]["id"], "link": contact}],
    )
    assert gone.is_error


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_task_can_be_linked_and_a_confirmation_lapses_when_it_is_completed_or_trashed() -> (
    None
):
    world = _world()
    records = await _records(world)
    board = await _set(
        world,
        1,
        {
            "op": "add",
            "tier": "top",
            "title": "The landlord",
            "links": [_ref("task", records["task"]), _ref("contact", records["contact"])],
        },
        app=True,
    )
    task_link = board["top"][0]["links"][0]
    assert (task_link["kind"], task_link["label"], task_link["status"]) == (
        "task",
        "Call the landlord",
        "verified",
    )

    blind = Actor(world.owner_id, BOARD | {"projects:read", "contacts:read"})
    unnamed = (await _ok(world, blind, "get_priorities"))["top"][0]["links"]
    assert "label" not in unnamed[0] and unnamed[1]["label"] == "Anna"

    done = await _ok(
        world,
        world.claude,
        "complete_task",
        task_id=records["task"],
        version=records["task_version"],
        idempotency_key=f"prio-{uuid4().hex}",
    )
    shown = (await _ok(world, world.claude, "get_priorities"))["top"][0]["links"]
    assert [(link["kind"], link["status"]) for link in shown] == [
        ("task", "unverified"),
        ("contact", "verified"),
    ]

    await _ok(
        world,
        world.claude,
        "move_to_trash",
        kind="task",
        record_id=records["task"],
        version=done["task"]["version"],
    )
    trashed = (await _ok(world, world.claude, "get_priorities"))["top"][0]["links"][0]
    assert (trashed["status"], trashed["trashed"]) == ("unverified", True)
    assert "label" not in trashed
