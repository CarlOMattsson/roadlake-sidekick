"""The inbox: what is taken, what is refused and left, and that a clip is saved once."""

import os
import time
from pathlib import Path

import pytest

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.vault.folder import VaultFolder
from sidekick.library.vault.inbox import (
    MAX_CLIP_BYTES,
    MAX_FILES_PER_PASS,
    InboxImporter,
    InboxResult,
    parse_clip,
)
from sidekick.library.vault.records import CaptureOutcome, InboxClip, InboxRefusal
from tests.support.vault import OWNER, FakeVaultStore

CLIP = """---
title: "Why we sleep: a \\"review\\""
source: "https://example.com/sleep?utm_source=x"
author:
  - "[[Somebody]]"
published: 2026-12-01
description: "About sleep"
tags:
  - "clippings"
---
First paragraph.

Second paragraph.
"""


class Inbox:
    def __init__(self, vault: Path) -> None:
        self.vault = vault
        self.path = vault / "Sidekick" / "Inbox"
        self.imported = self.path / "Imported"
        self.store = FakeVaultStore()
        self.importer = InboxImporter()
        with VaultFolder.open(vault):
            pass

    def put(self, name: str, content: str | bytes = CLIP) -> Path:
        path = self.path / name
        path.write_bytes(content.encode() if isinstance(content, str) else content)
        return path

    def capture(self, clip: InboxClip) -> CaptureOutcome:
        return self.store.capture(OWNER, clip, "correlation")

    def run(self, later: float = 120, *, settled: bool = True) -> InboxResult:
        """One pass. By default the files were seen at a pass just before: they have settled."""

        with VaultFolder.open(self.vault) as folder:
            if settled:
                self.importer.run(folder.inbox, folder.imported, self.capture, time.time())
            return self.importer.run(
                folder.inbox, folder.imported, self.capture, time.time() + later
            )

    def archived(self) -> list[str]:
        return sorted(path.name for path in self.imported.iterdir())


@pytest.fixture(name="inbox")
def _inbox(tmp_path: Path) -> Inbox:
    vault = tmp_path / "vault"
    vault.mkdir(mode=0o700)
    return Inbox(vault)


def clip_of(content: str | bytes, stem: str = "file name") -> InboxClip:
    clip = parse_clip(content.encode() if isinstance(content, str) else content, stem)
    assert isinstance(clip, InboxClip)
    return clip


# --- reading a clip ------------------------------------------------------------------------------


def test_title_address_and_text_are_taken_and_nothing_else() -> None:
    clip = clip_of(CLIP)
    assert clip.title == 'Why we sleep: a "review"'
    assert clip.url == "https://example.com/sleep?utm_source=x"
    assert clip.text == "First paragraph.\n\nSecond paragraph."


def test_the_url_property_stands_in_for_source() -> None:
    assert clip_of("---\nurl: https://example.com/a\n---\nx").url == "https://example.com/a"
    both = "---\nsource: javascript:alert(1)\nurl: https://example.com/a\n---\nx"
    assert clip_of(both).url == "https://example.com/a"


def test_the_file_name_or_the_domain_stands_in_for_a_title() -> None:
    assert clip_of("text", "My  clip").title == "My clip"
    assert clip_of("---\nsource: https://example.com/a\n---\n", "\udcff").title == "example.com"
    assert clip_of("text", "").title == "untitled"
    assert len(clip_of(f"---\ntitle: {'a' * 900}\n---\nx").title) == 200


@pytest.mark.parametrize(
    "line",
    [
        "title: !!python/object/apply:os.system ['id']",
        "title: &a [*a, *a]",
        "title: |\n  block",
        'title: "a\ntitle: b"',
    ],
)
def test_front_matter_is_never_evaluated(line: str) -> None:
    clip = clip_of(f"---\n{line}\nsource: https://example.com/a\n---\ntext")
    assert clip.title == "file name"
    assert clip.url == "https://example.com/a"


def test_an_unclosed_block_is_kept_as_text_and_none_of_it_is_read() -> None:
    content = "---\ntitle: Real\nsource: https://example.com/a\n\nBody text"
    clip = clip_of(content)
    assert (clip.title, clip.url) == ("file name", None)
    assert clip.text == content


