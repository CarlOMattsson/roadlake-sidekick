"""The journal photo files of a ``work.sh`` backup. They live in the ``media`` volume, not in the database, so the
dump has their rows only.

A one-off container of the automation worker (it has the database, the secret that names an owner's folder and the
volume, and no fixed address) runs ``sidekick.backup.instance_photos`` from the image. The encrypted files travel on
its stdin and stdout, so the backup folder stays the host user's and nothing in clear leaves the volume. They are kept
in ``<backups>/media/``, one file per photo, copied once and never pruned: any kept set may refer to any of them.
"""

from __future__ import annotations

import json
import os
import re
import tarfile
from collections.abc import Mapping
from pathlib import Path
from typing import IO, cast

from . import backupfiles
from .stack import KEY_VARIABLE, Stack

MEDIA_FOLDER = "media"
# `<2 hex>/<64 hex>`, the folder being the first two characters of the name. Nothing else is written or sent.
MEMBER = re.compile(r"([0-9a-f]{2})/(\1[0-9a-f]{62})")
SUMMARY_MEMBER = "summary.json"
# Far above the largest stored photo; a longer member is not one.
MEMBER_LIMIT = 8 * 1024 * 1024
# What a copy leaves free on the disk of the backup folder (usually Docker's too), and how long one copy may take.
# Files that arrived are kept, so the next backup goes on from there.
FLOOR_SETTING, FLOOR_GB = "SIDEKICK_BACKUP_PHOTO_FLOOR_GB", 3
LIMIT_SETTING, LIMIT_SECONDS = "SIDEKICK_BACKUP_PHOTO_TIMEOUT", 1800
SERVICE = "automation-worker"
MODULE = "sidekick.backup.instance_photos"
# Runs the module when the image has it. An image from before it (the checkout is newer than the last build) reads its
# input and prints nothing, which is told apart from a failure. One line, so that it is one line in a log.
BOOTSTRAP = (
    "import importlib.util as u,runpy,sys;"
    f"u.find_spec({MODULE!r}) or (sys.stdin.buffer.read(),sys.exit(0));"
    f"runpy.run_module({MODULE!r},run_name='__main__',alter_sys=True)"
)
# Asked of the database itself, which answers whatever the age of the image.
LISTED_QUERY = "select count(*) from sidekick.journal_attachments"


class ImageTooOld(Exception):
    """The image of the stack cannot copy photo files yet: nothing was copied."""


def media_folder(backups: Path) -> Path:
    return backups / MEDIA_FOLDER


def stored(folder: Path) -> list[str]:
    """``<2 hex>/<64 hex>`` of every encrypted photo file in ``folder``, sorted."""
    if not folder.is_dir():
        return []
    names = (path.relative_to(folder).as_posix() for path in folder.glob("*/*"))
    return sorted(name for name in names if MEMBER.fullmatch(name) and not (folder / name).is_symlink())


def _run(*command: str) -> list[str]:
    return ["run", "--rm", "-T", "--no-deps", "--user", "sidekick", "-e", KEY_VARIABLE, SERVICE, *command]


def _program(*command: str) -> list[str]:
    return ["python", "-c", BOOTSTRAP, *command]


def _setting(stack: Stack, name: str, default: int) -> int:
    value = stack.environ.get(name, "")
    return int(value) if value.isdigit() and int(value) > 0 else default


def none_listed(stack: Stack) -> bool:
    """True only when the database is known to list no photo, so none can be left out or lost."""
    return stack.db_scalar(LISTED_QUERY) == "0"


def _key(stack: Stack) -> str:
    try:
        return "".join(stack.backup_key_file.read_bytes().decode("utf-8", errors="replace").split())
    except OSError:
        return ""


def _counts(raw: bytes, names: tuple[str, ...]) -> dict[str, int]:
    """The program's counts; ``ValueError`` when the answer is not them."""
    loaded = json.loads(raw.decode("ascii"))
    counts = cast("Mapping[str, object]", loaded if isinstance(loaded, dict) else {})
    found = {name: value for name in names if isinstance(value := counts.get(name), int)}
    if len(found) != len(names):
        raise ValueError("not the counts of the photo program")
    return found


