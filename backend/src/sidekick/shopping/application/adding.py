"""Adding items to a list: merge into an open item, put a bought item back, or create a row."""

from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import NotRequired, TypedDict
from uuid import UUID

from sidekick.shared.errors import NotFoundError, ValidationError
from sidekick.shared.replay import IdRecord
from sidekick.shared.types import Actor, TxSession, new_uuid7
from sidekick.shopping.application.schemas import (
    AddedItem,
    BatchItem,
    BatchResult,
    ItemRecord,
    PossibleMatch,
)
from sidekick.shopping.application.serialization import item_record, ref
from sidekick.shopping.application.support import ShoppingSupport
from sidekick.shopping.domain import ItemDetails, PossibleReason, ShoppingItem, match_bought

MAX_QUANTITY = Decimal("999999.999")
# Most bought items of a list a new item is matched against, the most recently bought first.
MAX_BOUGHT_MATCHED = 2000


class PossibleReplay(IdRecord):
    # A replay record holds identifiers and flags only, so the reason is a flag too.
    unit_differs: bool


class AddedItemReplay(TypedDict):
    item: IdRecord
    merged: bool
    # Both absent in records stored before bought items were put back.
    put_back: NotRequired[bool]
    possible: NotRequired[list[PossibleReplay]]


class BatchReplay(TypedDict):
    items: list[AddedItemReplay]


def _merge_key(name: str, unit: str | None) -> tuple[str, str]:
    """Name and unit as compared by merge_duplicates: case-insensitive, no unit equals no unit."""

    return (name.casefold(), (unit or "").casefold())


def _with_added_quantity(
    held: ShoppingItem, quantity: Decimal, now: datetime, *, bump: bool
) -> ShoppingItem | None:
    """The item with `quantity` added, or None when the total would pass the largest quantity.
    `bump` also moves its version and update time on, as every stored change does."""

    total = held.details.quantity + quantity
    if total > MAX_QUANTITY:
        return None
    merged = replace(held, details=replace(held.details, quantity=total))
    return replace(merged, version=held.version + 1, updated_at=now) if bump else merged


def _possible_match(item: ShoppingItem, reason: PossibleReason) -> PossibleMatch:
    return PossibleMatch(
        item_id=item.id,
        version=item.version,
        name=item.details.name,
        quantity=item.details.quantity,
        unit=item.details.unit,
        reason=reason,
    )


def _new_item(
    actor: Actor, list_id: UUID, details: ItemDetails, now: datetime, position: int
) -> ShoppingItem:
    return ShoppingItem(
        id=new_uuid7(),
        owner_id=actor.user_id,
        list_id=list_id,
        details=details,
        purchased=False,
        purchased_at=None,
        version=1,
        # Reads order by (created_at, id) and UUIDv7 is random within one millisecond, so a
        # shared timestamp would shuffle the batch order.
        created_at=now + timedelta(microseconds=position),
        updated_at=now,
    )


@dataclass(slots=True)
class _AddBatch:
    """What one `add_items` call knows and has changed so far: its settings, the open and the
    bought items it matches against, and the rows it made, merged into or put back."""

    list_id: UUID
    now: datetime
    on_date: date
    merge_duplicates: bool
    correlation_id: str | None
    names: dict[UUID, str]
    bought: list[ShoppingItem]
    open_names: list[str]
    open_by_key: dict[tuple[str, str], ShoppingItem] = field(
        default_factory=dict[tuple[str, str], ShoppingItem]
    )
    created: dict[UUID, ShoppingItem] = field(default_factory=dict[UUID, ShoppingItem])
    merged_into: dict[UUID, ShoppingItem] = field(default_factory=dict[UUID, ShoppingItem])
    put_back: dict[UUID, ShoppingItem] = field(default_factory=dict[UUID, ShoppingItem])


def _added_items_replay(result: BatchResult) -> BatchReplay:
    """What a retry of `add_items` keeps: each item's id and whether it was merged or put back."""

    return {
        "items": [
            {
                "item": ref(entry.item.id),
                "merged": entry.merged,
                "put_back": entry.put_back,
                "possible": [
                    {"id": str(match.item_id), "unit_differs": match.reason == "unit_differs"}
                    for match in entry.possible_matches
                ],
            }
            for entry in result.items
        ]
    }


