"""A reply saved as a draft at the service, through a real FastMCP client and a real database."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import pytest

from sidekick.shared.types import Actor
from tests.support.communication_delivery_world import (
    BEGIN,
    BODY,
    RECORD,
    World,
    _begin,
    _pointer,
    _refusal,
    _world,  # noqa: F401  (the `world` fixture)
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]


def _drafted(begun: dict[str, Any], **overrides: Any) -> dict[str, Any]:
    return {
        "delivery_id": begun["delivery"]["id"],
        "outcome": "drafted",
        "evidence": "agent_reported",
        "message": _pointer("provider-draft-1"),
        **overrides,
    }


async def test_a_saved_draft_waits_at_the_service_with_no_second_attempt_and_no_time_out(
    world: World,
) -> None:
    draft, begun = await world.begun()

    recorded = await world.ok(RECORD, **_drafted(begun))

    assert recorded["draft"]["state"] == "provider_draft"
    assert recorded["delivery"]["outcome"] == "drafted"
    assert recorded["delivery"]["drafted_at"] is not None
    assert recorded["delivery"]["message"]["url"] == _pointer()["url"]
    world.clock.offset = timedelta(days=3)
    assert world.settle() == 0
    shown = await world.shown(draft)
    assert (shown["state"], shown["deliveries"][0]["outcome"]) == ("provider_draft", "drafted")
    again = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(again) == ("conflict", "delivery_live")
    assert await world.tickets(draft) == {}
    edit = await world.call(
        world.claude,
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=shown["version"],
        body="Another text",
    )
    assert edit.is_error
    listed = await world.ok("get_communications", draft_state="provider_draft")
    assert [row["draft"]["id"] for row in listed["items"]] == [draft["id"]]
    assert world.audit()[-1] == ("communication_delivery.drafted", "claude")


async def test_a_saved_draft_names_the_draft_it_saved(world: World) -> None:
    _, begun = await world.begun()
    arguments = _drafted(begun)
    del arguments["message"]

    refused = await world.call(world.claude, RECORD, **arguments)

    assert _refusal(refused)[0] == "validation_error"


@pytest.mark.parametrize(
    ("outcome", "error_code", "state"),
    [("sent", None, "sent"), ("failed", "draft_discarded", "failed")],
)
async def test_sent_or_discarded_is_recorded_only_after_a_look_in_the_source(
    world: World, outcome: str, error_code: str | None, state: str
) -> None:
    _, begun = await world.begun()
    await world.ok(RECORD, **_drafted(begun))
    report: dict[str, Any] = {"delivery_id": begun["delivery"]["id"], "outcome": outcome}
    if error_code is not None:
        report["error_code"] = error_code

    refused = await world.call(world.claude, RECORD, evidence="agent_reported", **report)
    recorded = await world.ok(RECORD, evidence="source_verified", **report)

    assert _refusal(refused)[0] == "conflict"
    assert recorded["draft"]["state"] == state
    assert recorded["delivery"]["drafted_at"] is not None


async def _next_steps(world: World) -> tuple[list[dict[str, Any]], str]:
    """Start's recommended moves as Claude reads them, and the whole part as text."""

    owner = Actor(world.claude.user_id, frozenset({"start:read", "communications:read"}))
    answer = await world.call(owner, "get_start")
    assert not answer.is_error, answer.structured_content
    part = answer.structured_content["next_step"]
    return part["items"], json.dumps(part)


async def test_start_names_a_reply_that_is_still_unsent_at_the_service(world: World) -> None:
    draft, begun = await world.begun()
    assert (await _next_steps(world))[0] == []  # nothing for the owner while Claude is at it

    recorded = await world.ok(RECORD, **_drafted(begun))
    items, said = await _next_steps(world)

    (card,) = items
    assert card["open_in"]["communications"] == {"matter_id": draft["item_id"], "draft_id": None}
    assert (card["reason"], card["draft"]) == ("draft_ready", None)
    assert card["unsent_at_service"] == {
        "service": "gmail",
        "saved_at": recorded["delivery"]["drafted_at"],
    }
    assert BODY not in said and "SENTINEL-SUBJECT" not in said and "@" not in said

    await world.ok(
        RECORD,
        **_drafted(
            begun,
            outcome="failed",
            error_code="draft_discarded",
            message=None,
            evidence="source_verified",
        ),
    )
    assert (await _next_steps(world))[0] == []
