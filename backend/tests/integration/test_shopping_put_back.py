"""Adding an item whose name matches a bought item of the list puts that item back."""

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

import pytest

from sidekick.shared.auth import AuthService
from sidekick.shared.errors import NotFoundError, PermissionDeniedError
from sidekick.shared.observability import NoopTelemetryAdapter
from sidekick.shared.types import Actor
from sidekick.shopping.application.schemas import AddedItem, BatchItem, BatchResult
from sidekick.shopping.application.service import ShoppingService
from sidekick.shopping.persistence.store import ShoppingStore
from tests.db import database_factory

SCOPES = frozenset({"shopping:read", "shopping:write"})


class _Clock:
    def now(self) -> datetime:
        return datetime(2026, 11, 20, 9, 0, tzinfo=UTC)


class _Pantry:
    """One owner with one list, bought items to match against, and a counter for write keys."""

    def __init__(self) -> None:
        factory = database_factory()
        telemetry = NoopTelemetryAdapter()
        self.auth = AuthService(factory, "pepper" * 8)
        self.actor = Actor(self.auth.provision_user("owner", "Owner"), SCOPES)
        self.service = ShoppingService(ShoppingStore(factory, telemetry), _Clock(), telemetry)
        self.list_id = self.service.create_list(
            self.actor, "Evighetslistan", idempotency_key="pantry-list"
        ).shopping_list.id
        self.keys = 0

    def key(self) -> str:
        self.keys += 1
        return f"pantry-write-{self.keys:03d}"

    def add(self, *inputs: dict[str, object], merge: bool = False) -> BatchResult:
        batch = [
            BatchItem.model_validate({"client_ref": f"r{number}", **fields})
            for number, fields in enumerate(inputs)
        ]
        return self.service.add_items(
            self.actor,
            self.list_id,
            batch,
            idempotency_key=self.key(),
            merge_duplicates=merge,
        )

    def bought(self, **fields: object) -> UUID:
        """Add one item and mark it bought; returns its id."""

        item = self.add(fields).items[0].item
        self.service.set_purchased(
            self.actor,
            item.id,
            purchased=True,
            version=item.version,
            idempotency_key=self.key(),
        )
        return item.id

    def rows(self) -> dict[UUID, tuple[str, bool]]:
        read = self.service.get_list(self.actor, self.list_id)
        return {item.id: (item.name, item.purchased) for item in read.items}


def _only(result: BatchResult) -> AddedItem:
    assert len(result.items) == 1
    return result.items[0]


@pytest.mark.integration
def test_a_bought_item_is_put_back_with_its_quantity_unit_store_and_note() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st", store="ICA", note="gröna")

    result = pantry.add({"name": "Banan"})

    added = _only(result)
    assert added.put_back and added.merged and added.possible_matches == []
    assert (result.merged_count, result.put_back_count, result.open_count) == (1, 1, 1)
    item = added.item
    assert item.id == bought_id and item.name == "Bananer" and not item.purchased
    assert (item.quantity, item.unit, item.store, item.note) == (
        Decimal("6"),
        "st",
        "ICA",
        "gröna",
    )
    assert item.purchased_at is None and item.version == 3
    assert pantry.rows() == {bought_id: ("Bananer", False)}


@pytest.mark.integration
def test_a_quantity_in_the_new_input_replaces_the_old_one_and_a_unit_that_agrees_is_fine() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")

    added = _only(pantry.add({"name": "banan", "quantity": "2", "unit": "ST"}))

    assert added.put_back and added.item.id == bought_id
    assert (added.item.quantity, added.item.unit) == (Decimal("2"), "st")


@pytest.mark.integration
def test_another_unit_is_not_merged_but_reported_as_a_possible_match() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")

    result = pantry.add({"name": "Banan", "quantity": "1", "unit": "kg"})

    added = _only(result)
    assert not added.put_back and not added.merged and result.put_back_count == 0
    assert added.item.id != bought_id and added.item.unit == "kg"
    [match] = added.possible_matches
    assert (match.item_id, match.reason, match.name) == (bought_id, "unit_differs", "Bananer")
    assert (match.quantity, match.unit, match.version) == (Decimal("6"), "st", 2)
    assert pantry.rows()[bought_id] == ("Bananer", True)


