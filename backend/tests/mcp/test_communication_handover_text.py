"""What the model is told to do with a reply it is handed, through a real FastMCP client.

An approval covers a delivery mode: a reply approved as a draft at the service is never to be sent,
and the files that go with a reply are exactly the listed ones. No line names a file.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastmcp.client.client import CallToolResult

from tests.support.communication_delivery_world import (
    BEGIN,
    DECIDE,
    RECORD,
    World,
    _begin,
    _pointer,
    _tickets,
    _world,  # noqa: F401  (the `world` fixture)
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]

FILE = {"file_name": "SENTINEL-NAME.pdf", "media_type": "application/pdf", "size_bytes": 12}


def _line(answer: CallToolResult) -> str:
    """The summary line; the block after it is the result as data."""

    assert not answer.is_error, answer.structured_content
    return str(answer.content[0].text)


async def _approved(world: World, **destination: Any) -> dict[str, Any]:
    """The owner approves in an app that shows attachments and the delivery mode."""

    draft = await world.ready(**destination)
    read = await world.call(
        world.claude,
        "get_communication_item",
        True,
        item_id=draft["item_id"],
        shows_digest="v3",
    )
    shown = read.structured_content["drafts"][0]
    decided = await world.call(
        world.claude,
        DECIDE,
        True,
        draft_id=draft["id"],
        digest=shown["digest"],
        decision="approve",
        decision_ticket=_tickets(read)[f"{DECIDE}.approve:{draft['id']}"],
        shows_digest="v3",
    )
    assert not decided.is_error, decided.structured_content
    return dict(decided.structured_content["draft"], digest=shown["digest"])


@pytest.mark.parametrize("files", [[], [FILE]], ids=["no-files", "files"])
@pytest.mark.parametrize("mode", ["send", "provider_draft"])
async def test_the_line_with_the_text_says_what_was_approved(
    world: World, mode: str, files: list[dict[str, Any]]
) -> None:
    draft = await _approved(world, delivery_mode=mode, attachments=files)

    line = _line(await world.call(world.claude, BEGIN, **_begin(draft)))

    if mode == "send":
        assert "send the reply below unchanged" in line
        assert "drafted" not in line
    else:
        assert "save the reply below unchanged as a draft" in line
        assert "do not send it" in line
        assert "record outcome drafted, with message pointing to that draft" in line
        assert "send the reply" not in line
    if files:
        assert "exactly the attachments in reply.attachments and no others" in line
        assert "never send or save it without them" in line
        assert "record failed" in line
    else:
        assert "attach" not in line.lower()
    assert "SENTINEL" not in line


async def test_a_retry_after_the_draft_was_saved_says_to_send_and_save_nothing(
    world: World,
) -> None:
    draft = await _approved(world, delivery_mode="provider_draft")
    key = "handover-retry-0001"
    begun = await world.ok(BEGIN, **_begin(draft, idempotency_key=key))
    await world.ok(
        RECORD,
        delivery_id=begun["delivery"]["id"],
        outcome="drafted",
        evidence="agent_reported",
        message=_pointer("provider-draft-1"),
    )

    again = _line(await world.call(world.claude, BEGIN, **_begin(draft, idempotency_key=key)))
    refused = _line_of_refusal(
        await world.call(world.claude, BEGIN, **_begin(draft, idempotency_key=key + "-other"))
    )

    assert "send nothing and save no draft" in again
    assert "Send nothing and save no draft" in refused


def _line_of_refusal(answer: CallToolResult) -> str:
    assert answer.is_error, answer.structured_content
    return " ".join(block.text for block in answer.content if block.type == "text")


async def test_an_approval_that_does_not_hold_lets_nothing_be_sent_or_saved(world: World) -> None:
    draft = await world.ready(delivery_mode="provider_draft")
    read = await world.shown(draft)

    refused = _line_of_refusal(await world.call(world.claude, BEGIN, **_begin(read)))

    assert "Send nothing and save no draft" in refused
