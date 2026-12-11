"""The mirror against a real directory: links, traversal, the owner's edits, restores and races."""

import errno
import os
import stat
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from sidekick.library.vault import folder as folder_module
from sidekick.library.vault.folder import Directory, VaultFolder, open_vault, signature
from sidekick.library.vault.mirror import MirrorResult, mirror
from sidekick.library.vault.records import (
    ManifestEntry,
    VaultFile,
    VaultFileState,
    VaultLibrary,
    VaultRecordKind,
    VaultRefusal,
    VaultRefusedError,
)
from sidekick.library.vault.render import VaultRenderer
from tests.support.vault import item, page

NOW = datetime(2026, 12, 11, 8, 0, tzinfo=UTC)
LIBRARY = VaultLibrary(items=(item(1), item(2)), pages=(page(101),))
SOURCE = "Sources/source-1-00000001.md"


@pytest.fixture(name="vault")
def _vault(tmp_path: Path) -> Iterator[Path]:
    vault = tmp_path / "vault"
    vault.mkdir(mode=0o700)
    yield vault


def run(
    vault: Path,
    library: VaultLibrary = LIBRARY,
    manifest: dict[str, ManifestEntry] | None = None,
    **options: Any,
) -> MirrorResult:
    files = VaultRenderer(library).files(lambda _kind, _ids: {})
    with VaultFolder.open(vault) as folder:
        return mirror(folder, files, manifest or {}, NOW, **options)


def by_path(result: MirrorResult) -> dict[str, ManifestEntry]:
    return {entry.path: entry for entry in result.entries}


def tree(root: Path) -> dict[str, bytes]:
    return {
        path.relative_to(root).as_posix(): path.read_bytes()
        for path in sorted(root.rglob("*"))
        if path.is_file() and not path.is_symlink()
    }


def refusal(vault: Path) -> VaultRefusal:
    with pytest.raises(VaultRefusedError) as refused:
        run(vault)
    assert str(refused.value) == refused.value.refusal.value
    return refused.value.refusal


def fail_directory_flush(monkeypatch: pytest.MonkeyPatch, code: int) -> None:
    flush = os.fsync

    def fsync(descriptor: int) -> None:
        if stat.S_ISDIR(os.fstat(descriptor).st_mode):
            raise OSError(code, "fsync")
        flush(descriptor)

    monkeypatch.setattr(os, "fsync", fsync)


# --- the configured path -------------------------------------------------------------------------


def test_the_first_pass_writes_everything_privately(vault: Path) -> None:
    result = run(vault)
    assert result.written == 5 and not result.deferred
    assert set(tree(vault / "Sidekick")) == set(by_path(result))
    assert (vault / "Sidekick" / SOURCE).stat().st_mode & 0o777 == 0o600
    assert (vault / "Sidekick" / "Inbox" / "Imported").is_dir()
    assert all(entry.state is VaultFileState.OK for entry in result.entries)


def test_a_second_pass_writes_nothing(vault: Path) -> None:
    first = by_path(run(vault))
    before = {path: path.stat().st_mtime_ns for path in (vault / "Sidekick").rglob("*.md")}
    second = run(vault, manifest=first)
    assert (second.written, second.removed, second.deferred) == (0, 0, 0)
    assert by_path(second) == first
    assert {path: path.stat().st_mtime_ns for path in before} == before


def test_a_path_that_should_not_be_written_to_is_refused(
    vault: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "file").write_text("x")
    assert refusal(Path("relative/vault")) is VaultRefusal.NOT_ABSOLUTE
    assert refusal(vault / ".." / "vault") is VaultRefusal.NOT_ABSOLUTE
    assert refusal(Path("/")) is VaultRefusal.ROOT_DIRECTORY
    assert refusal(tmp_path / "missing") is VaultRefusal.MISSING
    assert refusal(tmp_path / "file") is VaultRefusal.NOT_A_DIRECTORY
    with monkeypatch.context() as patch:
        patch.setenv("HOME", str(vault))
        assert refusal(vault) is VaultRefusal.HOME_DIRECTORY
    with monkeypatch.context() as patch:
        patch.setattr(os, "geteuid", lambda: os.getuid() + 1)
        assert refusal(vault) is VaultRefusal.NOT_OWNED
        vault.chmod(0o000)  # another user's closed folder says whose it is, not only that it failed
        assert refusal(vault) is VaultRefusal.NOT_OWNED
    vault.chmod(0o777)
    assert refusal(vault) is VaultRefusal.WORLD_WRITABLE
    assert list(vault.iterdir()) == []


