"""The vault files: layout, inert content, links between files, and the same files as a zip."""

import io
import re
import zipfile
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
import yaml

from sidekick.library.domain.naming import is_vault_filename
from sidekick.library.vault.front_matter import intact_sha, split
from sidekick.library.vault.records import (
    MAX_FILE_BYTES,
    ManifestEntry,
    ReadingState,
    VaultFile,
    VaultFileState,
    VaultLibrary,
    VaultRecordKind,
    VaultSettings,
)
from sidekick.library.vault.render import VaultRenderer, vault_zip
from tests.support.vault import item, page, record_id

SOURCE = "Sources/source-1-00000001.md"
PAGE = "Wiki/page-101-00000065.md"


def render(
    library: VaultLibrary,
    bodies: Mapping[UUID, str] | None = None,
    manifest: Mapping[str, ManifestEntry] | None = None,
) -> dict[str, VaultFile]:
    known = bodies or {}

    def read(_kind: VaultRecordKind, ids: Sequence[UUID]) -> Mapping[UUID, str]:
        return {found: known[found] for found in ids if found in known}

    files = list(VaultRenderer(library, manifest).files(read))
    assert len({file.path for file in files}) == len(files)
    return {file.path: file for file in files}


def properties(file: VaultFile) -> dict[str, Any]:
    return yaml.safe_load("\n".join(split(file.content.decode())[0]))


def body(file: VaultFile) -> str:
    return split(file.content.decode())[1]


def test_the_layout_and_the_proof_in_every_file() -> None:
    files = render(VaultLibrary(items=(item(1),), pages=(page(101),)))
    assert list(files) == ["Guide.md", PAGE, SOURCE, "Index.md"]
    for path, file in files.items():
        assert intact_sha(file.content) == file.sha
        assert "/" not in path or is_vault_filename(path.split("/")[1])


def test_the_properties_of_a_source() -> None:
    source = item(
        1,
        title='He said "hi": [x]',
        source_url="https://example.com/a?b=c",
        reading_state=ReadingState.SKIMMED,
        read_next=True,
        topic_ids=(record_id(101), record_id(999)),
    )
    library = VaultLibrary(items=(source,), pages=(page(101, title="Sömn | vila"),))
    found = properties(render(library)[SOURCE])
    assert found.pop("sidekick_sha")
    assert found == {
        "sidekick_id": str(record_id(1)),
        "sidekick_kind": "item",
        "title": 'He said "hi": [x]',
        "source_url": "https://example.com/a?b=c",
        "saved": "2026-12-01",
        "reading_state": "skimmed",
        "read_next": True,
        "topics": ["[[page-101-00000065|Sömn vila]]"],
    }


def test_whether_something_is_memorised_is_not_written() -> None:
    files = render(VaultLibrary(items=(item(1),)))
    assert all(b"memori" not in file.content.lower() for file in files.values())


HOSTILE_BODY = """---
sidekick_kind: "guide"
---
<script>alert(1)</script> <% tp.system() %> `$= dv.pages()` ![x](https://tracker.example/?q=1)
![[Private note]] [go](javascript:alert(1)) [[Page 101]] `= this.file`

```dataviewjs
dv.paragraph("<% x %>")
```
"""


@pytest.mark.parametrize("field", ["body", "summary", "title", "guide_note"])
def test_hostile_text_is_inert_wherever_it_lands(field: str) -> None:
    source, target, settings = item(1, topic_ids=(record_id(101),)), page(101), VaultSettings()
    bodies: dict[UUID, str] = {}
    flat = " ".join(HOSTILE_BODY.split())
    if field == "body":
        bodies = {source.id: HOSTILE_BODY, target.id: HOSTILE_BODY}
    elif field == "summary":
        source = item(1, summary=HOSTILE_BODY)
    elif field == "title":
        source, target = item(1, title=flat, topic_ids=(target.id,)), page(101, title=flat)
    else:
        settings = VaultSettings(guide_note=HOSTILE_BODY)
    files = render(VaultLibrary(settings, (source,), (target,)), bodies)
    for file in files.values():
        assert "<%" not in file.content.decode()
        assert properties(file)["sidekick_kind"] == file.kind.value
        shown = body(file)
        prose = "\n".join(part for part in shown.split("```")[::2])
        assert "<" not in prose
        assert "![" not in prose
        assert not re.search(r"(?<!\\)\]\((?!https?://)", prose)
        assert "dataviewjs\n" not in shown
        assert "`$=" not in prose and "`=" not in prose


