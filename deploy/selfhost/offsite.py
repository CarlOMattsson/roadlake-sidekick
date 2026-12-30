"""Optional off-site copy of the already encrypted Sidekick backups, behind a small pluggable target.

Standard library only and Python 3.9 syntax: it runs with the host's own ``python3 -I`` (like update_policy.py), next
to offsite.sh and restore.sh (and to a host dump script that encrypts first). It never touches Docker or the database and holds no key of its own.

What leaves the host
    Only files whose name is one of the finished Sidekick backup names AND whose content is the encrypted form:
    ``sidekick-backup-<UTC>-<id>.skbackup`` (an owner backup), ``sidekick-pre-<UTC>.dump.enc`` and
    ``sidekick_p1-<local time>-<commit>.dump.enc`` (a database snapshot, ``SIDEKICK-SNAPSHOT-1`` header, see
    snapshot_crypto.py), the encrypted photo files ``media/<2 hex>/<64 hex>`` (a Fernet token), and
    ``sidekick-health-guard[-<instance>].sealed`` (a Fernet token). A file with such a
    name that is not encrypted is refused and nothing of it is sent. Any other file in the source directory is ignored.

The adapter boundary
    ``Target`` has four operations, ``upload``, ``list``, ``prune`` and ``fetch``, plus ``verify`` (compare a local file
    with its remote copy). ``RcloneTarget`` (the rclone binary, an argument list, never a shell) and ``LocalDirTarget``
    (a directory such as a NAS or USB mount) implement it. Retention and the staleness check work on names alone, so
    they are the same for every target; a new target (restic, say) adds one class and one line in ``make_target``.

Settings (``SIDEKICK_OFFSITE_*``, from the environment or an ``offsite.env`` file; not selfhost.env, because the api
reads that whole file and refuses a prefixed name it does not know). The operator owns the rclone configuration, so no
credential is read or logged here. The log holds the target type, the file name, the size and the outcome, nothing else.

Exit codes: 0 fine (or off), 1 a failed upload/verify/prune or a stale copy, 2 usage or settings, 3 target unreachable.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Dict, List, Mapping, Optional, Sequence, Tuple

SNAPSHOT_MAGIC = b"SIDEKICK-SNAPSHOT-1\n"
FERNET_PREFIX = b"gAAAA"
OWNER_BACKUP_HEAD = b'{"ciphertext":"gAAAA'
OWNER_BACKUP_FORMAT = b"sidekick.encrypted-owner-backup"
MEDIA_FOLDER = "media"
# The record of health deletions beside the backups, sealed with the backup key (ADR-018). One file, rewritten with
# each backup, never pruned here.
# Each instance's copy of the record of health deletions, the one name they shared before, and a copy a backup could
# not read and set aside. The same names as backup/health_guard_copy.py.
_GUARD_COPY = re.compile(
    r"sidekick-health-guard(-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(-unreadable-[0-9a-f]{12})?)?\.sealed"
)

KIND_OWNER_BACKUP = "owner-backup"
KIND_DB_SNAPSHOT = "db-snapshot"
KIND_P1_DUMP = "p1-dump"

_OWNER_BACKUP = re.compile(r"sidekick-backup-(\d{8}T\d{6}Z)-[0-9a-f]{12}\.skbackup")
_DB_SNAPSHOT = re.compile(r"sidekick-pre-(\d{8}T\d{6}Z)\.dump\.enc")
_P1_DUMP = re.compile(r"sidekick_p1-(\d{8}-\d{6})-[0-9a-f]{4,40}\.dump\.enc")
_MEDIA = re.compile(MEDIA_FOLDER + r"/[0-9a-f]{2}/[0-9a-f]{64}")

DEFAULT_KEEP_DAILY = 7
DEFAULT_KEEP_WEEKLY = 4
DEFAULT_KEEP_MONTHLY = 6
DEFAULT_MAX_AGE_HOURS = 36
MAX_KEEP = 3650

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_USAGE = 2
EXIT_UNREACHABLE = 3


class OffsiteError(Exception):
    """A refusal or a failure whose message may be printed (it never holds a credential or file content)."""


class Refused(OffsiteError):
    """A file that must not leave the host."""


class TargetError(OffsiteError):
    """The target could not do what was asked (unreachable, a failed command)."""


class VerifyFailed(TargetError):
    """The remote copy does not match the local file."""


# --------------------------------------------------------------------------------------------------- names


@dataclass(frozen=True)
class BackupName:
    kind: str
    created: datetime  # timezone-aware, UTC


def parse_name(name: str) -> Optional[BackupName]:
    """The kind and time of a finished Sidekick backup name, or None for any other name (a partial file, a hidden
    file, a plaintext dump, a folder, anything the operator put there). Only the whole name counts."""

    match = _OWNER_BACKUP.fullmatch(name)
    if match is not None:
        return _utc(KIND_OWNER_BACKUP, match.group(1), "%Y%m%dT%H%M%SZ")
    match = _DB_SNAPSHOT.fullmatch(name)
    if match is not None:
        return _utc(KIND_DB_SNAPSHOT, match.group(1), "%Y%m%dT%H%M%SZ")
    match = _P1_DUMP.fullmatch(name)
    if match is not None:
        try:
            local = datetime.strptime(match.group(1), "%Y%m%d-%H%M%S")
        except ValueError:
            return None
        return BackupName(
            KIND_P1_DUMP, local.astimezone().astimezone(timezone.utc)
        )  # a host dump script names it in local time
    return None


def _utc(kind: str, stamp: str, form: str) -> Optional[BackupName]:
    try:
        return BackupName(kind, datetime.strptime(stamp, form).replace(tzinfo=timezone.utc))
    except ValueError:
        return None


def is_media_name(name: str) -> bool:
    return _MEDIA.fullmatch(name) is not None


def is_guard_copy(name: str) -> bool:
    return _GUARD_COPY.fullmatch(name) is not None


def safe_relative(name: str) -> str:
    """The name if it is a plain relative path of our own naming (a backup name or a media path), else a refusal. This
    is the one guard between a name and a path on a target: nothing with ``..``, a leading slash or a hidden part."""

    if parse_name(name) is None and not is_media_name(name) and not is_guard_copy(name):
        raise Refused("not a Sidekick backup name")
    return name


# ------------------------------------------------------------------------------------------ encryption check


def _head_tail(path: Path, head: int, tail: int) -> Tuple[bytes, bytes]:
    size = path.stat().st_size
    with path.open("rb") as handle:
        first = handle.read(head)
        handle.seek(max(0, size - tail))
        last = handle.read(tail)
    return first, last


def check_encrypted(path: Path, name: str) -> None:
    """Refuse a file that is not the encrypted form its name claims. Reads the first and last bytes only."""

    if path.is_symlink() or not path.is_file():
        raise Refused("not a regular file")
    parsed = parse_name(name)
    try:
        first, last = _head_tail(path, 4096, 4096)
    except OSError:
        raise Refused("cannot read the file")
    if parsed is not None and parsed.kind == KIND_OWNER_BACKUP:
        ok = first.startswith(OWNER_BACKUP_HEAD) and OWNER_BACKUP_FORMAT in last
    elif parsed is not None:
        ok = first.startswith(SNAPSHOT_MAGIC)
    elif is_media_name(name) or is_guard_copy(name):
        ok = first.startswith(FERNET_PREFIX)
    else:
        ok = False
    if not ok:
        raise Refused("not encrypted: refusing to send it")


# ---------------------------------------------------------------------------------------------- the targets


@dataclass(frozen=True)
class RemoteFile:
    name: str  # relative to the target's prefix, "/" separated
    size: int
    modified: Optional[datetime] = None


class Target:
    """What a place that can hold the off-site copies must do. Names are relative to the target's own prefix and have
    already passed ``safe_relative``; a target never invents or interprets them."""

    kind = "target"

    def upload(self, local: Path, name: str) -> None:
        raise NotImplementedError

    def list(self) -> List[RemoteFile]:
        """Every file under the prefix, recursively; an absent prefix is an empty list."""
        raise NotImplementedError

    def prune(self, names: Sequence[str]) -> None:
        """Delete exactly these files."""
        raise NotImplementedError

    def fetch(self, name: str, dest: Path) -> None:
        """Copy one remote file to the local path ``dest``."""
        raise NotImplementedError

    def verify(self, local: Path, name: str) -> str:
        """Compare the remote copy with the local file; the method used ("checksum", "size"), or VerifyFailed."""
        raise NotImplementedError


Runner = Callable[[Sequence[str]], "subprocess.CompletedProcess[str]"]

_REMOTE = re.compile(r"[A-Za-z0-9_.+@-]+:[^\x00-\x1f]+")


def default_runner(args: Sequence[str]) -> "subprocess.CompletedProcess[str]":
    # An argument list, never a shell; output is captured and not logged (it can name remote folders).
    return subprocess.run(list(args), capture_output=True, text=True, check=False, timeout=3600)


class RcloneTarget(Target):
    kind = "rclone"

    def __init__(
        self, remote: str, binary: str = "rclone", runner: Runner = default_runner
    ) -> None:
        # "name:path": a configured remote and a non-empty folder under it. A connection string (":backend,key=value:")
        # starts with a colon and would carry credentials on the command line, so it does not match.
        if (
            not _REMOTE.fullmatch(remote)
            or remote.startswith("-")
            or remote.rstrip("/").endswith(":")
        ):
            raise OffsiteError(
                "rclone target must be 'remote:folder' with a configured remote and a folder"
            )
        self._remote = remote.rstrip("/")
        self._binary = binary
        self._run = runner

    def _call(self, *args: str) -> "subprocess.CompletedProcess[str]":
        try:
            done = self._run([self._binary, *args])
        except FileNotFoundError:
            raise TargetError("rclone is not installed (or SIDEKICK_OFFSITE_RCLONE is wrong)")
        except subprocess.TimeoutExpired:
            raise TargetError("rclone %s timed out" % args[0])
        return done

    def _ok(self, *args: str) -> "subprocess.CompletedProcess[str]":
        done = self._call(*args)
        if done.returncode != 0:
            raise TargetError("rclone %s failed (exit %d)" % (args[0], done.returncode))
        return done

    def _path(self, name: str) -> str:
        return "%s/%s" % (self._remote, safe_relative(name))

    def upload(self, local: Path, name: str) -> None:
        # Absolute local path, so it can never be read as an option; the remote part starts with a remote name.
        self._ok("copyto", str(local.resolve()), self._path(name))

    def list(self) -> List[RemoteFile]:
        done = self._call("lsjson", "-R", "--files-only", self._remote)
        if done.returncode == 3:  # "directory not found": nothing has been uploaded yet
            return []
        if done.returncode != 0:
            raise TargetError("rclone lsjson failed (exit %d)" % done.returncode)
        try:
            entries = json.loads(done.stdout or "[]")
            files = []
            for entry in entries:
                if entry.get("IsDir"):
                    continue
                files.append(
                    RemoteFile(
                        str(entry["Path"]), int(entry["Size"]), _parse_time(entry.get("ModTime"))
                    )
                )
            return files
        except (ValueError, KeyError, TypeError, AttributeError):
            raise TargetError("rclone lsjson gave an answer that could not be read")

    def prune(self, names: Sequence[str]) -> None:
        for name in names:
            self._ok("deletefile", self._path(name))

    def fetch(self, name: str, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        self._ok("copyto", self._path(name), str(dest.resolve()))

    def verify(self, local: Path, name: str) -> str:
        # One listing of exactly this file with the hashes the remote offers (`lsjson --hash`): the size must match,
        # and every hash the remote gives (md5, sha1, sha256 ... where the backend has them) must match the local
        # file. A remote with no hashes, such as a crypt remote, is verified by size only, and the answer says so.
        parent, _, base = safe_relative(name).rpartition("/")
        remote_dir = "%s/%s" % (self._remote, parent) if parent else self._remote
        done = self._ok("lsjson", "--hash", "--files-only", remote_dir, "--include", "/" + base)
        try:
            entries = [e for e in json.loads(done.stdout or "[]") if e.get("Name") == base]
            if len(entries) != 1:
                raise VerifyFailed("the remote copy is missing")
            entry = entries[0]
            remote_size = int(entry["Size"])
            hashes = {str(k).lower(): str(v).lower() for k, v in (entry.get("Hashes") or {}).items()}
        except (ValueError, KeyError, TypeError, AttributeError):
            raise TargetError("rclone lsjson gave an answer that could not be read")
        if remote_size != local.stat().st_size:
            raise VerifyFailed("the remote copy has another size")
        compared = [algorithm for algorithm in sorted(hashes) if algorithm in _HASHES]
        for algorithm in compared:
            if hashes[algorithm] != _digest(local, algorithm):
                raise VerifyFailed("the remote copy has another %s" % algorithm)
        return "checksum" if compared else "size"


def _parse_time(text: object) -> Optional[datetime]:
    if not isinstance(text, str):
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


class LocalDirTarget(Target):
    kind = "dir"

    def __init__(self, path: str) -> None:
        if not path or not os.path.isabs(path):
            raise OffsiteError("dir target must be an absolute path")
        self._root = Path(path)

    def _file(self, name: str) -> Path:
        return self._root / safe_relative(name)

    def upload(self, local: Path, name: str) -> None:
        final = self._file(name)
        try:
            final.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            partial = final.with_name("." + final.name + ".partial")
            with local.open("rb") as source, open(partial, "wb") as out:
                while True:
                    block = source.read(1 << 20)
                    if not block:
                        break
                    out.write(block)
                out.flush()
                os.fsync(out.fileno())
            os.replace(partial, final)  # a finished name only ever holds a whole file
        except OSError:
            raise TargetError("could not write to the directory")

    def list(self) -> List[RemoteFile]:
        files: List[RemoteFile] = []
        if not self._root.is_dir():
            return files
        for path in sorted(self._root.rglob("*")):
            if path.is_symlink() or not path.is_file():
                continue
            relative = path.relative_to(self._root).as_posix()
            stat = path.stat()
            files.append(
                RemoteFile(
                    relative, stat.st_size, datetime.fromtimestamp(stat.st_mtime, timezone.utc)
                )
            )
        return files

    def prune(self, names: Sequence[str]) -> None:
        for name in names:
            try:
                self._file(name).unlink()
            except FileNotFoundError:
                pass
            except OSError:
                raise TargetError("could not delete a file in the directory")

    def fetch(self, name: str, dest: Path) -> None:
        try:
            dest.parent.mkdir(parents=True, exist_ok=True)
            with self._file(name).open("rb") as source, dest.open("wb") as out:
                while True:
                    block = source.read(1 << 20)
                    if not block:
                        break
                    out.write(block)
        except OSError:
            raise TargetError("could not read the file")

    def verify(self, local: Path, name: str) -> str:
        if _digest(local) != _digest(self._file(name)):
            raise VerifyFailed("the copy differs from the local file")
        return "checksum"


_HASHES = ("md5", "sha1", "sha256", "sha512")


def _digest(path: Path, algorithm: str = "sha256") -> str:
    digest = hashlib.new(algorithm, usedforsecurity=False)
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


# ------------------------------------------------------------------------------------------------ settings


@dataclass(frozen=True)
class Settings:
    target: str
    keep_daily: int = DEFAULT_KEEP_DAILY
    keep_weekly: int = DEFAULT_KEEP_WEEKLY
    keep_monthly: int = DEFAULT_KEEP_MONTHLY
    max_age_hours: int = DEFAULT_MAX_AGE_HOURS
    rclone: str = "rclone"

    @property
    def enabled(self) -> bool:
        return bool(self.target)


def read_env_file(path: Optional[Path], prefix: str = "SIDEKICK_OFFSITE_") -> Dict[str, str]:
    """Only ``<prefix>*=value`` lines of a plain env file; anything else in it is never read."""

    values: Dict[str, str] = {}
    if path is None:
        return values
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return values
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped.startswith(prefix) or "=" not in stripped:
            continue
        name, _, raw = stripped.partition("=")
        value = raw.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[name.strip()] = value
    return values


def _number(values: Mapping[str, str], name: str, default: int, low: int, high: int) -> int:
    raw = values.get(name, "").strip()
    if not raw:
        return default
    if not raw.isdigit() or not low <= int(raw) <= high:
        raise OffsiteError("%s must be a whole number from %d to %d" % (name, low, high))
    return int(raw)


def load_settings(environ: Mapping[str, str], env_file: Optional[Path] = None) -> Settings:
    """The settings; the environment wins over the file. An unset target means off."""

    values = dict(read_env_file(env_file))
    values.update(
        {k: v for k, v in environ.items() if k.startswith("SIDEKICK_OFFSITE_") and v != ""}
    )
    return Settings(
        target=values.get("SIDEKICK_OFFSITE_TARGET", "").strip(),
        keep_daily=_number(values, "SIDEKICK_OFFSITE_KEEP_DAILY", DEFAULT_KEEP_DAILY, 1, MAX_KEEP),
        keep_weekly=_number(
            values, "SIDEKICK_OFFSITE_KEEP_WEEKLY", DEFAULT_KEEP_WEEKLY, 0, MAX_KEEP
        ),
        keep_monthly=_number(
            values, "SIDEKICK_OFFSITE_KEEP_MONTHLY", DEFAULT_KEEP_MONTHLY, 0, MAX_KEEP
        ),
        max_age_hours=_number(
            values, "SIDEKICK_OFFSITE_MAX_AGE_HOURS", DEFAULT_MAX_AGE_HOURS, 1, 24 * 365
        ),
        rclone=values.get("SIDEKICK_OFFSITE_RCLONE", "").strip() or "rclone",
    )


def make_target(settings: Settings, runner: Runner = default_runner) -> Target:
    """``rclone:<remote>:<folder>`, or ``dir:<absolute path>``. The one place a new target type is added."""

    scheme, _, rest = settings.target.partition(":")
    if scheme == "rclone":
        return RcloneTarget(rest, binary=settings.rclone, runner=runner)
    if scheme == "dir":
        return LocalDirTarget(rest)
    raise OffsiteError("SIDEKICK_OFFSITE_TARGET must start with rclone: or dir:")


# ---------------------------------------------------------------------------------------------- retention


def select_prune(
    names: Sequence[str], keep_daily: int, keep_weekly: int, keep_monthly: int
) -> List[str]:
    """The backup names to delete. Per kind of backup: the newest one of each of the last ``keep_daily`` days, of the
    last ``keep_weekly`` ISO weeks and of the last ``keep_monthly`` months (UTC, counting only periods that have a
    backup) is kept, and always the newest overall. A name that is not a finished Sidekick backup name (the media
    folder, a plaintext file, anything the operator put there) is never selected."""

    by_kind: Dict[str, List[Tuple[datetime, str]]] = {}
    for name in names:
        parsed = parse_name(name)
        if parsed is not None:
            by_kind.setdefault(parsed.kind, []).append((parsed.created, name))
    doomed: List[str] = []
    for items in by_kind.values():
        items.sort(reverse=True)  # newest first, name as the tie-break
        keep = {items[0][1]}
        for limit, key in (
            (keep_daily, lambda t: (t.year, t.month, t.day)),
            (keep_weekly, lambda t: tuple(t.isocalendar())[:2]),
            (keep_monthly, lambda t: (t.year, t.month)),
        ):
            seen: List[object] = []
            for created, name in items:
                period = key(created)
                if period in seen:
                    continue
                if len(seen) >= limit:
                    break
                seen.append(period)
                keep.add(name)
        doomed.extend(name for _, name in items if name not in keep)
    return sorted(doomed)


def newest_copy(files: Sequence[RemoteFile]) -> Optional[datetime]:
    newest: Optional[datetime] = None
    for item in files:
        parsed = parse_name(item.name)
        if parsed is not None and (newest is None or parsed.created > newest):
            newest = parsed.created
    return newest


# ------------------------------------------------------------------------------------------------ the work


def log(
    kind: str, outcome: str, name: str = "", size: Optional[int] = None, note: str = ""
) -> None:
    """One line: target type, file name, size, outcome. Nothing else is ever printed about a target."""

    parts = ["offsite:", outcome, "target=" + kind]
    if name:
        parts.append("file=" + name)
    if size is not None:
        parts.append("size=%d" % size)
    if note:
        parts.append(note)
    print(" ".join(parts), flush=True)


def _looks_sealed(path: Path) -> bool:
    try:
        with path.open("rb") as handle:
            return handle.read(len(FERNET_PREFIX)) == FERNET_PREFIX
    except OSError:
        return False


def candidates(source: Path, with_media: bool) -> List[Tuple[str, Path]]:
    """(remote name, local path) of every regular file in ``source`` that has one of our names; media included."""

    found: List[Tuple[str, Path]] = []
    try:
        entries = sorted(source.iterdir())
    except OSError:
        raise OffsiteError("the source directory cannot be read")
    for path in entries:
        ours = parse_name(path.name) is not None or is_guard_copy(path.name)
        # A copy set aside because it is damaged cannot be sent, and must not fail every run.
        if "-unreadable-" in path.name and not _looks_sealed(path):
            continue
        if ours and not path.is_symlink() and path.is_file():
            found.append((path.name, path))
    media = source / MEDIA_FOLDER
    if with_media and media.is_dir() and not media.is_symlink():
        for path in sorted(media.rglob("*")):
            relative = path.relative_to(source).as_posix()
            if is_media_name(relative) and not path.is_symlink() and path.is_file():
                found.append((relative, path))
    return found


def send(target: Target, local: Path, name: str) -> Tuple[int, str]:
    """The only way a file reaches ``Target.upload``: it must be encrypted, and the copy must verify afterwards. A
    copy that does not verify is deleted again, so a remote name never stands for a damaged file."""

    safe_relative(name)
    check_encrypted(local, name)
    size = local.stat().st_size
    target.upload(local, name)
    try:
        method = target.verify(local, name)
    except TargetError:
        try:
            target.prune([name])
        except TargetError:
            pass
        raise
    return size, method


def run_sync(
    source: Path, target: Target, settings: Settings, with_media: bool = True, dry_run: bool = False
) -> int:
    """Upload what the remote lacks, verify, then prune by the retention. Safe to repeat: a name that is on the remote
    with the same size is not sent again. Pruning is skipped when anything failed, so a bad run never shrinks the set."""

    failures = 0
    try:
        remote = {item.name: item for item in target.list()}
    except TargetError as error:
        log(target.kind, "unreachable", note=str(error))
        return EXIT_UNREACHABLE
    for name, local in candidates(source, with_media):
        size = local.stat().st_size
        # A guard copy changes without changing its size, so it is always sent.
        if not is_guard_copy(name) and name in remote and remote[name].size == size:
            continue
        if dry_run:
            log(target.kind, "would-upload", name, size)
            continue
        try:
            size, method = send(target, local, name)
            log(target.kind, "uploaded", name, size, "verified=" + method)
        except Refused as error:
            failures += 1
            log(target.kind, "refused", name, size, str(error))
        except TargetError as error:
            failures += 1
            log(target.kind, "failed", name, size, str(error))
    if failures:
        log(target.kind, "prune-skipped", note="after %d failure(s)" % failures)
        return EXIT_FAILED
    return EXIT_OK if prune(target, settings, dry_run=dry_run) else EXIT_FAILED


def prune(target: Target, settings: Settings, dry_run: bool = False) -> bool:
    try:
        files = {item.name: item for item in target.list() if "/" not in item.name}
        doomed = select_prune(
            list(files), settings.keep_daily, settings.keep_weekly, settings.keep_monthly
        )
        for name in doomed:
            if dry_run:
                log(target.kind, "would-prune", name, files[name].size)
            else:
                target.prune([name])
                log(target.kind, "pruned", name, files[name].size)
    except TargetError as error:
        log(target.kind, "prune-failed", note=str(error))
        return False
    return True


def check_status(target: Target, max_age_hours: int, now: Optional[datetime] = None) -> int:
    """0 when the newest remote copy is younger than ``max_age_hours``; 1 when it is older or there is none;
    3 when the target cannot be read. One line, for a person or a watchdog."""

    now = now or datetime.now(timezone.utc)
    try:
        files = target.list()
    except TargetError as error:
        log(target.kind, "unreachable", note=str(error))
        return EXIT_UNREACHABLE
    newest = newest_copy(files)
    if newest is None:
        log(target.kind, "stale", note="no copy on the target")
        return EXIT_FAILED
    age = now - newest
    hours = int(age.total_seconds() // 3600)
    if age > timedelta(hours=max_age_hours):
        log(
            target.kind,
            "stale",
            note="newest=%s age_hours=%d max_hours=%d" % (_stamp(newest), hours, max_age_hours),
        )
        return EXIT_FAILED
    log(
        target.kind,
        "fresh",
        note="newest=%s age_hours=%d max_hours=%d" % (_stamp(newest), hours, max_age_hours),
    )
    return EXIT_OK


def _stamp(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch_copy(target: Target, name: str, dest: Path, with_media: bool) -> int:
    """Fetch one backup (and with ``with_media`` the encrypted photo files) into the directory ``dest``."""

    safe_relative(name)
    if parse_name(name) is None:
        raise Refused("only a backup file can be fetched by name")
    files = {item.name: item for item in target.list()}
    if name not in files:
        raise OffsiteError("that file is not on the target (see: list)")
    target.fetch(name, dest / name)
    log(target.kind, "fetched", name, files[name].size)
    for copy_name in sorted(files):
        if is_guard_copy(copy_name):
            target.fetch(copy_name, dest / copy_name)
            log(target.kind, "fetched", copy_name, files[copy_name].size)
    if with_media:
        for media_name in sorted(files):
            if is_media_name(media_name):
                target.fetch(media_name, dest / media_name)
        log(
            target.kind,
            "fetched-media",
            note="count=%d" % sum(1 for n in files if is_media_name(n)),
        )
    return EXIT_OK


# ------------------------------------------------------------------------------------------------------ cli


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="offsite.py", description="Off-site copy of encrypted Sidekick backups."
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        help="a file with SIDEKICK_OFFSITE_* lines (default: offsite.env next to this script)",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser(
        "run", help="upload what the target lacks, verify, then prune by retention"
    )
    run.add_argument(
        "--source", type=Path, required=True, help="directory holding the backup files (and media/)"
    )
    run.add_argument(
        "--no-media", action="store_true", help="do not send the encrypted photo files"
    )
    run.add_argument(
        "--dry-run", action="store_true", help="say what would be sent and pruned, change nothing"
    )
    status = commands.add_parser(
        "status", help="exit 1 when the newest copy on the target is stale or missing"
    )
    status.add_argument("--max-age-hours", type=int, help="override SIDEKICK_OFFSITE_MAX_AGE_HOURS")
    commands.add_parser("enabled", help="exit 0 when a target is set, 1 when off (settings only, no network)")
    commands.add_parser("list", help="the backup files on the target")
    pruning = commands.add_parser("prune", help="apply the retention to the target now")
    pruning.add_argument("--dry-run", action="store_true")
    fetch = commands.add_parser("fetch", help="copy one backup from the target into a directory")
    fetch.add_argument("name")
    fetch.add_argument("--dest", type=Path, required=True, help="an existing or new directory")
    fetch.add_argument(
        "--media", action="store_true", help="also fetch the encrypted photo files into DEST/media"
    )
    return parser


def main(argv: Optional[Sequence[str]] = None, environ: Optional[Mapping[str, str]] = None) -> int:
    args = build_parser().parse_args(argv)
    env_file = args.env_file or Path(__file__).resolve().with_name("offsite.env")
    try:
        settings = load_settings(os.environ if environ is None else environ, env_file)
        if args.command == "enabled":
            return EXIT_OK if settings.enabled else EXIT_FAILED
        if not settings.enabled:
            if args.command in ("run", "status"):
                print("offsite: off (SIDEKICK_OFFSITE_TARGET is not set)")
                return EXIT_OK
            raise OffsiteError("SIDEKICK_OFFSITE_TARGET is not set")
        target = make_target(settings)
        if args.command == "run":
            return run_sync(
                args.source, target, settings, with_media=not args.no_media, dry_run=args.dry_run
            )
        if args.command == "status":
            return check_status(target, args.max_age_hours or settings.max_age_hours)
        if args.command == "list":
            for item in sorted(target.list(), key=lambda entry: entry.name):
                if parse_name(item.name) is not None:
                    print("%s %d" % (item.name, item.size))
            return EXIT_OK
        if args.command == "prune":
            return EXIT_OK if prune(target, settings, dry_run=args.dry_run) else EXIT_FAILED
        return fetch_copy(target, args.name, args.dest, args.media)
    except TargetError as error:
        sys.stderr.write("offsite: %s\n" % error)
        return EXIT_UNREACHABLE
    except OffsiteError as error:
        sys.stderr.write("offsite: %s\n" % error)
        return EXIT_USAGE


if __name__ == "__main__":
    raise SystemExit(main())
