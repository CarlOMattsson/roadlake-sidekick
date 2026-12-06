"""`restore.sh --from-offsite NAME` fetches the encrypted backup and its photos from the target.

The target is a plain directory (`dir:`) and a stub `docker` records what the import was given, so
no container, rclone or network is involved.
"""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SELFHOST = REPO_ROOT / "deploy" / "selfhost"
OWNER = "00000000-0000-7000-8000-0000000000aa"
NAME = "sidekick-backup-20261206T030000Z-0123456789ab.skbackup"
BODY = (
    b'{"ciphertext":"gAAAAB-token","created_at":"x",'
    b'"format":"sidekick.encrypted-owner-backup","sha256":"y"}\n'
)
MEDIA = "media/ab/" + "ab" + "0" * 62

# Records the arguments and the bytes the import reads on stdin, then prints a plan with a checksum.
STUB = """#!/bin/bash
printf '%s\\n' "$*" >> "$STUB_LOG"
cat > "$STUB_STDIN"
echo '{"plan_checksum": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}'
"""


@pytest.fixture(name="install")
def _install(tmp_path: Path) -> Path:
    folder = tmp_path / "selfhost"
    folder.mkdir()
    for name in ("restore.sh", "offsite.py"):
        shutil.copy(SELFHOST / name, folder / name)
    (folder / "compose.yaml").write_text("name: sidekick\n", encoding="utf-8")
    (folder / "selfhost.env").write_text("OTHER=1\n", encoding="utf-8")
    bin_folder = tmp_path / "bin"
    bin_folder.mkdir()
    docker = bin_folder / "docker"
    docker.write_text(STUB, encoding="utf-8")
    docker.chmod(docker.stat().st_mode | stat.S_IXUSR)
    remote = tmp_path / "remote"
    (remote / "media" / "ab").mkdir(parents=True)
    (remote / NAME).write_bytes(BODY)
    (remote / MEDIA).write_bytes(b"gAAAAphoto")
    (folder / "offsite.env").write_text(f"SIDEKICK_OFFSITE_TARGET=dir:{remote}\n", encoding="utf-8")
    (tmp_path / "tmp").mkdir()
    return folder


def run(install: Path, tmp_path: Path, *arguments: str) -> subprocess.CompletedProcess[str]:
    env = {
        "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}",
        "STUB_LOG": str(tmp_path / "docker.log"),
        "STUB_STDIN": str(tmp_path / "stdin.bin"),
        "HOME": str(tmp_path),
        "TMPDIR": str(tmp_path / "tmp"),
    }
    return subprocess.run(  # noqa: S603 - the script under test, with a stub docker
        ["/bin/bash", str(install / "restore.sh"), "--target-owner", OWNER, *arguments],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def test_from_offsite_restores_the_fetched_backup_with_its_photo_files(
    install: Path, tmp_path: Path
) -> None:
    result = run(install, tmp_path, "--from-offsite", NAME)

    assert result.returncode == 0, result.stderr
    assert (tmp_path / "stdin.bin").read_bytes() == BODY  # the import read the fetched file
    log = (tmp_path / "docker.log").read_text(encoding="utf-8")
    assert ":/restore-media:ro" in log and "--media-directory /restore-media" in log
    assert list((tmp_path / "tmp").iterdir()) == []  # the fetched copy is gone again


def test_from_offsite_refuses_a_name_that_is_not_a_backup_and_runs_nothing(
    install: Path, tmp_path: Path
) -> None:
    for name in ("../../etc/passwd", "notes.txt"):
        result = run(install, tmp_path, "--from-offsite", name)
        assert result.returncode != 0
    assert not (tmp_path / "docker.log").exists()
    assert list((tmp_path / "tmp").iterdir()) == []


def test_from_offsite_and_backup_together_are_refused(install: Path, tmp_path: Path) -> None:
    result = run(install, tmp_path, "--from-offsite", NAME, "--backup", str(tmp_path / "x.json"))

    assert result.returncode != 0
    assert "not both" in result.stderr
    assert not (tmp_path / "docker.log").exists()
