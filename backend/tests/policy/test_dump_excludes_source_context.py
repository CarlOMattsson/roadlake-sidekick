"""Every database dump leaves out the data of the temporary Communications source context.

The context table is UNLOGGED, which keeps it out of the write-ahead log, but `pg_dump` reads
UNLOGGED tables like any other. ADR-015 says no backup carries the table's rows, so each `pg_dump`
call in the operational scripts must name `--exclude-table-data` for it (no database needed)."""

import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.policy

REPO_ROOT = Path(__file__).resolve().parents[3]
EXCLUSION = "--exclude-table-data=sidekick.communication_source_context"
# Today's pace (ADR-018, section 10): no dump keeps it, since regular dumps would be a history.
PACE_EXCLUSION = "--exclude-table-data=sidekick.day_pace"
# Scripts that may still lack it, by file name; none now.
PACE_PENDING: frozenset[str] = frozenset()
SEARCHED = ("tools", "deploy")
SUFFIXES = {".sh", ".py"}
# A call, not a comment or a name: `pg_dump -U ...` in a shell line, or `"pg_dump",` in a list.
CALL = re.compile(r'pg_dump\s+-U|"pg_dump",')
# Files that mention `pg_dump` without calling it (a fake answering the tool name, a comment).
MENTIONS_ONLY = {"drill_fake_docker.py", "restoreflow.py"}


def _script_files() -> list[Path]:
    return [
        path
        for folder in SEARCHED
        for path in sorted((REPO_ROOT / folder).rglob("*"))
        if path.suffix in SUFFIXES and path.is_file() and "node_modules" not in path.parts
    ]


def _calls() -> list[tuple[Path, int, str]]:
    found: list[tuple[Path, int, str]] = []
    for path in _script_files():
        lines = path.read_text(encoding="utf-8").splitlines()
        for number, line in enumerate(lines, start=1):
            if line.lstrip().startswith("#") or not CALL.search(line):
                continue
            # The call and what follows it: shell continuation lines, or the rest of an argument
            # list (the formatter puts each argument on its own line) up to its closing bracket.
            logical = line
            index = number
            in_list = '"pg_dump",' in line
            while index < len(lines) and (
                logical.rstrip().endswith("\\") or (in_list and not logical.rstrip().endswith("]"))
            ):
                logical += " " + lines[index]
                index += 1
            found.append((path, number, logical))
    return found


def test_the_search_finds_the_known_dump_calls() -> None:
    names = {path.name for path, _, _ in _calls()}

    assert {"update.sh", "backupflow.py", "drillselfhost.py"} <= names


def test_every_file_that_mentions_pg_dump_is_a_checked_call_or_a_known_mention() -> None:
    # Holds in every checkout, also ones with operational scripts the public tree lacks: a script
    # with a dump call the pattern does not recognise would otherwise slip past the check below.
    with_calls = {path for path, _, _ in _calls()}
    unchecked = [
        str(path.relative_to(REPO_ROOT))
        for path in _script_files()
        if "pg_dump" in path.read_text(encoding="utf-8")
        and path not in with_calls
        and path.name not in MENTIONS_ONLY
    ]

    assert unchecked == [], (
        f"pg_dump appears but no call was recognised, extend CALL or MENTIONS_ONLY: {unchecked}"
    )


def test_every_pg_dump_call_leaves_out_the_source_context_data() -> None:
    missing = [
        f"{path.relative_to(REPO_ROOT)}:{number}"
        for path, number, logical in _calls()
        if EXCLUSION not in logical
    ]

    assert missing == [], f"add {EXCLUSION} to the pg_dump call at: {missing}"


def _missing_pace(*, pending: bool) -> list[str]:
    return [
        f"{path.relative_to(REPO_ROOT)}:{number}"
        for path, number, logical in _calls()
        if (path.name in PACE_PENDING) is pending and PACE_EXCLUSION not in logical
    ]


def test_every_pg_dump_call_leaves_out_todays_pace() -> None:
    missing = _missing_pace(pending=False)

    assert missing == [], f"add {PACE_EXCLUSION} to the pg_dump call at: {missing}"


def test_a_pending_script_is_still_without_the_pace_exclusion() -> None:
    # Fails once the script leaves the row out: then take its name out of PACE_PENDING.
    present = [path.name for path, _, _ in _calls() if path.name in PACE_PENDING]

    assert len(_missing_pace(pending=True)) == len(present)
