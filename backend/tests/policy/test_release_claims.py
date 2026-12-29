"""Documentation does not repeat what goes stale: release status and the list of rooms.

The release status and the version stand in the README and the changelog. Elsewhere a sentence such
as "from the first release on" or "comes with the next release" stops being true at the next
release and nothing else notices. A feature that is on `main` only is marked "not yet released".
"""

import re
from pathlib import Path

import pytest

from sidekick.shared.rooms import ROOMS

pytestmark = pytest.mark.policy

ROOT = Path(__file__).resolve().parents[3]
# The published documents and website pages. Records of a point in time (decisions, planning) and
# the README and CHANGELOG, which own the release status, are left out.
PUBLISHED = (
    "docs/*.md",
    "docs/{explanation,guide,maintainers,operate,reference,start}/**/*.md",
    "tools/export/overlay/docs/explanation/*.md",
    "website/src/content/docs/??/*.mdx",
)
CLAIMS = re.compile(
    r"from (the )?first release|first release on\b|\d\.\d is the first version"
    r"|:::note\[(First release|Första versionen)\]|comes? (with|in) the next release"
    r"|no published image|no image is published|(från och med|från) första releasen"
    r"|\d\.\d är den första versionen|kommer (med|i) nästa release|ingen publicerad (avbild|image)",
    re.IGNORECASE,
)


def _published() -> list[Path]:
    patterns: list[str] = []
    for pattern in PUBLISHED:
        head, brace, rest = pattern.partition("{")
        if brace:
            names, _, tail = rest.partition("}")
            patterns += [head + name + tail for name in names.split(",")]
        else:
            patterns.append(pattern)
    return sorted(path for pattern in patterns for path in ROOT.glob(pattern))


def test_no_document_states_the_release_status() -> None:
    documents = _published()
    assert documents
    found = [
        f"{path.relative_to(ROOT)}:{number}: {line.strip()[:100]}"
        for path in documents
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1)
        if CLAIMS.search(line)
    ]
    assert not found, "release status belongs in README and CHANGELOG:\n" + "\n".join(found)


def test_the_design_system_names_every_room() -> None:
    text = (ROOT / "docs" / "reference" / "design-system.md").read_text(encoding="utf-8")
    opening = text.split("\n\n")[1].casefold()
    assert [room for room in ROOMS if room not in opening] == []
