"""`restore.sh --neutral` marks the restored instance as a neutral copy, and the stack passes it on.

A stub `docker` records its arguments and what `selfhost.env` held when the restore was applied,
so nothing here starts a container.
"""

import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
SELFHOST = REPO_ROOT / "deploy" / "selfhost"
OWNER = "00000000-0000-7000-8000-0000000000aa"
CHECKSUM = "b" * 64
LINE = "SIDEKICK_NEUTRAL_COPY=true"
EVERY_PROCESS = (
    "automation-worker",
    "backup",
    "push",
    "memory-worker",
    "ai-worker",
    "web",
)

# Prints the plan the script reads its checksum from; on the `--apply` call it also records
# whether selfhost.env already held the marker.
STUB = f"""#!/bin/bash
printf '%s\\n' "$*" >> "$STUB_LOG"
env_file=""
previous=""
for argument in "$@"; do
  [ "$previous" = "--env-file" ] && [ -z "$env_file" ] && env_file="$argument"
  previous="$argument"
done
case " $* " in
  *" --apply "*)
    printf 'marked_at_apply=%s\\n' "$(grep -c '^{LINE}$' "$env_file")" >> "$STUB_LOG" ;;
esac
cat > /dev/null
echo '{{"plan_checksum": "{CHECKSUM}"}}'
"""


@pytest.fixture(name="install")
def _install(tmp_path: Path) -> Path:
    folder = tmp_path / "selfhost"
    folder.mkdir()
    shutil.copy(SELFHOST / "restore.sh", folder / "restore.sh")
    (folder / "compose.yaml").write_text("name: sidekick\n", encoding="utf-8")
    env = folder / "selfhost.env"
    env.write_text(
        "SIDEKICK_PUSH_ENABLED=true\nSIDEKICK_NEUTRAL_COPY=false\nOTHER=1", encoding="utf-8"
    )
    env.chmod(0o600)
    bin_folder = tmp_path / "bin"
    bin_folder.mkdir()
    docker = bin_folder / "docker"
    docker.write_text(STUB, encoding="utf-8")
    docker.chmod(docker.stat().st_mode | stat.S_IXUSR)
    (tmp_path / "backup.json").write_text("{}", encoding="utf-8")
    return folder


def run(
    install: Path, tmp_path: Path, *arguments: str
) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    log = tmp_path / "docker.log"
    env = {
        "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}",
        "STUB_LOG": str(log),
        "HOME": str(tmp_path),
    }
    result = subprocess.run(  # noqa: S603 - the script under test, with a stub docker
        [
            "/bin/bash",
            str(install / "restore.sh"),
            "--backup",
            str(tmp_path / "backup.json"),
            "--target-owner",
            OWNER,
            *arguments,
        ],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )
    return result, log.read_text(encoding="utf-8").splitlines() if log.exists() else []


def env_lines(install: Path) -> list[str]:
    return (install / "selfhost.env").read_text(encoding="utf-8").splitlines()


def test_neutral_with_apply_marks_the_instance_before_anything_is_written(
    install: Path, tmp_path: Path
) -> None:
    result, log = run(install, tmp_path, "--apply", "--neutral")

    assert result.returncode == 0, result.stderr
    assert "marked_at_apply=1" in log
    lines = env_lines(install)
    assert lines.count(LINE) == 1
    assert "SIDEKICK_NEUTRAL_COPY=false" not in lines  # the earlier line is replaced, not doubled
    assert "SIDEKICK_PUSH_ENABLED=true" in lines and "OTHER=1" in lines
    assert stat.S_IMODE((install / "selfhost.env").stat().st_mode) == 0o600
    assert "neutral copy" in result.stderr
    assert "PUSH_ENABLED" not in result.stdout + result.stderr  # the file is never echoed


def test_neutral_without_apply_writes_nothing(install: Path, tmp_path: Path) -> None:
    before = (install / "selfhost.env").read_text(encoding="utf-8")

    result, _log = run(install, tmp_path, "--neutral")

    assert result.returncode == 0, result.stderr
    assert (install / "selfhost.env").read_text(encoding="utf-8") == before
    assert "--neutral takes effect together with --apply" in result.stderr


def test_a_restore_without_neutral_leaves_the_file_alone(install: Path, tmp_path: Path) -> None:
    before = (install / "selfhost.env").read_text(encoding="utf-8")

    result, log = run(install, tmp_path, "--apply")

    assert result.returncode == 0, result.stderr
    assert "marked_at_apply=0" in log
    assert (install / "selfhost.env").read_text(encoding="utf-8") == before


def test_the_temporary_copy_sits_next_to_the_env_file_and_is_removed(
    install: Path, tmp_path: Path
) -> None:
    """The copy holds the env file's secrets: owner-only, beside the file, never in /tmp."""

    stray = tmp_path / "tmp"
    stray.mkdir()
    result = subprocess.run(  # noqa: S603 - the script under test, with a stub docker
        [
            "/bin/bash",
            str(install / "restore.sh"),
            "--backup",
            str(tmp_path / "backup.json"),
            "--target-owner",
            OWNER,
            "--apply",
            "--neutral",
        ],
        env={
            "PATH": f"{tmp_path / 'bin'}:{os.environ['PATH']}",
            "STUB_LOG": str(tmp_path / "docker.log"),
            "HOME": str(tmp_path),
            "TMPDIR": str(stray),
        },
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert list(stray.iterdir()) == []  # nothing was put in the temporary folder
    names = sorted(path.name for path in install.iterdir() if path.name.startswith("selfhost.env"))
    assert names == ["selfhost.env"]


def test_the_temporary_copy_is_removed_when_the_script_stops_halfway(
    install: Path, tmp_path: Path
) -> None:
    """A write that fails after the copy was made still leaves no copy behind."""

    env = install / "selfhost.env"
    env.chmod(
        0o400
    )  # the rewrite of selfhost.env itself fails; the copy beside it was already made
    try:
        if os.access(env, os.W_OK):
            pytest.skip("the file stays writable (running as root)")

        result, _log = run(install, tmp_path, "--apply", "--neutral")

        assert result.returncode != 0
        assert "could not write selfhost.env" in result.stderr
        assert [p.name for p in install.iterdir() if p.name.startswith("selfhost.env.")] == []
    finally:
        env.chmod(0o600)


def test_every_sidekick_process_of_the_stack_receives_the_flag() -> None:
    services = yaml.safe_load((SELFHOST / "compose.yaml").read_text(encoding="utf-8"))["services"]

    for name in EVERY_PROCESS:
        assert "SIDEKICK_NEUTRAL_COPY" in services[name]["environment"], name
    # The api reads the whole of selfhost.env, so it gets the line without being told.
    assert services["api"]["env_file"] == [{"path": "./selfhost.env", "required": False}]