class ItemAdding(ShoppingSupport):
    def add_items(
        self,
        actor: Actor,
        list_id: UUID,
        items: list[BatchItem],
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
        merge_duplicates: bool = False,
    ) -> BatchResult:
        """Add 1-50 items. An input whose name matches a bought item of the list puts that item
        back on the list (unpurchased, keeping its unit, store and note; the asked quantity when
        the input sent one) instead of creating a row, unless the name is already open on the
        list. The match is exact after case, spacing and a simple singular/plural ending; a bought
        item in another unit or of a looser name is only reported as a possible match.

        With merge_duplicates, an input whose name and unit (ignoring case) match an unpurchased
        item of the list adds its quantity to that item instead of creating a row; the existing
        item's other fields stay. Inputs of one batch merge with each other."""

        if not 1 <= len(items) <= 50 or len({item.client_ref for item in items}) != len(items):
            raise ValidationError("invalid shopping batch")
        details = [item.domain() for item in items]
        # Scope checks also precede replay: another capability cannot reuse a write key.
        for detail in details:
            if detail.recipient_contact_id is not None:
                actor.require("contacts:read")

        def execute(session: TxSession) -> BatchResult:
            shopping_list = self.store.get_list(session, actor.user_id, list_id, lock=True)
            self._active(shopping_list)
            for detail in details:
                self._validate_details(session, actor, detail)
            now = self.clock.now()
            open_items = self.store.open_items(session, actor.user_id, list_id)
            bought = self.store.purchased_items(
                session, actor.user_id, list_id, limit=MAX_BOUGHT_MATCHED
            )
            batch = _AddBatch(
                list_id=list_id,
                now=now,
                on_date=self._owner_day(now),
                merge_duplicates=merge_duplicates,
                correlation_id=correlation_id,
                names=self._recipient_names(
                    session,
                    actor,
                    [
                        *(detail.recipient_contact_id for detail in details),
                        *(held.details.recipient_contact_id for held in (*open_items, *bought)),
                    ],
                ),
                bought=bought,
                open_names=[existing.details.name for existing in open_items],
            )
            if merge_duplicates:
                for existing in open_items:
                    key = _merge_key(existing.details.name, existing.details.unit)
                    batch.open_by_key.setdefault(key, existing)
            added = [
                self._add_one(session, actor, batch, position, source, detail)
                for position, (source, detail) in enumerate(zip(items, details, strict=True))
            ]
            for item in (*batch.merged_into.values(), *batch.put_back.values()):
                self.store.save_item(session, item)
            for item in batch.created.values():
                self.store.add_item(session, item)
            return BatchResult(
                items=added,
                evaluated_on=batch.on_date,
                list_name=shopping_list.name,
                merged_count=sum(1 for entry in added if entry.merged),
                put_back_count=sum(1 for entry in added if entry.put_back),
                open_count=self.store.open_count(session, actor.user_id, list_id),
            )

        payload: dict[str, object] = {
            "list_id": str(list_id),
            "items": [item.model_dump(mode="json") for item in items],
        }
        if merge_duplicates:
            # Only sent when set, so a stored key of an earlier plain add still replays unchanged.
            payload["merge_duplicates"] = True

        return self._write(
            actor,
            "add_items",
            idempotency_key,
            payload,
            execute,
            correlation_id,
            model=BatchResult,
            replay=_added_items_replay,
            rebuild=lambda session, record: self._added_items_result(
                session, actor, list_id, items, record
            ),
        )

    def _add_one(
        self,
        session: TxSession,
        actor: Actor,
        batch: _AddBatch,
        position: int,
        source: BatchItem,
        detail: ItemDetails,
    ) -> AddedItem:
        """Place one input: merge it into an open item, put a bought item back, or create a row."""

        key = _merge_key(detail.name, detail.unit)
        target = batch.open_by_key.get(key)
        if batch.merge_duplicates and target is not None:
            merged = self._merge_into(session, actor, batch, target, key, detail)
            if merged is not None:
                return AddedItem(client_ref=source.client_ref, item=merged, merged=True)
        matches = match_bought(detail.name, detail.unit, batch.bought, batch.open_names)
        if matches.put_back is not None:
            batch.bought.remove(matches.put_back)
            quantity = detail.quantity if "quantity" in source.model_fields_set else None
            reopened = self._put_back(
                session, actor, matches.put_back, quantity, batch.now, batch.correlation_id
            )
            batch.put_back[reopened.id] = reopened
            batch.open_names.append(reopened.details.name)
            if batch.merge_duplicates:
                reopened_key = _merge_key(reopened.details.name, reopened.details.unit)
                batch.open_by_key.setdefault(reopened_key, reopened)
            return AddedItem(
                client_ref=source.client_ref,
                item=item_record(reopened, batch.on_date, batch.names),
                merged=True,
                put_back=True,
            )
        new_item = _new_item(actor, batch.list_id, detail, batch.now, position)
        batch.created[new_item.id] = new_item
        batch.open_names.append(new_item.details.name)
        if batch.merge_duplicates:
            batch.open_by_key.setdefault(key, new_item)
        self._audit(session, actor, "shopping.item_added", new_item.id, batch.correlation_id)
        return AddedItem(
            client_ref=source.client_ref,
            item=item_record(new_item, batch.on_date, batch.names),
            merged=False,
            possible_matches=[
                _possible_match(possible.item, possible.reason) for possible in matches.possible
            ],
        )

    def _merge_into(
        self,
        session: TxSession,
        actor: Actor,
        batch: _AddBatch,
        target: ShoppingItem,
        key: tuple[str, str],
        detail: ItemDetails,
    ) -> ItemRecord | None:
        """Add the input's quantity to an open item; None when the total would be too large."""

        # A row made or put back by this batch already has its next version.
        in_batch = target.id in batch.created or target.id in batch.put_back
        merged = _with_added_quantity(target, detail.quantity, batch.now, bump=not in_batch)
        if merged is None:
            return None
        batch.open_by_key[key] = merged
        if target.id in batch.created:
            batch.created[merged.id] = merged
        elif target.id in batch.put_back:
            batch.put_back[merged.id] = merged
        else:
            batch.merged_into[merged.id] = merged
        if not in_batch:
            self._audit(session, actor, "shopping.item_updated", merged.id, batch.correlation_id)
        return item_record(merged, batch.on_date, batch.names)

    def _added_items_result(
        self,
        session: TxSession,
        actor: Actor,
        list_id: UUID,
        items: list[BatchItem],
        record: BatchReplay,
    ) -> BatchResult:
        """The answer of `add_items` rebuilt from its identifier-only record."""

        today = self._owner_day(self.clock.now())
        # The client references come from the retry's own input, which the payload hash ties
        # to the first call.
        stored = [
            self.store.get_item(session, actor.user_id, UUID(entry["item"]["id"]))
            for entry in record["items"]
        ]
        names = self._recipient_names(
            session, actor, (item.details.recipient_contact_id for item in stored)
        )
        entries = [
            AddedItem(
                client_ref=source.client_ref,
                item=item_record(item, today, names),
                merged=entry["merged"],
                put_back=entry.get("put_back", False),
                possible_matches=self._possible_matches(session, actor, entry.get("possible", [])),
            )
            for source, entry, item in zip(items, record["items"], stored, strict=True)
        ]
        return BatchResult(
            items=entries,
            evaluated_on=today,
            list_name=self.store.get_list(session, actor.user_id, list_id).name,
            merged_count=sum(1 for entry in entries if entry.merged),
            put_back_count=sum(1 for entry in entries if entry.put_back),
            open_count=self.store.open_count(session, actor.user_id, list_id),
        )

    def _possible_matches(
        self, session: TxSession, actor: Actor, recorded: list[PossibleReplay]
    ) -> list[PossibleMatch]:
        """The possible matches of a recorded add as the bought items are now; one that has been
        deleted since is left out."""

        found: list[PossibleMatch] = []
        for entry in recorded:
            try:
                item = self.store.get_item(session, actor.user_id, UUID(entry["id"]))
            except NotFoundError:
                continue
            reason: PossibleReason = "unit_differs" if entry["unit_differs"] else "similar_name"
            found.append(_possible_match(item, reason))
        return found

    def _put_back(
        self,
        session: TxSession,
        actor: Actor,
        held: ShoppingItem,
        quantity: Decimal | None,
        now: datetime,
        correlation_id: str | None,
    ) -> ShoppingItem:
        """Put a bought item back on the list as wanted, with `quantity` when one was asked for
        and its own otherwise. The history row and audit are those of any other reopening."""

        asked = (
            held
            if quantity is None
            else replace(held, details=replace(held.details, quantity=quantity))
        )
        return self._set_purchased(session, actor, asked, False, now, correlation_id)
