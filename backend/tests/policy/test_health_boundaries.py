"""The health store stays apart (ADR-018, HD-10 and HD-11).

`sidekick.health` and `sidekick.checkins` import no other feature, so nothing in them can change a
task, a reminder, a memory or a notification. Nothing but the listed places imports them, so no
feature can read health data into its own tables, logs or prompts.
"""

import ast
from pathlib import Path

import pytest

pytestmark = pytest.mark.policy

SOURCE_ROOT = Path(__file__).resolve().parents[2] / "src"
PACKAGE = "sidekick"
HEALTH = frozenset({"health", "checkins"})
# Who may import the two contexts, and why. A new entry is a decision to widen who sees health data.
IMPORTERS = frozenset(
    {
        "health",
        "checkins",
        "owner_export",  # the owner's own export and restore
        "backup",  # the sealed record of deletions beside the backups
        "composition",  # wiring
        "composition_health",
        "api",  # the owner's device
        "mcp",  # Claude, behind its own consent
        "companion",  # the device capabilities, by scope name only
        "work.worker",  # the daily retention pass, through the container
    }
)
# The storage modules: rows of health values.
STORAGE_IMPORTERS = frozenset({"health", "checkins", "owner_export", "composition_health"})


def _modules() -> list[tuple[str, frozenset[str]]]:
    found: list[tuple[str, frozenset[str]]] = []
    for path in sorted((SOURCE_ROOT / PACKAGE).rglob("*.py")):
        name = ".".join(path.relative_to(SOURCE_ROOT).with_suffix("").parts)
        imported: set[str] = set()
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                imported |= {alias.name for alias in node.names}
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                imported |= {f"{node.module}.{alias.name}" for alias in node.names}
        found.append((name, frozenset(n for n in imported if n.startswith(f"{PACKAGE}."))))
    return found


def _context(module: str) -> str:
    parts = module.split(".")
    return parts[1] if len(parts) > 1 else ""


def test_the_health_contexts_import_no_other_feature() -> None:
    broken = [
        f"{name} imports {target}"
        for name, targets in _modules()
        if _context(name) in HEALTH
        for target in sorted(targets)
        if _context(target) not in HEALTH | {"shared"}
    ]

    assert broken == []


def test_only_the_listed_places_import_the_health_contexts() -> None:
    broken = [
        f"{name} imports {target}"
        for name, targets in _modules()
        if _context(name) not in IMPORTERS and name.removeprefix(f"{PACKAGE}.") not in IMPORTERS
        for target in sorted(targets)
        if _context(target) in HEALTH
    ]

    assert broken == []


def test_only_storage_users_read_the_health_tables() -> None:
    broken = [
        f"{name} imports {target}"
        for name, targets in _modules()
        if _context(name) not in STORAGE_IMPORTERS
        for target in sorted(targets)
        if _context(target) in HEALTH and target.split(".")[2:3] == ["persistence"]
    ]

    assert broken == []
