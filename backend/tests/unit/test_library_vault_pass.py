"""The worker's pass: when it runs, whom it serves, and that its logs say nothing about content."""

import logging
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest

from sidekick.library.vault.records import VaultFileState, VaultLibrary, VaultRefusal
from sidekick.library.vault.vault_pass import FULL_CHECK_SECONDS, VaultPass
from sidekick.shared.observability.setup import SAFE_LOG_FIELDS
from tests.support.vault import FakeVaultStore, item, page

CANARY = "canary-7f3a"


class World:
    """A vault, a library and two clocks that the test moves."""

    def __init__(self, vault: Path) -> None:
        self.vault = vault
        self.store = FakeVaultStore(VaultLibrary(items=(item(1),), pages=(page(101),)))
        self.now = datetime.now(UTC) + timedelta(minutes=5)
        self.monotonic = 0.0
        self.vault_pass = VaultPass(
            vault, self.store, clock=lambda: self.now, monotonic=lambda: self.monotonic
        )

    @property
    def folder(self) -> Path:
        return self.vault / "Sidekick"

    def clip(self, name: str, content: bytes) -> None:
        (self.folder / "Inbox").mkdir(parents=True, exist_ok=True)
        (self.folder / "Inbox" / name).write_bytes(content)


@pytest.fixture(name="world")
def _world(tmp_path: Path) -> World:
    vault = tmp_path / f"vault-{CANARY}"
    vault.mkdir(mode=0o700)
    return World(vault)


def test_a_pass_mirrors_and_imports_and_saves_the_manifest(world: World) -> None:
    world.clip("a.md", b"text")
    assert world.vault_pass.run() is None
    assert not world.store.clips  # a clip is taken at the second pass, once it has settled
    assert world.vault_pass.run() is None
    assert len(world.store.clips) == 1
    assert len(world.store.manifest) == 4
    assert (world.folder / "Index.md").exists()


def test_an_unchanged_library_is_only_checked_now_and_then(world: World) -> None:
    world.vault_pass.run()
    world.vault_pass.run()
    assert world.store.library_reads == 1

    path = world.folder / "Sources" / "source-1-00000001.md"
    path.write_text("mine")
    world.monotonic += FULL_CHECK_SECONDS + 1
    world.vault_pass.run()
    assert world.store.library_reads == 2
    entry = world.store.manifest["Sources/source-1-00000001.md"]
    assert entry.state is VaultFileState.EDITED_OUTSIDE


def test_a_change_waits_until_the_library_has_been_still(world: World) -> None:
    world.vault_pass.run()
    world.store.library = VaultLibrary(items=(item(1), item(2)))
    world.store.changed_at = world.now - timedelta(seconds=30)
    world.vault_pass.run()
    assert not (world.folder / "Sources" / "source-2-00000002.md").exists()
    world.now += timedelta(seconds=31)
    world.vault_pass.run()
    assert (world.folder / "Sources" / "source-2-00000002.md").exists()


def test_a_renamed_page_keeps_its_file_and_nothing_is_written_again(world: World) -> None:
    world.vault_pass.run()
    path = world.folder / "Wiki" / "page-101-00000065.md"
    before = path.stat()
    world.now += timedelta(minutes=2)
    world.store.change(VaultLibrary(items=(item(1),), pages=(page(101, slug="new", title="New"),)))
    world.vault_pass.run()
    assert not (world.folder / "Wiki" / "new-00000065.md").exists()
    assert 'title: "New"' in path.read_text()
    assert sorted(world.store.manifest) == [
        "Guide.md",
        "Index.md",
        "Sources/source-1-00000001.md",
        "Wiki/page-101-00000065.md",
    ]
    assert path.stat().st_ino != before.st_ino  # replaced once, for the new title
    again = path.stat()
    world.store.change(world.store.library)
    world.vault_pass.run()
    assert (path.stat().st_ino, path.stat().st_mtime_ns) == (again.st_ino, again.st_mtime_ns)


