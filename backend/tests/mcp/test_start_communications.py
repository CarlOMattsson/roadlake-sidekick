"""get_start's `communications` part: two counts of the Communications room, nothing else.

The part holds numbers only (no title, note or name), needs `communications:read`, is absent when
the room is off, and never counts another owner's matters, resolved ones, ones in the trash or ones
deferred past today. The clock is fixed so "today" and a deferred matter's day are exact.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastmcp import Client
from mcp.types import TextContent

from sidekick.api.app import Container, create_container
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 1, 12, 0, tzinfo=ZONE)
TITLE = "SENTINEL-TITLE reply to the supplier"
NOTE = "SENTINEL-NOTE waiting for their price"
WRITER = frozenset({"communications:read", "communications:write"})
READER = frozenset({"communications:read"})


class FixedClock:
    def __init__(self, now: datetime) -> None:
        self._now = now

    def now(self) -> datetime:
        return self._now


def _setup(**settings: Any) -> tuple[Container, UUID, UUID]:
    container = create_container(make_settings().model_copy(update=settings), database_factory())
    owner = container.auth.provision_user("start-comm-owner", "Start Comm Owner")
    other = container.auth.provision_user("start-comm-other", "Start Comm Other")
    clock = FixedClock(NOON)
    container.work_lists.clock = clock
    container.communications.clock = clock
    return container, owner, other


def _server(container: Container, actor: Actor) -> Any:
    return create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)


async def _save(container: Container, actor: Actor, *rows: dict[str, Any]) -> list[dict[str, Any]]:
    async with Client(_server(container, actor)) as client:
        saved = await client.call_tool(
            "save_communication_items",
            {
                "items": [{"changes": row} for row in rows],
                "idempotency_key": f"start-comm-{uuid4().hex}",
            },
        )
    assert saved.structured_content is not None
    return [entry["item"] for entry in saved.structured_content["items"]]


async def _start(container: Container, actor: Actor) -> tuple[dict[str, Any], str]:
    async with Client(_server(container, actor)) as client:
        result = await client.call_tool("get_start", {})
    assert result.structured_content is not None
    block = result.content[0]
    assert isinstance(block, TextContent)
    return result.structured_content, block.text


async def _seed(container: Container, owner: UUID) -> list[dict[str, Any]]:
    """Five matters: four set on the owner (one deferred to the 3rd) and one on someone else,
    whose follow-up day has passed, so chasing it is the owner's move."""

    actor = Actor(owner, WRITER)
    return await _save(
        container,
        actor,
        {"title": TITLE, "note": NOTE, "responsibility": "me", "follow_up_on": "2026-12-01"},
        {"title": "Answer the landlord", "responsibility": "me", "follow_up_on": "2026-12-09"},
        {"title": "Chase the invoice", "responsibility": "other", "follow_up_on": "2026-11-20"},
        {"title": "Old matter", "responsibility": "me"},
        {
            "title": "Later",
            "responsibility": "me",
            "state": "deferred",
            "deferred_until": "2026-12-03",
            "follow_up_on": "2026-12-01",
        },
    )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_part_counts_what_waits_on_the_owner_and_what_is_due() -> None:
    container, owner, _ = _setup()
    created = await _seed(container, owner)
    async with Client(_server(container, Actor(owner, WRITER))) as client:
        await client.call_tool(
            "save_communication_items",
            {
                "items": [
                    {
                        "item_id": created[3]["id"],
                        "expected_version": 1,
                        "changes": {"state": "resolved"},
                    }
                ],
                "idempotency_key": f"start-comm-{uuid4().hex}",
            },
        )

    data, spoken = await _start(container, Actor(owner, READER))

    # The owner's move: three, the overdue one included (the deferred one is not open until the
    # 3rd, the resolved one is done). Follow-up due today or earlier: the first and the overdue
    # one.
    assert data["communications"] == {"waiting_on_me": 3, "follow_up_due": 2}
    assert "3 ärenden väntar på dig" in spoken


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_deferred_matter_counts_again_when_its_day_has_come() -> None:
    container, owner, _ = _setup()
    await _seed(container, owner)
    actor = Actor(owner, READER)

    before, _ = await _start(container, actor)
    clock = FixedClock(NOON + timedelta(days=3))
    container.work_lists.clock = clock
    after, _ = await _start(container, actor)

    assert before["communications"] == {"waiting_on_me": 4, "follow_up_due": 2}
    assert after["communications"] == {"waiting_on_me": 5, "follow_up_due": 3}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_nothing_to_say_leaves_the_part_out() -> None:
    container, owner, _ = _setup()
    await _save(
        container, Actor(owner, WRITER), {"title": "Waiting for them", "responsibility": "other"}
    )

    data, _ = await _start(container, Actor(owner, READER))

    assert "communications" not in data
    assert "unavailable" not in data


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_trashed_matter_is_not_counted() -> None:
    container, owner, _ = _setup()
    [item] = await _save(container, Actor(owner, WRITER), {"title": TITLE, "responsibility": "me"})
    async with Client(
        create_mcp_server(
            container,
            actor_provider=lambda: Actor(owner, WRITER),
            enable_auth=False,
        )
    ) as client:
        await client.call_tool(
            "move_to_trash",
            {
                "kind": "communication_item",
                "record_id": item["id"],
                "version": item["version"],
                "idempotency_key": f"start-comm-{uuid4().hex}",
            },
        )

    data, _ = await _start(container, Actor(owner, READER))

    assert "communications" not in data


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owners_matters_are_never_counted() -> None:
    container, owner, other = _setup()
    await _seed(container, owner)

    data, _ = await _start(container, Actor(other, READER))

    assert "communications" not in data


@pytest.mark.asyncio
@pytest.mark.integration
async def test_without_the_read_scope_the_part_is_absent_and_nothing_is_read() -> None:
    container, owner, _ = _setup()
    await _seed(container, owner)

    data, spoken = await _start(container, Actor(owner, frozenset({"communications:write"})))

    assert "communications" not in data
    assert "väntar på dig" not in spoken


@pytest.mark.asyncio
@pytest.mark.integration
async def test_with_the_room_off_the_part_is_absent_even_for_a_token_that_holds_the_scope() -> None:
    container, owner, _ = _setup()
    await _seed(container, owner)
    # The same database, services and owner, on an instance that has not named the room.
    off = replace(
        container,
        settings=container.settings.model_copy(update={"enabled_rooms": DEFAULT_ENABLED_ROOMS}),
    )

    on_data, _ = await _start(container, Actor(owner, READER))
    off_data, _ = await _start(off, Actor(owner, READER))

    assert "communications" in on_data
    assert "communications" not in off_data


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_part_and_the_spoken_line_carry_no_text_of_a_matter() -> None:
    container, owner, _ = _setup()
    await _seed(container, owner)

    data, spoken = await _start(container, Actor(owner, READER))

    # The part and the spoken line stay counts. The next step names a matter by its own title (the
    # action it recommends) and by nothing else: the note never reaches Start.
    assert "SENTINEL" not in json.dumps(data["communications"])
    assert "SENTINEL" not in spoken
    assert NOTE not in json.dumps(data)
    assert set(data["communications"]) == {"waiting_on_me", "follow_up_due"}
