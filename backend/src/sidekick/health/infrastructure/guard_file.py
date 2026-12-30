"""The guard file in the state directory (ADR-018, section 6).

It is written whole: a private temporary file, flushed, then renamed over the old one, under a
lock so that two processes merge instead of overwriting each other.
"""

from __future__ import annotations

import fcntl
import os
from collections.abc import Generator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from uuid import uuid4

from sidekick.health.domain.guard import GuardFileError, GuardState, combined, decode, encode

GUARD_FILE_NAME = "health-guard.json"


class FileGuard:
    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.path = directory / GUARD_FILE_NAME

    def read(self) -> GuardState | None:
        try:
            data = self.path.read_bytes()
        except FileNotFoundError:
            return None
        except OSError as error:
            raise GuardFileError("the health guard file cannot be read") from error
        return decode(data)

    def merge(self, state: GuardState, now: datetime) -> None:
        try:
            with self._locked():
                write_private_atomically(self.path, encode(combined(self.read(), state, now)))
        except OSError as error:
            raise GuardFileError("the health guard file cannot be written") from error

    def usable(self) -> bool:
        probe = self.directory / f".{GUARD_FILE_NAME}.{uuid4().hex}.probe"
        try:
            with self._locked():
                if self.path.exists():
                    self.path.read_bytes()
                write_private_atomically(probe, b"")
                probe.unlink()
        except OSError:
            return False
        return True

    def set_aside(self) -> None:
        try:
            with self._locked():
                if self.path.exists():
                    self.path.replace(self.path.with_name(f"{GUARD_FILE_NAME}.{uuid4().hex}.aside"))
        except OSError as error:
            raise GuardFileError("the health guard file cannot be set aside") from error

    @contextmanager
    def _locked(self) -> Generator[None]:
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        with (self.directory / f"{GUARD_FILE_NAME}.lock").open("a", encoding="utf-8") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            yield


def write_private_atomically(path: Path, data: bytes) -> None:
    """Replace `path` with `data`, mode 0600, surviving a crash at any point."""

    partial = path.with_name(f".{path.name}.{uuid4().hex}.partial")
    descriptor = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
