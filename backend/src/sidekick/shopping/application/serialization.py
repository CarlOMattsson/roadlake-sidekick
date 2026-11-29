"""Shopping records and replay references as the use cases hand them out."""

from collections.abc import Mapping
from dataclasses import asdict
from datetime import date
from uuid import UUID

from sidekick.shared.replay import IdRecord
from sidekick.shopping.application.schemas import ItemRecord, ListRecord, OfferInput
from sidekick.shopping.domain import DETAIL_FIELDS, ShoppingItem, ShoppingList


def ref(record_id: UUID) -> IdRecord:
    return {"id": str(record_id)}


def list_record(shopping_list: ShoppingList) -> ListRecord:
    return ListRecord.model_validate(shopping_list, from_attributes=True)


def item_record(item: ShoppingItem, on_date: date, names: Mapping[UUID, str]) -> ItemRecord:
    details = item.details
    offer = None if details.offer is None else OfferInput.model_validate(asdict(details.offer))
    recipient = details.recipient_contact_id
    return ItemRecord(
        **{key: getattr(details, key) for key in DETAIL_FIELDS},
        id=item.id,
        list_id=item.list_id,
        purchased=item.purchased,
        purchased_at=item.purchased_at,
        version=item.version,
        created_at=item.created_at,
        updated_at=item.updated_at,
        offer=offer,
        offer_status="none" if details.offer is None else details.offer.status(on_date),
        recipient_contact_name=names.get(recipient) if recipient is not None else None,
    )