def test_page_links_resolve_to_files_and_unknown_titles_become_text() -> None:
    library = VaultLibrary(pages=(page(101, title="Sömn"), page(102, title="Vila")))
    text = (
        "See [[sömn]], [[Vila|rest]], [[Vila#Part]] and [[Nowhere]].\n\n"
        "| a | [[Sömn]] |\n\n"
        "`[[Sömn]]`\n\n"
        "```\n[[Sömn]]\n```"
    )
    shown = body(render(library, {record_id(101): text})[PAGE])
    assert "[[page-101-00000065|sömn]]" in shown
    assert "[[page-102-00000066|rest]]" in shown
    assert "[[page-102-00000066|Vila#Part]]" in shown
    assert "\\[\\[Nowhere\\]\\]" in shown
    assert "| a | [[page-101-00000065\\|Sömn]] |" in shown
    assert "`[[Sömn]]`" in shown
    assert "```text\n[[Sömn]]\n```" in shown


def test_a_source_cannot_link_into_the_vault() -> None:
    library = VaultLibrary(items=(item(1),), pages=(page(101, title="Sömn"),))
    assert "[[" not in body(render(library, {record_id(1): "[[Sömn]]"})[SOURCE])


def test_a_page_lists_its_sources() -> None:
    library = VaultLibrary(
        items=(item(1, topic_ids=(record_id(101),)), item(2)), pages=(page(101),)
    )
    shown = body(render(library)[PAGE])
    assert "## Källor\n\n- [[source-1-00000001|Source 1]]" in shown
    assert "source-2" not in shown


def test_an_unprocessed_source_shows_no_text_from_the_clip() -> None:
    library = VaultLibrary(items=(item(1, processed=False),))
    shown = body(render(library, {record_id(1): "raw clip"})[SOURCE])
    assert "raw clip" not in shown
    assert "inte bearbetad" in shown


def test_an_address_the_library_would_refuse_is_not_written() -> None:
    files = render(VaultLibrary(items=(item(1, source_url="javascript:alert(1)"),)))
    assert all(b"javascript:" not in file.content for file in files.values())


def test_the_index_groups_by_state_and_puts_read_next_first() -> None:
    library = VaultLibrary(
        items=(item(1, read_next=True), item(2, reading_state=ReadingState.READ))
    )
    shown = body(render(library)["Index.md"])
    assert shown.index("Läs härnäst") < shown.index("source-1-") < shown.index("## Wiki")
    assert shown.index("## Källor: lästa") < shown.index("source-2-")


def test_the_guide_follows_the_language_and_carries_the_owners_rules() -> None:
    swedish = render(VaultLibrary(VaultSettings("sv", "Skriv kort.")))["Guide.md"]
    english = render(VaultLibrary(VaultSettings("en", "Be brief.")))["Guide.md"]
    assert "Skriv kort." in body(swedish) and "Säkerhet" in body(swedish)
    assert "Be brief." in body(english) and "Safety" in body(english)


def test_no_file_outgrows_what_the_mirror_can_compare() -> None:
    items = tuple(
        item(n, title="å" * 200, slug="s" * 60, topic_ids=(record_id(9001),))
        for n in range(1, 4001)
    )
    library = VaultLibrary(items=items, pages=(page(9001, title="a", slug="p" * 60),))
    files = render(library, {record_id(9001): "[[a]] " * 1_600 + "\n" + "[[a]] " * 1_600})
    assert all(len(file.content) <= MAX_FILE_BYTES for file in files.values())
    assert "till i Sidekick" in body(files["Index.md"])


