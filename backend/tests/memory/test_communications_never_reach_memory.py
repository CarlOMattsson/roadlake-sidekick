"""Communications matters and their drafts are never read into memory.

The set of record kinds memory can hold is closed, and no memory code names the Communications
tables or rows, so a matter or a reply draft cannot become a memory source, a candidate or a
document. This is the owner's decision for phase 1 (2026-12-01) and holds until they change it.
"""

from pathlib import Path

import sidekick.memory
from sidekick.memory.domain import MemoryKind

MEMORY_PACKAGE = Path(sidekick.memory.__file__).parent


def test_memory_holds_only_the_closed_set_of_record_kinds() -> None:
    assert {kind.value for kind in MemoryKind} == {"journal_entry", "contact", "project", "task"}


def test_no_memory_module_names_the_communications_tables_or_rows() -> None:
    sources = sorted(MEMORY_PACKAGE.rglob("*.py"))
    assert sources
    for path in sources:
        text = path.read_text(encoding="utf-8").lower()
        assert "communication" not in text, path
