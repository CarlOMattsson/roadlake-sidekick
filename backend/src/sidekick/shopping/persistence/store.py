"""Concrete shopping tables and owner-filtered PostgreSQL operations."""

from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from sidekick.contacts.persistence import ContactStore
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.persistence.models import ContactRow
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shopping.domain import PurchaseChange, ShoppingItem, ShoppingList
from sidekick.shopping.persistence.mappers import (
    apply_item,
    apply_list,
    item_from_row,
    item_row,
    list_from_row,
    list_row,
    purchase_change_row,
)
from sidekick.shopping.persistence.rows import ShoppingItemRow, ShoppingListRow


def _list_row(
    session: Session, owner: UUID, list_id: UUID, *, lock: bool = False
) -> ShoppingListRow:
    statement = select(ShoppingListRow).where(
        ShoppingListRow.id == list_id, ShoppingListRow.owner_id == owner
    )
    row = session.scalar(statement.with_for_update() if lock else statement)
    if row is None:
        raise NotFoundError("shopping list not found")
    return row


def _item_row(session: Session, owner: UUID, item_id: UUID) -> ShoppingItemRow:
    # A trashed item is hidden everywhere, so edits to it fail as not found until restored.
    row = session.scalar(
        select(ShoppingItemRow)
        .where(
            ShoppingItemRow.id == item_id,
            ShoppingItemRow.owner_id == owner,
            ShoppingItemRow.trashed_at.is_(None),
        )
        .with_for_update()
    )
    if row is None:
        raise NotFoundError("shopping item not found")
    return row


