"""What the health services ask of the storage of consents, holds and the deletion record."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import date, datetime
from typing import Protocol
from uuid import UUID

from sidekick.health.domain.categories import Category, Purpose
from sidekick.health.domain.consent import Consent
from sidekick.health.domain.guard import Deletion
from sidekick.health.domain.records import CheckinRow, DaySummary
from sidekick.shared.types import AuditingStore, IdempotentStore, TransactionalStore, TxSession


class ConsentStore(TransactionalStore, AuditingStore, IdempotentStore, Protocol):
    def consent(
        self, session: TxSession, owner_id: UUID, purpose: Purpose, *, lock: bool = False
    ) -> Consent | None: ...
    def consents(self, session: TxSession, owner_id: UUID) -> list[Consent]: ...
    def save_consent(self, session: TxSession, owner_id: UUID, consent: Consent) -> None: ...
    def remove_consent(
        self,
        session: TxSession,
        owner_id: UUID,
        purpose: Purpose,
        *,
        granted_by: datetime | None = None,
    ) -> None: ...
    def consent_owners(self, session: TxSession) -> set[UUID]: ...
    def paused(self, session: TxSession) -> list[tuple[UUID, Purpose]]:
        """Every owner's paused consents."""
        ...

    def held(self, session: TxSession, owner_id: UUID) -> bool: ...
    def hold(self, session: TxSession, owner_id: UUID, reason: str, at: datetime) -> None: ...
    def release(self, session: TxSession, owner_id: UUID) -> None: ...
    def lock_guard(self, session: TxSession) -> None: ...
    def guard(self, session: TxSession) -> tuple[UUID, int] | None: ...
    def create_guard(self, session: TxSession, instance_id: UUID, sequence: int) -> None: ...
    def next_sequence(self, session: TxSession) -> int: ...
    def raise_sequence(self, session: TxSession, sequence: int) -> None: ...
    def deletions(self, session: TxSession) -> list[Deletion]: ...
    def add_deletion(self, session: TxSession, deletion: Deletion) -> None: ...
    def prune_deletions(self, session: TxSession, before: datetime) -> None: ...


class SummaryStore(ConsentStore, Protocol):
    def save_day(
        self,
        session: TxSession,
        owner_id: UUID,
        category: Category,
        summary: DaySummary,
        *,
        stored_at: datetime,
        consent_id: UUID,
    ) -> None:
        """Keep the row of the later reading when the day is already stored."""
        ...

    def days(
        self, session: TxSession, owner_id: UUID, category: Category, first: date, last: date
    ) -> Sequence[DaySummary]: ...


class CheckinStore(TransactionalStore, IdempotentStore, Protocol):
    def replace(
        self,
        session: TxSession,
        owner_id: UUID,
        *,
        day: date,
        slot: str,
        instrument_id: str,
        instrument_version: int,
        answers: Mapping[str, int],
        stored_at: datetime,
        consent_id: UUID,
    ) -> None:
        """The answers of one instrument for one day and part of the day, replacing earlier
        ones."""
        ...

    def answers(
        self, session: TxSession, owner_id: UUID, first: date, last: date
    ) -> Sequence[CheckinRow]: ...
