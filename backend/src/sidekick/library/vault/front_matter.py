"""Front matter: writing Sidekick's own, and reading single values out of somebody else's.

The writer quotes every text as a YAML double-quoted scalar on one line, so no title, address or
topic can end the value, the line or the block. The only unquoted values are `true` and `false`,
which Obsidian needs to show a checkbox.

The reader is deliberately not a YAML parser. It knows one form, `key: value` at the start of a
line with a value that is complete on that line, and leaves out everything else (an anchor, a
tag, a block scalar, a list, a mapping, a value that continues on the next line, a key written
twice). It never builds an object from the text.
"""

import hashlib
import json
import re
from collections.abc import Collection, Sequence

from sidekick.work.domain.ai_spec import clean_text

FENCE = "---"
SHA_KEY = "sidekick_sha"
MAX_FRONT_MATTER_LINES = 200
MAX_VALUE_CHARS = 4_000

Value = str | bool | Sequence[str]

_KEY_LINE = re.compile(r"([A-Za-z_][A-Za-z0-9_-]{0,63}):(?:[ \t]+(.*))?")
_PROPERTY_SHAPE = re.compile(r"[^\s#:-][^:]{0,100}:(?:\s.*)?|\s.*|-(?:\s.*)?|#.*", re.DOTALL)
"""What a line between the fences may look like: `key: value`, a list entry or continuation, a
comment, or nothing. A line of prose is not front matter."""
_SHA_LINE = re.compile(rb'(?m)^sidekick_sha: "([0-9a-f]{64})"\n')
_DOUBLE_QUOTED = re.compile(r'("(?:[^"\\]|\\.)*")(?:[ \t]+#.*)?')
_SINGLE_QUOTED = re.compile(r"'((?:[^']|'')*)'(?:[ \t]+#.*)?")
_PLAIN_FORBIDDEN_START = frozenset("&*!|>%@`[]{},#\"'")
_PLAIN_NULL = frozenset({"", "~", "null", "Null", "NULL", "-", "?"})


def one_line(text: str) -> str:
    """`text` on one line without invisible characters, and without a Templater tag opening."""

    return " ".join(clean_text(text).split()).replace("<%", "< %")


def quoted(text: str) -> str:
    """`text` as a YAML double-quoted scalar. JSON strings are a subset of those."""

    return json.dumps(one_line(text), ensure_ascii=False)


def compose(fields: Sequence[tuple[str, Value]], body: str) -> tuple[bytes, str]:
    """A whole file, and the `sidekick_sha` in it.

    The hash covers everything in the file except its own line: the properties as well as the
    text, so an owner who only adds a tag in Obsidian has edited the file too.
    """

    lines = [FENCE]
    for key, value in fields:
        if isinstance(value, bool):
            lines.append(f"{key}: {'true' if value else 'false'}")
        elif isinstance(value, str):
            lines.append(f"{key}: {quoted(value)}")
        elif value:
            lines.append(f"{key}:")
            lines.extend(f"  - {quoted(entry)}" for entry in value)
        else:
            lines.append(f"{key}: []")
    head = ("\n".join(lines) + "\n").encode()
    tail = f"{FENCE}\n\n{body.strip(chr(10))}\n".encode()
    digest = hashlib.sha256(head + tail).hexdigest()
    return head + f'{SHA_KEY}: "{digest}"\n'.encode() + tail, digest


def intact_sha(content: bytes) -> str | None:
    """The `sidekick_sha` of a file that is exactly as Sidekick wrote it, else None."""

    end = content.find(b"\n" + FENCE.encode() + b"\n", len(FENCE))
    if not content.startswith(FENCE.encode() + b"\n") or end < 0:
        return None
    found = _SHA_LINE.search(content, 0, end + 1)
    if found is None:
        return None
    digest = hashlib.sha256(content[: found.start()])
    digest.update(content[found.end() :])
    stated = found.group(1).decode()
    return stated if digest.hexdigest() == stated else None


def split(text: str) -> tuple[list[str], str]:
    """The front matter lines and the text below.

    Without a closed block, no lines and all text: a file whose block is not closed, or has a line
    of prose in it before the next `---`, is not read for properties, and none of it is lost.
    """

    lines = text.split("\n")
    if lines[0].rstrip() != FENCE:
        return [], text
    for index in range(1, min(len(lines), MAX_FRONT_MATTER_LINES + 2)):
        if lines[index].rstrip() in (FENCE, "..."):
            return lines[1:index], "\n".join(lines[index + 1 :])
        if lines[index].strip() and _PROPERTY_SHAPE.fullmatch(lines[index].rstrip()) is None:
            break
    return [], text


def read_scalars(lines: Sequence[str], keys: Collection[str]) -> dict[str, str]:
    """The text values of `keys`. A key that is absent, repeated or not a plain text is left out."""

    found: dict[str, str] = {}
    seen: set[str] = set()
    for index, line in enumerate(lines):
        match = _KEY_LINE.fullmatch(line.rstrip())
        if match is None or match.group(1) not in keys:
            continue
        key = match.group(1)
        if key in seen:
            found.pop(key, None)
            continue
        seen.add(key)
        following = lines[index + 1] if index + 1 < len(lines) else ""
        if following[:1] in (" ", "\t") and following.strip():
            continue
        value = _scalar((match.group(2) or "").strip())
        if value is not None and len(value) <= MAX_VALUE_CHARS:
            found[key] = value
    return found


def _scalar(raw: str) -> str | None:
    if raw.startswith('"'):
        return _double_quoted(raw)
    if raw.startswith("'"):
        match = _SINGLE_QUOTED.fullmatch(raw)
        return match.group(1).replace("''", "'") if match else None
    if raw in _PLAIN_NULL or raw[0] in _PLAIN_FORBIDDEN_START:
        return None
    if raw.startswith(("- ", "? ", ": ")) or ": " in raw or raw.endswith(":"):
        return None
    return raw.split(" #", 1)[0].rstrip()


def _double_quoted(raw: str) -> str | None:
    match = _DOUBLE_QUOTED.fullmatch(raw)
    if match is None:
        return None
    try:
        # The escapes JSON and YAML share. A YAML-only escape is refused, not guessed at.
        value = json.loads(match.group(1))
    except ValueError:
        return None
    return value if isinstance(value, str) else None
