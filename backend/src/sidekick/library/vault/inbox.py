"""Importing clips: Markdown files that the owner's browser or sync tool put in `Sidekick/Inbox`.

A clip is somebody else's text. Two properties are read from its front matter (the title and the
address) and the rest is kept as plain text, which Sidekick never renders: Claude reads it when the
owner asks, and what Claude keeps goes through `neutralise`. Nothing in a clip is run, followed or
fetched.

A file is taken only when it has settled: it has not changed for a minute, and its size, times and
identity were the same at the last pass as they are now. A file that grows between two passes, or
that is replaced, starts again. Once it is moved the writer, if it still holds the file open, would
write into the archived copy, so Sidekick waits rather than takes a file that is half written.

A saved file is moved to `Inbox/Imported`, never deleted. It is moved after the capture is stored,
so a crash in between repeats the capture, which the store answers with `already_saved`. A refused
file stays where it is and is counted by category, without its name.
"""

import hashlib
import os
import stat
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Final

from sidekick.library.domain.capture import check_capture_text
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.naming import parse_source_url, slugify
from sidekick.library.vault.folder import (
    Directory,
    FoundFile,
    NotReadableError,
    Signature,
    signature,
)
from sidekick.library.vault.front_matter import read_scalars, split
from sidekick.library.vault.records import CaptureOutcome, InboxClip, InboxRefusal
from sidekick.work.domain.ai_spec import clean_text

MAX_CLIP_BYTES: Final = 1024 * 1024
MAX_FILES_PER_PASS: Final = 50
MAX_LISTED: Final = 5000
QUIET_SECONDS: Final = 60
MAX_TITLE_CHARS: Final = 200
_MAX_NAME_ATTEMPTS: Final = 20

Capture = Callable[[InboxClip], CaptureOutcome]


@dataclass(slots=True)
class InboxResult:
    created: int = 0
    already_saved: int = 0
    waiting: int = 0
    """Files too new, not yet seen twice, changed while read, or over the limit of a pass."""
    limit_reached: bool = False
    refused: Counter[InboxRefusal] = field(default_factory=Counter[InboxRefusal])


class InboxImporter:
    """Imports clips, remembering between passes which files it has already refused.

    The memory saves reading the same broken file every half minute, and keeps refused files from
    using up the number of files that a pass may read. A file that changes is judged again. It also
    holds what every file looked like at the last pass, to tell a file that has settled from one
    that is still being written. It is lost at a restart, which only delays a file by one pass.
    """

    def __init__(self) -> None:
        self._refused: dict[str, tuple[Signature, InboxRefusal]] = {}
        self._seen: dict[str, Signature] = {}

    def run(
        self, inbox: Directory, imported: Directory, capture: Capture, now: float
    ) -> InboxResult:
        result = InboxResult()
        listed = inbox.entries(MAX_LISTED + 1)
        if len(listed) > MAX_LISTED:
            result.refused[InboxRefusal.TOO_MANY_FILES] = 1
        candidates = [
            (name, info)
            for name, info in listed[:MAX_LISTED]
            if name.endswith(".md") and not name.startswith(".") and not stat.S_ISDIR(info.st_mode)
        ]
        candidates.sort(key=lambda candidate: (candidate[1].st_ctime_ns, candidate[0]))
        known, self._refused = self._refused, {}
        before, self._seen = self._seen, {}
        left = MAX_FILES_PER_PASS
        for name, info in candidates:
            self._seen[name] = signature(info)
            refusal = _refused_unread(info)
            if refusal is None and name in known and known[name][0] == signature(info):
                refusal = known[name][1]
            if refusal is not None:
                self._refuse(result, name, signature(info), refusal)
            elif (
                left <= 0
                or result.limit_reached
                or now - info.st_ctime < QUIET_SECONDS
                or before.get(name) != signature(info)
            ):
                # The change time, unlike the modification time, cannot be set by a sync tool.
                result.waiting += 1
            else:
                left -= 1
                self._import(inbox, imported, name, signature(info), capture, result)
        if result.created or result.already_saved:
            imported.sync()
            inbox.sync()
        return result

    def _refuse(
        self, result: InboxResult, name: str, seen: Signature, refusal: InboxRefusal
    ) -> None:
        result.refused[refusal] += 1
        self._refused[name] = (seen, refusal)

    def _import(
        self,
        inbox: Directory,
        imported: Directory,
        name: str,
        listed: Signature,
        capture: Capture,
        result: InboxResult,
    ) -> None:
        try:
            found = inbox.read(name, MAX_CLIP_BYTES)
        except NotReadableError:
            self._refuse(result, name, listed, InboxRefusal.UNREADABLE)
            return
        if found is None or found.signature != listed:
            # Not the file that was judged above; a new link to it shows here too.
            result.waiting += 1
            return
        clip = parse_clip(found.content, name[:-3])
        if isinstance(clip, InboxRefusal):
            self._refuse(result, name, found.signature, clip)
            return
        try:
            outcome = capture(clip)
        except LibraryRefusedError:
            self._refuse(result, name, found.signature, InboxRefusal.REJECTED)
            return
        if outcome is CaptureOutcome.LIMIT_REACHED:
            result.limit_reached = True
            result.waiting += 1
            return
        if outcome is CaptureOutcome.CREATED:
            result.created += 1
        else:
            result.already_saved += 1
        _archive(inbox, imported, name, found, clip.content_sha)


def parse_clip(content: bytes, stem: str) -> InboxClip | InboxRefusal:
    """What to save from a clip. `stem`, the file name without `.md`, stands in for no title."""

    try:
        raw = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return InboxRefusal.NOT_UTF8
    lines, body = split(raw.replace("\r\n", "\n").replace("\r", "\n"))
    properties = read_scalars(lines, ("title", "source", "url"))
    url: str | None = None
    domain = ""
    for key in ("source", "url"):
        if url is None and key in properties:
            try:
                source = parse_source_url(properties[key])
            except LibraryRefusedError:
                continue
            url, domain = source.url, source.domain
    text = clean_text(body, multiline=True).strip() or None
    if text is None and url is None:
        return InboxRefusal.EMPTY
    if text is not None:
        try:
            check_capture_text(text)
        except LibraryRefusedError:
            return InboxRefusal.TEXT_TOO_LONG
    title = _title(properties.get("title", "")) or _title(stem) or domain or "untitled"
    return InboxClip(hashlib.sha256(content).hexdigest(), title, url, text)


def _title(value: str) -> str:
    return " ".join(clean_text(value).split())[:MAX_TITLE_CHARS].strip()


def _refused_unread(info: os.stat_result) -> InboxRefusal | None:
    """What can be refused without opening the file."""

    if not stat.S_ISREG(info.st_mode):
        return InboxRefusal.NOT_REGULAR
    if info.st_nlink != 1:
        return InboxRefusal.HARD_LINK  # it may be another file of this user's, linked in here
    if info.st_size > MAX_CLIP_BYTES:
        return InboxRefusal.TOO_LARGE
    return None


def _archive(
    inbox: Directory, imported: Directory, name: str, found: FoundFile, content_sha: str
) -> None:
    """Move an imported file away under a name that says what it was and cannot collide by chance.

    A file that changed since it was read stays, and the next pass reads it again.
    """

    base = f"{slugify(name[:-3])}-{content_sha[:12]}"
    for attempt in range(1, _MAX_NAME_ATTEMPTS + 1):
        new_name = f"{base}.md" if attempt == 1 else f"{base}-{attempt}.md"
        if imported.look(new_name) is None:
            inbox.move(name, found.signature, imported, new_name)
            return
