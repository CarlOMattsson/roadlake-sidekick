"""The sources of the reading library against PostgreSQL: saving, processing, reading and lists."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.library.application import FactSource, SourceInput
from sidekick.library.domain.capture import LineRange
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.facts import FactDraft
from sidekick.library.domain.reading import ReadingState
from sidekick.library.domain.records import CapturedVia, ItemListView, Processing
from sidekick.lifecycle.domain import RecordKind
from sidekick.shared.errors import (
    ConflictError,
    IdempotencyKeyReusedError,
    InvalidInputError,
    NotFoundError,
    PermissionDeniedError,
    ValidationError,
)
from tests.support.library_rows import insert_item
from tests.support.library_service import World, make_world, next_key

pytestmark = pytest.mark.integration


def refusal_of(call: Callable[[], Any]) -> str:
    with pytest.raises(LibraryRefusedError) as caught:
        call()
    return caught.value.refusal


def listed(world: World, view: ItemListView, limit: int = 2, **kwargs: Any) -> list[UUID]:
    """Every source of a view, read page by page, with no repeats."""

    ids: list[UUID] = []
    cursor = None
    while True:
        page = world.container.library.items.list_items(
            world.actor, view, limit=limit, cursor=cursor, **kwargs
        )
        ids.extend(entry.head.id for entry in page.items)
        cursor = page.next_cursor
        if cursor is None:
            break
    assert len(ids) == len(set(ids))
    return ids


# --- the switch ---------------------------------------------------------------------------


def test_the_library_is_off_until_the_owner_turns_it_on() -> None:
    world = make_world(library=False)
    library, actor = world.container.library, world.actor
    assert library.settings.get(actor).enabled is False
    calls: list[Callable[[], Any]] = [
        lambda: library.items.save(
            actor,
            SourceInput(url="https://example.com/a"),
            captured_via=CapturedVia.CLAUDE,
            idempotency_key=next_key(),
        ),
        lambda: library.items.list_items(actor, ItemListView.ALL),
        lambda: library.items.list_topics(actor),
        lambda: library.items.search(actor, "anything"),
        lambda: library.items.get(actor, uuid4()),
        lambda: library.pages.get(actor, title="Anything"),
        lambda: library.facts.list_facts(actor),
        lambda: library.facts.propose(
            actor, [FactDraft("Q?", "A")], FactSource(), idempotency_key=next_key()
        ),
    ]
    for call in calls:
        with pytest.raises(ValidationError) as caught:
            call()
        assert caught.value.reason == "library_off"
    library.settings.update(actor, idempotency_key=next_key(), enabled=True)
    world.save("https://example.com/a")
    library.settings.update(actor, idempotency_key=next_key(), enabled=False)
    with pytest.raises(ValidationError):
        library.items.list_items(actor, ItemListView.ALL)
    library.settings.update(actor, idempotency_key=next_key(), enabled=True)
    assert len(listed(world, ItemListView.ALL)) == 1


def test_settings_change_by_version_and_replay_by_key() -> None:
    world = make_world(library=False)
    settings, actor = world.container.library.settings, world.actor
    first = settings.update(actor, idempotency_key="s1", enabled=True, guide_note="  My way  ")
    assert first.enabled and first.guide_note == "My way"
    assert (
        settings.update(actor, idempotency_key="s1", enabled=True, guide_note="  My way  ") == first
    )
    assert settings.update(actor, idempotency_key="s2", enabled=True).version == first.version
    with pytest.raises(ConflictError) as stale:
        settings.update(actor, idempotency_key="s3", expected_version=1, vault_mirror=True)
    assert stale.value.reason == "stale_version"
    changed = settings.update(
        actor, idempotency_key="s4", expected_version=first.version, vault_mirror=True
    )
    assert changed.version == first.version + 1 and changed.vault_mirror
    with pytest.raises(IdempotencyKeyReusedError):
        settings.update(actor, idempotency_key="s1", enabled=False)
    assert settings.update(actor, idempotency_key="s5", guide_note=None).guide_note is None
    with pytest.raises(ValidationError):
        settings.update(actor, idempotency_key="s6", guide_note="x" * 4001)
    with pytest.raises(PermissionDeniedError):
        settings.update(world.actor_with("library:read"), idempotency_key="s7", enabled=False)
    assert settings.get(world.stranger_actor).guide_note is None


# --- saving ---------------------------------------------------------------------------------


def test_a_source_is_saved_with_its_address_text_summary_and_topics() -> None:
    world = make_world()
    saved = world.save(
        "HTTPS://Example.COM:443/Post?utm_source=x&id=7#top",
        title="  A   Post ",
        body="word " * 500,
        summary=" Short ",
        topics=("Rust", "Async"),
    )
    head = saved.view.head
    assert saved.already_saved is False
    assert (head.title, head.source_domain, head.summary) == ("A Post", "example.com", "Short")
    assert head.url == "https://example.com/Post?utm_source=x&id=7#top"
    assert head.processing is Processing.PROCESSED and head.reading_minutes == 2
    assert [topic.title for topic in saved.view.extras.topics] == ["Async", "Rust"]
    assert head.version == 1 and head.created_at == world.clock.now()


def test_the_same_address_answers_the_source_and_fills_a_missing_text_once() -> None:
    world = make_world()
    first = world.save("https://example.com/a")
    assert first.view.head.processing is Processing.UNPROCESSED
    assert first.view.head.title == "example.com"
    second = world.save("https://EXAMPLE.com/a?utm_medium=mail&fbclid=1#x", body="The page text")
    assert second.already_saved and second.view.head.id == first.view.head.id
    assert second.view.head.version == 2 and second.view.head.title == "example.com"
    assert second.view.head.processing is Processing.PROCESSED
    third = world.save("https://example.com/a", body="Another text")
    assert third.already_saved and third.view.head.version == 2
    detail = world.container.library.items.get(world.actor, first.view.head.id, include_body=True)
    assert detail.text is not None and detail.text.text == "The page text"
    other = world.save("https://example.com/a", actor=world.stranger_actor)
    assert other.view.head.id != first.view.head.id and not other.already_saved
    assert len(listed(world, ItemListView.ALL)) == 1


def test_a_replayed_key_answers_the_first_save_and_a_changed_one_is_refused() -> None:
    world = make_world()
    items = world.container.library.items
    source = SourceInput(url="https://example.com/r", body_markdown="Text")
    kwargs: dict[str, Any] = {"captured_via": CapturedVia.CLAUDE, "idempotency_key": "same"}
    one = items.save(world.actor, source, **kwargs)
    two = items.save(world.actor, source, **kwargs)
    assert one.view.head.id == two.view.head.id and not two.already_saved
    assert len(listed(world, ItemListView.ALL)) == 1
    with pytest.raises(IdempotencyKeyReusedError):
        items.save(
            world.actor, SourceInput(url="https://example.com/r", body_markdown="B"), **kwargs
        )


def test_at_most_200_sources_are_saved_a_day() -> None:
    world = make_world()
    with world.container.session_factory.begin() as session:
        for number in range(200):
            insert_item(
                session.connection(),
                str(world.owner),
                created_at=world.clock.now(),
                title=str(number),
            )
    assert (
        refusal_of(lambda: world.save("https://example.com/one-too-many")) == "captures_today_full"
    )
    world.clock.advance(days=1)
    assert world.save("https://example.com/next-day").already_saved is False


def test_what_cannot_be_a_source_is_refused_with_a_closed_word() -> None:
    world = make_world()
    assert refusal_of(lambda: world.save()) == "source_empty"
    assert refusal_of(lambda: world.save("ftp://example.com/a")) == "url_scheme_refused"
    assert (
        refusal_of(lambda: world.save("https://user:pw@example.com/a")) == "url_credentials_refused"
    )
    assert refusal_of(lambda: world.save("https://example.com/", body="a", capture="b")) == (
        "body_or_capture"
    )
    assert refusal_of(lambda: world.save("https://example.com/", summary="x" * 1201)) == (
        "summary_too_long"
    )
    assert (
        refusal_of(lambda: world.save("https://example.com/", topics=("a|b",))) == "topic_invalid"
    )
    assert refusal_of(lambda: world.save("https://example.com/", topics=tuple("abcdefghijk"))) == (
        "too_many_topics"
    )
    assert refusal_of(lambda: world.save(capture="   \n ")) == "capture_empty"


# --- processing -----------------------------------------------------------------------------


def test_a_capture_becomes_a_source_by_the_lines_to_keep_and_loses_its_raw_text() -> None:
    world = make_world()
    items = world.container.library.items
    capture = "Cookie banner\nThe real article starts here\nIt has two lines\nFooter\nSubscribe"
    saved = world.save(capture=capture, via=CapturedVia.APP, read_next=False)
    item_id = saved.view.head.id
    assert saved.view.head.title == "Cookie banner"
    assert saved.view.head.processing is Processing.UNPROCESSED
    raw = items.get(world.actor, item_id, include_body=True)
    assert raw.text is not None and raw.text.first_line == 1
    assert raw.text.text == capture
    args: dict[str, Any] = {"expected_version": 1, "idempotency_key": next_key()}
    assert refusal_of(lambda: items.process(world.actor, item_id, **args)) == "lines_or_body"
    assert (
        refusal_of(
            lambda: items.process(
                world.actor, item_id, keep_lines=[LineRange(1, 1)], body_markdown="b", **args
            )
        )
        == "lines_or_body"
    )
    assert (
        refusal_of(
            lambda: items.process(
                world.actor, item_id, keep_lines=[LineRange(1, 3), LineRange(3, 4)], **args
            )
        )
        == "range_overlap"
    )
    assert (
        refusal_of(
            lambda: items.process(world.actor, item_id, keep_lines=[LineRange(4, 9)], **args)
        )
        == "range_out_of_text"
    )
    done = items.process(
        world.actor,
        item_id,
        keep_lines=[LineRange(2, 3)],
        title="The article",
        topics=("Reading",),
        **args,
    )
    assert done.head.processing is Processing.PROCESSED and done.head.version == 2
    assert done.head.title == "The article" and done.extras.topics[0].title == "Reading"
    kept = items.get(world.actor, item_id, include_body=True)
    assert kept.text is not None and kept.text.first_line is None
    assert kept.text.text == "The real article starts here\nIt has two lines"
    assert "Footer" not in kept.text.text


def test_a_source_with_a_text_is_not_processed_again_and_a_stale_version_is_refused() -> None:
    world = make_world()
    items = world.container.library.items
    capture = world.save(capture="One\nTwo")
    item_id = capture.view.head.id
    with pytest.raises(ConflictError) as stale:
        items.process(
            world.actor, item_id, expected_version=7, idempotency_key=next_key(), body_markdown="x"
        )
    assert stale.value.reason == "stale_version" and stale.value.current_version == 1
    written = items.process(
        world.actor,
        item_id,
        expected_version=1,
        idempotency_key=next_key(),
        body_markdown="# Notes\nText",
    )
    assert written.head.reading_minutes == 1
    with pytest.raises(ConflictError) as processed:
        items.process(
            world.actor, item_id, expected_version=2, idempotency_key=next_key(), body_markdown="y"
        )
    assert processed.value.reason == "library_item_processed"
    summary_only = world.save("https://example.com/s", summary="Only a summary")
    assert summary_only.view.head.processing is Processing.PROCESSED
    assert (
        refusal_of(
            lambda: items.process(
                world.actor,
                summary_only.view.head.id,
                expected_version=1,
                idempotency_key=next_key(),
                keep_lines=[LineRange(1, 1)],
            )
        )
        == "capture_missing"
    )


# --- changing -------------------------------------------------------------------------------


def test_reading_states_move_both_ways_and_reading_a_source_clears_read_next() -> None:
    world = make_world()
    items = world.container.library.items
    item_id = world.save("https://example.com/r", body="Text", read_next=True).view.head.id

    def update(version: int, **fields: Any) -> Any:
        return items.update(
            world.actor, item_id, expected_version=version, idempotency_key=next_key(), **fields
        ).head

    skimmed = update(1, reading_state=ReadingState.SKIMMED)
    assert skimmed.reading.skimmed_at == world.clock.now() and skimmed.reading.read_next
    read = update(2, reading_state=ReadingState.READ)
    assert read.reading.read_at is not None and not read.reading.read_next
    assert read.reading.skimmed_at is not None
    back = update(3, reading_state=ReadingState.ADDED)
    assert back.reading.skimmed_at is None and back.reading.read_at is None
    world.clock.advance(hours=1)
    marked = update(4, read_next=True)
    world.clock.advance(hours=1)
    assert update(5, read_next=True).reading.read_next_at == marked.reading.read_next_at
    assert not update(6, read_next=False).reading.read_next
    with pytest.raises(ConflictError) as stale:
        update(1, title="Late")
    assert stale.value.reason == "stale_version" and stale.value.current_version == 7
    with pytest.raises(ValidationError):
        update(7)
    assert update(7, title=" New  title ", summary="A summary").title == "New title"
    assert update(8, summary=None).summary is None
    assert refusal_of(lambda: update(9, title="   ")) == "title_invalid"
    assert refusal_of(lambda: update(9, summary="y" * 1201)) == "summary_too_long"


def test_topics_are_pages_that_exist_empty_and_follow_the_source() -> None:
    world = make_world()
    library = world.container.library
    saved = world.save(
        "https://example.com/t", body="Text", topics=("Python", "python", " PYTHON ")
    )
    item_id = saved.view.head.id
    assert [topic.title for topic in saved.view.extras.topics] == ["Python"]
    topics = library.items.list_topics(world.actor).items
    assert [(topic.title, topic.items, topic.has_text) for topic in topics] == [
        ("Python", 1, False)
    ]
    page = library.pages.get(world.actor, title="PYTHON")
    assert page.page.body_markdown == "" and [view.head.id for view in page.sources] == [item_id]
    moved = library.items.update(
        world.actor, item_id, expected_version=1, idempotency_key=next_key(), topics=("Go",)
    )
    assert [topic.title for topic in moved.extras.topics] == ["Go"]
    cleared = library.items.update(
        world.actor, item_id, expected_version=2, idempotency_key=next_key(), topics=()
    )
    assert cleared.extras.topics == ()
    titles = [topic.title for topic in library.items.list_topics(world.actor).items]
    assert titles == ["Go", "Python"]
    for name in ("Delta", "Alpha", "Camel", "Bravo"):
        world.save(topics=(name,), body=name)
    seen: list[str] = []
    cursor = None
    while True:
        page_of = library.items.list_topics(world.actor, limit=2, cursor=cursor)
        seen.extend(topic.title for topic in page_of.items)
        cursor = page_of.next_cursor
        if cursor is None:
            break
    assert seen == ["Alpha", "Bravo", "Camel", "Delta", "Go", "Python"]


# --- lists ----------------------------------------------------------------------------------


def test_every_list_view_pages_without_repeats_or_gaps_and_binds_its_cursor() -> None:
    world = make_world()
    items = world.container.library.items
    made = []
    for number in range(6):
        world.clock.advance(minutes=1)
        made.append(world.save(f"https://example.com/{number}", body="Text").view.head.id)
    captures = [
        world.save(capture="Raw one").view.head.id,
        world.save(capture="Raw two").view.head.id,
    ]
    read_id = made[1]
    items.update(
        world.actor,
        read_id,
        expected_version=1,
        idempotency_key=next_key(),
        reading_state=ReadingState.READ,
    )
    everything = items.list_items(world.actor, ItemListView.ALL, limit=25).items
    newest_first = [
        entry.head.id
        for entry in sorted(everything, key=lambda e: (e.head.created_at, e.head.id), reverse=True)
    ]
    assert listed(world, ItemListView.ALL) == newest_first and len(newest_first) == 8
    assert listed(world, ItemListView.ALL, limit=3) == newest_first
    unread = [item_id for item_id in newest_first if item_id != read_id]
    assert listed(world, ItemListView.UNREAD) == unread
    assert set(listed(world, ItemListView.UNPROCESSED)) == set(captures)
    assert listed(world, ItemListView.UNPROCESSED, limit=1) == [
        item_id for item_id in newest_first if item_id in captures
    ]
    first = items.list_items(world.actor, ItemListView.ALL, limit=2)
    assert first.next_cursor is not None
    assert len(first.items) == 2 and first.total == 8
    assert items.list_items(world.actor, ItemListView.UNREAD, limit=2).total == 7
    for bad in (first.next_cursor, "garbage"):
        with pytest.raises(InvalidInputError):
            items.list_items(world.actor, ItemListView.UNREAD, limit=2, cursor=bad)
    with pytest.raises(InvalidInputError):
        items.list_items(world.stranger_actor, ItemListView.ALL, limit=2, cursor=first.next_cursor)
    with pytest.raises(InvalidInputError):
        items.list_items(world.actor, ItemListView.ALL, limit=0)
    with pytest.raises(InvalidInputError):
        items.list_items(world.actor, ItemListView.ALL, limit=26)
    world.container.library.pages.save(
        world.actor, title="Pile", body_markdown="", item_ids=made[:3], idempotency_key=next_key()
    )
    topic_id = world.container.library.pages.get(world.actor, title="Pile").page.id
    assert set(listed(world, ItemListView.ALL, limit=1, topic_id=topic_id)) == set(made[:3])


def test_read_next_goes_by_marking_then_the_top_priorities_topics_then_the_oldest() -> None:
    world = make_world()
    items = world.container.library.items
    world.top_priority("Learn Rust")
    world.top_priority("Platform", project="Kubernetes")
    world.top_priority("Hobby", project="Cooking", status="unverified")

    def save(name: str, **fields: Any) -> UUID:
        world.clock.advance(minutes=1)
        return world.save(f"https://example.com/{name}", body=name, **fields).view.head.id

    plain_old = save("plain-old")
    project_topic = save("project", topics=("Kubernetes",))
    priority_topic = save("priority", topics=("learn  rust",))
    other = save("other")
    unlinked = save("unlinked", topics=("Cooking",))
    first_marked = save("marked-a", read_next=True)
    second_marked = save("marked-b", read_next=True)
    late_marked = save("marked-late")
    done = save("done", read_next=True)
    world.clock.advance(minutes=30)
    items.update(
        world.actor, late_marked, expected_version=1, idempotency_key=next_key(), read_next=True
    )
    items.update(
        world.actor,
        done,
        expected_version=1,
        idempotency_key=next_key(),
        reading_state=ReadingState.READ,
    )
    expected = [
        first_marked, second_marked, late_marked, project_topic, priority_topic,
        plain_old, other, unlinked,
    ]  # fmt: skip
    assert listed(world, ItemListView.READ_NEXT, limit=25) == expected
    assert listed(world, ItemListView.READ_NEXT, limit=3) == expected
    assert listed(world, ItemListView.READ_NEXT, limit=1) == expected


# --- reading ----------------------------------------------------------------------------------


def test_search_finds_words_prefixes_and_misspelt_titles_with_short_snippets() -> None:
    world = make_world()
    library = world.container.library
    quantum = world.save(
        "https://example.com/q",
        title="Quantum",
        body="Qubits and entanglement are central. " * 40,
        summary="About qubits",
    ).view.head.id
    world.save(title="Cooking", body="Pasta and tomato")
    long_words = " ".join(["z" * 90] * 40 + ["needle"])
    needle = world.save(title="Long words", body=long_words).view.head.id
    page = library.pages.save(
        world.actor,
        title="Entanglement notes",
        body_markdown="How entanglement works",
        idempotency_key=next_key(),
    ).page
    hits = library.items.search(world.actor, "entanglement")
    assert [hit.view.head.id for hit in hits.items] == [quantum]
    assert [hit.page.id for hit in hits.pages] == [page.id]
    assert all(0 < len(hit.snippet) <= 200 for hit in (*hits.items, *hits.pages))

    def item_ids(query: str) -> list[UUID]:
        return [hit.view.head.id for hit in library.items.search(world.actor, query).items]

    assert item_ids("quantun") == [quantum]
    assert quantum in item_ids("entangle")
    needle_hits = library.items.search(world.actor, "needle")
    assert [hit.view.head.id for hit in needle_hits.items] == [needle]
    assert needle_hits.pages == () and len(needle_hits.items[0].snippet) <= 200
    nothing = library.items.search(world.actor, "qqqqqq")
    assert (nothing.items, nothing.pages) == ((), ())
    strangers = library.items.search(world.stranger_actor, "entanglement")
    assert (strangers.items, strangers.pages) == ((), ())
    assert refusal_of(lambda: library.items.search(world.actor, "a")) == "query_too_short"
    for limit in (0, 11):
        with pytest.raises(InvalidInputError):
            library.items.search(world.actor, "entanglement", limit=limit)
    item = library.items.get(world.actor, quantum).view.head
    world.container.lifecycle.trash(
        world.actor,
        RecordKind.LIBRARY_ITEM,
        quantum,
        version=item.version,
        idempotency_key=next_key(),
    )
    after_trash = library.items.search(world.actor, "entanglement")
    assert after_trash.items == ()
    assert [hit.page.id for hit in after_trash.pages] == [page.id]


def test_a_long_text_is_read_in_pieces_and_a_capture_keeps_its_line_numbers() -> None:
    world = make_world()
    items = world.container.library.items
    lines = [f"Line {number:05d} " + "word " * 5 for number in range(1000)]
    body_id = world.save("https://example.com/long", body="\n".join(lines)).view.head.id
    capture_id = world.save(capture="\n".join(lines)).view.head.id
    for item_id, raw in ((body_id, False), (capture_id, True)):
        assert items.get(world.actor, item_id).text is None
        pieces = []
        offset = 0
        while offset is not None:
            detail = items.get(world.actor, item_id, include_body=True, offset=offset)
            piece = detail.text
            assert piece is not None and (piece.first_line is not None) is raw and detail.has_text
            assert 0 < len(piece.text) <= 20_000
            if raw:
                assert piece.first_line == "".join(pieces).count("\n") + 1
            if piece.next_offset is not None:
                assert piece.text.endswith("\n")
            pieces.append(piece.text)
            offset = piece.next_offset
        assert len(pieces) > 1 and "".join(pieces).startswith("Line 00000")
        assert "".join(pieces).count("Line ") == 1000 and len("".join(pieces)) == piece.total_chars
        for bad in (-1, piece.total_chars + 1):
            with pytest.raises(InvalidInputError):
                items.get(world.actor, item_id, include_body=True, offset=bad)


# --- who may --------------------------------------------------------------------------------


def test_every_use_case_needs_its_scopes() -> None:
    world = make_world()
    library = world.container.library
    item_id = world.save("https://example.com/s", body="Text").view.head.id
    reader, writer, nobody = (
        world.actor_with("library:read"),
        world.actor_with("library:write"),
        world.actor_with("review:read", "review:write"),
    )
    assert library.items.get(reader, item_id).view.head.id == item_id
    assert (
        library.items.search(reader, "text").items and library.items.list_topics(reader).items == []
    )
    assert library.items.list_items(reader, ItemListView.ALL).items
    source = SourceInput(url="https://example.com/new")
    for who in (reader, writer, nobody):
        with pytest.raises(PermissionDeniedError):
            library.items.save(
                who, source, captured_via=CapturedVia.CLAUDE, idempotency_key=next_key()
            )
        with pytest.raises(PermissionDeniedError):
            library.items.update(
                who, item_id, expected_version=1, idempotency_key=next_key(), title="t"
            )
        with pytest.raises(PermissionDeniedError):
            library.pages.save(who, title="T", body_markdown="b", idempotency_key=next_key())
    for who in (writer, nobody):
        for call in (
            lambda who=who: library.items.get(who, item_id),
            lambda who=who: library.items.list_items(who, ItemListView.ALL),
            lambda who=who: library.items.search(who, "text"),
            lambda who=who: library.items.list_topics(who),
            lambda who=who: library.pages.get(who, title="T"),
            lambda who=who: library.facts.list_facts(who),
            lambda who=who: library.settings.get(who),
        ):
            with pytest.raises(PermissionDeniedError):
                call()


def test_another_owners_ids_are_never_found() -> None:
    world = make_world()
    library, stranger = world.container.library, world.stranger_actor
    mine = world.save("https://example.com/mine", body="Mine", topics=("Mine",)).view
    item_id, topic_id = mine.head.id, mine.extras.topics[0].id
    args: dict[str, Any] = {"expected_version": 1, "idempotency_key": next_key()}
    for call in (
        lambda: library.items.get(stranger, item_id),
        lambda: library.items.update(stranger, item_id, title="x", **args),
        lambda: library.items.process(stranger, item_id, keep_lines=[LineRange(1, 1)], **args),
        lambda: library.pages.get(stranger, page_id=topic_id),
        lambda: library.pages.get(stranger, title="Mine"),
        lambda: library.pages.save(
            stranger,
            title="Theirs",
            body_markdown="b",
            item_ids=[item_id],
            idempotency_key=next_key(),
        ),
        lambda: library.facts.propose(
            stranger,
            [FactDraft("Q?", "A")],
            FactSource(item_id=item_id),
            idempotency_key=next_key(),
        ),
        lambda: world.container.lifecycle.trash(
            stranger, RecordKind.LIBRARY_ITEM, item_id, version=1, idempotency_key=next_key()
        ),
        lambda: world.container.lifecycle.trash(
            stranger, RecordKind.LIBRARY_PAGE, topic_id, version=1, idempotency_key=next_key()
        ),
    ):
        with pytest.raises(NotFoundError):
            call()
    assert library.items.list_items(stranger, ItemListView.ALL, topic_id=topic_id).items == []
    assert library.items.list_topics(stranger).items == []
