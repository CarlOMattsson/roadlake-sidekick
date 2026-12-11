"""The `Sidekick` folder in the owner's vault, reached only through directory descriptors.

Other programs write in the vault: Obsidian, a sync tool, a plugin. Nothing found there is trusted.

* The configured path is walked from `/` one part at a time, and a symlink in any part refuses it.
  After that every file is named relative to an open directory, so swapping a directory for a link
  while a pass runs cannot move a write somewhere else.
* A file is opened with `O_NOFOLLOW` and `O_NONBLOCK` and only after it was seen to be a regular
  file, so a link, a FIFO or a device is never opened for reading.
* A write goes to a new temporary file in the same directory (`O_CREAT | O_EXCL`), is flushed to
  the disk and renamed into place. Just before the rename (or a removal, or a move) the target is
  compared with what the caller read; if it has changed since, nothing is done.

That last comparison and the rename are two system calls. An edit that lands between them, a
matter of microseconds, is the one case that is not caught.
"""

import contextlib
import errno
import itertools
import os
import re
import stat
import uuid
from collections.abc import Generator
from dataclasses import dataclass
from pathlib import Path
from typing import Final, Self

from sidekick.library.vault.records import (
    IMPORTED_DIRECTORY,
    INBOX_DIRECTORY,
    ROOT_DIRECTORY,
    SOURCES_DIRECTORY,
    WIKI_DIRECTORY,
    VaultRefusal,
    VaultRefusedError,
)
from sidekick.shared.errors.core import SidekickError

_FILE_MODE: Final = 0o600
_DIRECTORY_MODE: Final = 0o700
_OPEN_DIRECTORY: Final = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
# Walking needs no more than search permission on the parents; O_PATH asks for nothing else.
_WALK: Final = getattr(os, "O_PATH", os.O_RDONLY) | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
_TEMPORARY: Final = re.compile(r"\.sidekick-[0-9a-f]{32}\.tmp")
_TEMPORARY_MAX_AGE_SECONDS: Final = 3600

Signature = tuple[int, int, int, int, int]


def signature(info: os.stat_result) -> Signature:
    """What changes when a file is written to, replaced, or given other permissions."""

    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


class NotReadableError(SidekickError):
    """A name that is not a regular file, or a file that cannot be read whole. Never a path."""


@dataclass(frozen=True, slots=True)
class FoundFile:
    content: bytes
    signature: Signature
    modified_at: float


