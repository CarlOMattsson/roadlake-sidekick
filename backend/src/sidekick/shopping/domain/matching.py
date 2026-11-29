"""Matching a new item's name against the items already bought on the same list.

Two names are the same product only when they agree token by token after case and spacing are
normalised, allowing a singular against its plural by a simple Swedish or English ending
("banan"/"bananer", "gurka"/"gurkor", "äpple"/"äpplen", "apple"/"apples"). Diacritics stay: "ägg"
is not "agg". Anything looser is only similar: it is reported so that someone can ask, never
acted on.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

from .records import ShoppingItem

NameKey = tuple[str, ...]
NameRelation = Literal["same", "similar"]
PossibleReason = Literal["unit_differs", "similar_name"]

MIN_STEM = 3
# Shortest name that can be the start of a longer one and still count as similar.
MIN_PREFIX = 4
MAX_POSSIBLE = 3

_TOKEN = re.compile(r"[^\s%]+|%")
_EDGE_PUNCTUATION = ".,;:!?()[]\"'"


@lru_cache(maxsize=4096)
def name_key(name: str) -> NameKey:
    """The name as comparable tokens: lower case, one space between words, `%` on its own."""

    lowered = name.casefold()
    tokens = (token.strip(_EDGE_PUNCTUATION) for token in _TOKEN.findall(lowered))
    return tuple(token for token in tokens if token)


def _plural_forms(singular: str) -> frozenset[str]:
    """Plurals of one word by the common endings; none for a short or non-alphabetic token."""

    if len(singular) < MIN_STEM or not singular.isalpha():
        return frozenset()
    forms = {f"{singular}er", f"{singular}ar", f"{singular}s", f"{singular}es"}
    if singular.endswith("a"):
        stem = singular[:-1]
        forms |= {f"{stem}or", f"{stem}ar", f"{stem}er"}
    elif singular.endswith("e"):
        forms |= {f"{singular}n", f"{singular}r"}
    elif singular.endswith("y"):
        forms.add(f"{singular[:-1]}ies")
    return frozenset(forms)


def _same_token(left: str, right: str) -> bool:
    return left == right or right in _plural_forms(left) or left in _plural_forms(right)


def name_relation(left: NameKey, right: NameKey) -> NameRelation | None:
    """`same` for one product named in the singular or the plural, `similar` when one name
    only contains or starts like the other ("mjölk" and "mjölk 3 %"), otherwise None."""

    if not left or not right:
        return None
    if len(left) == len(right) and all(_same_token(a, b) for a, b in zip(left, right, strict=True)):
        return "same"
    shorter, longer = sorted((left, right), key=len)
    if len(shorter) < len(longer) and all(
        any(_same_token(token, other) for other in longer) for token in shorter
    ):
        return "similar"
    short_text, long_text = sorted((" ".join(left), " ".join(right)), key=len)
    if len(short_text) >= MIN_PREFIX and long_text.startswith(short_text):
        return "similar"
    return None


def unit_agrees(asked: str | None, held: str | None) -> bool:
    """A unit that was not asked for agrees with any; a named one must equal the held unit,
    ignoring case, and a held item without a unit has none to agree with."""

    return asked is None or (held is not None and asked.casefold() == held.casefold())


@dataclass(frozen=True, slots=True)
class PossibleMatch:
    item: ShoppingItem
    reason: PossibleReason


@dataclass(frozen=True, slots=True)
class BoughtMatches:
    """The bought item to put back, or else the bought items worth asking about."""

    put_back: ShoppingItem | None = None
    possible: tuple[PossibleMatch, ...] = ()


def match_bought(
    name: str, unit: str | None, bought: Iterable[ShoppingItem], open_names: Iterable[str]
) -> BoughtMatches:
    """Match a new item against `bought`, most recently bought first.

    The first bought item of the same name whose unit agrees is put back. A name that is
    already open on the list matches nothing: the list keeps its duplicate. A bought item of the
    same name in another unit, or of a similar name, is returned as a possible match instead."""

    asked = name_key(name)
    if any(name_relation(asked, name_key(open_name)) == "same" for open_name in open_names):
        return BoughtMatches()
    possible: list[PossibleMatch] = []
    for item in bought:
        relation = name_relation(asked, name_key(item.details.name))
        if relation is None:
            continue
        if relation == "same" and unit_agrees(unit, item.details.unit):
            return BoughtMatches(put_back=item)
        if len(possible) < MAX_POSSIBLE:
            reason: PossibleReason = "unit_differs" if relation == "same" else "similar_name"
            possible.append(PossibleMatch(item, reason))
    return BoughtMatches(possible=tuple(possible))
