"""The owner's choice with a ticket, the zip download and the folder mirror, through the tools."""

from __future__ import annotations

import base64
import io
import zipfile
from typing import Any

import pytest

from sidekick.library.vault.records import CaptureOutcome, InboxClip
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from tests.support.library_tools import ANSWER, PROMPT, call, make_world, ok, propose, refusal

URL = "https://example.com/article"


def _zip(reply: dict[str, Any]) -> dict[str, str]:
    content = base64.b64decode(reply["data"])
    assert (len(content), reply["mime_type"]) == (reply["size"], "application/zip")
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return {name: archive.read(name).decode() for name in archive.namelist()}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_proposal_is_decided_with_its_ticket_and_no_origin_mark() -> None:
    world = make_world()
    proposed = await call(
        world, "propose_review_facts", facts=[{"prompt": PROMPT, "answer": ANSWER}], url=URL
    )
    proposal = proposed.structured_content or {}
    key = f"decide_review_facts:{proposal['proposal_id']}"
    ticket = (proposed.meta or {})[DECISION_TICKETS_META][key]
    assert ticket not in repr((proposed.content, proposal))
    choice = {
        "proposal_id": proposal["proposal_id"],
        "accepted_ids": [proposal["facts"][0]["id"]],
    }

    refusal(await call(world, "decide_review_facts", **choice))
    other = await propose(world, 1, url=URL)
    wrong = {**choice, "proposal_id": other["proposal_id"]}
    refusal(await call(world, "decide_review_facts", decision_ticket=ticket, **wrong))
    decided = await ok(world, "decide_review_facts", decision_ticket=ticket, **choice)
    assert decided["facts"][0]["state"] == "accepted"

    again = await call(world, "list_review_facts", state="proposed")
    waiting = (again.meta or {})[DECISION_TICKETS_META]
    assert set(waiting) == {f"decide_review_facts:{other['proposal_id']}"}
    kept = await call(world, "list_review_facts")
    assert DECISION_TICKETS_META not in (kept.meta or {})


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_app_downloads_the_live_library_as_the_files_of_the_folder() -> None:
    world = make_world()
    item = (
        await ok(
            world,
            "save_to_library",
            url=URL,
            title="Sleep",
            body_markdown="Text <script>x</script>",
            topics=["Rest"],
        )
    )["item"]
    await ok(world, "save_to_library", actor=world.stranger, title="Theirs", body_markdown="No")

    refused = await call(world, "export_library_vault")
    assert refused.is_error
    files = _zip(await ok(world, "export_library_vault", True))

    assert {"Sidekick/Index.md", "Sidekick/Guide.md"} <= set(files)
    [source] = [text for name, text in files.items() if name.startswith("Sidekick/Sources/")]
    assert str(item["id"]) in source and "[[" in source and "<script>" not in source
    assert "Theirs" not in repr(files)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_mirror_is_turned_on_with_the_settings_tool() -> None:
    world = make_world()
    store = world.container.library.vault
    assert store.mirrored_owners() == []
    changed = await ok(world, "update_library_settings", vault_mirror=True)
    assert changed["settings"]["vault_mirror"] is True
    assert store.mirrored_owners() == [world.owner.user_id]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_clip_and_a_capture_of_one_address_are_one_source() -> None:
    world = make_world()
    captured = await ok(world, "capture_to_library", True, url=f"{URL}?utm_source=feed")
    clip = InboxClip("a" * 64, "The article", URL, "line one")

    items = world.container.library.items
    assert items.import_clip(world.owner.user_id, clip, "c") is CaptureOutcome.ALREADY_SAVED
    detail = await ok(world, "get_library_item", item_id=captured["item"]["id"], include_body=True)
    assert detail["capture"]["text"] == "line one"
    assert items.import_clip(world.stranger.user_id, clip, "c") is CaptureOutcome.CREATED
    saved = await ok(world, "save_to_library", actor=world.stranger, url=URL, title="Again")
    assert saved["already_saved"] is True
