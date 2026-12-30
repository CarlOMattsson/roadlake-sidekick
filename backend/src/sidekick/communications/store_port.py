"""What the Communications use cases ask of the store. Every operation is owner-filtered."""

from __future__ import annotations

from collections.abc import Collection, Iterable
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from sidekick.communications.delivery import Delivery
from sidekick.communications.delivery_service import DeliveryStoreProtocol
from sidekick.communications.domain import (
    Attention,
    Draft,
    DraftState,
    Item,
    ItemState,
    LinkNames,
    ReplyTarget,
    Responsibility,
    SourceKind,
)
from sidekick.communications.sources import ContextEntry, Review
from sidekick.communications.turn import TurnFacts, TurnNote
from sidekick.priorities.domain import Tier
from sidekick.shared.types import TxSession


class CommunicationStoreProtocol(DeliveryStoreProtocol, Protocol):
    def record_note(
        self,
        session: TxSession,
        owner_id: UUID,
        item_id: UUID,
        note: TurnNote,
        at: datetime,
        correlation_id: str | None,
    ) -> None: ...
    def turn_facts(
        self,
        session: TxSession,
        owner_id: UUID,
        item_ids: Collection[UUID],
        *,
        given_them: Collection[UUID] = ...,
        deferred: Collection[UUID] = ...,
    ) -> dict[UUID, TurnFacts]: ...
    def drafted_times(
        self, session: TxSession, owner_id: UUID, draft_ids: Iterable[UUID]
    ) -> dict[UUID, datetime]: ...
    def latest_attempts(
        self, session: TxSession, owner_id: UUID, draft_ids: Iterable[UUID]
    ) -> dict[UUID, Delivery]: ...
    def count_live_items(self, session: TxSession, owner_id: UUID) -> int: ...
    def ensure_links(
        self,
        session: TxSession,
        owner_id: UUID,
        contact_id: UUID | None,
        project_id: UUID | None,
        task_id: UUID | None,
    ) -> None: ...
    def link_names(
        self,
        session: TxSession,
        owner_id: UUID,
        contact_ids: Collection[UUID],
        project_ids: Collection[UUID],
        task_ids: Collection[UUID],
    ) -> LinkNames: ...
    def save_item(
        self, session: TxSession, item: Item, expected_version: int | None = None
    ) -> None: ...
    def withdraw_approvals(
        self, session: TxSession, owner_id: UUID, item_id: UUID, now: datetime
    ) -> None: ...
    def list_items(
        self,
        session: TxSession,
        owner_id: UUID,
        *,
        states: Collection[ItemState],
        now: datetime,
        attention: Attention | None,
        responsibility: Responsibility | None,
        contact_id: UUID | None,
        project_id: UUID | None,
        source_kind: SourceKind | None,
        draft_state: DraftState | None,
        after: tuple[datetime, UUID] | None,
        limit: int,
        brought_back: Collection[UUID] = ...,
    ) -> list[Item]: ...
    def priority_tiers(
        self, session: TxSession, owner_id: UUID, item_ids: Iterable[UUID]
    ) -> dict[UUID, Tier]: ...
    def context_counts(
        self, session: TxSession, owner_id: UUID, item_ids: Collection[UUID], now: datetime
    ) -> dict[UUID, int]: ...
    def live_context(
        self, session: TxSession, owner_id: UUID, item_id: UUID, now: datetime
    ) -> list[ContextEntry]: ...
    def reply_target(
        self, session: TxSession, owner_id: UUID, reference_id: UUID
    ) -> ReplyTarget: ...
    def latest_reviews(self, session: TxSession, owner_id: UUID, limit: int) -> list[Review]: ...
    def summary_rows(self, session: TxSession, owner_id: UUID) -> list[Item]: ...
    def count_resolved(self, session: TxSession, owner_id: UUID) -> int: ...
    def open_draft(
        self, session: TxSession, owner_id: UUID, item_id: UUID, *, lock: bool = ...
    ) -> Draft | None: ...
    def open_drafts_of(
        self, session: TxSession, owner_id: UUID, item_ids: Iterable[UUID]
    ) -> list[Draft]: ...
    def drafts_of(
        self, session: TxSession, owner_id: UUID, item_id: UUID, limit: int
    ) -> list[Draft]: ...
    def prune_closed_drafts(
        self, session: TxSession, owner_id: UUID, item_id: UUID, keep: int
    ) -> None: ...
    def changed_since(
        self, session: TxSession, owner_id: UUID, since: datetime, limit: int
    ) -> list[Item]: ...
    def drafts_changed_since(
        self, session: TxSession, owner_id: UUID, since: datetime, now: datetime, limit: int
    ) -> list[Draft]: ...
    def count_ready_drafts(self, session: TxSession, owner_id: UUID, now: datetime) -> int: ...
    def next_step_items(
        self, session: TxSession, owner_id: UUID, *, now: datetime, today: date, limit: int
    ) -> tuple[list[Item], bool]: ...
