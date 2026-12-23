"""Attachments and delivery mode through a real FastMCP client and a real database.

The files are metadata the assistant states. A change to them takes the approval away, an app that
did not say it can show them gets no ticket to approve, and their names, sizes and hashes stay out
of lists, logs, audit rows and replay records.
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from tests.support.communication_delivery_world import (
    APP_ONLY,
    BEGIN,
    BODY,
    DECIDE,
    DESTINATION,
    World,
    _begin,
    _refusal,
    _tickets,
    _world,  # noqa: F401  (the `world` fixture)
)
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]

FIRST = {
    "file_name": "SENTINEL-NAME-first.html",
    "media_type": "text/html",
    "size_bytes": 8_812_345,
    "sha256": "ab" * 32,
}
SMALLER = {**FIRST, "size_bytes": 6_912_345, "sha256": "cd" * 32}
SHOWS = {"shows_digest": "v3"}


async def _read(world: World, draft: dict[str, Any], **arguments: Any) -> CallToolResult:
    answer = await world.call(
        world.claude, "get_communication_item", True, item_id=draft["item_id"], **arguments
    )
    assert not answer.is_error, answer.structured_content
    return answer


async def _shown(world: World, draft: dict[str, Any], **arguments: Any) -> dict[str, Any]:
    answer = await _read(world, draft, **arguments)
    assert answer.structured_content is not None
    return next(d for d in answer.structured_content["drafts"] if d["id"] == draft["id"])


async def _approve_ticket(world: World, draft: dict[str, Any], **arguments: Any) -> str | None:
    tickets = _tickets(await _read(world, draft, **arguments))
    return tickets.get(f"{DECIDE}.approve:{draft['id']}")


async def _approve(
    world: World, draft: dict[str, Any], ticket: str | None = None, **arguments: Any
) -> CallToolResult:
    shown = await _shown(world, draft, **SHOWS)
    return await world.call(
        world.claude,
        DECIDE,
        True,
        draft_id=draft["id"],
        digest=shown["digest"],
        decision="approve",
        decision_ticket=ticket or await _approve_ticket(world, draft, **SHOWS),
        **arguments,
    )


async def _approved(world: World, **destination: Any) -> dict[str, Any]:
    draft = await world.ready(**destination)
    answer = await _approve(world, draft, **SHOWS)
    assert not answer.is_error, answer.structured_content
    return await _shown(world, draft, **SHOWS)


async def test_the_approved_files_and_mode_are_handed_out_with_the_text(world: World) -> None:
    draft = await _approved(world, attachments=[FIRST], delivery_mode="provider_draft")

    begun = await world.ok(BEGIN, **_begin(draft))

    reply = begun["reply"]
    assert (reply["body"], reply["delivery_mode"]) == (BODY, "provider_draft")
    assert reply["attachments"] == [FIRST]


async def test_a_reply_without_attachments_names_none_and_is_to_be_sent(world: World) -> None:
    draft = await world.approved()

    begun = await world.ok(BEGIN, **_begin(draft))

    assert (begun["reply"]["delivery_mode"], begun["reply"]["attachments"]) == ("send", [])


async def test_another_file_under_the_same_text_takes_the_approval_away(world: World) -> None:
    draft = await _approved(world, attachments=[FIRST])

    saved = await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=draft["version"],
        destination={"attachments": [SMALLER]},
    )

    assert saved["draft"]["approval_withdrawn_fields"] == ["attachments"]
    assert world.stored(draft) == ("editing", None)
    after = await _shown(world, draft, **SHOWS)
    # A file replaced under its name is named on both sides.
    name = FIRST["file_name"]
    assert after["approval_withdrawn_attachments"] == {"added": [name], "removed": [name]}
    assert after["attachments"] == [SMALLER]
    refused = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(refused) == ("conflict", "approval_invalid")


@pytest.mark.parametrize(
    "destination", [{"attachments": [FIRST]}, {"delivery_mode": "provider_draft"}]
)
async def test_an_app_that_did_not_say_it_shows_v3_gets_no_ticket_to_approve(
    world: World, destination: dict[str, Any]
) -> None:
    draft = await world.ready(**destination)

    assert await _approve_ticket(world, draft) is None
    assert (await _shown(world, draft))["approval_requires"] == "shows_v3"
    assert await _approve_ticket(world, draft, **SHOWS) is not None
    assert (await _shown(world, draft, **SHOWS))["approval_requires"] is None


async def test_a_reply_without_attachments_needs_no_declaration(world: World) -> None:
    draft = await world.ready()

    assert await _approve_ticket(world, draft) is not None
    assert (await _shown(world, draft))["approval_requires"] is None


async def test_a_ticket_alone_does_not_approve_v3_for_an_app_that_says_nothing(
    world: World,
) -> None:
    draft = await world.ready(attachments=[FIRST])
    ticket = await _approve_ticket(world, draft, **SHOWS)

    refused = await _approve(world, draft, ticket)

    assert _refusal(refused) == ("conflict", "client_update_required")
    assert world.stored(draft) == ("ready_for_review", None)


async def test_the_model_cannot_make_the_declaration_count_for_the_owner(world: World) -> None:
    draft = await world.ready(attachments=[FIRST])

    asked = await world.call(
        world.claude, "get_communication_item", item_id=draft["item_id"], **SHOWS
    )
    ticket = _tickets(asked)[f"{DECIDE}.approve:{draft['id']}"]
    visible = json.dumps([block.model_dump(mode="json") for block in asked.content], default=str)
    assert ticket not in visible + json.dumps(asked.structured_content, default=str)
    # Nothing is remembered: the next app that says nothing gets no ticket.
    assert await _approve_ticket(world, draft) is None
    shown = await _shown(world, draft)
    decided = await world.call(
        world.claude,
        DECIDE,
        draft_id=draft["id"],
        digest=shown["digest"],
        decision="approve",
        **SHOWS,
    )
    assert decided.is_error
    assert world.stored(draft) == ("ready_for_review", None)


async def test_an_old_app_without_a_ticket_is_refused_like_any_call_without_one(
    world: World,
) -> None:
    draft = await world.ready(attachments=[FIRST])
    shown = await _shown(world, draft)

    refused = await world.call(
        world.claude, DECIDE, True, draft_id=draft["id"], digest=shown["digest"], decision="approve"
    )

    assert _refusal(refused) == APP_ONLY


async def test_a_name_with_a_path_or_a_hidden_character_is_refused_and_not_repeated(
    world: World, all_logs: _Collector
) -> None:
    saved = await world.ok("save_communication_items", items=[{"changes": {"title": "Offer"}}])
    for name in ("SENTINEL-NAME/x.pdf", "SENTINEL-NAME\u202efdp.exe"):
        refused = await world.call(
            world.claude,
            "save_communication_draft",
            item_id=saved["items"][0]["item"]["id"],
            body=BODY,
            destination={**DESTINATION, "attachments": [{**FIRST, "file_name": name}]},
        )

        assert refused.is_error
        answered = json.dumps(
            [refused.structured_content, [b.model_dump(mode="json") for b in refused.content]],
            default=str,
        )
        assert "sentinel-name" not in answered.lower()
    assert "sentinel-name" not in all_logs.rendered().lower()


async def test_no_file_name_size_or_hash_reaches_a_list_a_log_an_audit_row_or_a_replay_record(
    world: World, all_logs: _Collector
) -> None:
    page = await world.ok("get_communications")
    draft = await _approved(world, attachments=[FIRST])
    saved = await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=draft["version"],
        destination={"attachments": [SMALLER]},
    )
    polled = await world.ok("poll_communications", True, cursor=page["poll_cursor"])
    listed = await world.ok("get_communications")
    started = await world.ok("get_start")
    again = await _approve(world, saved["draft"], **SHOWS)
    assert again.is_error  # an edit leaves it editing

    with world.container.session_factory.begin() as session:
        kept = [
            session.execute(text(f"SELECT coalesce(string_agg({column}, ' '), '') {source}"))
            .scalar_one()
            .lower()
            for column, source in (
                ("t::text", "FROM sidekick.audit_events t"),
                ("result::text", "FROM sidekick.idempotency_operations"),
                ("t::text", "FROM sidekick.domain_events t"),
            )
        ]
    assert "communication_draft" in kept[0]
    places = [*kept, all_logs.rendered().lower(), json.dumps([page, saved, polled, listed]).lower()]
    places.append(json.dumps(started, default=str).lower())
    for place in places:
        for secret in ("sentinel-name", "8812345", "6912345", "ab" * 32, "cd" * 32):
            assert secret not in place