class Directory:
    """One open directory. Every name is a single path part inside it.

    `descriptor` is for moving a file between two directories; nothing outside this module uses it.
    """

    def __init__(self, descriptor: int) -> None:
        self.descriptor = descriptor

    def close(self) -> None:
        os.close(self.descriptor)

    def entries(self, limit: int | None = None) -> list[tuple[str, os.stat_result]]:
        """The names in the directory and what each one is, with links not followed.

        At most `limit` names are read. Without one all are, which the check for links needs.
        """

        found: list[tuple[str, os.stat_result]] = []
        with os.scandir(self.descriptor) as listing:
            for entry in itertools.islice(listing, limit):
                with contextlib.suppress(FileNotFoundError):
                    found.append((entry.name, entry.stat(follow_symlinks=False)))
        return found

    def refuse_symlinks(self) -> None:
        if any(stat.S_ISLNK(info.st_mode) for _, info in self.entries()):
            raise VaultRefusedError(VaultRefusal.SYMLINK)

    def child(self, name: str, *, create: bool) -> "Directory | None":
        """The directory `name`, or None when it is missing and `create` is false."""

        if create:
            with contextlib.suppress(FileExistsError):
                os.mkdir(_part(name), _DIRECTORY_MODE, dir_fd=self.descriptor)
        try:
            return Directory(_open_directory(name, self.descriptor, _OPEN_DIRECTORY))
        except VaultRefusedError as refused:
            if refused.refusal is VaultRefusal.MISSING and not create:
                return None
            raise

    def look(self, name: str) -> os.stat_result | None:
        try:
            return os.stat(_part(name), dir_fd=self.descriptor, follow_symlinks=False)
        except FileNotFoundError:
            return None

    def read(self, name: str, max_bytes: int) -> FoundFile | None:
        """A whole regular file, None when there is none; else `NotReadableError`."""

        before = self.look(name)
        if before is None:
            return None
        if not stat.S_ISREG(before.st_mode) or before.st_size > max_bytes:
            raise NotReadableError
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
        try:
            descriptor = os.open(_part(name), flags, dir_fd=self.descriptor)
        except OSError as error:
            raise NotReadableError from error
        with os.fdopen(descriptor, "rb") as handle:
            opened = os.fstat(handle.fileno())
            if not stat.S_ISREG(opened.st_mode):
                raise NotReadableError
            try:
                content = handle.read(max_bytes + 1)
            except OSError as error:
                raise NotReadableError from error
            after = os.fstat(handle.fileno())
        if len(content) > max_bytes or signature(before) != signature(after):
            raise NotReadableError
        return FoundFile(content, signature(after), after.st_mtime)

    def write(self, name: str, content: bytes, replacing: Signature | None) -> bool:
        """Put `content` at `name`. False, and nothing done, when the file there is not `replacing`.

        `replacing` is None for a name that must be free.
        """

        temporary = f".sidekick-{uuid.uuid4().hex}.tmp"
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
        descriptor = os.open(temporary, flags, _FILE_MODE, dir_fd=self.descriptor)
        placed = False
        try:
            with os.fdopen(descriptor, "wb") as handle:
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            if self.is_still(name, replacing):
                os.replace(
                    temporary,
                    _part(name),
                    src_dir_fd=self.descriptor,
                    dst_dir_fd=self.descriptor,
                )
                placed = True
        finally:
            if not placed:
                with contextlib.suppress(FileNotFoundError):
                    os.unlink(temporary, dir_fd=self.descriptor)
        return placed

    def remove(self, name: str, expected: Signature) -> bool:
        if not self.is_still(name, expected):
            return False
        os.unlink(_part(name), dir_fd=self.descriptor)
        return True

    def move(self, name: str, expected: Signature, target: "Directory", new_name: str) -> bool:
        """Move a file to a free name in `target`. False when it changed or the name is taken."""

        if not self.is_still(name, expected) or not target.is_still(new_name, None):
            return False
        os.rename(
            _part(name),
            _part(new_name),
            src_dir_fd=self.descriptor,
            dst_dir_fd=target.descriptor,
        )
        return True

    def remove_stale_temporaries(self, now: float) -> None:
        """Remove what an interrupted write left behind."""

        for name, info in self.entries():
            if (
                _TEMPORARY.fullmatch(name)
                and stat.S_ISREG(info.st_mode)
                and now - info.st_ctime > _TEMPORARY_MAX_AGE_SECONDS
            ):
                self.remove(name, signature(info))

    def sync(self) -> None:
        """Flush the directory itself, so that renames and removals survive a power cut.

        Some file systems (FUSE, vfat, NFS) cannot flush a directory. The files themselves are
        flushed before they are renamed, so there a power cut can only undo a rename or a removal.
        """

        try:
            os.fsync(self.descriptor)
        except OSError as error:
            if error.errno not in (errno.EINVAL, errno.ENOTSUP):
                raise

    def is_still(self, name: str, expected: Signature | None) -> bool:
        info = self.look(name)
        return (signature(info) if info is not None else None) == expected


