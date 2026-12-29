"""The photo files beside a database dump: copied once, put back without overwriting, and passed
between the host and a container as encrypted files only."""

import io
import json
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest
from cryptography.fernet import Fernet
from tools.workctl import photos

from sidekick.backup import instance_photos
from sidekick.backup.bundle import open_media_store
from sidekick.backup.media import BackupMediaStore
from sidekick.journal.infrastructure.media_files import OwnerPhotoFiles
from sidekick.owner_export.catalogue import ExportRefused
from sidekick.owner_export.media import MediaFile
from tests.selfhost.work_package.fakestack import FakeStack

OWNER = UUID("00000000-0000-7000-8000-000000000001")
KEY = Fernet.generate_key().decode("ascii")
WHEN = datetime(2100, 1, 1, tzinfo=UTC)
PLENTY = 10**12
FIRST, SECOND = b"first synthetic photo", b"second synthetic photo"


class Instance:
    """A media directory with its owner secret, and the files the database names."""

    def __init__(self, root: Path, pepper: str = "one owner pepper") -> None:
        self.root = root
        self.files = OwnerPhotoFiles.at(root, pepper)
        self.wanted: list[tuple[UUID, MediaFile]] = []

    def add(self, data: bytes) -> MediaFile:
        file = MediaFile(self.files.put(OWNER, data), "image/jpeg", len(data))
        self.wanted.append((OWNER, file))
        return file

    def blobs(self) -> list[Path]:
        return sorted(path for path in self.root.rglob("*") if path.is_file())


def store(folder: Path) -> BackupMediaStore:
    return open_media_store(folder, KEY)


def copy(instance: Instance, folder: Path, floor: int = 0) -> instance_photos.CopyCounts:
    return instance_photos.copy_into(
        store(folder), folder, instance.wanted, instance.files, floor=floor, when=WHEN
    )


def stored(folder: Path) -> dict[str, bytes]:
    return {path.name: path.read_bytes() for path in folder.glob("??/*")}


def test_a_copy_is_encrypted_and_a_file_is_copied_once(tmp_path: Path) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    folder = tmp_path / "backup" / "media"
    assert copy(instance, folder) == instance_photos.CopyCounts(1, 1, 0, 0)
    before = stored(folder)
    assert FIRST not in next(iter(before.values()))

    instance.add(SECOND)
    assert copy(instance, folder) == instance_photos.CopyCounts(2, 1, 1, 0)
    assert {name: data for name, data in stored(folder).items() if name in before} == before


def test_no_photos_and_no_media_directory_is_fine(tmp_path: Path) -> None:
    instance = Instance(tmp_path / "never-made")
    assert copy(instance, tmp_path / "backup" / "media") == instance_photos.CopyCounts(0, 0, 0, 0)
    assert not instance.root.exists()


def test_a_listed_photo_that_is_gone_is_counted_and_the_rest_are_copied(tmp_path: Path) -> None:
    instance = Instance(tmp_path / "live")
    gone = instance.add(FIRST)
    instance.add(SECOND)
    instance.files.remove(OWNER, [gone.digest])
    assert copy(instance, tmp_path / "media") == instance_photos.CopyCounts(2, 1, 0, 1)


def test_a_copy_that_would_go_under_the_floor_is_refused_before_anything_is_written(
    tmp_path: Path,
) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    with pytest.raises(ExportRefused, match="not enough free disk space"):
        copy(instance, tmp_path / "media", floor=PLENTY * 1000)
    assert not (tmp_path / "media").exists()


def test_put_back_adds_what_is_missing_and_overwrites_nothing(tmp_path: Path) -> None:
    source = Instance(tmp_path / "live")
    first, second = source.add(FIRST), source.add(SECOND)
    folder = tmp_path / "media"
    copy(source, folder)
    # Another instance: its own owner secret, so the files go where it looks for them.
    target = Instance(tmp_path / "other", pepper="another pepper")
    target.files.put(OWNER, FIRST)
    kept = target.blobs()[0]
    stamp = kept.stat().st_ino

    result = instance_photos.put_back([store(folder)], source.wanted, target.files)
    assert result == instance_photos.PutBack(2, 1, 1, 0)
    assert target.files.read(OWNER, second.digest) == SECOND
    assert target.files.read(OWNER, first.digest) == FIRST and kept.stat().st_ino == stamp


