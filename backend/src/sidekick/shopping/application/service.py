"""Shopping application use cases shared by HTTP, MCP and the interactive app."""

from dataclasses import asdict, dataclass, replace
from datetime import date
from decimal import Decimal
from typing import TypedDict
from uuid import UUID

from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.replay import IdRecord
from sidekick.shared.types import (
    UNSET,
    Actor,
    TxSession,
    UnsetType,
    new_uuid7,
    paginate,
    validate_limit,
)
from sidekick.shopping.application.adding import ItemAdding
from sidekick.shopping.application.schemas import (
    ItemResult,
    ListDetail,
    ListResult,
    ListsResult,
    ListSummary,
    PurchasedBatchResult,
    PurchaseOutcome,
    PurchaseTarget,
)
from sidekick.shopping.application.serialization import item_record, list_record, ref
from sidekick.shopping.application.support import LOGGER as LOGGER
from sidekick.shopping.domain import (
    DETAIL_FIELDS,
    ItemDetails,
    Offer,
    ShoppingItem,
    ShoppingList,
    required_text,
    text,
)

ITEM_FIELDS = (*DETAIL_FIELDS, "offer")


class ListReplay(TypedDict):
    shopping_list: IdRecord


class ItemReplay(TypedDict):
    item: IdRecord


class PurchaseReplay(ItemReplay):
    unchanged: bool


class PurchasedBatchReplay(TypedDict):
    items: list[IdRecord]
    unchanged_item_ids: list[str]


@dataclass(frozen=True, slots=True)
class ItemPatch:
    """Editable item fields. UNSET means the caller did not send the field; None clears it.

    `list_id` moves the item to another list; it has no empty value."""

    list_id: UUID | UnsetType = UNSET
    name: str | UnsetType = UNSET
    quantity: Decimal | UnsetType = UNSET
    unit: str | UnsetType | None = UNSET
    note: str | UnsetType | None = UNSET
    store: str | UnsetType | None = UNSET
    product_url: str | UnsetType | None = UNSET
    recipient_contact_id: UUID | UnsetType | None = UNSET
    occasion: str | UnsetType | None = UNSET
    target_date: date | UnsetType | None = UNSET
    offer: Offer | UnsetType | None = UNSET

    @classmethod
    def full(cls, details: ItemDetails) -> "ItemPatch":
        return cls(**{key: getattr(details, key) for key in ITEM_FIELDS})

    def changes(self) -> dict[str, object]:
        return {key: getattr(self, key) for key in ITEM_FIELDS if getattr(self, key) is not UNSET}

    def payload(self) -> dict[str, object]:
        payload = {
            key: asdict(value) if isinstance(value, Offer) else value
            for key, value in self.changes().items()
        }
        if self.list_id is not UNSET:
            payload["list_id"] = str(self.list_id)
        return payload


def merged_details(item: ShoppingItem, patch: ItemPatch) -> ItemDetails:
    """The stored item's details with only the patched fields replaced."""

    return replace(item.details, **patch.changes())


def _list_replay(result: ListResult) -> ListReplay:
    return {"shopping_list": ref(result.shopping_list.id)}


def _item_replay(result: ItemResult) -> ItemReplay:
    return {"item": ref(result.item.id)}


def _purchase_replay(result: PurchaseOutcome) -> PurchaseReplay:
    return {"item": ref(result.item.id), "unchanged": result.unchanged}


def _purchased_batch_replay(result: PurchasedBatchResult) -> PurchasedBatchReplay:
    return {
        "items": [ref(item.id) for item in result.items],
        "unchanged_item_ids": [str(item_id) for item_id in result.unchanged_item_ids],
    }