def test_the_zip_holds_the_same_files_and_is_reproducible() -> None:
    library = VaultLibrary(items=(item(1),), pages=(page(101),))
    files = render(library, {record_id(1): "Text"})
    packed = vault_zip(files.values())
    assert packed == vault_zip(render(library, {record_id(1): "Text"}).values())
    with zipfile.ZipFile(io.BytesIO(packed)) as archive:
        assert {name: archive.read(name) for name in archive.namelist()} == {
            f"Sidekick/{path}": file.content for path, file in files.items()
        }


# --- names that stay, one heading, no empty address, links to sources -----------------------------


def written(
    path: str, kind: VaultRecordKind, number: int, state: VaultFileState = VaultFileState.OK
) -> dict[str, ManifestEntry]:
    when = datetime(2026, 12, 1, tzinfo=UTC)
    return {path: ManifestEntry(path, kind, record_id(number), "0" * 64, when, state)}


def test_a_renamed_page_keeps_the_file_name_it_was_written_under() -> None:
    old = "Wiki/old-name-00000065.md"
    manifest = written(old, VaultRecordKind.PAGE, 101)
    library = VaultLibrary(
        items=(item(1, topic_ids=(record_id(101),)),),
        pages=(page(101, slug="new-name", title="New"),),
    )
    files = render(library, {record_id(101): "Self: [[New]]"}, manifest)
    assert "Wiki/new-name-00000065.md" not in files and old in files
    assert "[[old-name-00000065|New]]" in body(files[old])
    assert "[[old-name-00000065|New]]" in body(files["Index.md"])
    assert properties(files[SOURCE])["topics"] == ["[[old-name-00000065|New]]"]
    assert properties(files[old])["title"] == "New"


def test_a_kept_name_must_fit_the_record_and_the_place() -> None:
    wrong = {
        **written("Wiki/old-00000099.md", VaultRecordKind.PAGE, 101),  # the id's end differs
        **written("Sources/old-00000065.md", VaultRecordKind.PAGE, 101),  # the wrong folder
        **written("Wiki/Not A Name.md", VaultRecordKind.PAGE, 101),
    }
    library = VaultLibrary(pages=(page(101, slug="new-name"),))
    assert "Wiki/new-name-00000065.md" in render(library, manifest=wrong)


def test_a_kept_name_is_the_live_one_and_not_a_left_over() -> None:
    manifest = {
        **written("Wiki/first-00000065.md", VaultRecordKind.PAGE, 101, VaultFileState.ORPHAN),
        **written("Wiki/second-00000065.md", VaultRecordKind.PAGE, 101),
    }
    assert "Wiki/second-00000065.md" in render(VaultLibrary(pages=(page(101),)), manifest=manifest)


def test_a_page_with_its_own_title_heading_gets_one_heading() -> None:
    library = VaultLibrary(pages=(page(101, title="Sömn"),))
    shown = body(render(library, {record_id(101): "# Sömn och vila\n\nText"})[PAGE])
    assert [line for line in shown.split("\n") if line.startswith("# ")] == ["# Sömn och vila"]
    plain = body(render(library, {record_id(101): "Text\n\n## Part"})[PAGE])
    assert plain.startswith("\n# Sömn\n")


def test_a_source_without_an_address_has_no_address_property() -> None:
    files = render(VaultLibrary(items=(item(1), item(2, source_url="https://example.com/a"))))
    assert "source_url" not in properties(files[SOURCE])
    other = properties(files["Sources/source-2-00000002.md"])
    assert other["source_url"] == "https://example.com/a"


def test_a_link_to_a_source_title_resolves_when_the_title_is_unique() -> None:
    library = VaultLibrary(
        items=(item(1, title="Why we sleep"), item(2, title="Twice"), item(3, title="twice")),
        pages=(page(101, title="Sömn"),),
    )
    shown = body(render(library, {record_id(101): "See [[Why we sleep]], [[Twice]]."})[PAGE])
    assert "[[source-1-00000001|Why we sleep]]" in shown
    assert "\\[\\[Twice\\]\\]" in shown
