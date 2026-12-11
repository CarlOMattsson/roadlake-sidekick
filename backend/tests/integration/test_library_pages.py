"""The wiki of the reading library against PostgreSQL: pages, revisions, links and safe text."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy.orm import Session

from sidekick.library.application import PageDetail
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.records import Author, TopicRef
from sidekick.library.pages_store import PageStore
from sidekick.lifecycle.domain import RecordKind
from sidekick.shared.change_source import change_source
from sidekick.shared.errors import ConflictError, IdempotencyKeyReusedError, NotFoundError
from tests.support.library_service import World, make_world, next_key

pytestmark = pytest.mark.integration


def write(
    world: World,
    title: str,
    body: str = "",
    *,
    page: PageDetail | None = None,
    items: tuple[UUID, ...] = (),
    key: str = "",
) -> PageDetail:
    """A new page, or the next revision of `page`."""

    extra: dict[str, Any] = {}
    if page is not None:
        extra = {"page_id": page.page.id, "expected_version": page.page.version}
    return world.container.library.pages.save(
        world.actor,
        title=title,
        body_markdown=body,
        item_ids=items,
        idempotency_key=key or next_key("page"),
        **extra,
    )


def refusal_of(world: World, title: str, body: str = "", **kwargs: Any) -> str:
    with pytest.raises(LibraryRefusedError) as caught:
        write(world, title, body, **kwargs)
    return caught.value.refusal


def test_a_page_is_written_and_revised_with_its_version() -> None:
    world = make_world()
    first = write(world, "  Rust ", "Memory safety")
    assert first.page.title == "Rust" and first.page.revision == 1 and first.page.version == 1
    assert first.page.written_by is Author.CLAUDE and first.shown_revision == 1
    world.clock.advance(minutes=5)
    with change_source("you"):
        second = write(world, "Rust", "Memory safety and speed", page=first)
    assert (second.page.revision, second.page.version) == (2, 2)
    assert second.page.written_by is Author.YOU and second.page.updated_at == world.clock.now()
    assert [entry.revision for entry in second.revisions] == [2, 1]
    with pytest.raises(ConflictError) as stale:
        write(world, "Rust", "Late", page=first)
    assert stale.value.reason == "stale_version" and stale.value.current_version == 2
    assert world.container.library.pages.get(
        world.actor, page_id=first.page.id
    ).page.body_markdown == ("Memory safety and speed")


def test_a_page_id_and_its_version_come_together() -> None:
    world = make_world()
    pages = world.container.library.pages
    page = write(world, "Rust", "Text")
    with pytest.raises(LibraryRefusedError) as caught:
        pages.save(
            world.actor,
            title="Rust",
            body_markdown="x",
            page_id=page.page.id,
            idempotency_key=next_key(),
        )
    assert caught.value.refusal == "page_and_version"
    with pytest.raises(LibraryRefusedError) as caught:
        pages.save(
            world.actor,
            title="Rust",
            body_markdown="x",
            expected_version=1,
            idempotency_key=next_key(),
        )
    assert caught.value.refusal == "page_and_version"
    with pytest.raises(LibraryRefusedError) as caught:
        pages.get(world.actor)
    assert caught.value.refusal == "page_or_title"
    with pytest.raises(LibraryRefusedError):
        pages.get(world.actor, page_id=page.page.id, title="Rust")


def test_a_title_another_live_page_has_is_refused_however_it_is_written() -> None:
    world = make_world()
    rust = write(world, "Rust", "Text")
    other = write(world, "Go", "Text")
    for title in ("Rust", "rust", "  RUST  ", "Rust"):
        with pytest.raises(ConflictError) as taken:
            write(world, title, "Another")
        assert taken.value.reason == "library_page_exists"
    with pytest.raises(ConflictError) as renamed:
        write(world, "rust", "Taking the name", page=other)
    assert renamed.value.reason == "library_page_exists"
    assert world.container.library.pages.get(world.actor, page_id=other.page.id).page.title == "Go"
    assert world.container.library.pages.get(world.actor, title="go").page.revision == 1
    same = write(world, "RUST", "Own name in other case", page=rust)
    assert same.page.title == "RUST" and same.page.revision == 2
    # A page in the trash gives its title up.
    world.container.lifecycle.trash(
        world.actor, RecordKind.LIBRARY_PAGE, other.page.id, version=1, idempotency_key=next_key()
    )
    assert write(world, "Go", "A new page").page.id != other.page.id
    with pytest.raises(NotFoundError):
        world.container.library.pages.get(world.actor, page_id=other.page.id)


def test_links_are_found_resolved_and_read_back_from_the_page_they_name() -> None:
    world = make_world()
    rust = write(world, "Rust", "The language")
    go = write(world, "Go", "Another language")
    notes = write(
        world,
        "Notes",
        "See [[Rust]], [[Missing page]], [[ rust |alias]], [[Go#Heading]] and [[Rust]] again.",
    )
    assert [(link.title, link.id) for link in notes.links] == [
        ("Rust", rust.page.id),
        ("Go", go.page.id),
    ]
    assert notes.missing_links == ("Missing page",)
    assert [ref.title for ref in notes.linked_from] == []
    write(world, "Missing page", "Now it exists")
    again = world.container.library.pages.get(world.actor, title="notes")
    assert [link.title for link in again.links] == ["Rust", "Missing page", "Go"]
    assert again.missing_links == ()
    backlinks = world.container.library.pages.get(world.actor, page_id=rust.page.id).linked_from
    assert [(ref.id, ref.title) for ref in backlinks] == [(notes.page.id, "Notes")]
    assert world.container.library.pages.get(world.actor, page_id=go.page.id).linked_from[
        0
    ].title == ("Notes")
    assert world.container.library.pages.get(world.actor, page_id=notes.page.id).linked_from == ()
    # Spaces around a title and in it do not change which page a link names.
    write(world, "Big  Language", "x")
    spaced = write(world, "Spaced", "Look at [[  go ]] and [[big language]].")
    assert [link.title for link in spaced.links] == ["Go", "Big Language"]
    assert spaced.missing_links == ()
    for name in ("Go", "Big Language"):
        names = world.container.library.pages.get(world.actor, title=name).linked_from
        assert "Spaced" in [ref.title for ref in names], name
    # A title with the characters of a pattern is matched as it is written.
    odd = write(world, "C++ (2.0) ^x?", "x")
    write(world, "Fan", "[[c++ (2.0) ^x?]]")
    fans = world.container.library.pages.get(world.actor, page_id=odd.page.id).linked_from
    assert [ref.title for ref in fans] == ["Fan"]


def test_two_saves_with_the_same_new_topic_share_its_page_instead_of_one_failing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = make_world()
    first = world.save("https://example.com/one", body="Text", topics=("Fresh topic",))
    real = PageStore.pages_by_title_key
    calls: list[int] = []

    def stale_once(session: Session, owner_id: UUID, keys: Iterable[str]) -> dict[str, TopicRef]:
        # The other save committed after this one looked: its first look finds nothing.
        calls.append(1)
        return {} if len(calls) == 1 else real(session, owner_id, keys)

    monkeypatch.setattr(PageStore, "pages_by_title_key", staticmethod(stale_once))
    second = world.save("https://example.com/two", body="Text", topics=("fresh   TOPIC",))
    assert [t.id for t in second.view.extras.topics] == [t.id for t in first.view.extras.topics]


def test_a_page_names_its_sources_and_refuses_what_is_not_the_owners() -> None:
    world = make_world()
    mine = [world.save(f"https://example.com/{n}", body="Text").view.head.id for n in range(3)]
    theirs = world.save("https://example.com/theirs", body="Text", actor=world.stranger_actor)
    page = write(world, "Reading", "Notes", items=(mine[0], mine[1], mine[0]))
    assert {view.head.id for view in page.sources} == {mine[0], mine[1]}
    again = write(world, "Reading", "More notes", page=page, items=(mine[1], mine[2]))
    assert {view.head.id for view in again.sources} == set(mine)
    assert [topic.title for topic in again.sources[0].extras.topics] == ["Reading"]
    with pytest.raises(NotFoundError):
        write(world, "Other", "x", items=(theirs.view.head.id,))
    assert (
        refusal_of(world, "Many", "x", items=tuple(mine[0] for _ in range(21)))
        == "too_many_sources"
    )
    missing = write(world, "Single", "x").page.id
    with pytest.raises(NotFoundError):
        world.container.library.pages.get(world.stranger_actor, page_id=missing)


def test_at_most_twenty_revisions_are_kept_and_an_old_one_is_readable() -> None:
    world = make_world()
    pages = world.container.library.pages
    page = write(world, "Draft", "Text 1")
    for number in range(2, 26):
        page = write(
            world, "Draft" if number < 13 else "Draft renamed", f"Text {number}", page=page
        )
    assert page.page.revision == 25
    assert [entry.revision for entry in page.revisions] == list(range(25, 5, -1))
    old = pages.get(world.actor, page_id=page.page.id, revision=10)
    assert (old.page.title, old.page.body_markdown, old.shown_revision) == ("Draft", "Text 10", 10)
    assert old.page.revision == 25 and old.page.version == 25
    renamed = pages.get(world.actor, page_id=page.page.id, revision=13)
    assert renamed.page.title == "Draft renamed"
    current = pages.get(world.actor, page_id=page.page.id, revision=25)
    assert current.page.body_markdown == "Text 25"
    for gone in (5, 1, 99):
        with pytest.raises(NotFoundError):
            pages.get(world.actor, page_id=page.page.id, revision=gone)
    assert page.page.vault_slug == "draft-renamed"


def test_the_text_of_a_page_is_made_inert_but_a_link_between_pages_stays() -> None:
    world = make_world()
    body = (
        "<script>alert(1)</script> ![[Secret embed]] ![image](https://example.com/a.png)\n"
        "[[Title]] and [click](javascript:alert(1)) and <b>bold</b>\n"
        "```dataviewjs\ndv.pages()\n```\n"
    )
    page = write(world, "Safe", body)
    stored = page.page.body_markdown
    assert "<script" not in stored and "<b>" not in stored and "![[" not in stored
    assert "![image]" not in stored and "[[Title]]" in stored and "dataviewjs" not in stored
    assert "[click\\](javascript:alert(1))" in stored
    assert page.links == () and page.missing_links == ("Title",)
    assert refusal_of(world, "Bad|title", "x") == "topic_invalid"
    assert refusal_of(world, "Bad [[title]]", "x") == "topic_invalid"
    assert refusal_of(world, "", "x") == "topic_invalid"
    assert refusal_of(world, "T" * 201, "x") == "topic_invalid"
    with pytest.raises(LibraryRefusedError):
        write(world, "Long", "x" * 40_001)
    with pytest.raises(LibraryRefusedError):
        write(world, "Wide", "x" * 10_001)


def test_a_replayed_key_writes_one_revision_and_a_changed_one_is_refused() -> None:
    world = make_world()
    first = write(world, "Once", "Text", key="same-page")
    second = write(world, "Once", "Text", key="same-page")
    assert first.page.id == second.page.id and second.page.revision == 1
    with pytest.raises(IdempotencyKeyReusedError):
        write(world, "Once", "Different", key="same-page")
    assert len(world.container.library.pages.get(world.actor, page_id=first.page.id).revisions) == 1
