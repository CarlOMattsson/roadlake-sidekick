"""The reading-library tools through a real FastMCP client and a real database.

The library is off until the owner turns it on. A source is saved by Claude with its cleaned text,
or captured raw by the app and processed by line numbers, and its memorised flag is computed, never
set. Pages link to each other by title. Every read that carries a title or a text says it is
untrusted, scripts come out inert, and no title, address or text reaches a log or an audit row.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from tests.support.library_tools import (
    World,
    call,
    count_rows,
    make_world,
    ok,
    refusal,
    text_of,
)
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)

URL = "https://example.com/post?id=7"


def _invalid(result: CallToolResult) -> None:
    """A call the input schema refuses before any tool code runs."""

    assert result.is_error
    assert "wrong value" in text_of(result)


async def _save(world: World, **fields: Any) -> dict[str, Any]:
    """A source Claude saves; the record of it."""

    fields.setdefault("url", f"https://example.com/{uuid4().hex}")
    fields.setdefault("title", "A saved article")
    fields.setdefault("body_markdown", "Some cleaned text.")
    return (await ok(world, "save_to_library", **fields))["item"]


# --- the switch -----------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_every_tool_but_the_settings_answers_library_off_until_it_is_turned_on() -> None:
    world = make_world(library=False, review=False)
    some_id = str(uuid4())
    refused: list[tuple[str, bool, dict[str, Any]]] = [
        ("save_to_library", False, {"url": URL}),
        ("capture_to_library", True, {"text": "A text"}),
        (
            "process_library_capture",
            False,
            {"item_id": some_id, "expected_version": 1, "keep_lines": [{"first": 1, "last": 1}]},
        ),
        (
            "update_library_item",
            False,
            {"item_id": some_id, "expected_version": 1, "changes": {"title": "T"}},
        ),
        ("list_library", False, {}),
        ("list_library", False, {"view": "topics"}),
        ("search_library", False, {"query": "anything"}),
        ("get_library_item", False, {"item_id": some_id}),
        ("save_library_page", False, {"title": "Page", "body_markdown": "Text"}),
        ("get_library_page", False, {"title": "Page"}),
    ]
    for name, app, arguments in refused:
        error = refusal(await call(world, name, app, **arguments))
        assert (error["code"], error.get("reason")) == ("library_off", "library_off"), name
    assert count_rows(world, "library_items") == 0

    settings = await ok(world, "update_library_settings", enabled=True)
    assert settings["settings"]["enabled"] is True
    saved = await ok(world, "save_to_library", url=URL, title="First", body_markdown="Text")
    assert saved["already_saved"] is False

    await ok(world, "update_library_settings", enabled=False)
    error = refusal(await call(world, "list_library"))
    assert error["code"] == "library_off"
    # Off keeps everything: turned on again, the source is still there.
    await ok(world, "update_library_settings", enabled=True)
    listed = await ok(world, "list_library", view="all")
    assert [item["title"] for item in listed["items"]] == ["First"]


# --- saving ---------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_same_address_with_a_tracking_parameter_is_already_saved() -> None:
    world = make_world(review=False)
    first = await ok(world, "save_to_library", url=URL, title="The post", body_markdown="Text")
    assert first["already_saved"] is False
    again = await ok(world, "save_to_library", url=f"{URL}&utm_source=newsletter&fbclid=abc")
    assert again["already_saved"] is True
    assert again["item"]["id"] == first["item"]["id"]
    assert again["item"]["version"] == first["item"]["version"]
    assert count_rows(world, "library_items") == 1
    # The same key with other input is a conflict, never a second source.
    key = f"same-{uuid4().hex}"
    await ok(world, "save_to_library", idempotency_key=key, url="https://example.com/one")
    reused = refusal(
        await call(world, "save_to_library", idempotency_key=key, url="https://example.com/two")
    )
    assert reused["code"] == "conflict"
    assert count_rows(world, "library_items") == 2


# --- a capture from the app --------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_capture_is_read_by_numbered_lines_and_processed_by_keep_lines() -> None:
    world = make_world(review=False)
    raw = "Cookie banner\nThe real article\nIt has two lines\nFooter and ads"
    captured = await ok(world, "capture_to_library", app=True, text=raw, url=URL)
    item = captured["item"]
    assert item["processing"] == "unprocessed" and item["captured_via"] == "app"

    unprocessed = await ok(world, "list_library", view="unprocessed")
    assert [row["id"] for row in unprocessed["items"]] == [item["id"]]
    assert unprocessed["total"] == 1

    read = await call(world, "get_library_item", item_id=item["id"], include_body=True)
    structured = read.structured_content
    assert structured is not None and not read.is_error
    assert structured.get("body") is None
    assert structured["capture"]["first_line"] == 1 and structured["capture"]["text"] == raw
    block = text_of(read)
    assert "untrusted" in block.lower()
    for number, line in enumerate(raw.split("\n"), start=1):
        assert f"{number}| {line}" in block

    done = await ok(
        world,
        "process_library_capture",
        item_id=item["id"],
        expected_version=item["version"],
        keep_lines=[{"first": 2, "last": 3}],
        title="The real article",
        summary="About the article.",
        topics=["Reading"],
    )
    processed = done["item"]
    assert processed["processing"] == "processed" and processed["version"] == 2
    assert processed["title"] == "The real article"
    assert [topic["title"] for topic in processed["topics"]] == ["Reading"]

    after = await ok(world, "get_library_item", item_id=item["id"], include_body=True)
    assert after["capture"] is None
    assert after["body"]["markdown"] == "The real article\nIt has two lines"
    assert "Footer" not in str(after) and "Cookie" not in str(after)
    assert (await ok(world, "list_library", view="unprocessed"))["items"] == []

    second = refusal(
        await call(
            world,
            "process_library_capture",
            item_id=item["id"],
            expected_version=2,
            keep_lines=[{"first": 1, "last": 1}],
        )
    )
    assert (second["code"], second["reason"]) == ("conflict", "library_item_processed")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_capture_is_refused_for_lines_outside_it_and_for_a_stale_version() -> None:
    world = make_world(review=False)
    item = (await ok(world, "capture_to_library", app=True, text="One\nTwo\nThree"))["item"]
    outside = refusal(
        await call(
            world,
            "process_library_capture",
            item_id=item["id"],
            expected_version=1,
            keep_lines=[{"first": 2, "last": 9}],
        )
    )
    assert outside["code"] == "library_refused" and "range_out_of_text" in outside["message"]
    neither = refusal(
        await call(world, "process_library_capture", item_id=item["id"], expected_version=1)
    )
    assert "lines_or_body" in neither["message"]
    stale = refusal(
        await call(
            world,
            "process_library_capture",
            item_id=item["id"],
            expected_version=5,
            keep_lines=[{"first": 1, "last": 1}],
        )
    )
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    assert stale["current_version"] == 1


# --- changing a source --------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_item_changes_by_partial_changes_and_clear_and_a_stale_version_conflicts() -> None:
    world = make_world(review=False)
    item = await _save(world, title="Old title", summary="A summary.", topics=["Rust", "Async"])
    assert len(item["topics"]) == 2 and item["version"] == 1

    changed = (
        await ok(
            world,
            "update_library_item",
            item_id=item["id"],
            expected_version=1,
            changes={"title": "New title", "read_next": True},
        )
    )["item"]
    assert changed["title"] == "New title" and changed["read_next"] is True
    assert changed["summary"] == "A summary." and len(changed["topics"]) == 2
    assert changed["version"] == 2

    cleared = (
        await ok(
            world,
            "update_library_item",
            item_id=item["id"],
            expected_version=2,
            changes={},
            clear=["summary", "topics"],
        )
    )["item"]
    assert cleared.get("summary") is None and cleared["topics"] == []
    assert cleared["title"] == "New title" and cleared["version"] == 3

    stale = refusal(
        await call(
            world,
            "update_library_item",
            item_id=item["id"],
            expected_version=1,
            changes={"title": "Stale"},
        )
    )
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    assert stale["current_version"] == 3
    read = (await ok(world, "get_library_item", item_id=item["id"]))["item"]
    assert read["title"] == "New title"

    marked = (
        await ok(
            world,
            "update_library_item",
            item_id=item["id"],
            expected_version=3,
            changes={"reading_state": "read"},
        )
    )["item"]
    assert marked["reading_state"] == "read" and marked["read_at"] is not None


async def _queue(world: World, *titles: str) -> list[dict[str, Any]]:
    """Sources saved as read next, in the order given."""

    return [await _save(world, title=title, read_next=True) for title in titles]


async def _read_next_ids(world: World) -> list[str]:
    listed = await ok(world, "list_library", view="read_next")
    return [row["id"] for row in listed["items"] if row["read_next"]]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_undoing_read_gives_the_source_its_exact_place_in_read_next() -> None:
    world = make_world(review=False)
    first, second, third = await _queue(world, "First", "Second", "Third")
    skimmed = (
        await ok(
            world,
            "update_library_item",
            item_id=first["id"],
            expected_version=first["version"],
            changes={"reading_state": "skimmed"},
        )
    )["item"]
    assert await _read_next_ids(world) == [first["id"], second["id"], third["id"]]
    assert skimmed["read_next_at"] == first["read_next_at"]

    read = (
        await ok(
            world,
            "update_library_item",
            item_id=first["id"],
            expected_version=skimmed["version"],
            changes={"reading_state": "read"},
        )
    )["item"]
    assert read["read_next"] is False and read["read_next_at"] is None
    assert await _read_next_ids(world) == [second["id"], third["id"]]

    key = f"undo-{uuid4().hex}"
    undo: dict[str, Any] = {
        "item_id": first["id"],
        "expected_version": read["version"],
        "idempotency_key": key,
        "changes": {
            "reading_state": "skimmed",
            "read_next": True,
            "restore_skimmed_at": skimmed["skimmed_at"],
            "restore_read_next_at": skimmed["read_next_at"],
        },
    }
    undone = (await ok(world, "update_library_item", **undo))["item"]

    assert undone["reading_state"] == "skimmed" and undone["read_at"] is None
    assert undone["read_next_at"] == skimmed["read_next_at"]
    assert undone["skimmed_at"] == skimmed["skimmed_at"]
    assert await _read_next_ids(world) == [first["id"], second["id"], third["id"]]
    # A retry of the same undo answers as the first did and changes nothing more.
    retried = (await ok(world, "update_library_item", **undo))["item"]
    assert retried == undone and retried["version"] == read["version"] + 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_undo_with_times_that_cannot_be_true_is_refused_and_changes_nothing() -> None:
    world = make_world(review=False)
    item = await _save(world)
    future = "2999-01-01T00:00:00+00:00"
    refused = [
        ({"read_next": True, "restore_read_next_at": future}, "restored_time_in_future"),
        (
            {"reading_state": "skimmed", "restore_skimmed_at": future},
            "restored_time_in_future",
        ),
        (
            {"reading_state": "added", "restore_skimmed_at": "2020-01-01T00:00:00+00:00"},
            "reading_times_inconsistent",
        ),
    ]
    for changes, reason in refused:
        result = refusal(
            await call(
                world,
                "update_library_item",
                item_id=item["id"],
                expected_version=1,
                changes=changes,
            )
        )
        assert result["code"] == "library_refused", result
        assert reason in str(result), result
    # A time that names no state or place to put it with is refused before anything is read.
    for changes in (
        {"title": "T", "restore_read_next_at": "2020-01-01T00:00:00+00:00"},
        {"title": "T", "restore_skimmed_at": "2020-01-01T00:00:00+00:00"},
        {"read_next": False, "restore_read_next_at": "2020-01-01T00:00:00+00:00"},
    ):
        result = refusal(
            await call(
                world,
                "update_library_item",
                item_id=item["id"],
                expected_version=1,
                changes=changes,
            )
        )
        assert result["code"] == "validation_error", result
    # A time without a zone is not a time.
    _invalid(
        await call(
            world,
            "update_library_item",
            item_id=item["id"],
            expected_version=1,
            changes={"read_next": True, "restore_read_next_at": "2020-01-01T00:00:00"},
        )
    )
    read = (await ok(world, "get_library_item", item_id=item["id"]))["item"]
    assert read["version"] == 1 and read["read_next_at"] is None


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_undo_is_the_owners_alone_and_needs_the_version_it_read() -> None:
    world = make_world(review=False)
    (item,) = await _queue(world, "Mine")
    undo = {
        "reading_state": "added",
        "read_next": True,
        "restore_read_next_at": item["read_next_at"],
    }
    strangers = await call(
        world,
        "update_library_item",
        actor=world.stranger,
        item_id=item["id"],
        expected_version=1,
        changes=undo,
    )
    assert refusal(strangers)["code"] == "not_found"
    stale = refusal(
        await call(
            world, "update_library_item", item_id=item["id"], expected_version=7, changes=undo
        )
    )
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    assert (await ok(world, "get_library_item", item_id=item["id"]))["item"]["version"] == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_memorised_cannot_be_set_by_any_argument() -> None:
    world = make_world(review=False)
    item = await _save(world)
    for arguments in (
        {"changes": {"memorised": True}},
        {"changes": {"title": "T"}, "memorised": True},
        {"changes": {"title": "T"}, "clear": ["memorised"]},
    ):
        result = await call(
            world, "update_library_item", item_id=item["id"], expected_version=1, **arguments
        )
        _invalid(result)
    assert (await ok(world, "get_library_item", item_id=item["id"]))["item"]["memorised"] is False
    nothing = refusal(
        await call(world, "update_library_item", item_id=item["id"], expected_version=1, changes={})
    )
    assert nothing["code"] == "validation_error"
    # The save tool has no such argument either.
    _invalid(await call(world, "save_to_library", url=URL, memorised=True))
    assert count_rows(world, "library_items") == 1


# --- pages ----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_page_links_by_title_and_every_save_is_a_revision() -> None:
    world = make_world(review=False)
    source = await _save(world, title="Source of notes")
    rust = await ok(world, "save_library_page", title="Rust", body_markdown="A language.")
    assert rust["page"]["revision"] == 1 and rust["page"]["written_by"] == "claude"
    notes = await ok(
        world,
        "save_library_page",
        title="Notes",
        body_markdown="See [[Rust]] and [[Missing page]].",
        item_ids=[source["id"]],
    )
    assert [link["title"] for link in notes["links"]] == ["Rust"]
    assert notes["links"][0]["id"] == rust["page"]["id"]
    assert notes["missing_links"] == ["Missing page"]
    assert [row["id"] for row in notes["sources"]] == [source["id"]]

    by_title = await ok(world, "get_library_page", title="rust")
    assert by_title["page"]["id"] == rust["page"]["id"]
    assert [row["title"] for row in by_title["linked_from"]] == ["Notes"]

    second = await ok(
        world,
        "save_library_page",
        title="Rust",
        body_markdown="A language. Now with [[Notes]].",
        page_id=rust["page"]["id"],
        expected_version=rust["page"]["version"],
    )
    assert second["page"]["revision"] == 2 and second["page"]["version"] == 2
    assert sorted(row["revision"] for row in second["revisions"]) == [1, 2]
    old = await ok(world, "get_library_page", page_id=rust["page"]["id"], revision=1)
    assert old["page"]["body_markdown"] == "A language." and old["shown_revision"] == 1

    stale = refusal(
        await call(
            world,
            "save_library_page",
            title="Rust",
            body_markdown="Too late",
            page_id=rust["page"]["id"],
            expected_version=1,
        )
    )
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    assert stale["current_version"] == 2
    # A taken title and a half-given update are refused.
    taken = await call(world, "save_library_page", title="NOTES", body_markdown="Another")
    assert refusal(taken)["code"] in {"conflict", "library_refused"}
    half = await call(
        world,
        "save_library_page",
        title="Rust",
        body_markdown="x",
        page_id=rust["page"]["id"],
    )
    assert refusal(half)["code"] == "library_refused"
    unknown = await call(world, "get_library_page", title="No such page")
    assert refusal(unknown)["code"] == "not_found"
    assert refusal(await call(world, "get_library_page"))["code"] == "library_refused"


# --- reading: untrusted and inert -----------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_every_read_with_a_title_or_a_text_is_marked_untrusted() -> None:
    world = make_world(review=False)
    item = await _save(world, title="Qubits explained", body_markdown="Entanglement of qubits.")
    page = await ok(world, "save_library_page", title="Qubits", body_markdown="About qubits")
    saved = await ok(
        world, "save_to_library", url="https://example.com/saved", title="Other", body_markdown="x"
    )
    updated = await ok(
        world,
        "update_library_item",
        item_id=saved["item"]["id"],
        expected_version=saved["item"]["version"],
        changes={"title": "Renamed"},
    )
    replies = {
        "save_to_library": saved,
        "update_library_item": updated,
        "save_library_page": page,
        "get_library_page": await ok(world, "get_library_page", page_id=page["page"]["id"]),
        "get_library_item": await ok(world, "get_library_item", item_id=item["id"]),
        "search_library": await ok(world, "search_library", query="qubits"),
        "list_library:topics": await ok(world, "list_library", view="topics"),
    }
    for view in ("read_next", "unread", "all", "unprocessed"):
        replies[f"list_library:{view}"] = await ok(world, "list_library", view=view)
    for name, reply in replies.items():
        assert reply["untrusted"] is True, name
    assert [hit["title"] for hit in replies["search_library"]["items"]] == ["Qubits explained"]
    assert [hit["title"] for hit in replies["search_library"]["pages"]] == ["Qubits"]
    assert replies["list_library:all"]["total"] == 2
    assert [row["title"] for row in replies["list_library:topics"]["topics"]] == ["Qubits"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_scripts_and_html_of_a_text_come_out_inert() -> None:
    world = make_world(review=False)
    hostile = (
        "<script>alert(1)</script> Hello <img src=x onerror=alert(2)> ![pixel](https://e.com/p.png)\n"
        "[click](javascript:alert(3)) and <b>bold</b>\n```dataviewjs\ndv.pages()\n```\n"
    )
    item = await _save(world, title="Hostile", body_markdown=hostile)
    shown = await ok(world, "get_library_item", item_id=item["id"], include_body=True)
    page = await ok(world, "save_library_page", title="Hostile page", body_markdown=hostile)
    found = await ok(world, "search_library", query="hostile")
    for rendered in (
        shown["body"]["markdown"],
        page["page"]["body_markdown"],
        str(found),
    ):
        assert "<script" not in rendered and "<img" not in rendered and "<b>" not in rendered
        assert "![pixel]" not in rendered and "dataviewjs" not in rendered
    assert "Hello" in shown["body"]["markdown"]
    assert "[click](javascript:" not in shown["body"]["markdown"]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_offset_past_the_text_is_refused_and_one_owner_never_sees_anothers() -> None:
    world = make_world(review=False)
    item = await _save(world, title="Long", body_markdown="Long text " * 50)
    beyond = await call(
        world, "get_library_item", item_id=item["id"], include_body=True, body_offset=10**9
    )
    assert refusal(beyond)["code"] == "validation_error"

    for name, arguments in (
        ("get_library_item", {"item_id": item["id"]}),
        (
            "update_library_item",
            {"item_id": item["id"], "expected_version": 1, "changes": {"title": "x"}},
        ),
    ):
        refused = await call(world, name, actor=world.stranger, **arguments)
        assert refusal(refused)["code"] == "not_found", name
    theirs = await ok(world, "list_library", view="all", actor=world.stranger)
    assert theirs["items"] == [] and theirs["total"] == 0
    assert (await ok(world, "search_library", query="long", actor=world.stranger))["items"] == []


# --- the app's mark ------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_capture_tool_is_refused_without_the_apps_mark() -> None:
    world = make_world(review=False)
    refused = await call(world, "capture_to_library", text="A text without the app's mark")
    assert refusal(refused)["code"] == "forbidden"
    assert count_rows(world, "library_items") == 0


# --- privacy ----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_title_address_or_text_reaches_a_log_or_an_audit_row(all_logs: _Collector) -> None:
    world = make_world(review=False)
    marks = {
        "title": "SENTINEL-TITLE-alpha",
        "url": "https://example.com/SENTINEL-URL-bravo",
        "body": "SENTINEL-BODY-foxtrot text",
        "summary": "SENTINEL-SUMMARY-delta",
        "topic": "SENTINEL-TOPIC-echo",
        "capture": "SENTINEL-CAPTURE-foxtrot\nSENTINEL-KEPT-golf",
        "page": "SENTINEL-PAGE-hotel",
        "pagetext": "SENTINEL-PAGETEXT-india with [[SENTINEL-LINK-juliet]]",
        "note": "SENTINEL-NOTE-kilo",
        "query": "SENTINEL-QUERY-lima",
    }
    saved = await ok(
        world,
        "save_to_library",
        url=marks["url"],
        title=marks["title"],
        body_markdown=marks["body"],
        summary=marks["summary"],
        topics=[marks["topic"]],
    )
    item = saved["item"]
    await ok(world, "save_to_library", url=f"{marks['url']}?utm_source=x")
    captured = (await ok(world, "capture_to_library", app=True, text=marks["capture"]))["item"]
    await ok(world, "get_library_item", item_id=captured["id"], include_body=True)
    await ok(
        world,
        "process_library_capture",
        item_id=captured["id"],
        expected_version=1,
        keep_lines=[{"first": 2, "last": 2}],
    )
    await ok(
        world,
        "update_library_item",
        item_id=item["id"],
        expected_version=1,
        changes={"title": marks["note"]},
        clear=["summary"],
    )
    page = await ok(
        world, "save_library_page", title=marks["page"], body_markdown=marks["pagetext"]
    )
    await ok(world, "get_library_page", page_id=page["page"]["id"])
    await ok(world, "update_library_settings", guide_note=marks["note"] + "-guide")
    await ok(world, "search_library", query=marks["query"])
    await ok(world, "list_library", view="all")
    await ok(world, "list_library", view="topics")
    # Refusals and a stranger's reads leave nothing behind either.
    await call(world, "get_library_item", item_id=item["id"], actor=world.stranger)
    await call(world, "save_to_library", url="ftp://example.com/SENTINEL-FTP-mike")
    await call(
        world,
        "update_library_item",
        item_id=item["id"],
        expected_version=9,
        changes={"title": "SENTINEL-STALE-november"},
    )

    rendered = all_logs.rendered()
    assert all(record.exc_info is None for record in all_logs.records)
    with world.container.session_factory.begin() as session:
        audit = session.execute(
            text("SELECT string_agg(t::text, ' ') FROM sidekick.audit_events t")
        ).scalar_one()
    assert "library_item.saved" in audit
    for sentinel in (
        *marks.values(),
        "SENTINEL-KEPT-golf",
        "SENTINEL-LINK-juliet",
        "SENTINEL-FTP-mike",
        "SENTINEL-STALE-november",
        "SENTINEL-URL-bravo",
    ):
        for line in sentinel.split("\n"):
            assert line not in rendered, line
            assert line not in audit, line