class ShoppingService(ItemAdding):
    def list_lists(
        self, actor: Actor, *, include_archived: bool = False, limit: int = 50, offset: int = 0
    ) -> ListsResult:
        actor.require("shopping:read")
        self._bounds(limit, offset)

        def read(session: TxSession) -> ListsResult:
            lists = self.store.list_lists(
                session,
                actor.user_id,
                include_archived=include_archived,
                offset=offset,
                limit=limit + 1,
            )
            page, next_offset = paginate(lists, limit, lambda _: offset + limit)
            counts = self.store.open_counts(session, actor.user_id, [entry.id for entry in page])
            return ListsResult(
                lists=[
                    ListSummary(
                        **list_record(entry).model_dump(), open_count=counts.get(entry.id, 0)
                    )
                    for entry in page
                ],
                next_offset=next_offset,
            )

        return self.store.transaction(read)

    def get_list(
        self,
        actor: Actor,
        list_id: UUID,
        *,
        on_date: date | None = None,
        limit: int = 100,
        offset: int = 0,
        store: str | None = None,
    ) -> ListDetail:
        """One list with its items. `store` keeps the items whose store equals it, ignoring case,
        plus the items with no store; a blank store means the whole list."""

        actor.require("shopping:read")
        self._bounds(limit, offset)
        evaluated = on_date or self._owner_day(self.clock.now())
        store_filter = text(store, 200)

        def read(session: TxSession) -> ListDetail:
            shopping_list = self.store.get_list(session, actor.user_id, list_id)
            found = self.store.list_items(
                session,
                actor.user_id,
                list_id,
                store_name=store_filter,
                offset=offset,
                limit=limit + 1,
            )
            page, next_offset = paginate(found, limit, lambda _: offset + limit)
            names = self._recipient_names(
                session, actor, (item.details.recipient_contact_id for item in page)
            )
            return ListDetail(
                shopping_list=list_record(shopping_list),
                items=[item_record(item, evaluated, names) for item in page],
                next_offset=next_offset,
                evaluated_on=evaluated,
                store=store_filter,
            )

        return self.store.transaction(read)

    def create_list(
        self, actor: Actor, name: str, *, idempotency_key: str, correlation_id: str | None = None
    ) -> ListResult:
        name = required_text(name, 200)

        def execute(session: TxSession) -> ListResult:
            now = self.clock.now()
            created = ShoppingList(
                id=new_uuid7(),
                owner_id=actor.user_id,
                name=name,
                archived=False,
                version=1,
                created_at=now,
                updated_at=now,
            )
            self.store.add_list(session, created)
            self._audit(session, actor, "shopping.list_created", created.id, correlation_id)
            return ListResult(shopping_list=list_record(created))

        return self._write(
            actor,
            "create_list",
            idempotency_key,
            {"name": name},
            execute,
            correlation_id,
            model=ListResult,
            replay=_list_replay,
            rebuild=lambda session, record: self._list_result(session, actor, record),
        )

    def update_list(
        self,
        actor: Actor,
        list_id: UUID,
        *,
        name: str,
        archived: bool,
        version: int,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> ListResult:
        name = required_text(name, 200)

        def execute(session: TxSession) -> ListResult:
            current = self.store.get_list(session, actor.user_id, list_id, lock=True)
            self._version(current.version, version)
            updated = replace(
                current,
                name=name,
                archived=archived,
                version=current.version + 1,
                updated_at=self.clock.now(),
            )
            self.store.save_list(session, updated)
            self._audit(session, actor, "shopping.list_updated", updated.id, correlation_id)
            return ListResult(shopping_list=list_record(updated))

        return self._write(
            actor,
            "update_list",
            idempotency_key,
            {"list_id": str(list_id), "name": name, "archived": archived, "version": version},
            execute,
            correlation_id,
            model=ListResult,
            replay=_list_replay,
            rebuild=lambda session, record: self._list_result(session, actor, record),
        )

    def update_item(
        self,
        actor: Actor,
        item_id: UUID,
        details: ItemDetails | ItemPatch,
        *,
        version: int,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> ItemResult:
        """Full replacement for an ItemDetails; an ItemPatch changes only the fields it holds."""

        patch = details if isinstance(details, ItemPatch) else ItemPatch.full(details)
        if patch.changes().get("recipient_contact_id") is not None:
            actor.require("contacts:read")

        def execute(session: TxSession) -> ItemResult:
            current = self.store.get_item(session, actor.user_id, item_id)
            shopping_list = self._lock_lists_for_move(session, actor, current.list_id, patch)
            self._version(current.version, version, current.details.name)
            merged = merged_details(current, patch)
            self._validate_details(session, actor, merged)
            moved_to = current.list_id if patch.list_id is UNSET else patch.list_id
            updated = replace(
                current,
                list_id=moved_to,
                details=merged,
                version=current.version + 1,
                updated_at=self.clock.now(),
            )
            self.store.save_item(session, updated)
            self._audit(session, actor, "shopping.item_updated", updated.id, correlation_id)
            today = self._owner_day(self.clock.now())
            return ItemResult(
                item=self._one_item_record(session, actor, updated, today),
                evaluated_on=today,
                list_name=shopping_list.name,
                open_count=self.store.open_count(session, actor.user_id, updated.list_id),
            )

        return self._write(
            actor,
            "update_item",
            idempotency_key,
            {"item_id": str(item_id), "version": version, "item": patch.payload()},
            execute,
            correlation_id,
            model=ItemResult,
            replay=_item_replay,
            rebuild=lambda session, record: self._item_result(session, actor, record),
        )

    def _lock_lists_for_move(
        self, session: TxSession, actor: Actor, list_id: UUID, patch: ItemPatch
    ) -> ShoppingList:
        """Lock the item's list, and the list it moves to, in id order so two moves cannot
        wait on each other. Both must be active. Returns the list the item ends up in."""

        target_id = list_id if patch.list_id is UNSET else patch.list_id
        lists = {
            wanted: self.store.get_list(session, actor.user_id, wanted, lock=True)
            for wanted in sorted({list_id, target_id})
        }
        for held in lists.values():
            self._active(held)
        return lists[target_id]

    def set_purchased(
        self,
        actor: Actor,
        item_id: UUID,
        *,
        purchased: bool,
        version: int,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> PurchaseOutcome:
        """Mark one item purchased or wanted. An item already in the asked state is returned
        unchanged (`unchanged` true) even with a stale version; otherwise the version must match."""

        def execute(session: TxSession) -> PurchaseOutcome:
            current = self.store.get_item(session, actor.user_id, item_id)
            shopping_list = self.store.get_list(session, actor.user_id, current.list_id, lock=True)
            self._active(shopping_list)
            now = self.clock.now()
            unchanged = current.purchased == purchased
            item = current
            if not unchanged:
                self._version(current.version, version, current.details.name)
                item = self._set_purchased(session, actor, current, purchased, now, correlation_id)
            return PurchaseOutcome(
                item=self._one_item_record(session, actor, item, self._owner_day(now)),
                evaluated_on=self._owner_day(now),
                list_name=shopping_list.name,
                open_count=self.store.open_count(session, actor.user_id, item.list_id),
                unchanged=unchanged,
            )

        return self._write(
            actor,
            "set_purchased",
            idempotency_key,
            {"item_id": str(item_id), "version": version, "purchased": purchased},
            execute,
            correlation_id,
            model=PurchaseOutcome,
            replay=_purchase_replay,
            rebuild=lambda session, record: PurchaseOutcome(
                **dict(self._item_result(session, actor, record)), unchanged=record["unchanged"]
            ),
        )

    def set_purchased_many(
        self,
        actor: Actor,
        targets: list[PurchaseTarget],
        *,
        purchased: bool,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> PurchasedBatchResult:
        """Mark 1-50 items purchased or wanted in one transaction. Items already in the asked state
        are skipped and listed in `unchanged_item_ids`; for the others every version is checked
        and a stale one fails the whole call."""

        if not 1 <= len(targets) <= 50 or len({t.item_id for t in targets}) != len(targets):
            raise ValidationError("invalid shopping batch")

        def execute(session: TxSession) -> PurchasedBatchResult:
            stored = [self.store.get_item(session, actor.user_id, t.item_id) for t in targets]
            # Lists are locked in id order, so two overlapping batches cannot deadlock.
            for list_id in sorted({item.list_id for item in stored}):
                self._active(self.store.get_list(session, actor.user_id, list_id, lock=True))
            now = self.clock.now()
            # An item already in the asked state is skipped even when its version moved on (bought
            # in the app meanwhile), so one such item no longer stops the rest. Any other stale
            # version still fails the whole call.
            unchanged: list[UUID] = []
            for item, target in zip(stored, targets, strict=True):
                if item.purchased == purchased:
                    unchanged.append(item.id)
                else:
                    self._version(item.version, target.version, item.details.name)
            items = [
                item
                if item.purchased == purchased
                else self._set_purchased(session, actor, item, purchased, now, correlation_id)
                for item in stored
            ]
            # open_count only means something for one list; a batch across lists gets None.
            list_ids = {item.list_id for item in stored}
            open_count = (
                self.store.open_count(session, actor.user_id, next(iter(list_ids)))
                if len(list_ids) == 1
                else None
            )
            return PurchasedBatchResult(
                items=self._item_records(session, actor, items, self._owner_day(now)),
                unchanged_item_ids=unchanged,
                evaluated_on=self._owner_day(now),
                open_count=open_count,
            )

        return self._write(
            actor,
            "set_purchased_many",
            idempotency_key,
            {
                "purchased": purchased,
                "items": [{"item_id": str(t.item_id), "version": t.version} for t in targets],
            },
            execute,
            correlation_id,
            model=PurchasedBatchResult,
            replay=_purchased_batch_replay,
            rebuild=lambda session, record: self._purchased_many_result(session, actor, record),
        )

    def _list_result(self, session: TxSession, actor: Actor, record: ListReplay) -> ListResult:
        stored = self.store.get_list(session, actor.user_id, UUID(record["shopping_list"]["id"]))
        return ListResult(shopping_list=list_record(stored))

    def _item_result(self, session: TxSession, actor: Actor, record: ItemReplay) -> ItemResult:
        """One item with its list's name and open count, as a write answers."""

        today = self._owner_day(self.clock.now())
        item = self.store.get_item(session, actor.user_id, UUID(record["item"]["id"]))
        return ItemResult(
            item=self._one_item_record(session, actor, item, today),
            evaluated_on=today,
            list_name=self.store.get_list(session, actor.user_id, item.list_id).name,
            open_count=self.store.open_count(session, actor.user_id, item.list_id),
        )

    def _purchased_many_result(
        self, session: TxSession, actor: Actor, record: PurchasedBatchReplay
    ) -> PurchasedBatchResult:
        today = self._owner_day(self.clock.now())
        stored = [
            self.store.get_item(session, actor.user_id, UUID(i["id"])) for i in record["items"]
        ]
        list_ids = {item.list_id for item in stored}
        return PurchasedBatchResult(
            items=self._item_records(session, actor, stored, today),
            unchanged_item_ids=[UUID(item_id) for item_id in record["unchanged_item_ids"]],
            evaluated_on=today,
            # open_count only means something for one list; a batch across lists gets None.
            open_count=(
                self.store.open_count(session, actor.user_id, next(iter(list_ids)))
                if len(list_ids) == 1
                else None
            ),
        )

    @staticmethod
    def _bounds(limit: int, offset: int) -> None:
        validate_limit(
            limit, maximum=100, message="invalid shopping page bounds", error=ValidationError
        )
        if not 0 <= offset <= 10000:
            raise ValidationError("invalid shopping page bounds")

    @staticmethod
    def _version(current: int, expected: int, name: str | None = None) -> None:
        if current != expected:
            if name is None:
                raise ConflictError("stale shopping version")
            raise ConflictError(
                "stale shopping version",
                reason="stale_version",
                subject=name,
                subject_kind="shopping_item",
            )