class ShoppingStore(StoreBase):
    """Owner-filtered shopping reads and writes, over the shared session and idempotency."""

    @staticmethod
    def ensure_contact_unlinked(session: Session, owner: UUID, contact_id: UUID) -> None:
        # Serialize deletion with recipient validation, then explain the FK refusal.
        contact = session.scalar(
            select(ContactRow)
            .where(
                ContactRow.id == contact_id,
                ContactRow.owner_id == owner,
            )
            .with_for_update()
        )
        if (
            contact is not None
            and session.scalar(
                select(ShoppingItemRow.id)
                .where(
                    ShoppingItemRow.owner_id == owner,
                    ShoppingItemRow.recipient_contact_id == contact_id,
                )
                .limit(1)
            )
            is not None
        ):
            raise ConflictError(
                "unlink shopping gift recipients before removing contact; a shopping item in "
                "the trash may still name this contact, so restore or change that item first"
            )

    @staticmethod
    def get_list(
        session: Session, owner: UUID, list_id: UUID, *, lock: bool = False
    ) -> ShoppingList:
        return list_from_row(_list_row(session, owner, list_id, lock=lock))

    @staticmethod
    def get_item(session: Session, owner: UUID, item_id: UUID) -> ShoppingItem:
        return item_from_row(_item_row(session, owner, item_id))

    @staticmethod
    def add_list(session: Session, shopping_list: ShoppingList) -> None:
        session.add(list_row(shopping_list))
        session.flush()

    @staticmethod
    def save_list(session: Session, shopping_list: ShoppingList) -> None:
        row = _list_row(session, shopping_list.owner_id, shopping_list.id, lock=True)
        apply_list(row, shopping_list)

    @staticmethod
    def add_item(session: Session, item: ShoppingItem) -> None:
        session.add(item_row(item))

    @staticmethod
    def save_item(session: Session, item: ShoppingItem) -> None:
        apply_item(_item_row(session, item.owner_id, item.id), item)

    @staticmethod
    def add_purchase_change(session: Session, change: PurchaseChange) -> None:
        session.add(purchase_change_row(change))

    @staticmethod
    def list_lists(
        session: Session, owner: UUID, *, include_archived: bool, offset: int, limit: int
    ) -> list[ShoppingList]:
        """The owner's lists, oldest first, from `offset`; at most `limit` rows."""

        query = select(ShoppingListRow).where(ShoppingListRow.owner_id == owner)
        if not include_archived:
            query = query.where(ShoppingListRow.archived.is_(False))
        rows = session.scalars(
            query.order_by(ShoppingListRow.created_at, ShoppingListRow.id)
            .offset(offset)
            .limit(limit)
        )
        return [list_from_row(row) for row in rows]

    @staticmethod
    def list_items(
        session: Session,
        owner: UUID,
        list_id: UUID,
        *,
        store_name: str | None,
        offset: int,
        limit: int,
    ) -> list[ShoppingItem]:
        """Untrashed items of one list, oldest first, from `offset`; at most `limit` rows.

        `store_name` keeps the items whose store equals it, ignoring case, plus the items with
        no store; None keeps every item.
        """

        conditions = [
            ShoppingItemRow.owner_id == owner,
            ShoppingItemRow.list_id == list_id,
            ShoppingItemRow.trashed_at.is_(None),
        ]
        if store_name is not None:
            conditions.append(
                or_(
                    ShoppingItemRow.store.is_(None),
                    func.lower(ShoppingItemRow.store) == store_name.lower(),
                )
            )
        rows = session.scalars(
            select(ShoppingItemRow)
            .where(*conditions)
            .order_by(ShoppingItemRow.created_at, ShoppingItemRow.id)
            .offset(offset)
            .limit(limit)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def open_items(session: Session, owner: UUID, list_id: UUID) -> list[ShoppingItem]:
        """Unpurchased, untrashed items of the list, oldest first."""

        rows = session.scalars(
            select(ShoppingItemRow)
            .where(
                ShoppingItemRow.owner_id == owner,
                ShoppingItemRow.list_id == list_id,
                ShoppingItemRow.purchased.is_(False),
                ShoppingItemRow.trashed_at.is_(None),
            )
            .order_by(ShoppingItemRow.created_at, ShoppingItemRow.id)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def purchased_items(
        session: Session, owner: UUID, list_id: UUID, *, limit: int
    ) -> list[ShoppingItem]:
        """Purchased, untrashed items of the list, most recently bought first; at most `limit`."""

        rows = session.scalars(
            select(ShoppingItemRow)
            .where(
                ShoppingItemRow.owner_id == owner,
                ShoppingItemRow.list_id == list_id,
                ShoppingItemRow.purchased.is_(True),
                ShoppingItemRow.trashed_at.is_(None),
            )
            .order_by(
                ShoppingItemRow.purchased_at.desc().nulls_last(),
                ShoppingItemRow.created_at.desc(),
                ShoppingItemRow.id,
            )
            .limit(limit)
        )
        return [item_from_row(row) for row in rows]

    @staticmethod
    def has_active_contact(session: Session, owner: UUID, contact_id: UUID) -> bool:
        """Whether the owner has this live (not archived, not trashed) contact; the row is
        share-locked against deletion."""

        return (
            session.scalar(
                select(ContactRow.id)
                .where(
                    ContactRow.id == contact_id,
                    ContactRow.owner_id == owner,
                    ContactRow.archived.is_(False),
                    ContactRow.trashed_at.is_(None),
                )
                .with_for_update(read=True)
            )
            is not None
        )

    @staticmethod
    def contact_display_names(
        session: Session, owner: UUID, contact_ids: tuple[UUID, ...]
    ) -> dict[UUID, tuple[str, bool]]:
        """Display name and archived flag of the owner's Contacts that are not in the trash."""

        return ContactStore.contact_display_names(session, owner, contact_ids)

    @staticmethod
    def open_count(session: Session, owner: UUID, list_id: UUID) -> int:
        """Unpurchased, untrashed items of the list, counted in one query after this write."""

        session.flush()
        count = session.scalar(
            select(func.count())
            .select_from(ShoppingItemRow)
            .where(
                ShoppingItemRow.owner_id == owner,
                ShoppingItemRow.list_id == list_id,
                ShoppingItemRow.purchased.is_(False),
                ShoppingItemRow.trashed_at.is_(None),
            )
        )
        return int(count or 0)

    @staticmethod
    def open_counts(session: Session, owner: UUID, list_ids: list[UUID]) -> dict[UUID, int]:
        """Unpurchased, untrashed items per list for the given lists, in one grouped query.
        Lists without open items are absent from the result."""

        if not list_ids:
            return {}
        rows = session.execute(
            select(ShoppingItemRow.list_id, func.count())
            .where(
                ShoppingItemRow.owner_id == owner,
                ShoppingItemRow.list_id.in_(list_ids),
                ShoppingItemRow.purchased.is_(False),
                ShoppingItemRow.trashed_at.is_(None),
            )
            .group_by(ShoppingItemRow.list_id)
        ).all()
        return {list_id: int(count) for list_id, count in rows}
