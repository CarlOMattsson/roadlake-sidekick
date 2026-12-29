"""The photo files beside a database dump.

An owner backup (`.skbackup`) carries its photos itself; a `pg_dump` does not. The backup scripts
run this to copy the files the database lists into a `media/` folder next to their
dumps, in the encrypted, content-addressed format of the owner backup (`sidekick.backup.media`),
and to put them back after a dump has been restored. A file is copied once. Nothing is ever removed
from the folder: a file in it may belong to any dump that is kept. A file that is put back is
written under the key of the instance that restores, and never over an existing file.

    python -m sidekick.backup.instance_photos copy --into DIR --key-file FILE --floor BYTES
        [--create-key]
    python -m sidekick.backup.instance_photos restore --from DIR KEYFILE [--from DIR KEYFILE ...]
    python -m sidekick.backup.instance_photos export-stream --free BYTES --floor BYTES
    python -m sidekick.backup.instance_photos import-stream

The two stream commands are for a container that shares no folder with the host: the key is in
`SIDEKICK_BACKUP_ENCRYPTION_KEY`, only encrypted files cross stdin and stdout (as a tar), and
`export-stream` reads the names the host already has from stdin, one per line.

A copy that would leave less than `--floor` bytes free on the receiving disk is refused: the disk is
usually the database's too.

Output is counts only. Exit status: 0 done, 6 done but a listed photo is missing, else failed.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import IO
from uuid import UUID

from cryptography.fernet import Fernet

from sidekick import composition
from sidekick.backup.bundle import fsync_directory, open_media_store
from sidekick.backup.media import (
    BackupMediaStore,
    MediaCopy,
    backup_media_directory,
    copy_files,
    ensure_room_for,
)
from sidekick.journal.infrastructure.media_files import OwnerPhotoFiles
from sidekick.owner_export.catalogue import ExportRefused
from sidekick.owner_export.media import MAX_FILE_BYTES, MediaFile, MediaFileMissing
from sidekick.shared.cli_errors import EXIT_FAILED, run_guarded
from sidekick.shared.config import get_settings
from sidekick.shared.errors import NotFoundError
from sidekick.shared.types import SystemClock

KEY_VARIABLE = "SIDEKICK_BACKUP_ENCRYPTION_KEY"
SUMMARY_MEMBER = "summary.json"
EXIT_INCOMPLETE = 6
# A stored file is the photo in base64 with a header and a MAC.
_STORED_LIMIT = MAX_FILE_BYTES * 3 // 2

Wanted = Sequence[tuple[UUID, MediaFile]]


@dataclass(frozen=True, slots=True)
class CopyCounts:
    listed: int
    new: int
    kept: int
    missing: int


@dataclass(frozen=True, slots=True)
class PutBack:
    listed: int
    present: int
    restored: int
    missing: int


def _counts(copy: MediaCopy) -> CopyCounts:
    missing = len(copy.missing)
    return CopyCounts(copy.stored + copy.reused + missing, copy.stored, copy.reused, missing)


def wanted_files() -> list[tuple[UUID, MediaFile]]:
    """Every file the database of this instance names."""

    return [
        (owner, MediaFile(digest, media_type, size))
        for owner, digest, media_type, size in composition.list_photo_files(get_settings())
    ]


def _require_free(free: int, floor: int, needed: int) -> None:
    if needed and needed + floor > free:
        raise ExportRefused(
            f"not enough free disk space for the photo files: {free} bytes free, "
            f"{needed + floor} needed"
        )


def _require_room(directory: Path, floor: int, needed: int) -> None:
    if needed:
        ensure_room_for(directory, needed + floor)


def copy_into(
    store: BackupMediaStore,
    folder: Path,
    wanted: Wanted,
    photo_files: OwnerPhotoFiles,
    *,
    floor: int,
    when: datetime,
) -> CopyCounts:
    """Copy the wanted files the folder does not have into `folder` (the `media/` of a backup)."""

    require_room = partial(_require_room, folder, floor)
    return _counts(copy_files(store, photo_files, wanted, when=when, require_room=require_room))


def _readable(photo_files: OwnerPhotoFiles, owner: UUID, digest: str) -> bool:
    try:
        photo_files.read(owner, digest)
    except NotFoundError:
        return False
    return True


def _place(photo_files: OwnerPhotoFiles, owner: UUID, file: MediaFile, data: bytes) -> bool:
    """Write a file where the instance looks for it; a file that is there is left as it is."""

    photo_files.put(owner, data)
    return _readable(photo_files, owner, file.digest)


def _absent(wanted: Wanted, photo_files: OwnerPhotoFiles) -> list[tuple[UUID, MediaFile]]:
    return [
        (owner, file) for owner, file in wanted if not _readable(photo_files, owner, file.digest)
    ]


def put_back(
    stores: Sequence[BackupMediaStore], wanted: Wanted, photo_files: OwnerPhotoFiles
) -> PutBack:
    """Restore the listed files that the instance does not have, from the first store that can."""

    absent = _absent(wanted, photo_files)
    restored = 0
    for owner, file in absent:
        for store in stores:
            try:
                data = store.read(owner, file)
            except MediaFileMissing:
                continue
            restored += _place(photo_files, owner, file, data)
            break
    return PutBack(len(wanted), len(wanted) - len(absent), restored, len(absent) - restored)


class _SendingStore:
    """A `MediaTarget` that knows the host's names and sends each new file into a tar."""

    def __init__(
        self, store: BackupMediaStore, folder: Path, present: set[str], tar: tarfile.TarFile
    ) -> None:
        self._store = store
        self._folder = folder
        self._present = present
        self._tar = tar

    def has(self, owner_id: UUID, digest: str) -> bool:
        return self._store.name_of(owner_id, digest) in self._present

    def touch(self, owner_id: UUID, digest: str, when: datetime) -> bool:
        return self.has(owner_id, digest)

    def put(self, owner_id: UUID, file: MediaFile, data: bytes, when: datetime) -> None:
        self._store.put(owner_id, file, data, when)
        path = self._store.path_of(owner_id, file.digest)
        self._tar.add(path, arcname=path.relative_to(self._folder).as_posix())
        path.unlink()
        self._present.add(path.name)