def test_nothing_happens_for_an_owner_who_has_not_turned_it_on(world: World) -> None:
    world.store.owners = []
    assert world.vault_pass.run() is None
    assert list(world.vault.iterdir()) == []


def test_two_owners_never_share_a_folder(world: World) -> None:
    world.store.owners.append(UUID(int=1))
    assert world.vault_pass.run() is VaultRefusal.SEVERAL_OWNERS
    assert list(world.vault.iterdir()) == []


def test_a_second_worker_leaves_the_folder_alone(world: World) -> None:
    world.store.locked = True
    assert world.vault_pass.run() is None
    assert list(world.vault.iterdir()) == []


def test_the_start_check_writes_nothing_and_a_refusal_is_logged_once(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.vault_pass.check()
    assert list(world.vault.iterdir()) == []
    world.vault.chmod(0o777)
    with caplog.at_level(logging.INFO, logger="sidekick.library.vault"):
        world.vault_pass.check()
        assert world.vault_pass.run() is VaultRefusal.WORLD_WRITABLE
        assert world.vault_pass.run() is VaultRefusal.WORLD_WRITABLE
    assert [record.getMessage() for record in caplog.records] == [
        "library vault not used: world_writable"
    ]


def test_a_full_disk_is_a_refusal_and_not_a_crash(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def full(_descriptor: int) -> None:
        raise OSError(28, "No space left on device", f"/{CANARY}")

    monkeypatch.setattr("sidekick.library.vault.folder.os.fsync", full)
    with caplog.at_level(logging.DEBUG):
        assert world.vault_pass.run() is VaultRefusal.IO_ERROR
    assert CANARY not in caplog.text
    assert not list(world.folder.rglob("*.tmp"))


def test_a_flooded_inbox_is_logged_by_category_without_names(
    world: World, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr("sidekick.library.vault.inbox.MAX_LISTED", 1)
    for number in range(3):
        world.clip(f"{CANARY}-{number}.txt", b"x")
    with caplog.at_level(logging.INFO, logger="sidekick.library.vault"):
        world.vault_pass.run()
    assert "library inbox read: saved=0 refused=too_many_files:1" in caplog.messages
    assert CANARY not in caplog.text


def test_the_worker_shows_progress_during_a_long_pass(world: World) -> None:
    beats: list[int] = []
    world.store.library = VaultLibrary(items=tuple(item(n) for n in range(1, 121)))
    world.vault_pass.run(lambda: beats.append(1))
    assert len(beats) == 3


def test_the_logs_hold_counts_and_codes_only(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.clip(f"{CANARY}.md", f"---\ntitle: {CANARY}\n---\n{CANARY}".encode())
    world.clip(f"{CANARY}-broken.md", f"{CANARY}".encode() + b"\xff")
    world.vault_pass.run()  # the clips are seen once; they are taken at the next pass
    caplog.clear()
    world.store.bodies = {item(1).id: CANARY}
    world.store.change(
        VaultLibrary(
            items=(item(1, title=CANARY, slug=CANARY, source_url=f"https://{CANARY}.example/"),),
            pages=(page(101, title=CANARY),),
        )
    )
    with caplog.at_level(logging.DEBUG):
        world.vault_pass.run()
    records = [record for record in caplog.records if record.name.startswith("sidekick.library")]
    assert [record.getMessage() for record in records] == [
        "library inbox read: saved=1 refused=not_utf8:1",
        "library vault mirrored",
    ]
    standard = set(logging.LogRecord("x", 0, "", 0, "", (), None).__dict__) | {"message", "asctime"}
    for record in records:
        assert CANARY not in repr(record.__dict__)
        assert set(record.__dict__) - standard <= SAFE_LOG_FIELDS


def test_the_inbox_report_is_not_repeated_while_nothing_changes(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    world.clip("broken.md", b"\xff")
    with caplog.at_level(logging.INFO, logger="sidekick.library.vault"):
        for _ in range(3):
            world.vault_pass.run()
    assert sum("inbox" in record.getMessage() for record in caplog.records) == 1
