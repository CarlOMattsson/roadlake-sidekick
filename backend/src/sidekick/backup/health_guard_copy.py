"""The guard file's sealed copies beside the backups (ADR-018, section 6).

A copy is the database's record of health deletions, encrypted with the backup key, so that it
can travel with the backups and off site. It holds no health value. Each instance writes only the
copy that carries its own id, so that one installation never overwrites another's. An import
applies every copy it can read to the rows of an older backup; on a new machine they may be older
than the last deletion, which is why restored data is held whatever they say.

A copy never stops a backup. One that cannot be read (another key, or damaged) is renamed out of
the way and kept.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from cryptography.fernet import Fernet, InvalidToken
from pydantic import SecretStr

from sidekick.health.domain.guard import (
    GuardFileError,
    GuardState,
    decode,
    encode,
    gathered,
)
from sidekick.health.infrastructure.guard_file import write_private_atomically
from sidekick.owner_export.catalogue import ExportRefused

_LOGGER = logging.getLogger("sidekick.backup.health_guard_copy")

_PREFIX = "sidekick-health-guard"
_SET_ASIDE = "-unreadable-"
LEGACY_COPY_NAME = f"{_PREFIX}.sealed"
"""The one name all instances shared before each had its own; still read, never written."""
# The same names as `deploy/selfhost/offsite.py` takes off site.
_COPY_NAME = re.compile(
    _PREFIX + r"(-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(" + _SET_ASIDE + r"[0-9a-f]{12})?)?"
    r"\.sealed"
)
_MAX_COPY_BYTES = 8 * 1024 * 1024


def guard_copy_name(instance_id: UUID) -> str:
    return f"{_PREFIX}-{instance_id}.sealed"


def guard_copies(directory: Path) -> list[Path]:
    """Every copy of the record in `directory`, whichever instance wrote it."""

    return sorted(
        path
        for path in directory.glob(f"{_PREFIX}*.sealed")
        if _COPY_NAME.fullmatch(path.name) and path.is_file()
    )


def set_aside_copies(directory: Path) -> list[Path]:
    """The copies a backup could not read and kept under another name."""

    return [path for path in guard_copies(directory) if _SET_ASIDE in path.name]


def _cipher(key: str | bytes | SecretStr) -> Fernet:
    value = key.get_secret_value() if isinstance(key, SecretStr) else key
    try:
        return Fernet(value.strip())
    except (TypeError, ValueError) as error:
        raise ExportRefused("backup encryption key must be a valid Fernet key") from error


def write_guard_copy(directory: Path, key: str | bytes | SecretStr, state: GuardState) -> None:
    """Write this instance's copy. It gives up no entry of the one already there; one that cannot
    be read is renamed and kept."""

    path = directory / guard_copy_name(state.instance_id)
    if path.exists():
        try:
            state = gathered(state, [read_guard_copy(path, key)], datetime.now(UTC))
        except ExportRefused:
            path.rename(path.with_name(f"{path.stem}{_SET_ASIDE}{uuid4().hex[:12]}.sealed"))
            _LOGGER.warning(
                "a health guard copy could not be read and was set aside",
                extra={"outcome": "damaged"},
            )
    write_private_atomically(path, _cipher(key).encrypt(encode(state)))


def read_guard_copy(path: Path, key: str | bytes | SecretStr) -> GuardState:
    """The record in one sealed copy."""

    try:
        with path.open("rb") as handle:
            sealed = handle.read(_MAX_COPY_BYTES + 1)
        if len(sealed) > _MAX_COPY_BYTES:
            raise ExportRefused("the health guard copy is too large")
        return decode(_cipher(key).decrypt(sealed))
    except OSError as error:
        raise ExportRefused("the health guard copy cannot be read") from error
    except (InvalidToken, GuardFileError) as error:
        raise ExportRefused("the health guard copy is damaged or made with another key") from error


def read_guard_copies(
    paths: Iterable[Path], key: str | bytes | SecretStr
) -> tuple[GuardState | None, list[str]]:
    """Every deletion the readable copies record, and the names of those that could not be read."""

    states: list[GuardState] = []
    unreadable: list[str] = []
    for path in paths:
        try:
            states.append(read_guard_copy(path, key))
        except ExportRefused:
            unreadable.append(path.name)
    if not states:
        return None, unreadable
    return gathered(states[0], states[1:], datetime.now(UTC)), unreadable