def _add_member(tar: tarfile.TarFile, name: str, data: bytes) -> None:
    member = tarfile.TarInfo(name)
    member.size = len(data)
    tar.addfile(member, io.BytesIO(data))


def export_stream(
    key: str,
    names: IO[bytes],
    out: IO[bytes],
    wanted: Wanted,
    photo_files: OwnerPhotoFiles,
    *,
    free: int,
    floor: int,
    when: datetime,
) -> CopyCounts:
    """Send the wanted files whose names are not in `names` as a tar, with the counts last."""

    present = set(names.read().decode("ascii").split())
    with tempfile.TemporaryDirectory() as temporary, tarfile.open(fileobj=out, mode="w|") as tar:
        folder = Path(temporary)
        sending = _SendingStore(open_media_store(folder, key), folder, present, tar)
        require_room = partial(_require_free, free, floor)
        counts = _counts(
            copy_files(sending, photo_files, wanted, when=when, require_room=require_room)
        )
        _add_member(tar, SUMMARY_MEMBER, json.dumps(asdict(counts)).encode("ascii"))
    return counts


def import_stream(
    key: str, source: IO[bytes], wanted: Wanted, photo_files: OwnerPhotoFiles
) -> PutBack:
    """`put_back` from a tar of stored files on a stream, one file in memory at a time."""

    absent = _absent(wanted, photo_files)
    restored = 0
    with tempfile.TemporaryDirectory() as temporary:
        folder = Path(temporary)
        store = open_media_store(folder, key)
        needed = {store.name_of(owner, file.digest): (owner, file) for owner, file in absent}
        with tarfile.open(fileobj=source, mode="r|") as tar:
            for member in tar:
                pair = needed.get(member.name.rsplit("/", 1)[-1])
                if pair is None or not member.isfile() or member.size > _STORED_LIMIT:
                    continue
                owner, file = pair
                content = tar.extractfile(member)
                if content is None:
                    continue
                path = store.path_of(owner, file.digest)
                path.parent.mkdir(exist_ok=True)
                with path.open("wb") as handle:
                    shutil.copyfileobj(content, handle)
                try:
                    data = store.read(owner, file)
                except MediaFileMissing:
                    continue
                finally:
                    path.unlink()
                del needed[path.name]
                restored += _place(photo_files, owner, file, data)
        while source.read(65536):  # the sender must not meet a closed pipe on the tar's padding
            pass
    return PutBack(len(wanted), len(wanted) - len(absent), restored, len(absent) - restored)