def test_a_line_of_prose_before_the_closing_line_means_the_block_was_never_closed() -> None:
    content = "---\ntitle: Real\n\nSome prose here.\n---\nmore text"
    clip = clip_of(content)
    assert clip.title == "file name"
    assert clip.text == content


def test_invisible_characters_are_removed_and_line_breaks_unified() -> None:
    text = f"one{chr(0x200B)}{chr(0x202E)}\r\ntwo\rthree\x00"
    assert clip_of(text.encode()).text == "one\ntwo\nthree"
    assert clip_of(b"\xef\xbb\xbf---\ntitle: T\n---\nx").title == "T"


@pytest.mark.parametrize(
    ("content", "refusal"),
    [
        (b"\xff\xfe broken", InboxRefusal.NOT_UTF8),
        (b"---\ntitle: T\n---\n \n", InboxRefusal.EMPTY),
        (b"", InboxRefusal.EMPTY),
        (b"a" * 200_001, InboxRefusal.TEXT_TOO_LONG),
    ],
)
def test_a_clip_that_cannot_be_saved_says_why(content: bytes, refusal: InboxRefusal) -> None:
    assert parse_clip(content, "x") is refusal


# --- taking files out of the inbox ---------------------------------------------------------------


def test_a_clip_is_saved_and_moved_never_deleted(inbox: Inbox) -> None:
    path = inbox.put("Why we sleep.md")
    result = inbox.run()
    assert (result.created, result.already_saved, sum(result.refused.values())) == (1, 0, 0)
    assert not path.exists()
    [name] = inbox.archived()
    assert name.startswith("why-we-sleep-") and name.endswith(".md")
    assert (inbox.imported / name).read_text() == CLIP


def test_the_same_clip_twice_gives_one_post(inbox: Inbox) -> None:
    for name in ("a.md", "a.md", "b.md"):
        inbox.put(name)
        inbox.run()
    assert len(inbox.store.clips) == 1
    assert len(inbox.archived()) == 3


