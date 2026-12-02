"""Communications sources through a real FastMCP client and a real database.

A matter names the service it lives in and points to the thread; by default every source is
reference only, so a context write is refused with a closed reason. When the instance switches
temporary content on for Gmail, Claude may keep a short excerpt next to a matter: at most five rows,
each ending within 24 hours by a time the server sets, returned by `get_communication_item` only,
and erased when the matter is resolved, trashed or moved to another source. A review records what
was looked at and marks matters as checked. Scopes and owners are enforced on every one of them.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.shared.config.instance import InstanceSettings
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.settings import make_settings

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 1, 12, 0, tzinfo=ZONE)
WRITES = {
    "save_communication_items",
    "save_communication_draft",
    "set_communication_context",
    "record_communication_review",
    "move_to_trash",
    "restore_from_trash",
}
EXCERPT = "SENTINEL-CONTEXT the landlord asks for the signed lease before Friday"
GMAIL_POINTER = {
    "provider": "google_gmail",
    "kind": "mail",
    "account_ref": "owner@example.test",
    "external_id": "thread-1",
    "title": "About the lease",
    "url": "https://mail.google.com/mail/u/0/#inbox/thread-1",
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


def _world(context: str = "gmail") -> World:
    settings = make_settings().model_copy(update={"communications_context": context})
    container = create_container(settings, database_factory())
    owner = container.auth.provision_user("source-owner", "Source Owner")
    other = container.auth.provision_user("source-other", "Source Other")
    clock = FixedClock(NOON)
    container.communications.clock = clock
    container.lifecycle.clock = clock
    both = frozenset({"communications:read", "communications:write"})
    return World(
        container,
        SwitchableServer.build(container, Actor(owner, both)),
        clock,
        owner,
        claude=Actor(owner, both),
        stranger=Actor(other, both),
        reader=Actor(owner, frozenset({"communications:read"})),
    )


async def _call(
    world: World, actor: Actor, name: str, /, app: bool = False, **arguments: Any
) -> CallToolResult:
    if "idempotency_key" not in arguments and name in WRITES:
        arguments["idempotency_key"] = f"src-{uuid4().hex}"
    async with world.server.client(actor) as client:
        return await client.call_tool(
            name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
        )


async def _ok(world: World, actor: Actor, name: str, /, **arguments: Any) -> dict[str, Any]:
    result = await _call(world, actor, name, **arguments)
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    return result.structured_content


def _refused(result: CallToolResult) -> dict[str, Any]:
    assert result.is_error and result.structured_content is not None
    return result.structured_content


async def _matter(world: World, **changes: Any) -> dict[str, Any]:
    changes.setdefault("title", "Answer the landlord")
    saved = await _ok(world, world.claude, "save_communication_items", items=[{"changes": changes}])
    return saved["items"][0]["item"]


async def _gmail_matter(world: World) -> dict[str, Any]:
    return await _matter(
        world,
        source_kind="gmail",
        account_label="Gmail private",
        source_reference=GMAIL_POINTER,
    )


async def _detail(world: World, item: dict[str, Any], actor: Actor | None = None) -> dict[str, Any]:
    return await _ok(world, actor or world.claude, "get_communication_item", item_id=item["id"])


async def _write(
    world: World, item: dict[str, Any], text: str | None = EXCERPT, **more: Any
) -> Any:
    arguments: dict[str, Any] = {"item_id": item["id"], **more}
    if text is not None:
        arguments["text"] = text
    return await _call(world, world.claude, "set_communication_context", **arguments)


def _count(world: World, table: str = "communication_source_context") -> int:
    with world.container.session_factory() as session:
        return int(session.scalar(text(f"SELECT count(*) FROM sidekick.{table}")) or 0)  # noqa: S608


# --- a matter and its source ---------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_matter_names_its_source_account_and_pointer_and_reads_them_back() -> None:
    world = _world()
    item = await _gmail_matter(world)
    assert (item["source_kind"], item["account_label"]) == ("gmail", "Gmail private")
    assert item["last_checked_at"] is None
    assert item["context_count"] == 0
    detail = (await _detail(world, item))["item"]
    assert detail["source_reference"] == {
        "provider": "google_gmail",
        "kind": "mail",
        "title": "About the lease",
        "url": GMAIL_POINTER["url"],
    }
    assert detail["context_policy"] == "temporary"
    assert detail["context"] == []
    # A matter with no source has no policy and no pointer.
    manual = await _matter(world, title="Call the plumber")
    assert manual["source_kind"] == "manual"
    plain = (await _detail(world, manual))["item"]
    assert (plain["context_policy"], plain["source_reference"]) == ("none", None)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_same_thread_is_one_pointer_and_a_new_title_refreshes_it() -> None:
    world = _world()
    first = await _gmail_matter(world)
    second = await _matter(
        world,
        title="Same thread again",
        source_kind="gmail",
        source_reference={**GMAIL_POINTER, "title": "About the lease (renewed)"},
    )
    assert _count(world, "external_references") == 1
    refreshed = (await _detail(world, first))["item"]["source_reference"]
    assert refreshed["title"] == "About the lease (renewed)"
    assert (await _detail(world, second))["item"]["source_reference"]["title"] == (
        "About the lease (renewed)"
    )


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_pointer_must_fit_the_source_and_a_manual_matter_has_none() -> None:
    world = _world()
    wrong = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "changes": {
                    "title": "Wrong provider",
                    "source_kind": "outlook",
                    "source_reference": GMAIL_POINTER,
                }
            }
        ],
    )
    assert _refused(wrong)["code"] == "validation_error"
    manual = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[{"changes": {"title": "No source", "source_reference": GMAIL_POINTER}}],
    )
    assert _refused(manual)["code"] == "validation_error"
    assert _count(world, "communication_items") == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_source_can_be_cleared_and_a_resolution_goes_with_resolved_only() -> None:
    world = _world()
    item = await _gmail_matter(world)
    cleared = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": item["version"],
                "changes": {"source_kind": "manual"},
                "clear": ["account_label", "source_reference"],
            }
        ],
    )
    row = cleared["items"][0]["item"]
    assert (row["source_kind"], row["account_label"]) == ("manual", None)
    early = await _call(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": row["version"],
                "changes": {"resolution": "answered"},
            }
        ],
    )
    assert _refused(early)["code"] == "validation_error"
    resolved = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": row["version"],
                "changes": {"state": "resolved", "resolution": "answered"},
            }
        ],
    )
    assert resolved["items"][0]["item"]["resolution"] == "answered"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_queue_filters_by_source_and_by_the_state_of_the_open_draft() -> None:
    world = _world()
    gmail = await _gmail_matter(world)
    slack = await _matter(world, title="Slack thread", source_kind="slack")
    await _matter(world, title="Own thought")
    await _ok(world, world.claude, "save_communication_draft", item_id=gmail["id"], body="Hi")
    await _ok(
        world,
        world.claude,
        "save_communication_draft",
        item_id=slack["id"],
        body="Hello",
        state="ready_for_review",
    )
    by_source = await _ok(world, world.claude, "get_communications", source_kind="slack")
    assert [row["id"] for row in by_source["items"]] == [slack["id"]]
    by_draft = await _ok(world, world.claude, "get_communications", draft_state="editing")
    assert [row["id"] for row in by_draft["items"]] == [gmail["id"]]
    ready = await _ok(world, world.claude, "get_communications", draft_state="ready_for_review")
    assert [row["id"] for row in ready["items"]] == [slack["id"]]
    both = await _ok(
        world,
        world.claude,
        "get_communications",
        source_kind="gmail",
        draft_state="ready_for_review",
    )
    assert both["items"] == []


# --- the policy per source -----------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
@pytest.mark.parametrize("source", ["slack", "teams", "other", "manual"])
async def test_a_reference_only_source_refuses_context_with_a_closed_reason(source: str) -> None:
    world = _world(context="gmail,outlook")
    item = await _matter(world, source_kind=source) if source != "manual" else await _matter(world)
    refused = _refused(await _write(world, item))
    assert refused["code"] == "conflict"
    assert refused["reason"] == "context_reference_only"
    assert EXCERPT not in str(refused)
    assert _count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_gmail_is_reference_only_until_the_instance_switches_it_on() -> None:
    world = _world(context="")
    item = await _gmail_matter(world)
    assert (await _detail(world, item))["item"]["context_policy"] == "reference_only"
    refused = _refused(await _write(world, item))
    assert refused["reason"] == "context_reference_only"
    outlook_world = _world(context="outlook")
    mail = await _matter(outlook_world, source_kind="gmail")
    assert _refused(await _write(outlook_world, mail))["reason"] == "context_reference_only"


def test_the_setting_refuses_a_source_that_cannot_be_switched_on() -> None:
    with pytest.raises(ValueError, match="SIDEKICK_COMMUNICATIONS_CONTEXT"):
        InstanceSettings(communications_context="slack")


# --- temporary context ---------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_context_is_kept_with_a_server_set_expiry_and_read_back_marked_as_data() -> None:
    world = _world()
    item = await _gmail_matter(world)
    written = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        kind="excerpt",
    )
    assert written["action"] == "added"
    assert EXCERPT not in str(written)
    expires = datetime.fromisoformat(written["expires_at"])
    assert expires == NOON + timedelta(hours=24)
    context = (await _detail(world, item))["item"]["context"]
    assert [(row["id"], row["kind"], row["text"]) for row in context] == [
        (written["context_id"], "excerpt", EXCERPT)
    ]
    assert context[0]["source_kind"] == "gmail"
    assert datetime.fromisoformat(context[0]["expires_at"]) == expires
    # The queue and a poll carry only the count, never the text.
    listed = await _ok(world, world.claude, "get_communications")
    assert listed["items"][0]["context_count"] == 1
    assert EXCERPT not in str(listed)
    poll = await _ok(
        world, world.claude, "poll_communications", app=True, cursor=listed["poll_cursor"]
    )
    assert EXCERPT not in str(poll)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_client_cannot_choose_the_expiry() -> None:
    world = _world()
    item = await _gmail_matter(world)
    refused = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        expires_at=(NOON + timedelta(days=30)).isoformat(),
    )
    assert refused.is_error
    assert _count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_expired_context_is_never_read_even_before_the_worker_has_erased_it() -> None:
    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    world.clock.current = NOON + timedelta(hours=24, seconds=1)
    detail = (await _detail(world, item))["item"]
    assert detail["context"] == []
    assert detail["context_count"] == 0
    assert (await _ok(world, world.claude, "get_communications"))["items"][0]["context_count"] == 0
    assert _count(world) == 1  # still in the table: only the read filters on `expires_at`
    world.clock.current = NOON + timedelta(hours=23, minutes=59)
    assert len((await _detail(world, item))["item"]["context"]) == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_matter_holds_five_rows_and_a_sixth_is_refused() -> None:
    world = _world()
    item = await _gmail_matter(world)
    ids = []
    for number in range(5):
        written = await _ok(
            world,
            world.claude,
            "set_communication_context",
            item_id=item["id"],
            text=f"row {number}",
        )
        ids.append(written["context_id"])
    full = _refused(await _write(world, item, "row six"))
    assert full["reason"] == "context_full"
    # Replacing a row is not adding one.
    replaced = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        context_id=ids[0],
        text="new",
    )
    assert (replaced["action"], replaced["context_id"]) == ("replaced", ids[0])
    texts = {row["text"] for row in (await _detail(world, item))["item"]["context"]}
    assert texts == {"new", "row 1", "row 2", "row 3", "row 4"}
    # A row an expired day ago does not count toward the five.
    world.clock.current = NOON + timedelta(days=2)
    fresh = await _write(world, item, "after a day")
    assert not fresh.is_error


@pytest.mark.asyncio
@pytest.mark.integration
async def test_replacing_a_row_starts_its_day_again() -> None:
    world = _world()
    item = await _gmail_matter(world)
    first = await _ok(
        world, world.claude, "set_communication_context", item_id=item["id"], text="one"
    )
    world.clock.current = NOON + timedelta(hours=10)
    again = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        context_id=first["context_id"],
        text="two",
    )
    assert datetime.fromisoformat(again["expires_at"]) == NOON + timedelta(hours=34)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_empty_text_clears_one_row_or_all_of_them() -> None:
    world = _world()
    item = await _gmail_matter(world)
    first = await _ok(
        world, world.claude, "set_communication_context", item_id=item["id"], text="one"
    )
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text="two")
    one = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        context_id=first["context_id"],
    )
    assert (one["action"], one["cleared"]) == ("cleared", 1)
    assert _count(world) == 1
    every = await _ok(
        world, world.claude, "set_communication_context", item_id=item["id"], text="  "
    )
    assert every["cleared"] == 1
    assert _count(world) == 0
    nothing = await _ok(world, world.claude, "set_communication_context", item_id=item["id"])
    assert nothing["cleared"] == 0
    missing = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        context_id=str(uuid4()),
    )
    assert _refused(missing)["code"] == "not_found"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_clearing_works_for_a_source_that_is_reference_only_now() -> None:
    """The owner may switch Gmail off again: what was kept can still be cleared."""

    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    world.container.communications.sources.temporary_sources = frozenset()
    cleared = await _ok(world, world.claude, "set_communication_context", item_id=item["id"])
    assert cleared["cleared"] == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_resolved_matter_keeps_no_context_and_resolving_erases_it() -> None:
    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    assert _count(world) == 1
    resolved = await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": item["version"],
                "changes": {"state": "resolved", "resolution": "answered"},
            }
        ],
    )
    assert _count(world) == 0
    refused = await _write(world, resolved["items"][0]["item"])
    assert refused.is_error


@pytest.mark.asyncio
@pytest.mark.integration
async def test_moving_a_matter_to_another_source_erases_its_context() -> None:
    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    await _ok(
        world,
        world.claude,
        "save_communication_items",
        items=[
            {
                "item_id": item["id"],
                "expected_version": item["version"],
                "changes": {"source_kind": "slack"},
                "clear": ["source_reference"],
            }
        ],
    )
    assert _count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_trashing_a_matter_erases_its_context_and_restoring_does_not_bring_it_back() -> None:
    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    trashed = await _ok(
        world,
        world.claude,
        "move_to_trash",
        kind="communication_item",
        record_id=item["id"],
        version=item["version"],
    )
    assert _count(world) == 0
    assert EXCERPT not in str(trashed)
    await _ok(
        world,
        world.claude,
        "restore_from_trash",
        kind="communication_item",
        record_id=item["id"],
        version=trashed["version"],
    )
    assert (await _detail(world, item))["item"]["context"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_retry_with_the_same_key_gives_the_same_row_and_no_second_one() -> None:
    world = _world()
    item = await _gmail_matter(world)
    key = f"retry-{uuid4().hex}"
    first = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        idempotency_key=key,
    )
    second = await _ok(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        idempotency_key=key,
    )
    assert first == second
    assert _count(world) == 1
    reused = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text="other",
        idempotency_key=key,
    )
    assert _refused(reused)["code"] == "conflict"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_pointer_of_a_context_write_must_fit_and_is_stored_without_its_text() -> None:
    world = _world()
    item = await _matter(world, source_kind="gmail")
    other_provider = {**GMAIL_POINTER, "provider": "other"}
    refused = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        reference=other_provider,
    )
    assert _refused(refused)["code"] == "validation_error"
    ok = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        reference=GMAIL_POINTER,
    )
    assert not ok.is_error
    assert _count(world, "external_references") == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_observed_time_in_the_future_is_refused() -> None:
    world = _world()
    item = await _gmail_matter(world)
    future = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        observed_at=(NOON + timedelta(hours=2)).isoformat(),
    )
    assert _refused(future)["code"] == "validation_error"
    past = await _call(
        world,
        world.claude,
        "set_communication_context",
        item_id=item["id"],
        text=EXCERPT,
        observed_at=(NOON - timedelta(hours=2)).isoformat(),
    )
    assert not past.is_error


# --- scopes and owners ---------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_reader_cannot_write_context_or_a_review() -> None:
    world = _world()
    item = await _gmail_matter(world)
    for name, arguments in (
        ("set_communication_context", {"item_id": item["id"], "text": EXCERPT}),
        (
            "record_communication_review",
            {
                "source_kind": "gmail",
                "window_from": (NOON - timedelta(days=1)).isoformat(),
                "window_to": NOON.isoformat(),
            },
        ),
    ):
        result = await _call(world, world.reader, name, **arguments)
        assert _refused(result)["code"] == "forbidden"
    assert _count(world, "communication_reviews") == 0
    assert _count(world) == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_context_is_read_with_the_read_scope_only_and_never_across_owners() -> None:
    world = _world()
    item = await _gmail_matter(world)
    await _ok(world, world.claude, "set_communication_context", item_id=item["id"], text=EXCERPT)
    other_owner = await _call(world, world.stranger, "get_communication_item", item_id=item["id"])
    assert _refused(other_owner)["code"] == "not_found"
    assert EXCERPT not in str(other_owner.structured_content)
    write = await _call(
        world, world.stranger, "set_communication_context", item_id=item["id"], text="mine now"
    )
    assert _refused(write)["code"] == "not_found"
    clear = await _call(world, world.stranger, "set_communication_context", item_id=item["id"])
    assert _refused(clear)["code"] == "not_found"
    assert _count(world) == 1
    # Another owner's context row cannot be replaced or cleared by id either.
    row_id = (await _detail(world, item))["item"]["context"][0]["id"]
    foreign = await _call(
        world, world.stranger, "set_communication_context", item_id=item["id"], context_id=row_id
    )
    assert _refused(foreign)["code"] == "not_found"
    assert (await _detail(world, item, world.reader))["item"]["context"][0]["text"] == EXCERPT
    stranger_list = await _ok(world, world.stranger, "get_communications")
    assert stranger_list["items"] == []


# --- reviews -------------------------------------------------------------------------------


def _window() -> dict[str, str]:
    return {
        "window_from": (NOON - timedelta(days=7)).isoformat(),
        "window_to": NOON.isoformat(),
    }


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_review_marks_matters_checked_and_shows_as_the_latest_of_its_source() -> None:
    world = _world()
    first = await _gmail_matter(world)
    second = await _matter(world, title="Second", source_kind="gmail")
    untouched = await _matter(world, title="Slack one", source_kind="slack")
    empty = await _ok(world, world.claude, "get_communications")
    assert empty["reviews"] == []
    world.clock.current = NOON + timedelta(minutes=5)
    recorded = await _ok(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        account_label="Gmail private",
        scope_note="Inbox and the lease label",
        not_accessed_note="Archive was out of reach",
        item_ids=[first["id"], second["id"]],
        **_window(),
    )
    assert recorded["item_count"] == 2
    listed = await _ok(world, world.claude, "get_communications")
    assert [(r["source_kind"], r["account_label"], r["item_count"]) for r in listed["reviews"]] == [
        ("gmail", "Gmail private", 2)
    ]
    review = listed["reviews"][0]
    assert review["id"] == recorded["review_id"]
    assert (review["scope_note"], review["not_accessed_note"]) == (
        "Inbox and the lease label",
        "Archive was out of reach",
    )
    rows = {row["id"]: row for row in listed["items"]}
    checked_at = NOON + timedelta(minutes=5)
    for item in (first, second):
        assert datetime.fromisoformat(rows[item["id"]]["last_checked_at"]) == checked_at
        assert rows[item["id"]]["version"] == item["version"]
    assert rows[untouched["id"]]["last_checked_at"] is None


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_latest_review_per_source_and_account_replaces_the_older_one() -> None:
    world = _world()
    await _ok(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        account_label="Gmail private",
        scope_note="first",
        **_window(),
    )
    world.clock.current = NOON + timedelta(hours=1)
    await _ok(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        account_label="Gmail private",
        scope_note="second",
        **{**_window(), "window_to": world.clock.current.isoformat()},
    )
    await _ok(world, world.claude, "record_communication_review", source_kind="slack", **_window())
    reviews = (await _ok(world, world.claude, "get_communications"))["reviews"]
    assert {(r["source_kind"], r["scope_note"]) for r in reviews} == {
        ("gmail", "second"),
        ("slack", None),
    }
    assert _count(world, "communication_reviews") == 3


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_review_is_refused_for_a_foreign_trashed_or_wrong_source_matter() -> None:
    world = _world()
    mine = await _gmail_matter(world)
    slack = await _matter(world, title="Slack", source_kind="slack")
    theirs = await _ok(
        world,
        world.stranger,
        "save_communication_items",
        items=[{"changes": {"title": "Theirs", "source_kind": "gmail"}}],
    )
    foreign = theirs["items"][0]["item"]
    for ids, code in (
        ([foreign["id"]], "not_found"),
        ([mine["id"], str(uuid4())], "not_found"),
        ([slack["id"]], "validation_error"),
    ):
        result = await _call(
            world,
            world.claude,
            "record_communication_review",
            source_kind="gmail",
            item_ids=ids,
            **_window(),
        )
        assert _refused(result)["code"] == code
    assert _count(world, "communication_reviews") == 0
    detail = (await _detail(world, mine))["item"]
    assert detail["last_checked_at"] is None
    # The other owner's matter was never touched.
    theirs_now = await _ok(world, world.stranger, "get_communication_item", item_id=foreign["id"])
    assert theirs_now["item"]["last_checked_at"] is None


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_review_needs_a_source_a_sane_window_and_at_most_25_matters() -> None:
    world = _world()
    manual = await _call(
        world, world.claude, "record_communication_review", source_kind="manual", **_window()
    )
    assert _refused(manual)["code"] == "validation_error"
    backwards = await _call(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        window_from=NOON.isoformat(),
        window_to=(NOON - timedelta(days=1)).isoformat(),
    )
    assert _refused(backwards)["code"] == "validation_error"
    future = await _call(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        window_from=NOON.isoformat(),
        window_to=(NOON + timedelta(days=1)).isoformat(),
    )
    assert _refused(future)["code"] == "validation_error"
    many = await _call(
        world,
        world.claude,
        "record_communication_review",
        source_kind="gmail",
        item_ids=[str(uuid4()) for _ in range(26)],
        **_window(),
    )
    assert many.is_error
    assert _count(world, "communication_reviews") == 0


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_review_retry_with_the_same_key_records_one_review() -> None:
    world = _world()
    key = f"review-{uuid4().hex}"
    arguments = {"source_kind": "gmail", "idempotency_key": key, **_window()}
    first = await _ok(world, world.claude, "record_communication_review", **arguments)
    second = await _ok(world, world.claude, "record_communication_review", **arguments)
    assert first == second
    assert _count(world, "communication_reviews") == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_new_tools_are_declared_with_their_scopes_and_without_the_app_origin() -> None:
    world = _world()
    async with world.server.client(world.claude) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}
    for name in ("set_communication_context", "record_communication_review"):
        annotations = listed[name].annotations
        assert annotations is not None
        assert annotations.readOnlyHint is False
        assert annotations.destructiveHint is False
        assert "app" not in (listed[name].meta or {}).get("ui", {}).get("visibility", [])
    # Claude may call them without proof of the app: they are model tools.
    item = await _gmail_matter(world)
    assert not (await _write(world, item)).is_error