def test_root_never_writes_in_the_vault(vault: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(os, "geteuid", lambda: 0)
    assert refusal(vault) is VaultRefusal.RUNS_AS_ROOT
    assert list(vault.iterdir()) == []


@pytest.mark.parametrize("code", [errno.EINVAL, errno.ENOTSUP])
def test_a_file_system_that_cannot_flush_a_directory_is_still_mirrored(
    vault: Path, monkeypatch: pytest.MonkeyPatch, code: int
) -> None:
    fail_directory_flush(monkeypatch, code)
    result = run(vault)
    assert result.written == 5 and not result.deferred


def test_any_other_failure_to_flush_a_directory_is_raised(
    vault: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fail_directory_flush(monkeypatch, errno.EIO)
    with pytest.raises(OSError) as failed:
        run(vault)
    assert failed.value.errno == errno.EIO


def test_a_file_that_cannot_be_flushed_is_never_put_in_place(
    vault: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(_descriptor: int) -> None:
        raise OSError(errno.EINVAL, "fsync")

    monkeypatch.setattr(os, "fsync", fail)
    with pytest.raises(OSError):
        run(vault)
    assert tree(vault) == {}


def test_a_link_anywhere_in_the_path_is_refused(vault: Path, tmp_path: Path) -> None:
    (tmp_path / "link").symlink_to(vault)
    (tmp_path / "parent").symlink_to(tmp_path)
    assert refusal(tmp_path / "link") is VaultRefusal.SYMLINK
    assert refusal(tmp_path / "parent" / "vault") is VaultRefusal.SYMLINK
    assert list(vault.iterdir()) == []


def test_a_link_is_found_however_many_files_come_before_it(
    vault: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Only the inbox is listed up to a limit; the check for links always sees every name."""

    monkeypatch.setattr("sidekick.library.vault.inbox.MAX_LISTED", 1)
    run(vault)
    for number in range(20):
        (vault / "Sidekick" / "Sources" / f"mine-{number}").write_text("x")
    (vault / "Sidekick" / "Sources" / "link").symlink_to(tmp_path)
    assert refusal(vault) is VaultRefusal.SYMLINK


# --- links inside the folder ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "planted", ["Sidekick", "Sidekick/Sources", "Sidekick/Wiki", "Sidekick/Inbox"]
)
def test_a_directory_swapped_for_a_link_stops_the_pass(
    vault: Path, tmp_path: Path, planted: str
) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    (vault / planted).parent.mkdir(exist_ok=True)
    (vault / planted).symlink_to(outside)
    assert refusal(vault) is VaultRefusal.SYMLINK
    assert list(outside.iterdir()) == []
    assert tree(vault) == {}


@pytest.mark.parametrize("name", [SOURCE, "Index.md", "Wiki/anything", "mine"])
def test_a_linked_file_stops_the_pass_and_its_target_is_untouched(
    vault: Path, tmp_path: Path, name: str
) -> None:
    target = tmp_path / "secret"
    target.write_text("keep")
    run(vault)
    planted = vault / "Sidekick" / name
    planted.unlink(missing_ok=True)
    planted.symlink_to(target)
    before = tree(vault)
    assert refusal(vault) is VaultRefusal.SYMLINK
    assert target.read_text() == "keep"
    assert tree(vault) == before


def test_a_directory_swapped_during_the_pass_does_not_move_the_write(
    vault: Path, tmp_path: Path
) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    sources = vault / "Sidekick" / "Sources"
    with VaultFolder.open(vault) as folder:
        sources.rename(vault / "Sidekick" / "moved")
        sources.symlink_to(outside)
        mirror(folder, VaultRenderer(LIBRARY).files(lambda _kind, _ids: {}), {}, NOW)
    assert list(outside.iterdir()) == []


@pytest.mark.parametrize("name", ["..", ".", "", "a/b", "../x", "/etc/passwd", "a\0b"])
def test_a_name_is_a_single_path_part(vault: Path, name: str) -> None:
    directory = open_vault(vault)
    try:
        for act in (
            lambda: directory.read(name, 10),
            lambda: directory.write(name, b"x", None),
            lambda: directory.child(name, create=True),
        ):
            with pytest.raises(ValueError):
                act()
    finally:
        directory.close()
    assert list(vault.iterdir()) == []


def test_a_rendered_path_outside_the_layout_is_never_written(vault: Path) -> None:
    for path in ("../evil.md", "Sources/../../evil.md", "Other/evil.md", "/evil.md", "evil.md"):
        file = VaultFile(path, VaultRecordKind.ITEM, None, b"x", "0" * 64)
        with VaultFolder.open(vault) as folder, pytest.raises(ValueError):
            mirror(folder, [file], {}, NOW)
    assert tree(vault.parent) == {}


# --- the owner's own work ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "edit",
    [
        lambda text: text + "My own note\n",
        lambda text: text.replace('reading_state: "added"', 'reading_state: "read"'),
        lambda text: text.replace("---\n", "---\ntags: [mine]\n", 1),
        lambda text: text.replace("\n", "\r\n"),
        lambda _text: "",
        lambda _text: "all mine",
        lambda _text: "x" * 600_000,
    ],
)
def test_an_edited_file_is_never_written_over_or_removed(vault: Path, edit: Any) -> None:
    manifest = by_path(run(vault))
    path = vault / "Sidekick" / SOURCE
    path.write_bytes(edit(path.read_bytes().decode()).encode())
    edited = path.read_bytes()

    changed = VaultLibrary(items=(item(1, title="New title"), item(2)), pages=LIBRARY.pages)
    result = run(vault, changed, manifest)
    assert path.read_bytes() == edited
    assert by_path(result)[SOURCE].state is VaultFileState.EDITED_OUTSIDE

    gone = run(vault, VaultLibrary(items=(item(2),), pages=LIBRARY.pages), by_path(result))
    assert path.read_bytes() == edited
    assert by_path(gone)[SOURCE].state is VaultFileState.ORPHAN
    assert gone.removed == 0


def test_a_lost_manifest_still_protects_an_edited_file(vault: Path) -> None:
    run(vault)
    path = vault / "Sidekick" / SOURCE
    path.write_bytes(path.read_bytes() + b"mine\n")
    assert by_path(run(vault))[SOURCE].state is VaultFileState.EDITED_OUTSIDE
    gone = by_path(run(vault, VaultLibrary(items=(item(2),))))
    assert gone[SOURCE].state is VaultFileState.ORPHAN
    assert gone[SOURCE].record_id == item(1).id
    assert path.read_bytes().endswith(b"mine\n")


def test_files_sidekick_did_not_write_are_left_alone(vault: Path) -> None:
    sources = vault / "Sidekick" / "Sources"
    sources.mkdir(parents=True)
    own = {
        sources / "my-note.md": "mine",
        sources / "looks-like-ours-00000009.md": "mine too",
        sources / f"{Path(SOURCE).stem}.sync-conflict-20261211.md": "a copy",
        vault / "Sidekick" / "Index.md": "my own index",
        vault / "Other.md": "other",
    }
    for path, text in own.items():
        path.write_text(text)
    result = run(vault)
    assert {path: path.read_text() for path in own} == own
    assert by_path(result)["Index.md"].state is VaultFileState.EDITED_OUTSIDE
    assert "Sources/looks-like-ours-00000009.md" not in by_path(result)


def test_a_copy_the_owner_made_of_a_file_is_not_removed(vault: Path) -> None:
    run(vault)
    original = vault / "Sidekick" / SOURCE
    copy = original.with_name("my-copy-0000000a.md")
    copy.write_bytes(original.read_bytes())
    assert run(vault).removed == 0
    assert copy.exists()


def test_a_directory_or_pipe_in_the_way_is_left_alone(vault: Path) -> None:
    sources = vault / "Sidekick" / "Sources"
    sources.mkdir(parents=True)
    (vault / "Sidekick" / SOURCE).mkdir()
    os.mkfifo(sources / "source-2-00000002.md")
    result = by_path(run(vault))
    assert result[SOURCE].state is VaultFileState.EDITED_OUTSIDE
    assert result["Sources/source-2-00000002.md"].state is VaultFileState.EDITED_OUTSIDE
    assert (vault / "Sidekick" / SOURCE).is_dir()


def test_an_edit_made_while_the_file_is_being_replaced_wins(
    vault: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    manifest = by_path(run(vault))
    path = vault / "Sidekick" / SOURCE
    real_fsync = os.fsync

    def edit_meanwhile(descriptor: int) -> None:
        real_fsync(descriptor)
        path.write_text("typed just now")

    monkeypatch.setattr(folder_module.os, "fsync", edit_meanwhile)
    changed = VaultLibrary(items=(item(1, title="New title"), item(2)), pages=LIBRARY.pages)
    files = [f for f in VaultRenderer(changed).files(lambda _kind, _ids: {}) if f.path == SOURCE]
    with VaultFolder.open(vault) as folder:
        result = mirror(folder, files, manifest, NOW, max_changes=1)
    assert path.read_text() == "typed just now"
    assert result.deferred >= 1
    assert not list(path.parent.glob(".sidekick-*"))


# --- what comes and goes -------------------------------------------------------------------------


def test_a_changed_record_is_written_and_a_gone_one_removed(vault: Path) -> None:
    manifest = by_path(run(vault))
    changed = VaultLibrary(items=(item(1, title="New title"),), pages=LIBRARY.pages)
    result = run(vault, changed, manifest)
    assert b"New title" in (vault / "Sidekick" / SOURCE).read_bytes()
    assert result.removed == 1
    assert not (vault / "Sidekick" / "Sources" / "source-2-00000002.md").exists()
    assert "Sources/source-2-00000002.md" not in by_path(result)


def test_a_deleted_file_comes_back(vault: Path) -> None:
    manifest = by_path(run(vault))
    (vault / "Sidekick" / SOURCE).unlink()
    assert run(vault, manifest=manifest).written == 1
    assert (vault / "Sidekick" / SOURCE).exists()


def test_a_restore_onto_an_existing_folder_has_no_conflicts(vault: Path) -> None:
    manifest = by_path(run(vault))
    before = tree(vault)
    restored = run(vault)
    assert (restored.written, restored.removed, restored.deferred) == (0, 0, 0)
    assert tree(vault) == before
    rebuilt = by_path(restored)
    assert all(entry.state is VaultFileState.OK for entry in rebuilt.values())
    assert {path: (e.kind, e.record_id, e.sha) for path, e in rebuilt.items()} == {
        path: (e.kind, e.record_id, e.sha) for path, e in manifest.items()
    }


def test_a_restore_of_an_older_library_replaces_the_newer_files(vault: Path) -> None:
    newer = VaultLibrary(items=(item(1, title="Newer"), item(2), item(3)), pages=LIBRARY.pages)
    run(vault, newer)
    result = run(vault)
    assert all(entry.state is VaultFileState.OK for entry in result.entries)
    assert (result.written, result.removed) == (2, 1)  # source 1 and the index; source 3


def test_a_pass_stops_at_its_limit_and_the_next_one_goes_on(vault: Path) -> None:
    first = run(vault, max_changes=2)
    assert (first.written, first.deferred) == (2, 3)
    second = run(vault, manifest=by_path(first), max_changes=2)
    third = run(vault, manifest=by_path(second), max_changes=2)
    assert (third.written, third.deferred) == (1, 0)
    assert len(third.entries) == 5


def test_what_an_interrupted_write_left_is_cleaned_up_once_it_is_old(vault: Path) -> None:
    run(vault)
    sources = vault / "Sidekick" / "Sources"
    left = sources / f".sidekick-{'a' * 32}.tmp"
    left.write_text("half")
    mine = sources / ".sidekick-notes.tmp"
    mine.write_text("mine")
    now = datetime.now(UTC)
    for moment, remains in ((now, True), (now + timedelta(hours=2), False)):
        with VaultFolder.open(vault) as folder:
            mirror(folder, VaultRenderer(LIBRARY).files(lambda _k, _i: {}), {}, moment)
        assert left.exists() is remains
    assert mine.exists()


def test_a_move_never_lands_on_another_file(vault: Path) -> None:
    (vault / "a").write_text("a")
    (vault / "b").write_text("b")
    directory: Directory = open_vault(vault)
    try:
        assert not directory.move("a", signature((vault / "a").stat()), directory, "b")
    finally:
        directory.close()
    assert (vault / "b").read_text() == "b"