def test_a_crash_before_the_move_does_not_save_twice(
    inbox: Inbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = inbox.put("a.md")

    def lost_disk(*_args: object, **_options: object) -> None:
        raise OSError("gone")

    with monkeypatch.context() as patch:
        patch.setattr(os, "rename", lost_disk)
        with pytest.raises(OSError, match="gone"):
            inbox.run()
    assert path.exists()
    assert inbox.run().already_saved == 1
    assert len(inbox.store.clips) == 1 and not path.exists()


def test_a_file_that_is_still_being_written_waits(inbox: Inbox) -> None:
    path = inbox.put("a.md")
    os.utime(path, (1, 1))  # an old modification time proves nothing
    assert inbox.run(later=30).waiting == 1
    assert path.exists() and not inbox.store.clips
    assert inbox.run().created == 1


def test_a_file_is_taken_only_when_it_is_the_same_at_two_passes(inbox: Inbox) -> None:
    path = inbox.put("a.md", "first part")
    assert inbox.run(settled=False).waiting == 1  # seen once
    path.write_text("first part and the rest")  # it grew between the passes
    assert inbox.run(settled=False).waiting == 1 and not inbox.store.clips
    assert inbox.run(settled=False).created == 1
    assert [clip.text for clip in inbox.store.clips.values()] == ["first part and the rest"]


def test_links_pipes_and_hard_links_are_refused_without_being_read(
    inbox: Inbox, tmp_path: Path
) -> None:
    secret = tmp_path / "secret.md"
    secret.write_text("secret")
    (inbox.path / "link.md").symlink_to(secret)
    (inbox.path / "dangling.md").symlink_to(tmp_path / "nothing")
    os.mkfifo(inbox.path / "pipe.md")
    os.link(secret, inbox.path / "hard.md")
    result = inbox.run()
    assert result.refused == {InboxRefusal.NOT_REGULAR: 3, InboxRefusal.HARD_LINK: 1}
    assert not inbox.store.clips and not inbox.archived()
    assert len([path for path in inbox.path.iterdir() if path.name != "Imported"]) == 4


def test_a_large_or_broken_file_is_refused_and_stays(inbox: Inbox) -> None:
    inbox.put("large.md", b"a" * (MAX_CLIP_BYTES + 1))
    inbox.put("broken.md", b"\xc3\x28")
    inbox.put("empty.md", b"")
    inbox.put("good.md")
    for created in (1, 0):
        result = inbox.run()
        assert result.created == created
        assert result.refused == {
            InboxRefusal.TOO_LARGE: 1,
            InboxRefusal.NOT_UTF8: 1,
            InboxRefusal.EMPTY: 1,
        }
    assert (inbox.path / "broken.md").read_bytes() == b"\xc3\x28"


def test_a_refused_file_is_judged_again_when_it_changes(inbox: Inbox) -> None:
    inbox.put("a.md", b"\xff")
    assert inbox.run().refused
    inbox.put("a.md")
    assert inbox.run().created == 1


def test_refused_files_do_not_use_up_the_limit_of_a_pass(inbox: Inbox) -> None:
    for number in range(MAX_FILES_PER_PASS):
        inbox.put(f"broken-{number}.md", b"\xff")
    inbox.put("good.md")
    assert inbox.run().waiting == 1
    assert inbox.run().created == 1


def test_a_pass_takes_at_most_fifty(inbox: Inbox) -> None:
    for number in range(MAX_FILES_PER_PASS + 3):
        inbox.put(f"{number}.md", f"text {number}")
    first = inbox.run()
    assert (first.created, first.waiting) == (MAX_FILES_PER_PASS, 3)
    assert inbox.run().created == 3


def test_only_markdown_files_directly_in_the_inbox_are_read(inbox: Inbox) -> None:
    (inbox.path / "folder.md").mkdir()
    (inbox.path / "folder.md" / "deep.md").write_text("deep")
    inbox.put("note.txt", "text")
    inbox.put(".hidden.md", "hidden")
    result = inbox.run()
    assert (result.created, result.waiting, sum(result.refused.values())) == (0, 0, 0)


def test_the_daily_limit_leaves_the_rest_for_another_day(inbox: Inbox) -> None:
    inbox.store.capture_limit = 1
    for number in range(3):
        inbox.put(f"{number}.md", f"text {number}")
    result = inbox.run()
    assert (result.created, result.waiting, result.limit_reached) == (1, 2, True)
    inbox.store.capture_limit = 10
    assert inbox.run().created == 2


def test_a_clip_the_library_refuses_does_not_block_the_others(
    inbox: Inbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    inbox.put("bad.md", "bad")
    inbox.put("good.md", "good")
    accept = inbox.capture

    def capture(clip: InboxClip) -> CaptureOutcome:
        if clip.text == "bad":
            raise LibraryRefusedError("url_invalid")
        return accept(clip)

    monkeypatch.setattr(inbox, "capture", capture)
    result = inbox.run()
    assert result.created == 1 and result.refused == {InboxRefusal.REJECTED: 1}
    assert (inbox.path / "bad.md").exists()


def test_a_file_changed_after_it_was_saved_is_not_moved(
    inbox: Inbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = inbox.put("a.md", "first")
    accept = inbox.capture

    def capture(clip: InboxClip) -> CaptureOutcome:
        if clip.text == "first":
            path.write_text("first and more")
        return accept(clip)

    monkeypatch.setattr(inbox, "capture", capture)
    inbox.run()
    assert path.read_text() == "first and more" and not inbox.archived()
    inbox.run()
    assert sorted(clip.text or "" for clip in inbox.store.clips.values()) == [
        "first",
        "first and more",
    ]


def test_the_listing_of_a_flooded_inbox_stops_and_says_so(
    inbox: Inbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("sidekick.library.vault.inbox.MAX_LISTED", 3)
    for number in range(5):
        inbox.put(f"{number}.md", f"text {number}")  # and the directory Imported: six names
    first = inbox.run()
    assert first.refused == {InboxRefusal.TOO_MANY_FILES: 1}
    assert first.created in (2, 3)  # Imported may be among the three
    while inbox.run().created:
        pass
    assert len(inbox.store.clips) == 5
    assert not inbox.run().refused


def test_an_inbox_at_the_limit_is_read_whole(inbox: Inbox, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("sidekick.library.vault.inbox.MAX_LISTED", 3)
    inbox.put("a.md", "a")
    inbox.put("b.md", "b")
    result = inbox.run()
    assert (result.created, dict(result.refused)) == (2, {})