def _read_key(path: Path) -> str:
    key = "".join(path.read_text(encoding="utf-8").split())
    try:
        Fernet(key.encode("ascii"))
    except ValueError:
        raise ExportRefused("the key file does not hold a backup key") from None
    return key


def _create_key(path: Path) -> None:
    """A whole key or no file: written and flushed beside it, then linked into place, which never
    replaces a key that another run made meanwhile."""

    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=".tmp.")
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(Fernet.generate_key() + b"\n")
            handle.flush()
            os.fsync(handle.fileno())
        with contextlib.suppress(FileExistsError):
            os.link(temporary, path)
    finally:
        os.unlink(temporary)
    fsync_directory(path.parent)


def _ensure_key(path: Path, folder: Path) -> str:
    """The key, made on first use. A lost key is never replaced while files need it."""

    if not path.exists():
        media = backup_media_directory(folder)
        if media.is_dir() and any(media.rglob("*")):
            raise ExportRefused("the key file is missing and encrypted photo files exist")
        _create_key(path)
    return _read_key(path)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="sidekick-instance-photos")
    commands = parser.add_subparsers(dest="command", required=True)
    copy = commands.add_parser("copy", help="copy the new photo files next to the dumps")
    copy.add_argument("--into", type=Path, required=True, help="the folder that gets media/")
    copy.add_argument("--key-file", type=Path, required=True)
    copy.add_argument("--floor", type=int, required=True, help="bytes that stay free on the disk")
    copy.add_argument("--create-key", action="store_true", help="make the key on first use")
    restore = commands.add_parser("restore", help="put missing photo files back")
    restore.add_argument(
        "--from",
        dest="sources",
        nargs=2,
        action="append",
        required=True,
        metavar=("DIR", "KEYFILE"),
        help="a folder holding media/ and the key of its files; may be repeated",
    )
    export = commands.add_parser("export-stream", help="send new files to the host")
    export.add_argument("--free", type=int, required=True, help="free bytes on the host's disk")
    export.add_argument("--floor", type=int, required=True, help="bytes that stay free on it")
    commands.add_parser("import-stream", help="put files from the host back")
    return parser


def _stream_key() -> str:
    key = os.environ.get(KEY_VARIABLE, "").strip()
    if not key:
        raise ExportRefused(f"{KEY_VARIABLE} is required")
    return key


def _run(args: argparse.Namespace, stdin: IO[bytes], stdout: IO[bytes]) -> int:
    photo_files = composition.create_photo_files(get_settings())
    result: CopyCounts | PutBack
    if args.command == "export-stream":
        result = export_stream(
            _stream_key(),
            stdin,
            stdout,
            wanted_files(),
            photo_files,
            free=args.free,
            floor=args.floor,
            when=SystemClock().now(),
        )
    else:
        if args.command == "import-stream":
            result = import_stream(_stream_key(), stdin, wanted_files(), photo_files)
        elif args.command == "restore":
            stores = [
                open_media_store(backup_media_directory(Path(folder)), _read_key(Path(key)))
                for folder, key in args.sources
            ]
            result = put_back(stores, wanted_files(), photo_files)
        else:
            key = (
                _ensure_key(args.key_file, args.into)
                if args.create_key
                else _read_key(args.key_file)
            )
            folder = backup_media_directory(args.into)
            result = copy_into(
                open_media_store(folder, key),
                folder,
                wanted_files(),
                photo_files,
                floor=args.floor,
                when=SystemClock().now(),
            )
        stdout.write(json.dumps(asdict(result)).encode("ascii") + b"\n")
        stdout.flush()
    return EXIT_INCOMPLETE if result.missing else 0


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    stdin, stdout = sys.stdin.buffer, sys.stdout.buffer

    def action() -> int:
        try:
            return _run(args, stdin, stdout)
        except ExportRefused as error:  # a fixed reason and sizes, never owner data
            print(f"photo backup refused: {error}", file=sys.stderr)
        except OSError as error:  # the reason only: a path can name an owner's folder
            print(f"photo backup failed: {error.strerror or type(error).__name__}", file=sys.stderr)
        return EXIT_FAILED

    return run_guarded("sidekick-instance-photos", action)


if __name__ == "__main__":
    raise SystemExit(main())
