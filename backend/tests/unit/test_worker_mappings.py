"""Every process entry point configures its ORM mappers in a fresh interpreter.

The Communications models name `external_references` in foreign keys. When that table was mapped
outside the models package, an entry point that did not import it failed its first mapper
configuration with `NoReferencedTableError` and went without the foreign-key flush order
(`models/base.py`): the memory worker's bank check failed on every start, and
`python -m sidekick.license.cli` failed outright. The entry points are found by scanning the source
for `if __name__ == "__main__"`, so a new one is covered without anyone listing it here.
"""

import subprocess
import sys
from pathlib import Path

import pytest

import sidekick

SRC = Path(sidekick.__file__).resolve().parent
MAIN_GUARD = 'if __name__ == "__main__"'


def _entry_points() -> list[str]:
    modules: list[str] = []
    for path in sorted(SRC.rglob("*.py")):
        if MAIN_GUARD not in path.read_text(encoding="utf-8"):
            continue
        parts = ["sidekick", *path.relative_to(SRC).with_suffix("").parts]
        modules.append(".".join(parts))
    return modules


ENTRY_POINTS = _entry_points()

_PROBE = """
import importlib, sys
importlib.import_module(sys.argv[1])
from sqlalchemy.orm import configure_mappers
configure_mappers()
from sidekick.shared.persistence.models import Base
Base.metadata.sorted_tables
"""


def test_the_scan_finds_the_known_entry_points() -> None:
    assert {
        "sidekick.license.cli",
        "sidekick.memory.worker",
        "sidekick.work.worker",
        "sidekick.backup.worker",
    } <= set(ENTRY_POINTS)


@pytest.mark.parametrize("module", ENTRY_POINTS)
def test_a_fresh_process_configures_its_mappers(module: str, tmp_path: Path) -> None:
    result = subprocess.run(  # noqa: S603 - this interpreter, a fixed probe and a module name above
        [sys.executable, "-c", _PROBE, module],
        cwd=tmp_path,
        env={"PATH": "", "PYTHONPATH": str(SRC.parent)},
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    last_line = (result.stderr.strip().splitlines() or [""])[-1]
    assert result.returncode == 0, f"{module}: {last_line}"
