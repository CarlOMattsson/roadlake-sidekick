"""The files that go with a reply: what Sidekick is told about them, never the files (ADR-015).

An attachment is a file name, a media type, a size and, when the assistant could compute it, a
SHA-256. All four are what the assistant states. Sidekick never receives, fetches or opens a file,
so it cannot tell whether the file that is sent is the one described. Without a SHA-256 a swap to
another file of the same name and size goes unnoticed.

Nothing here is logged, and no refusal repeats a name.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Final

from sidekick.communications.domain.text_rules import JOINERS, check_seen
from sidekick.shared.errors import FieldValidationError, ValidationError

MAX_ATTACHMENTS: Final = 10
MAX_FILE_NAME_CHARS: Final = 255
MAX_MEDIA_TYPE_CHARS: Final = 127
MAX_SIZE_BYTES: Final = 2**53 - 1
"""The largest whole number every JSON reader keeps exactly."""

_MEDIA_PART: Final = r"[a-z0-9][a-z0-9!#$&^_.+-]{0,63}"
_MEDIA_TYPE: Final = re.compile(rf"{_MEDIA_PART}/{_MEDIA_PART}")
_SHA256: Final = re.compile(r"[0-9a-f]{64}")
_SEPARATORS: Final = ("/", "\\")


@dataclass(frozen=True, slots=True)
class Attachment:
    file_name: str
    media_type: str
    size_bytes: int
    sha256: str | None = None

    @property
    def covered(self) -> list[object]:
        """What an approval covers of it, in the order the digest takes it."""

        return [self.file_name, self.media_type, self.size_bytes, self.sha256]


def clean_attachments(values: tuple[Attachment, ...]) -> tuple[Attachment, ...]:
    """The attachments in the order given, each checked and written one way."""

    if len(values) > MAX_ATTACHMENTS:
        raise ValidationError(f"a reply has at most {MAX_ATTACHMENTS} attachments")
    return tuple(_clean(position, value) for position, value in enumerate(values))


def _clean(position: int, value: Attachment) -> Attachment:
    field = f"attachments[{position}]"
    media_type = value.media_type.strip().lower()
    if len(media_type) > MAX_MEDIA_TYPE_CHARS or not _MEDIA_TYPE.fullmatch(media_type):
        raise _refused(field, "media_type", "use the form type/subtype, without parameters")
    if not 0 <= value.size_bytes <= MAX_SIZE_BYTES:
        raise _refused(field, "size_bytes", "give the size of the file in bytes")
    sha256 = None if value.sha256 is None else value.sha256.lower()
    if sha256 is not None and not _SHA256.fullmatch(sha256):
        raise _refused(field, "sha256", "64 hexadecimal characters, or leave it out")
    return Attachment(
        _clean_file_name(field, value.file_name), media_type, value.size_bytes, sha256
    )


def _clean_file_name(field: str, value: str) -> str:
    """One visible line that names a file and no place: a separator or a character that turns the
    reading direction can make a name read as another, its extension above all."""

    name = value.strip()
    if not name or name in {".", ".."}:
        raise _refused(field, "file_name", "name the file")
    if len(name) > MAX_FILE_NAME_CHARS:
        raise _refused(field, "file_name", f"at most {MAX_FILE_NAME_CHARS} characters")
    if any(separator in name for separator in _SEPARATORS):
        raise _refused(field, "file_name", "give the name only, without a path")
    check_seen(f"{field}.file_name", name, JOINERS)
    if len(name.splitlines()) > 1:  # the line separators that are not controls
        raise _refused(field, "file_name", "one line")
    return name


def _refused(field: str, part: str, what: str) -> FieldValidationError:
    return FieldValidationError([f"{field}.{part}: {what}"])


def names_are_seen(attachments: tuple[Attachment, ...]) -> bool:
    """Whether every stored attachment still passes the rules, whatever wrote the row."""

    try:
        return clean_attachments(attachments) == attachments
    except ValidationError:
        return False


@dataclass(frozen=True, slots=True)
class AttachmentChange:
    """Attachments added to and removed from a reply since its approval. A file replaced under the
    same name is in both."""

    added: tuple[Attachment, ...] = ()
    removed: tuple[Attachment, ...] = ()


def net_attachment_change(
    earlier: AttachmentChange | None,
    before: tuple[Attachment, ...],
    after: tuple[Attachment, ...],
) -> AttachmentChange:
    """`earlier` with the move from `before` to `after` laid on top, so the result always compares
    the attachments at the approval with the attachments now."""

    added = list((earlier or AttachmentChange()).added)
    removed = list((earlier or AttachmentChange()).removed)
    for one in _without(after, before):
        if one in removed:
            removed.remove(one)
        else:
            added.append(one)
    for one in _without(before, after):
        if one in added:
            added.remove(one)
        else:
            removed.append(one)
    return AttachmentChange(added=tuple(added), removed=tuple(removed))


def _without(these: tuple[Attachment, ...], those: tuple[Attachment, ...]) -> list[Attachment]:
    """`these` less one of each of `those`."""

    left = list(these)
    for one in those:
        if one in left:
            left.remove(one)
    return left
