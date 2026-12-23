"""Which characters a reply may hold: none that its owner cannot see.

The same rule is used for the text of a reply, for what says where it goes and for the names of the
files that go with it, since what the room shows must be what is sent.
"""

from __future__ import annotations

import unicodedata
from typing import Final

from sidekick.shared.errors import FieldValidationError

EMOJI_STYLE: Final = frozenset("\ufe0e\ufe0f")
"""The variation selectors that show a symbol as text or as an emoji; allowed where text is."""
JOINERS: Final = EMOJI_STYLE | frozenset("\u200c\u200d")
"""Zero-width characters that emoji and some scripts need; allowed in a subject, a file name and
the text."""
_BODY_ALLOWED: Final = JOINERS | frozenset("\n\t")
MAX_NAMED_CHARACTERS: Final = 3
"""Hidden characters a refusal names."""
_BLANK: Final = frozenset(
    "\u034f\u115f\u1160\u17b4\u17b5\u2065\u2800\u3164\uffa0"
    + "".join(
        map(
            chr,
            (
                *range(0x180B, 0x1810),
                *range(0xFE00, 0xFE10),
                *range(0xFFF0, 0xFFF9),
                *range(0xE0000, 0xE1000),
            ),
        )
    )
)
"""Characters that show nothing although Unicode does not file them as controls: the Hangul
fillers, the empty braille cell, the variation selectors, and the code points it sets aside to be
ignored, with the whole block of the tag characters."""


def _hidden_in(value: str, allowed: frozenset[str]) -> tuple[str, ...]:
    """The control, zero-width, blank and direction-changing characters of a text, each once, in
    the order they come: the owner cannot see them, so what the room shows would not be what is
    sent."""

    return tuple(dict.fromkeys(c for c in value if _is_hidden(c) and c not in allowed))


def _is_hidden(character: str) -> bool:
    return character in _BLANK or unicodedata.category(character) in {"Cc", "Cf"}


def _refuse_hidden(field: str, hidden: tuple[str, ...]) -> None:
    """Refuse a field with hidden characters, naming them: nobody can look for what does not show.

    The row reaches the caller (`FieldValidationError`), so it holds the names of the characters
    and nothing else of the text.
    """

    if hidden:
        names = ", ".join(
            f"U+{ord(c):04X} {unicodedata.name(c, 'CONTROL CHARACTER')}"
            for c in hidden[:MAX_NAMED_CHARACTERS]
        )
        raise FieldValidationError([f"{field}: remove the invisible characters {names}"])


def check_seen(field: str, value: str, allowed: frozenset[str] = frozenset()) -> None:
    """Refuse a value with a character its owner cannot see, apart from those `allowed`."""

    _refuse_hidden(field, _hidden_in(value, allowed))


def hidden_in_body(body: str) -> tuple[str, ...]:
    """The characters of a reply's text its owner cannot see, each once, in the order they come.

    Line breaks (also as Windows writes them), tabs, and what emoji and some scripts are joined
    with are part of ordinary text. Everything else that shows nothing, or turns the direction the
    text is read in, would be sent without the owner having seen it.
    """

    return _hidden_in(body.replace("\r\n", "\n"), _BODY_ALLOWED)


def check_body(body: str) -> None:
    """Refuse a text its owner cannot see all of."""

    _refuse_hidden("body", hidden_in_body(body))