@pytest.mark.integration
def test_a_similar_name_is_reported_and_not_put_back() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Mjölk 3 %")

    added = _only(pantry.add({"name": "Mjölk"}))

    assert not added.put_back and added.item.name == "Mjölk"
    assert [(m.item_id, m.reason) for m in added.possible_matches] == [(bought_id, "similar_name")]
    assert pantry.rows()[bought_id] == ("Mjölk 3 %", True)


@pytest.mark.integration
def test_a_name_already_open_keeps_the_duplicate_behaviour() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")
    open_id = _only(pantry.add({"name": "Banan"})).item.id
    assert open_id == bought_id  # the first add put the bought row back

    pantry.bought(name="Bananer", quantity="3", unit="kg")
    again = _only(pantry.add({"name": "Banan", "unit": "kg"}))
    # "Bananer" is open on the list now, so the second bought row is left alone and a row is made.
    assert not again.put_back and not again.merged and again.possible_matches == []

    merged = _only(pantry.add({"name": "Banan", "unit": "kg"}, merge=True))
    assert merged.merged and not merged.put_back and merged.item.id == again.item.id


@pytest.mark.integration
def test_a_second_input_of_the_name_in_one_batch_is_a_new_row() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")

    first, second = pantry.add({"name": "Banan"}, {"name": "Banan", "quantity": "2"}).items

    # The bought row went back once; "Bananer" is open now, so the list keeps today's duplicate.
    assert first.put_back and first.item.id == bought_id
    assert not second.put_back and not second.merged and second.item.id != bought_id
    assert len(pantry.rows()) == 2

    plain = pantry.add({"name": "Kaffe"}, {"name": "Kaffe"})
    assert [entry.put_back for entry in plain.items] == [False, False]


@pytest.mark.integration
def test_a_retry_with_the_same_key_returns_the_put_back_again() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")
    batch = [BatchItem(client_ref="r0", name="Banan")]

    key = "retry-put-back"

    first = pantry.service.add_items(pantry.actor, pantry.list_id, batch, idempotency_key=key)
    again = pantry.service.add_items(pantry.actor, pantry.list_id, batch, idempotency_key=key)

    assert _only(first).put_back and _only(again).put_back
    assert _only(again).item.id == bought_id and again.put_back_count == 1
    assert pantry.rows() == {bought_id: ("Bananer", False)}


@pytest.mark.integration
def test_a_retry_returns_the_possible_matches_again() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Mjölk 3 %")
    batch = [BatchItem(client_ref="r0", name="Mjölk")]
    key = "retry-possible"

    first = pantry.service.add_items(pantry.actor, pantry.list_id, batch, idempotency_key=key)
    again = pantry.service.add_items(pantry.actor, pantry.list_id, batch, idempotency_key=key)

    assert [m.item_id for m in _only(first).possible_matches] == [bought_id]
    assert _only(again).possible_matches == _only(first).possible_matches


@pytest.mark.integration
def test_another_owner_or_a_reader_cannot_put_anything_back() -> None:
    pantry = _Pantry()
    bought_id = pantry.bought(name="Bananer", quantity="6", unit="st")
    batch = [BatchItem(client_ref="r0", name="Banan")]
    stranger = Actor(pantry.auth.provision_user("stranger", "Stranger"), SCOPES)
    reader = Actor(pantry.actor.user_id, frozenset({"shopping:read"}))

    with pytest.raises(NotFoundError):
        pantry.service.add_items(stranger, pantry.list_id, batch, idempotency_key="stranger-add")
    with pytest.raises(PermissionDeniedError):
        pantry.service.add_items(reader, pantry.list_id, batch, idempotency_key="reader-add")
    assert pantry.rows() == {bought_id: ("Bananer", True)}