def test_put_back_leaves_a_damaged_live_file_and_reports_it(tmp_path: Path) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    folder = tmp_path / "media"
    copy(instance, folder)
    (blob,) = instance.blobs()
    blob.write_bytes(b"damaged")
    result = instance_photos.put_back([store(folder)], instance.wanted, instance.files)
    assert result == instance_photos.PutBack(1, 0, 0, 1)
    assert blob.read_bytes() == b"damaged"


class Piped(FakeStack):
    """The container side of a compose exchange, run for real in this process."""

    def __init__(self, root: Path, instance: Instance) -> None:
        super().__init__(root)
        self.instance = instance
        self.backup_key_file.write_text(KEY + "\n", encoding="utf-8")

    def compose_exchange(self, args, send, receive, extra_env):  # type: ignore[no-untyped-def]
        key = extra_env["SIDEKICK_BACKUP_ENCRYPTION_KEY"]
        stdin, stdout = io.BytesIO(), io.BytesIO()
        send(stdin)
        stdin.seek(0)
        if "export-stream" in args:
            instance_photos.export_stream(
                key,
                stdin,
                stdout,
                self.instance.wanted,
                self.instance.files,
                free=int(args[args.index("--free") + 1]),
                floor=0,  # this computer's disk is not under test
                when=WHEN,
            )
        else:
            result = instance_photos.import_stream(
                key, stdin, self.instance.wanted, self.instance.files
            )
            stdout.write(
                json.dumps(
                    {
                        "listed": result.listed,
                        "present": result.present,
                        "restored": result.restored,
                        "missing": result.missing,
                    }
                ).encode()
            )
        stdout.seek(0)
        receive(stdout)
        return True


def test_the_host_and_the_container_agree_through_backup_and_restore(tmp_path: Path) -> None:
    source = Instance(tmp_path / "live")
    first, second = source.add(FIRST), source.add(SECOND)
    stack = Piped(tmp_path / "stack", source)

    assert photos.copy_out(stack, stack.backups) == {"listed": 2, "new": 2, "kept": 0, "missing": 0}
    folder = photos.media_folder(stack.backups)
    before = stored(folder)
    assert photos.copy_out(stack, stack.backups) == {"listed": 2, "new": 0, "kept": 2, "missing": 0}
    assert stored(folder) == before

    source.files.remove(OWNER, [first.digest, second.digest])
    assert photos.put_back(stack, stack.backups) == {
        "listed": 2,
        "present": 0,
        "restored": 2,
        "missing": 0,
    }
    assert source.files.read(OWNER, second.digest) == SECOND


def test_a_set_without_photo_files_reports_the_listed_ones(tmp_path: Path) -> None:
    source = Instance(tmp_path / "live")
    gone = source.add(FIRST)
    source.files.remove(OWNER, [gone.digest])
    stack = Piped(tmp_path / "stack", source)
    assert photos.put_back(stack, stack.backups) == {
        "listed": 1,
        "present": 0,
        "restored": 0,
        "missing": 1,
    }


@pytest.mark.parametrize(
    ("module", "printed"),
    [("sidekick.backup.instance_photos", True), ("sidekick.backup.not_in_this_image", False)],
)
def test_the_container_line_runs_the_program_or_stays_silent_without_it(
    module: str, printed: bool
) -> None:
    code = photos.BOOTSTRAP.replace(photos.MODULE, module)
    assert "\n" not in code
    done = subprocess.run(  # noqa: S603 - this interpreter and fixed arguments
        [sys.executable, "-c", code, "import-stream", "--help"],
        capture_output=True,
        input=b"ignored",
        check=False,
    )
    assert done.returncode == 0, done.stderr
    assert (b"import-stream" in done.stdout) is printed
    assert printed or done.stdout == b""


