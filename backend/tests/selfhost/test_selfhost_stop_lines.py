"""The commands of the operating guides that stop every writer name what `update.sh` stops.

A writer left running keeps writing during a migration or a restore. A new worker must therefore
be added to each of these lines, or the guides stop too little."""

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
GUIDES = (
    "docs/operate/update.md",
    "docs/operate/update.sv.md",
    "docs/operate/backup-and-restore.md",
    "docs/operate/backup-and-restore.sv.md",
)


def _workers() -> list[tuple[str, str]]:
    """The `profile:service` entries of `WORKERS` in `update.sh`."""

    script = (REPO / "deploy" / "selfhost" / "update.sh").read_text(encoding="utf-8")
    declared = re.search(r"^WORKERS=\(([^)]*)\)", script, re.MULTILINE)
    assert declared is not None
    return [
        (entry.split(":")[0], entry.split(":")[1])
        for entry in re.findall(r'"([^"]+)"', declared[1])
    ]


@pytest.mark.parametrize("guide", GUIDES)
def test_the_stop_line_names_every_writer_and_its_profile(guide: str) -> None:
    text = (REPO / guide).read_text(encoding="utf-8")
    # The line that stops every writer, not the narrower one for the memory volume alone.
    lines = [line for line in text.splitlines() if " stop api automation-worker " in line]
    assert len(lines) == 1, guide
    options, services = lines[0].split(" stop ")
    assert set(services.split()) == {"api", *(service for _, service in _workers())}
    assert set(re.findall(r"--profile (\S+)", options)) == {p for p, _ in _workers() if p}
