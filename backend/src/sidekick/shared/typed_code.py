"""Short single-use codes that a person reads off one screen and types into another."""

from __future__ import annotations

import re
import secrets
from typing import Final

# Twenty consonants: no vowels, so no words, and no characters that are easily confused
# (RFC 8628, section 6.1).
CODE_ALPHABET: Final = "BCDFGHJKLMNPQRSTVWXZ"
_GROUP: Final = 4


def new_code(length: int) -> str:
    """`length` random letters of the alphabet, without the hyphens they are shown with."""

    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(length))


def shown_code(letters: str) -> str:
    """The letters in hyphenated groups of four, as the person sees them."""

    return "-".join(letters[at : at + _GROUP] for at in range(0, len(letters), _GROUP))


def typed_letters(text: str, length: int) -> str | None:
    """The letters of a code from what was typed, or `None` if it is none.

    Case, spaces and hyphens do not matter.
    """

    letters = re.sub(r"[\s-]", "", text).upper()
    if len(letters) != length or not set(letters) <= set(CODE_ALPHABET):
        return None
    return letters