class VaultFolder:
    """The open directories of one pass: `root` is `<vault>/Sidekick`."""

    def __init__(
        self,
        root: Directory,
        sources: Directory,
        wiki: Directory,
        inbox: Directory,
        imported: Directory,
    ) -> None:
        self.root = root
        self.sources = sources
        self.wiki = wiki
        self.inbox = inbox
        self.imported = imported

    @classmethod
    @contextlib.contextmanager
    def open(cls, vault: Path) -> Generator[Self]:
        """Check the configured path, refuse links in the mirrored directories, create the rest.

        Nothing is created before every directory that exists has been checked. The files in the
        inbox are judged one by one when they are read, so a link there only refuses itself.
        """

        with contextlib.ExitStack() as stack:

            def hold(directory: Directory) -> Directory:
                stack.callback(directory.close)
                return directory

            try:
                base = hold(open_vault(vault))
                existing = base.child(ROOT_DIRECTORY, create=False)
                if existing is not None:
                    hold(existing).refuse_symlinks()
                    for name in (SOURCES_DIRECTORY, WIKI_DIRECTORY):
                        directory = existing.child(name, create=False)
                        if directory is not None:
                            hold(directory).refuse_symlinks()
                root = hold(_created(base, ROOT_DIRECTORY))
                sources = hold(_created(root, SOURCES_DIRECTORY))
                wiki = hold(_created(root, WIKI_DIRECTORY))
                inbox = hold(_created(root, INBOX_DIRECTORY))
                imported = hold(_created(inbox, IMPORTED_DIRECTORY))
            except OSError as error:
                raise VaultRefusedError(VaultRefusal.IO_ERROR) from error
            yield cls(root, sources, wiki, inbox, imported)


def open_vault(path: Path) -> Directory:
    """The configured directory, or `VaultRefusedError` when Sidekick should not write in it."""

    if os.geteuid() == 0:
        # Root passes every permission check, and would leave files that the owner cannot change.
        raise VaultRefusedError(VaultRefusal.RUNS_AS_ROOT)
    if not path.is_absolute() or ".." in path.parts:
        raise VaultRefusedError(VaultRefusal.NOT_ABSOLUTE)
    parts = path.parts[1:]
    if not parts:
        raise VaultRefusedError(VaultRefusal.ROOT_DIRECTORY)
    current = os.open("/", _WALK)
    try:
        for part in parts[:-1]:
            following = _open_directory(part, current, _WALK)
            os.close(current)
            current = following
        opened = _open_directory(parts[-1], current, _OPEN_DIRECTORY)
    finally:
        os.close(current)
    try:
        _refuse_unsuitable(os.fstat(opened))
    except BaseException:
        os.close(opened)
        raise
    return Directory(opened)


def _refuse_unsuitable(info: os.stat_result) -> None:
    root = os.stat("/")
    if (info.st_dev, info.st_ino) == (root.st_dev, root.st_ino):
        raise VaultRefusedError(VaultRefusal.ROOT_DIRECTORY)
    with contextlib.suppress(OSError, RuntimeError):  # a user without a home has none to protect
        home = os.stat(Path.home())
        if (info.st_dev, info.st_ino) == (home.st_dev, home.st_ino):
            raise VaultRefusedError(VaultRefusal.HOME_DIRECTORY)
    if info.st_uid != os.geteuid():
        raise VaultRefusedError(VaultRefusal.NOT_OWNED)
    if info.st_mode & stat.S_IWOTH:
        raise VaultRefusedError(VaultRefusal.WORLD_WRITABLE)


def _created(parent: Directory, name: str) -> Directory:
    directory = parent.child(name, create=True)
    if directory is None:  # `create` makes it or raises
        raise VaultRefusedError(VaultRefusal.MISSING)
    return directory


def _open_directory(name: str, parent: int, flags: int) -> int:
    try:
        return os.open(_part(name), flags, dir_fd=parent)
    except OSError as error:
        if error.errno == errno.ENOENT:
            raise VaultRefusedError(VaultRefusal.MISSING) from error
        raise VaultRefusedError(_why_not_opened(name, parent)) from error


def _why_not_opened(name: str, parent: int) -> VaultRefusal:
    try:
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
    except OSError:
        return VaultRefusal.IO_ERROR
    if stat.S_ISLNK(info.st_mode):
        return VaultRefusal.SYMLINK
    if not stat.S_ISDIR(info.st_mode):
        return VaultRefusal.NOT_A_DIRECTORY
    return VaultRefusal.IO_ERROR if info.st_uid == os.geteuid() else VaultRefusal.NOT_OWNED


def _part(name: str) -> str:
    """`name` when it is one path part. Callers build names by rule; this is the last check."""

    if not name or name in (".", "..") or "/" in name or "\0" in name:
        raise ValueError("a vault name is a single path part")
    return name
