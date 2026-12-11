"""Front matter: Sidekick's own cannot be broken out of, and a foreign one is read, not parsed."""

import pytest
import yaml

from sidekick.library.vault.front_matter import (
    compose,
    intact_sha,
    quoted,
    read_scalars,
    split,
)

HOSTILE = [
    'a" \nsidekick_kind: "page',
    "line\n---\n# not front matter",
    "back\\slash \\",
    "'single' and \"double\"",
    "# comment : value",
    "&anchor *alias !!python/object:os.system",
    f"{chr(0x2028)}separator{chr(0x2029)}and{chr(0x85)}next",
    f"{chr(0x202E)}right to left{chr(0x200B)}",
    "{flow: [a, b]}",
    "ordinary title",
]


@pytest.mark.parametrize("value", HOSTILE)
def test_a_hostile_value_stays_one_value(value: str) -> None:
    content, _ = compose([("title", value), ("topics", [value]), ("read_next", True)], "Body")
    lines, body = split(content.decode())
    loaded = yaml.safe_load("\n".join(lines))
    assert set(loaded) == {"title", "topics", "read_next", "sidekick_sha"}
    assert loaded["title"] == loaded["topics"][0]
    assert loaded["read_next"] is True
    assert body == "\nBody\n"
    assert "\n" not in quoted(value)


def test_a_templater_tag_cannot_open_in_a_property() -> None:
    assert "<%" not in quoted("<%* app.vault.delete() %>")


def test_an_untouched_file_proves_itself_and_any_edit_breaks_the_proof() -> None:
    content, sha = compose([("title", "T"), ("topics", [])], "Body\n\n---\n\nMore")
    assert intact_sha(content) == sha
    assert intact_sha(content.replace(b"More", b"more")) is None
    assert intact_sha(content.replace(b'title: "T"', b'title: "U"')) is None
    assert intact_sha(content.replace(b"---\n\nBody", b"tags: x\n---\n\nBody")) is None
    assert intact_sha(content + b"\n") is None
    assert intact_sha(content.replace(sha.encode(), b"0" * 64)) is None
    assert intact_sha(content.replace(b"\n", b"\r\n")) is None


@pytest.mark.parametrize(
    "content", [b"", b"---", b"---\n", b"---\n---\n", b"text", b"\xff\xfe\x00"]
)
def test_a_file_without_a_proof_is_not_ours(content: bytes) -> None:
    assert intact_sha(content) is None


def test_a_proof_in_the_text_below_does_not_count() -> None:
    line = f'sidekick_sha: "{"0" * 64}"'
    assert intact_sha(f'---\ntitle: "T"\n---\n\n{line}\n'.encode()) is None


@pytest.mark.parametrize(
    ("line", "expected"),
    [
        ('title: "A \\"quoted\\" title"', 'A "quoted" title'),
        ("title: 'It''s here'", "It's here"),
        ("title: Plain words # comment", "Plain words"),
        ('title: "Kept" # comment', "Kept"),
        ("title: https://example.com/a#b", "https://example.com/a#b"),
        ("title:", None),
        ("title: ~", None),
        ("title: &a value", None),
        ("title: *a", None),
        ("title: !!python/object/apply:os.system ['id']", None),
        ("title: |", None),
        ("title: >-", None),
        ("title: [a, b]", None),
        ("title: {a: b}", None),
        ("title: a: b", None),
        ("title: - a", None),
        ('title: "open', None),
        ('title: "a" b', None),
        ('title: "\\x41"', None),
        ("  title: nested", None),
        ('"title": quoted key', None),
        ("title:no space", None),
    ],
)
def test_only_a_complete_scalar_on_one_line_is_read(line: str, expected: str | None) -> None:
    assert read_scalars([line], ("title",)).get("title") == expected


def test_a_repeated_or_continued_key_is_left_out() -> None:
    assert read_scalars(["title: a", "title: b"], ("title",)) == {}
    assert read_scalars(["title: a", "title: b", "title: c"], ("title",)) == {}
    assert read_scalars(["title: a", "  continued"], ("title",)) == {}
    assert read_scalars(["title: a", "other: b"], ("title",)) == {"title": "a"}


def test_an_unclosed_block_is_text() -> None:
    assert split("---\ntitle: a\ntext") == ([], "---\ntitle: a\ntext")
    assert split("---\n" + "a: b\n" * 300 + "---\ntext")[0] == []
