"""Matching a new item's name against bought items, without a framework or database."""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import uuid4

import pytest

from sidekick.shopping.domain import (
    BoughtMatches,
    ItemDetails,
    ShoppingItem,
    match_bought,
    name_key,
    name_relation,
    unit_agrees,
)
from sidekick.shopping.domain.matching import MAX_POSSIBLE


def _relation(left: str, right: str) -> str | None:
    return name_relation(name_key(left), name_key(right))


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("Banan", "Bananer"),
        ("bananer", "BANAN"),
        ("Tomat", "tomater"),
        ("Gurka", "Gurkor"),
        ("Äpple", "äpplen"),
        ("Ägg", "ägg"),
        ("Apple", "apples"),
        ("Berry", "berries"),
        ("Potato", "potatoes"),
        ("  Mjölk   3 % ", "mjölk 3%"),
        ("Röd lök", "röd lökar"),
    ],
)
def test_the_same_product_in_singular_or_plural_is_the_same_name(left: str, right: str) -> None:
    assert _relation(left, right) == "same"
    assert _relation(right, left) == "same"


@pytest.mark.parametrize(
    ("left", "right"),
    [
        # Different words that only start alike, or differ by one letter.
        ("Bar", "Barn"),
        ("Ris", "Risk"),
        ("Mjöl", "Smör"),
        ("Ost", "Öl"),
        # Diacritics are part of the word.
        ("Ägg", "Agg"),
        ("Bön", "Bon"),
        # Numbers are not pluralised and amounts differ.
        ("Mjölk 3 %", "Mjölk 1,5 %"),
        ("Bröd 1", "Bröd 10"),
        # Too short for an ending to mean anything.
        ("Te", "Ter"),
        ("Ål", "Ålar"),
    ],
)
def test_false_friends_are_not_the_same_name(left: str, right: str) -> None:
    assert _relation(left, right) != "same"
    assert _relation(right, left) != "same"


@pytest.mark.parametrize(
    ("left", "right"),
    [
        ("Mjölk", "Mjölk 3 %"),
        ("Mjölk", "Lätt mjölk"),
        ("Kyckling", "Kycklingfilé"),
        ("Tomat", "Tomatsås"),
    ],
)
def test_a_looser_name_is_only_similar(left: str, right: str) -> None:
    assert _relation(left, right) == "similar"
    assert _relation(right, left) == "similar"


def test_unrelated_names_have_no_relation() -> None:
    assert _relation("Mjölk", "Smör") is None
    assert name_relation((), name_key("Mjölk")) is None


def test_a_unit_that_was_not_asked_for_agrees_with_any() -> None:
    assert unit_agrees(None, "st")
    assert unit_agrees(None, None)
    assert unit_agrees("ST", "st")
    assert not unit_agrees("kg", "st")
    assert not unit_agrees("kg", None)


def _bought(name: str, unit: str | None = None, quantity: str = "1") -> ShoppingItem:
    now = datetime(2026, 11, 1, tzinfo=UTC)
    return ShoppingItem(
        id=uuid4(),
        owner_id=uuid4(),
        list_id=uuid4(),
        details=ItemDetails(name, Decimal(quantity), unit),
        purchased=True,
        purchased_at=now,
        version=2,
        created_at=now,
        updated_at=now,
    )


def test_the_first_bought_item_of_the_same_name_and_unit_is_put_back() -> None:
    recent, older = _bought("Bananer", "st", "6"), _bought("Bananer", "st", "3")
    matches = match_bought("Banan", None, [recent, older], [])
    assert matches.put_back is recent and matches.possible == ()


def test_a_name_already_open_on_the_list_matches_nothing() -> None:
    bought = [_bought("Bananer", "st", "6")]
    assert match_bought("Banan", None, bought, ["bananer"]) == BoughtMatches()
    # An open item of a similar name does not block the put-back.
    assert match_bought("Mjölk", None, [_bought("Mjölk")], ["Mjölk 3 %"]).put_back is not None


def test_another_unit_is_a_possible_match_and_a_similar_name_too() -> None:
    kilos = _bought("Bananer", "kg")
    milk = _bought("Mjölk 3 %")
    unit_matches = match_bought("Banan", "st", [kilos], [])
    assert unit_matches.put_back is None
    assert [(m.item, m.reason) for m in unit_matches.possible] == [(kilos, "unit_differs")]
    similar = match_bought("Mjölk", None, [milk], [])
    assert similar.put_back is None
    assert [(m.item, m.reason) for m in similar.possible] == [(milk, "similar_name")]


def test_a_unit_match_further_down_wins_over_a_possible_match_before_it() -> None:
    kilos, pieces = _bought("Bananer", "kg"), _bought("Bananer", "st")
    assert match_bought("Banan", "st", [kilos, pieces], []).put_back is pieces


def test_possible_matches_are_bounded() -> None:
    bought = [_bought(f"Mjölk {number} %") for number in range(MAX_POSSIBLE + 3)]
    assert len(match_bought("Mjölk", None, bought, []).possible) == MAX_POSSIBLE