class _Noting:
    """A stream that remembers whether anything came."""

    def __init__(self, source: IO[bytes]) -> None:
        self.source = source
        self.got = False

    def read(self, size: int = -1) -> bytes:
        data = self.source.read(size)
        self.got = self.got or bool(data)
        return data


def _write_file(final: Path, data: bytes) -> None:
    """Private, whole or not at all, and never over a file that is there."""
    if final.exists():
        return
    for directory in (final.parent.parent, final.parent):  # no folder before there is a file for it
        directory.mkdir(mode=0o700, exist_ok=True)
    part = final.with_name(f".{final.name}.part")
    descriptor = os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(part, final)
    finally:
        part.unlink(missing_ok=True)


def copy_out(stack: Stack, backups: Path) -> dict[str, int] | None:
    """Copy the photo files the backup folder does not have; the counts, or None when it failed. Files that arrived
    before a failure are whole and stay. ``ImageTooOld`` when the image has no program for it."""
    folder = media_folder(backups)
    free = backupfiles.free_bytes(backups)
    key = _key(stack)
    if free is None or not key:
        return None
    counts: dict[str, int] = {}
    silent: list[bool] = []

    def send(target: IO[bytes]) -> None:
        target.write("".join(f"{name.split('/')[1]}\n" for name in stored(folder)).encode("ascii"))

    def members(tar: tarfile.TarFile) -> None:
        for member in tar:
            content = tar.extractfile(member) if member.isfile() and member.size <= MEMBER_LIMIT else None
            if content is None:
                continue
            if member.name == SUMMARY_MEMBER:
                counts.update(_counts(content.read(), ("listed", "new", "kept", "missing")))
            elif MEMBER.fullmatch(member.name):
                _write_file(folder / member.name, content.read())

    def receive(source: IO[bytes]) -> None:
        noting = _Noting(source)
        try:
            with tarfile.open(fileobj=cast("IO[bytes]", noting), mode="r|") as tar:
                members(tar)
        except tarfile.ReadError:
            if noting.got:
                raise
            silent.append(True)

    floor = _setting(stack, FLOOR_SETTING, FLOOR_GB) * 1024**3
    # The limit runs inside the container: ending the client would leave the container running.
    limit = ["timeout", "-k", "30", str(_setting(stack, LIMIT_SETTING, LIMIT_SECONDS))]
    export = _program("export-stream", "--free", str(free), "--floor", str(floor))
    ok = stack.compose_exchange(_run(*limit, *export), send, receive, {KEY_VARIABLE: key})
    if folder.is_dir():
        for directory in (folder, *(path for path in folder.iterdir() if path.is_dir())):
            stack.fsync(directory)
    if ok and silent:
        raise ImageTooOld
    return counts if ok and counts else None


def put_back(stack: Stack, backups: Path) -> dict[str, int] | None:
    """Put the photo files of ``backups``/media that the instance lacks back into its volume; the counts, or None
    when it failed. Nothing that is there is overwritten."""
    folder = media_folder(backups)
    key = _key(stack)
    if not key:
        return None
    answer: list[bytes] = []

    def send(target: IO[bytes]) -> None:
        with tarfile.open(fileobj=target, mode="w|") as tar:
            for name in stored(folder):
                member = tarfile.TarInfo(name)
                member.size = (folder / name).stat().st_size
                member.mode = 0o600
                with (folder / name).open("rb") as handle:
                    tar.addfile(member, handle)

    def receive(source: IO[bytes]) -> None:
        answer.append(source.read(65536))

    if not stack.compose_exchange(_run(*_program("import-stream")), send, receive, {KEY_VARIABLE: key}):
        return None
    try:
        return _counts(answer[0], ("listed", "present", "restored", "missing"))
    except ValueError:
        return None
