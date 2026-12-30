"""The off-site copy of encrypted backups: retention, name safety, the plaintext refusal,
a directory target end to end and the rclone command lines (a recording runner; no rclone binary,
no network, no database)."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import ModuleType
from typing import Any, ClassVar

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "deploy" / "selfhost" / "offsite.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("offsite_under_test", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = (
        module  # dataclasses resolve their string annotations through sys.modules
    )
    spec.loader.exec_module(module)
    return module


offsite: Any = _load()

SNAPSHOT_BODY = offsite.SNAPSHOT_MAGIC + b"gAAAAB-token"
OWNER_BODY = (
    b'{"ciphertext":"gAAAAB-token","created_at":"x",'
    b'"format":"sidekick.encrypted-owner-backup","sha256":"y"}\n'
)
MEDIA_NAME = "media/ab/" + "ab" + "0" * 62


def owner_name(moment: datetime, tag: str = "0123456789ab") -> str:
    return f"sidekick-backup-{moment:%Y%m%dT%H%M%SZ}-{tag}.skbackup"


def snapshot_name(moment: datetime) -> str:
    return f"sidekick-pre-{moment:%Y%m%dT%H%M%SZ}.dump.enc"


def make_source(tmp_path: Path, files: dict[str, bytes]) -> Path:
    source = tmp_path / "source"
    for name, data in files.items():
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return source


def settings(target: str, **extra: str) -> Any:
    return offsite.load_settings({"SIDEKICK_OFFSITE_TARGET": target, **extra})


GUARD_NAMES = [
    "sidekick-health-guard.sealed",
    "sidekick-health-guard-01234567-89ab-7def-8123-456789abcdef.sealed",
    "sidekick-health-guard-01234567-89ab-7def-8123-456789abcdef-unreadable-0123456789ab.sealed",
]


def test_every_instance_s_copy_of_the_health_record_is_sent_and_fetched(tmp_path: Path) -> None:
    moment = datetime(2026, 12, 4, 3, 0, 0, tzinfo=UTC)
    damaged = (
        "sidekick-health-guard-01234567-89ab-7def-8123-456789abcdef-unreadable-ffffffffffff.sealed"
    )
    files = {name: b"gAAAAguard" for name in GUARD_NAMES}
    source = make_source(tmp_path, {owner_name(moment): OWNER_BODY, damaged: b"{}", **files})
    remote = tmp_path / "remote"
    conf = settings(f"dir:{remote}")
    target = offsite.make_target(conf)

    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    assert sorted(path.name for path in remote.iterdir()) == sorted([owner_name(moment), *files])

    # Unchanged in size and still sent again, and never pruned.
    (source / GUARD_NAMES[1]).write_bytes(b"gAAAAother")
    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    assert (remote / GUARD_NAMES[1]).read_bytes() == b"gAAAAother"

    dest = tmp_path / "fetched"
    assert offsite.fetch_copy(target, owner_name(moment), dest, with_media=False) == offsite.EXIT_OK
    assert sorted(path.name for path in dest.iterdir()) == sorted([owner_name(moment), *files])


# names


def test_only_whole_finished_names_count() -> None:
    now = datetime(2026, 12, 6, 10, 0, 0, tzinfo=UTC)
    assert offsite.parse_name(owner_name(now)).kind == "owner-backup"
    assert offsite.parse_name(snapshot_name(now)).created == now
    assert offsite.parse_name("sidekick_p1-20261206-110000-abcdef1.dump.enc").kind == "p1-dump"
    for other in (
        "sidekick_p1-20261206-110000-abcdef1.dump",  # a plaintext pg_dump
        "." + owner_name(now) + ".tmp",
        owner_name(now) + ".partial",
        "notes.txt",
        "sidekick-pre-20261340T250000Z.dump.enc",
    ):
        assert offsite.parse_name(other) is None


@pytest.mark.parametrize("name", ["../x", "/etc/passwd", "media/../x", "sidekick-pre-x", ".hidden"])
def test_safe_relative_refuses_anything_that_is_not_our_naming(name: str) -> None:
    with pytest.raises(offsite.Refused):
        offsite.safe_relative(name)


# retention


def test_default_retention_keeps_7_daily_4_weekly_6_monthly_and_prunes_the_rest() -> None:
    start = datetime(2026, 12, 6, 3, 0, 0, tzinfo=UTC)
    names = [owner_name(start - timedelta(days=day)) for day in range(0, 400)]
    doomed = set(offsite.select_prune(names, 7, 4, 6))
    kept = set(names) - doomed
    daily = {owner_name(start - timedelta(days=day)) for day in range(7)}
    assert daily <= kept
    # Newest of each of the last 4 ISO weeks and 6 months on top of the dailies: far fewer than 400.
    assert 7 < len(kept) <= 7 + 4 + 6
    assert owner_name(start) in kept


def test_newest_is_always_kept_and_kinds_do_not_displace_each_other() -> None:
    old = datetime(2025, 1, 1, tzinfo=UTC)
    new = datetime(2026, 12, 1, tzinfo=UTC)
    names = [owner_name(old), snapshot_name(old), snapshot_name(new)]
    doomed = offsite.select_prune(names, 1, 0, 0)
    assert owner_name(old) not in doomed  # the only owner backup is also the newest of its kind
    assert snapshot_name(new) not in doomed
    assert doomed == [snapshot_name(old)]


def test_prune_never_selects_files_outside_the_naming_pattern() -> None:
    old = datetime(2020, 1, 1, tzinfo=UTC)
    new = datetime(2026, 12, 1, tzinfo=UTC)
    foreign = [
        "holiday-photos.zip",
        "sidekick-backup-notes.skbackup",
        MEDIA_NAME,
        ".hidden",
        "plain.dump",
    ]
    doomed = offsite.select_prune([owner_name(new), owner_name(old), *foreign], 1, 0, 0)
    assert doomed == [owner_name(old)]


def test_prune_on_a_target_leaves_foreign_files_in_place(tmp_path: Path) -> None:
    root = tmp_path / "remote"
    root.mkdir()
    (root / "holiday-photos.zip").write_bytes(b"mine")
    old = datetime(2020, 1, 1, tzinfo=UTC)
    new = datetime(2026, 12, 1, tzinfo=UTC)
    for moment in (old, new):
        (root / owner_name(moment)).write_bytes(OWNER_BODY)
    target = offsite.LocalDirTarget(str(root))
    assert offsite.prune(
        target,
        settings(
            f"dir:{root}",
            SIDEKICK_OFFSITE_KEEP_DAILY="1",
            SIDEKICK_OFFSITE_KEEP_WEEKLY="0",
            SIDEKICK_OFFSITE_KEEP_MONTHLY="0",
        ),
    )
    assert sorted(path.name for path in root.iterdir()) == ["holiday-photos.zip", owner_name(new)]


# plaintext refusal


def test_plaintext_with_a_backup_name_is_refused_and_nothing_is_sent(tmp_path: Path) -> None:
    moment = datetime(2026, 12, 6, 3, 0, 0, tzinfo=UTC)
    source = make_source(
        tmp_path,
        {
            "sidekick_p1-20261206-110000-abcdef1.dump.enc": b"PGDMP\x00plain dump",
            owner_name(moment): b'{"contacts":[],"format":"sidekick.owner-export"}\n',
            snapshot_name(moment): b"PGDMP\x00plain dump",
            MEDIA_NAME: b"\xff\xd8\xff\xe0 a jpeg",
            "sidekick_p1-20261206-110000-abcdef1.dump": b"PGDMP\x00plain dump",
        },
    )
    remote = tmp_path / "remote"
    code = offsite.run_sync(source, offsite.LocalDirTarget(str(remote)), settings(f"dir:{remote}"))
    assert code == offsite.EXIT_FAILED
    assert not remote.exists() or not any(path.is_file() for path in remote.rglob("*"))


def test_send_checks_the_content_before_the_target_sees_it(tmp_path: Path) -> None:
    class Recording(offsite.Target):
        kind = "recording"
        uploaded: ClassVar[list[str]] = []

        def upload(self, local: Path, name: str) -> None:
            self.uploaded.append(name)

    plain = tmp_path / "x"
    plain.write_bytes(b"PGDMP plain")
    with pytest.raises(offsite.Refused):
        offsite.send(Recording(), plain, snapshot_name(datetime(2026, 1, 1, tzinfo=UTC)))
    assert Recording.uploaded == []


# directory target end to end


def test_directory_target_upload_is_idempotent_verified_and_prunes(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    first = datetime(2026, 12, 4, 3, 0, 0, tzinfo=UTC)
    second = datetime(2026, 12, 5, 3, 0, 0, tzinfo=UTC)
    source = make_source(
        tmp_path,
        {
            owner_name(first): OWNER_BODY,
            snapshot_name(first): SNAPSHOT_BODY,
            MEDIA_NAME: b"gAAAAphoto",
        },
    )
    remote = tmp_path / "nas" / "sidekick"
    conf = settings(
        f"dir:{remote}",
        SIDEKICK_OFFSITE_KEEP_DAILY="1",
        SIDEKICK_OFFSITE_KEEP_WEEKLY="0",
        SIDEKICK_OFFSITE_KEEP_MONTHLY="0",
    )
    target = offsite.make_target(conf)
    assert isinstance(target, offsite.LocalDirTarget)

    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    assert (remote / owner_name(first)).read_bytes() == OWNER_BODY
    assert (remote / MEDIA_NAME).read_bytes() == b"gAAAAphoto"
    out = capsys.readouterr().out
    assert "uploaded target=dir" in out and "verified=checksum" in out
    for secret_like in ("gAAAAB", "token"):
        assert secret_like not in out  # only name, size and outcome are logged

    # A second run sends nothing again.
    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    assert "uploaded" not in capsys.readouterr().out

    # A newer backup arrives: the older owner backup is pruned, the media files stay.
    (source / owner_name(second)).write_bytes(OWNER_BODY + b" ")
    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    assert not (remote / owner_name(first)).exists()
    assert (remote / owner_name(second)).exists()
    assert (remote / MEDIA_NAME).exists()
    assert (remote / snapshot_name(first)).exists()  # the only snapshot is the newest of its kind


def test_fetch_copies_a_backup_and_its_media_back(tmp_path: Path) -> None:
    moment = datetime(2026, 12, 4, 3, 0, 0, tzinfo=UTC)
    source = make_source(tmp_path, {owner_name(moment): OWNER_BODY, MEDIA_NAME: b"gAAAAphoto"})
    remote = tmp_path / "remote"
    conf = settings(f"dir:{remote}")
    target = offsite.make_target(conf)
    assert offsite.run_sync(source, target, conf) == offsite.EXIT_OK
    dest = tmp_path / "fetched"
    assert offsite.fetch_copy(target, owner_name(moment), dest, with_media=True) == offsite.EXIT_OK
    assert (dest / owner_name(moment)).read_bytes() == OWNER_BODY
    assert (dest / MEDIA_NAME).read_bytes() == b"gAAAAphoto"
    with pytest.raises(offsite.OffsiteError):
        offsite.fetch_copy(target, owner_name(moment + timedelta(days=1)), dest, with_media=False)
    with pytest.raises(offsite.Refused):
        offsite.fetch_copy(target, "../../etc/passwd", dest, with_media=False)


def test_damaged_copy_is_detected_and_removed(tmp_path: Path) -> None:
    class Corrupting(offsite.LocalDirTarget):
        def upload(self, local: Path, name: str) -> None:
            super().upload(local, name)
            (self._root / name).write_bytes(b"short")

    moment = datetime(2026, 12, 4, 3, 0, 0, tzinfo=UTC)
    source = make_source(tmp_path, {owner_name(moment): OWNER_BODY})
    remote = tmp_path / "remote"
    code = offsite.run_sync(source, Corrupting(str(remote)), settings(f"dir:{remote}"))
    assert code == offsite.EXIT_FAILED
    assert not (remote / owner_name(moment)).exists()


# staleness


def test_status_is_zero_when_fresh_and_nonzero_when_stale_missing_or_unreachable(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    remote = tmp_path / "remote"
    target = offsite.LocalDirTarget(str(remote))
    now = datetime(2026, 12, 6, 12, 0, 0, tzinfo=UTC)
    assert offsite.check_status(target, 36, now) == offsite.EXIT_FAILED  # nothing yet
    remote.mkdir()
    (remote / owner_name(now - timedelta(hours=10))).write_bytes(OWNER_BODY)
    assert offsite.check_status(target, 36, now) == offsite.EXIT_OK
    assert "fresh" in capsys.readouterr().out.splitlines()[-1]
    assert offsite.check_status(target, 6, now) == offsite.EXIT_FAILED
    assert "stale" in capsys.readouterr().out

    class Unreachable(offsite.Target):
        kind = "unreachable-test"

        def list(self) -> list[Any]:
            raise offsite.TargetError("down")

    assert offsite.check_status(Unreachable(), 36, now) == offsite.EXIT_UNREACHABLE


def test_main_is_off_by_default_and_status_reports_it(
    capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    assert offsite.main(["--env-file", str(tmp_path / "none.env"), "status"], environ={}) == 0
    assert "off" in capsys.readouterr().out
    assert (
        offsite.main(
            ["--env-file", str(tmp_path / "none.env"), "run", "--source", str(tmp_path)], environ={}
        )
        == 0
    )
    assert (
        offsite.main(["--env-file", str(tmp_path / "none.env"), "list"], environ={})
        == offsite.EXIT_USAGE
    )


def test_settings_come_from_the_environment_over_the_file_and_are_validated(tmp_path: Path) -> None:
    env_file = tmp_path / "offsite.env"
    env_file.write_text(
        "SIDEKICK_OFFSITE_TARGET=rclone:gdrive:from-file\nSIDEKICK_OFFSITE_KEEP_DAILY=3\nOTHER=1\nSIDEKICK_DATABASE_URL=secret\n",
        encoding="utf-8",
    )
    loaded = offsite.load_settings({"SIDEKICK_OFFSITE_TARGET": "rclone:gdrive:from-env"}, env_file)
    assert loaded.target == "rclone:gdrive:from-env"
    assert loaded.keep_daily == 3
    assert (loaded.keep_weekly, loaded.keep_monthly) == (4, 6)
    assert offsite.read_env_file(env_file).keys() == {
        "SIDEKICK_OFFSITE_TARGET",
        "SIDEKICK_OFFSITE_KEEP_DAILY",
    }
    with pytest.raises(offsite.OffsiteError):
        offsite.load_settings({"SIDEKICK_OFFSITE_KEEP_DAILY": "0"})
    with pytest.raises(offsite.OffsiteError):
        offsite.load_settings({"SIDEKICK_OFFSITE_KEEP_WEEKLY": "-1"})


@pytest.mark.parametrize(
    "target",
    [
        "gdrive:x",
        "rclone::s3,key=abc:bucket",
        "rclone:gdrive:",
        "rclone:gdrive",
        "rclone:-x:y",
        "dir:relative/path",
    ],
)
def test_bad_targets_are_refused(target: str) -> None:
    with pytest.raises(offsite.OffsiteError):
        offsite.make_target(settings(target))


# rclone commands


class FakeRclone:
    """Records every argument list; answers per subcommand."""

    def __init__(
        self, listing: list[dict[str, Any]] | None = None, codes: dict[str, int] | None = None
    ) -> None:
        self.calls: list[list[str]] = []
        self.listing = listing or []
        self.codes = codes or {}

    def __call__(self, args: list[str]) -> subprocess.CompletedProcess[str]:
        self.calls.append(list(args))
        code = self.codes.get(args[1], 0)
        out = json.dumps(self.listing) if args[1] == "lsjson" and code == 0 else ""
        return subprocess.CompletedProcess(args, code, out, "SECRET-LOOKING stderr")


def listing_of(name: str, data: bytes, *, hashes: dict[str, str] | None = None) -> list[Any]:
    entry: dict[str, Any] = {"Path": name, "Name": name, "Size": len(data), "IsDir": False}
    if hashes is not None:
        entry["Hashes"] = hashes
    return [entry]


def test_rclone_commands_are_argument_lists_with_the_configured_remote(tmp_path: Path) -> None:
    moment = datetime(2026, 12, 6, 3, 0, 0, tzinfo=UTC)
    name = owner_name(moment)
    local = tmp_path / name
    local.write_bytes(OWNER_BODY)
    hashes = {"md5": hashlib.md5(OWNER_BODY, usedforsecurity=False).hexdigest()}
    fake = FakeRclone(listing=listing_of(name, OWNER_BODY, hashes=hashes))
    target = offsite.RcloneTarget(
        "gdrive-crypt:sidekick-backups", binary="/opt/rclone", runner=fake
    )

    size, method = offsite.send(target, local, name)

    assert size == len(OWNER_BODY) and method == "checksum"
    assert fake.calls == [
        ["/opt/rclone", "copyto", str(local.resolve()), f"gdrive-crypt:sidekick-backups/{name}"],
        [
            "/opt/rclone",
            "lsjson",
            "--hash",
            "--files-only",
            "gdrive-crypt:sidekick-backups",
            "--include",
            f"/{name}",
        ],
    ]
    assert all(isinstance(argument, str) for call in fake.calls for argument in call)


def test_rclone_verify_falls_back_to_size_when_the_remote_has_no_hashes(tmp_path: Path) -> None:
    name = snapshot_name(datetime(2026, 12, 6, tzinfo=UTC))
    local = tmp_path / name
    local.write_bytes(SNAPSHOT_BODY)
    fake = FakeRclone(listing=listing_of(name, SNAPSHOT_BODY))  # a crypt remote offers no hash
    assert offsite.RcloneTarget("r:f", runner=fake).verify(local, name) == "size"


def test_rclone_verify_in_the_media_folder_lists_that_subfolder(tmp_path: Path) -> None:
    local = tmp_path / "photo"
    local.write_bytes(b"gAAAAphoto")
    base = MEDIA_NAME.rsplit("/", 1)[1]
    fake = FakeRclone(listing=listing_of(base, b"gAAAAphoto"))
    offsite.RcloneTarget("r:f", runner=fake).verify(local, MEDIA_NAME)
    assert fake.calls[0][4:] == ["r:f/media/ab", "--include", f"/{base}"]


def test_rclone_list_prune_and_fetch(tmp_path: Path) -> None:
    fake = FakeRclone(
        listing=[
            {"Path": "a/b", "Size": 3, "IsDir": True},
            {"Path": MEDIA_NAME, "Size": 5, "IsDir": False},
        ]
    )
    target = offsite.RcloneTarget("s3remote:bucket/sidekick/", runner=fake)
    assert [(item.name, item.size) for item in target.list()] == [(MEDIA_NAME, 5)]
    name = snapshot_name(datetime(2026, 12, 6, tzinfo=UTC))
    target.prune([name])
    target.fetch(name, tmp_path / "out" / name)
    assert fake.calls[1] == ["rclone", "deletefile", f"s3remote:bucket/sidekick/{name}"]
    assert fake.calls[2] == [
        "rclone",
        "copyto",
        f"s3remote:bucket/sidekick/{name}",
        str((tmp_path / "out" / name).resolve()),
    ]
    with pytest.raises(offsite.Refused):
        target.prune(["../elsewhere"])


def test_rclone_missing_folder_is_an_empty_list_and_other_failures_do_not_leak_output() -> None:
    assert offsite.RcloneTarget("r:f", runner=FakeRclone(codes={"lsjson": 3})).list() == []
    target = offsite.RcloneTarget("r:f", runner=FakeRclone(codes={"lsjson": 1}))
    with pytest.raises(offsite.TargetError) as caught:
        target.list()
    assert "SECRET-LOOKING" not in str(caught.value)

    def missing(args: list[str]) -> subprocess.CompletedProcess[str]:
        raise FileNotFoundError

    with pytest.raises(offsite.TargetError, match="not installed"):
        offsite.RcloneTarget("r:f", runner=missing).list()


@pytest.mark.parametrize(
    "remote_size_delta, hashes",
    [(1, None), (0, {"sha256": "0" * 64}), (0, {"md5": "0" * 32})],
)
def test_rclone_verify_failure_removes_the_bad_remote_copy(
    tmp_path: Path, remote_size_delta: int, hashes: dict[str, str] | None
) -> None:
    name = snapshot_name(datetime(2026, 12, 6, tzinfo=UTC))
    local = tmp_path / name
    local.write_bytes(SNAPSHOT_BODY)
    remote_data = SNAPSHOT_BODY + b"x" * remote_size_delta
    fake = FakeRclone(listing=listing_of(name, remote_data, hashes=hashes))
    with pytest.raises(offsite.VerifyFailed):
        offsite.send(offsite.RcloneTarget("r:f", runner=fake), local, name)
    assert fake.calls[-1] == ["rclone", "deletefile", f"r:f/{name}"]
