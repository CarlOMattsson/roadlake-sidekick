"""The vault pass against the real database, as the runtime role: whose rows it reads and writes."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Connection, text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.composition import create_container
from sidekick.library.application.items import MAX_CAPTURES_PER_DAY
from sidekick.library.domain.reading import ReadingState
from sidekick.library.domain.records import VaultFileState, VaultRecordKind
from sidekick.library.vault.ports import VaultStore
from sidekick.library.vault.records import CaptureOutcome, InboxClip
from sidekick.library.vault.vault_pass import VaultPass
from sidekick.shared.auth import AuthService
from sidekick.shared.config import Settings
from sidekick.work.worker import build_vault_pass
from tests.db import database_factory, require_test_database_url
from tests.support.library_rows import (
    insert_item,
    insert_item_page,
    insert_library_settings,
    insert_page,
    insert_vault_file,
)

pytestmark = pytest.mark.integration

URL = "https://example.com/sleep"


def clip(number: int = 1, url: str | None = None, text: str | None = "text") -> InboxClip:
    return InboxClip(f"{number:064x}", f"Clip {number}", url, text)


def test_the_worker_builds_the_pass_from_its_settings(tmp_path: Path) -> None:
    database_factory()
    settings = Settings(
        _env_file=None,
        database_url=require_test_database_url(),
        library_vault_dir=tmp_path,
    )
    vault_pass = build_vault_pass(create_container(settings))
    assert vault_pass is not None
    assert vault_pass.run() is None  # nobody has turned the mirror on
    assert list(tmp_path.iterdir()) == []


class World:
    def __init__(self) -> None:
        self.factory: sessionmaker[Session] = database_factory()
        auth = AuthService(self.factory, "pepper" * 8)
        self.owner = auth.provision_user("vault-owner", "Owner")
        self.other = auth.provision_user("vault-other", "Other")
        settings = Settings(_env_file=None, database_url=require_test_database_url())
        self.store = create_container(settings).library.vault

    def insert(self, add: Callable[..., Any], *args: object, **fields: object) -> Any:
        with self.factory.begin() as session:
            return add(session.connection(), *(str(arg) for arg in args), **fields)

    def turn_on(self, owner: UUID, *, enabled: bool = True, vault_mirror: bool = True) -> None:
        self.insert(
            insert_library_settings,
            owner,
            enabled=enabled,
            vault_mirror=vault_mirror,
            guide_note="Be brief.",
            updated_at=datetime.now(UTC) - timedelta(hours=1),
        )

    def rows(self, query: str) -> list[Any]:
        with self.factory() as session:
            return list(session.execute(text(query)).mappings())


@pytest.fixture(name="world")
def _world() -> World:
    return World()


def test_the_adapter_is_the_port(world: World) -> None:
    store: VaultStore = world.store
    assert store.mirrored_owners() == []


def test_only_active_owners_with_both_switches_on_are_mirrored(world: World) -> None:
    world.turn_on(world.owner)
    world.turn_on(world.other, vault_mirror=False)
    assert world.store.mirrored_owners() == [world.owner]

    def deactivate(connection: Connection, owner: str) -> None:
        connection.execute(
            text("UPDATE sidekick.users SET active = false WHERE id = :id"), {"id": owner}
        )

    world.insert(deactivate, world.owner)
    assert world.store.mirrored_owners() == []


def test_the_library_is_the_owners_live_records(world: World) -> None:
    world.turn_on(world.owner)
    late = datetime(2026, 12, 1, 23, 30, tzinfo=UTC)
    page = world.insert(insert_page, world.owner, title="Sleep", body_markdown="Page text")
    gone_page = world.insert(insert_page, world.owner, title="Gone", trashed_at=late)
    item = world.insert(
        insert_item,
        world.owner,
        title="Why we sleep",
        created_at=late,
        body_markdown="Item text",
        reading_state="skimmed",
        skimmed_at=late,
        read_next=True,
        read_next_at=late,
    )
    trashed = world.insert(insert_item, world.owner, body_markdown="Trashed", trashed_at=late)
    foreign = world.insert(insert_item, world.other, body_markdown="Foreign")
    world.insert(insert_item_page, world.owner, item, page)
    world.insert(insert_item_page, world.owner, item, gone_page)

    library = world.store.read_library(world.owner)
    [found] = library.items
    assert str(found.id) == item
    assert found.saved.isoformat() == "2026-12-02"  # the owner's day, not the server's
    assert (found.reading_state, found.read_next) == (ReadingState.SKIMMED, True)
    assert UUID(page) in found.topic_ids
    assert [str(entry.id) for entry in library.pages] == [page]
    assert library.settings.guide_note == "Be brief."

    ids = [UUID(value) for value in (item, trashed, foreign)]
    bodies = world.store.read_bodies(world.owner, VaultRecordKind.ITEM, ids)
    assert bodies == {UUID(item): "Item text"}
    pages = world.store.read_bodies(world.owner, VaultRecordKind.PAGE, [UUID(page)])
    assert pages == {UUID(page): "Page text"}


def test_the_change_mark_moves_with_every_kind_of_change(world: World) -> None:
    world.turn_on(world.owner)
    marks = [world.store.change_mark(world.owner)]

    def change(statement: str) -> None:
        with world.factory.begin() as session:
            session.execute(text(statement))
        marks.append(world.store.change_mark(world.owner))

    old = datetime.now(UTC) - timedelta(days=1)
    item = world.insert(insert_item, world.owner, created_at=old, updated_at=old)
    page = world.insert(insert_page, world.owner, created_at=old, updated_at=old)
    marks.append(world.store.change_mark(world.owner))
    world.insert(insert_item_page, world.owner, item, page)
    marks.append(world.store.change_mark(world.owner))
    change("UPDATE sidekick.library_items SET title = 'New', updated_at = now()")
    change("UPDATE sidekick.library_pages SET trashed_at = now() + interval '1 second'")
    change("DELETE FROM sidekick.library_pages")
    assert len(set(marks)) == len(marks)

    world.insert(insert_item, world.other)
    assert world.store.change_mark(world.owner) == marks[-1]


def test_a_clip_is_saved_once_as_an_unprocessed_source(world: World) -> None:
    assert world.store.capture(world.owner, clip(1, URL), "corr") is CaptureOutcome.CREATED
    assert world.store.capture(world.owner, clip(1, URL), "corr") is CaptureOutcome.ALREADY_SAVED
    tracked = clip(2, f"{URL}?utm_source=x")
    assert world.store.capture(world.owner, tracked, "corr") is CaptureOutcome.ALREADY_SAVED
    assert world.store.capture(world.other, clip(1, URL), "corr") is CaptureOutcome.CREATED

    [row] = world.rows(
        f"SELECT * FROM sidekick.library_items WHERE owner_id = '{world.owner}'"  # noqa: S608
    )
    assert (row["title"], row["url"], row["capture_text"]) == ("Clip 1", URL, "text")
    assert (row["processing"], row["captured_via"]) == ("unprocessed", "vault")
    assert (row["body_markdown"], row["vault_slug"]) == (None, "clip-1")


def test_a_clip_in_the_trash_does_not_come_back(world: World) -> None:
    world.store.capture(world.owner, clip(1), "corr")
    with world.factory.begin() as session:
        session.execute(text("UPDATE sidekick.library_items SET trashed_at = now()"))
    assert world.store.capture(world.owner, clip(1), "corr") is CaptureOutcome.ALREADY_SAVED


def test_the_audit_names_the_source_and_holds_no_text(world: World) -> None:
    world.store.capture(world.owner, clip(1, URL), "corr-1")
    [event] = world.rows("SELECT * FROM sidekick.audit_events WHERE event = 'library_item.saved'")
    assert (event["actor_id"], event["correlation_id"]) == (world.owner, "corr-1")
    assert "example.com" not in repr(event) and "Clip" not in repr(event)


def test_the_daily_limit_is_per_owner_and_shared_by_every_way_in(world: World) -> None:
    for number in range(MAX_CAPTURES_PER_DAY - 1):
        via = "claude" if number % 2 else "app"
        world.insert(insert_item, world.owner, captured_via=via, title=f"{number}")
    assert world.store.capture(world.owner, clip(1), "c") is CaptureOutcome.CREATED
    assert world.store.capture(world.owner, clip(2), "c") is CaptureOutcome.LIMIT_REACHED
    assert world.store.capture(world.owner, clip(1), "c") is CaptureOutcome.ALREADY_SAVED
    assert world.store.capture(world.other, clip(2), "c") is CaptureOutcome.CREATED


def test_only_one_worker_holds_the_owners_folder(world: World) -> None:
    with world.store.exclusive(world.owner) as first:
        assert first
        with world.store.exclusive(world.owner) as second:
            assert not second
        with world.store.exclusive(world.other) as elsewhere:
            assert elsewhere
        with world.store.exclusive(world.owner) as still:
            assert not still
    with world.store.exclusive(world.owner) as again:
        assert again


def test_a_whole_pass_writes_the_folder_and_the_manifest(world: World, tmp_path: Path) -> None:
    world.turn_on(world.owner)
    old = datetime.now(UTC) - timedelta(hours=2)
    item = world.insert(
        insert_item, world.owner, body_markdown="Text", created_at=old, updated_at=old
    )
    world.insert(insert_vault_file, world.owner, rel_path="Sidekick/Sources/gone-00000000.md")
    world.insert(insert_vault_file, world.other)
    vault = tmp_path / "vault"
    vault.mkdir(mode=0o700)
    vault_pass = VaultPass(vault, world.store)
    assert vault_pass.run() is None

    manifest = world.store.read_manifest(world.owner)
    path = f"Sources/a-source-{item[-8:]}.md"
    assert set(manifest) == {"Index.md", "Guide.md", path}
    assert manifest[path].record_id == UUID(item)
    assert b"Text" in (vault / "Sidekick" / path).read_bytes()
    [untouched] = world.store.read_manifest(world.other).values()
    assert untouched.sha == "b" * 64

    (vault / "Sidekick" / path).write_text("mine")
    inbox = vault / "Sidekick" / "Inbox" / "clip.md"
    inbox.write_text(f"---\ntitle: Clipped\nsource: {URL}\n---\nText")
    later = VaultPass(vault, world.store, clock=lambda: datetime.now(UTC) + timedelta(minutes=2))
    assert later.run() is None
    assert inbox.exists()  # seen once; a clip is taken when it is the same at the next pass
    assert later.run() is None
    assert not inbox.exists()
    assert (vault / "Sidekick" / path).read_text() == "mine"
    manifest = world.store.read_manifest(world.owner)
    assert manifest[path].state is VaultFileState.EDITED_OUTSIDE
    assert any(name.startswith("Sources/clipped-") for name in manifest)