@pytest.mark.parametrize(("free", "floor"), [(1, 0), (10**6, 10**6)])
def test_the_stream_refuses_when_the_host_has_too_little_room(
    tmp_path: Path, free: int, floor: int
) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    out = io.BytesIO()
    with pytest.raises(ExportRefused):
        instance_photos.export_stream(
            KEY,
            io.BytesIO(),
            out,
            instance.wanted,
            instance.files,
            free=free,
            floor=floor,
            when=WHEN,
        )
    assert out.getvalue() == b"", "no file and no counts: the host sees a failure"


def _command(monkeypatch: pytest.MonkeyPatch, instance: Instance, *args: str) -> int:
    monkeypatch.setattr(
        instance_photos.composition, "create_photo_files", lambda _s: instance.files
    )
    monkeypatch.setattr(instance_photos, "get_settings", lambda: None)
    monkeypatch.setattr(instance_photos, "wanted_files", lambda: instance.wanted)
    return instance_photos.main(list(args))


def test_the_commands_make_a_key_once_copy_and_restore(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capfdbinary: pytest.CaptureFixture[bytes]
) -> None:
    instance = Instance(tmp_path / "live")
    file = instance.add(FIRST)
    key, into = tmp_path / "photo-key", tmp_path / "dumps"
    copy_args = (
        "copy",
        "--into",
        str(into),
        "--key-file",
        str(key),
        "--floor",
        "0",
        "--create-key",
    )
    assert _command(monkeypatch, instance, *copy_args) == 0
    assert key.stat().st_mode & 0o777 == 0o600
    made = key.read_bytes()
    assert _command(monkeypatch, instance, *copy_args) == 0
    assert key.read_bytes() == made

    instance.files.remove(OWNER, [file.digest])
    assert _command(monkeypatch, instance, "restore", "--from", str(into), str(key)) == 0
    assert instance.files.read(OWNER, file.digest) == FIRST
    out = capfdbinary.readouterr().out.splitlines()
    assert json.loads(out[-1]) == {"listed": 1, "present": 0, "restored": 1, "missing": 0}
    assert file.digest.encode() not in b"".join(out)

    # A lost key is not replaced: the files would become unreadable.
    key.unlink()
    assert _command(monkeypatch, instance, *copy_args) == 1
    assert not key.exists()


def test_a_missing_photo_gives_its_own_status(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    instance = Instance(tmp_path / "live")
    file = instance.add(FIRST)
    instance.files.remove(OWNER, [file.digest])
    key = tmp_path / "key"
    key.write_text(KEY, encoding="ascii")
    args = ("copy", "--into", str(tmp_path / "dumps"), "--key-file", str(key), "--floor", "0")
    assert _command(monkeypatch, instance, *args) == instance_photos.EXIT_INCOMPLETE


def test_the_commands_keep_the_floor_they_are_given(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    into = tmp_path / "dumps"
    args = ("copy", "--into", str(into), "--key-file", str(tmp_path / "key"), "--create-key")
    assert _command(monkeypatch, instance, *args, "--floor", str(PLENTY * 1000)) == 1
    assert not stored(into / "media")
    with pytest.raises(SystemExit):  # no copy without a floor
        _command(monkeypatch, instance, *args)


def test_a_key_that_cannot_be_made_leaves_no_file_behind(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    instance = Instance(tmp_path / "live")
    instance.add(FIRST)
    folder = tmp_path / "keys"
    args = ("copy", "--into", str(tmp_path / "dumps"), "--key-file", str(folder / "key"))

    def interrupted() -> bytes:
        raise OSError("interrupted")

    monkeypatch.setattr(instance_photos.Fernet, "generate_key", interrupted)
    assert _command(monkeypatch, instance, *args, "--floor", "0", "--create-key") == 1
    assert list(folder.iterdir()) == []
