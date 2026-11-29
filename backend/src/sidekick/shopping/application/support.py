"""What every shopping use case shares: the store, the clock, idempotent writes, audit,
recipient names and the purchase of one item."""

import logging
from collections.abc import Callable, Iterable
from dataclasses import replace
from datetime import date, datetime, tzinfo
from uuid import UUID, uuid4

from pydantic import BaseModel

from sidekick.shared.config import DEFAULT_OWNER_TIMEZONE, parse_owner_timezone
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.idempotent_operation import run_idempotent_model_operation
from sidekick.shared.observability import TelemetryPort
from sidekick.shared.types import Actor, Clock, TxSession, new_uuid7
from sidekick.shopping.application.schemas import ItemRecord
from sidekick.shopping.application.serialization import item_record
from sidekick.shopping.application.store import ShoppingStore
from sidekick.shopping.domain import ItemDetails, PurchaseChange, ShoppingItem, ShoppingList

LOGGER = logging.getLogger("sidekick.shopping")

DEFAULT_OWNER_ZONE = parse_owner_timezone(DEFAULT_OWNER_TIMEZONE)


class ShoppingSupport:
    def __init__(
        self,
        store: ShoppingStore,
        clock: Clock,
        telemetry: TelemetryPort,
        *,
        owner_timezone: tzinfo = DEFAULT_OWNER_ZONE,
    ) -> None:
        self.store, self.clock, self.telemetry = store, clock, telemetry
        self.owner_timezone = owner_timezone

    def _owner_day(self, at: datetime) -> date:
        """The owner's calendar day of an instant: "today" for the pantry, not the UTC date."""

        return at.astimezone(self.owner_timezone).date()

    def _write[R: BaseModel, Rec](
        self,
        actor: Actor,
        operation: str,
        key: str,
        payload: dict[str, object],
        execute: Callable[[TxSession], R],
        correlation_id: str | None,
        *,
        model: type[R],
        replay: Callable[[R], Rec],
        rebuild: Callable[[TxSession, Rec], R],
    ) -> R:
        """Run one idempotent write; only `replay(result)` is kept and `rebuild` re-reads the rest.

        The idempotency record (`Rec`, a TypedDict of the operation) holds identifiers and flags,
        so a retry returns the records as they are now, never a stored copy of their names or
        notes. The store keeps plain JSON, so the result and the record cross it as such.
        """

        actor.require("shopping:write")
        return run_idempotent_model_operation(
            store=self.store,
            telemetry=self.telemetry,
            logger=LOGGER,
            feature="shopping",
            actor_id=actor.user_id,
            operation=operation,
            key=key,
            payload=payload,
            execute=execute,
            correlation_id=correlation_id,
            model=model,
            replay=replay,
            rebuild=rebuild,
        )

    def _recipient_names(
        self, session: TxSession, actor: Actor, contact_ids: Iterable[UUID | None]
    ) -> dict[UUID, str]:
        """Names of the gift recipients in one query. Empty without the contacts:read scope, so a
        session that cannot read Contacts still sees the recipient link, only without the name."""

        if "contacts:read" not in actor.scopes:
            return {}
        wanted = {contact_id for contact_id in contact_ids if contact_id is not None}
        found = self.store.contact_display_names(session, actor.user_id, tuple(wanted))
        return {contact_id: name for contact_id, (name, _archived) in found.items()}

    def _item_records(
        self, session: TxSession, actor: Actor, items: list[ShoppingItem], on_date: date
    ) -> list[ItemRecord]:
        names = self._recipient_names(
            session, actor, (item.details.recipient_contact_id for item in items)
        )
        return [item_record(item, on_date, names) for item in items]

    def _one_item_record(
        self, session: TxSession, actor: Actor, item: ShoppingItem, on_date: date
    ) -> ItemRecord:
        return self._item_records(session, actor, [item], on_date)[0]

    def _set_purchased(
        self,
        session: TxSession,
        actor: Actor,
        item: ShoppingItem,
        purchased: bool,
        now: datetime,
        correlation_id: str | None,
    ) -> ShoppingItem:
        """Move one item to the asked state: save it, add its history row and audit the change."""

        changed = replace(
            item,
            purchased=purchased,
            purchased_at=now if purchased else None,
            version=item.version + 1,
            updated_at=now,
        )
        self.store.save_item(session, changed)
        self.store.add_purchase_change(
            session,
            PurchaseChange(
                id=new_uuid7(),
                owner_id=actor.user_id,
                item_id=item.id,
                purchased=purchased,
                item_version=changed.version,
                changed_at=now,
            ),
        )
        self._audit(
            session,
            actor,
            "shopping.item_purchased" if purchased else "shopping.item_reopened",
            item.id,
            correlation_id,
        )
        return changed

    def _validate_details(self, session: TxSession, actor: Actor, details: ItemDetails) -> None:
        if details.offer is not None and details.offer.checked_on > self._owner_day(
            self.clock.now()
        ):
            raise ValidationError("offer cannot have a future observation date")
        if details.recipient_contact_id is not None:
            actor.require("contacts:read")
            if not self.store.has_active_contact(
                session, actor.user_id, details.recipient_contact_id
            ):
                raise NotFoundError("contact not found")

    def _audit(
        self, session: TxSession, actor: Actor, event: str, target: UUID, correlation_id: str | None
    ) -> None:
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=event,
            outcome="success",
            target_type="shopping",
            target_id=target,
            correlation_id=correlation_id or uuid4().hex,
        )

    @staticmethod
    def _active(shopping_list: ShoppingList) -> None:
        if shopping_list.archived:
            raise ConflictError("shopping list is archived")
