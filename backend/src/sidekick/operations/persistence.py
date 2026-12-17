"""The idempotency records and record versions the operation status reads, owner-filtered.

Every statement names the owner. The idempotency rows are looked up by (owner, operation, key), so
another owner's key finds nothing and answers as a key that was never used.
"""

from typing import Any
from uuid import UUID

from sqlalchemy import select

from sidekick.operations.application import OperationState, RecordKind
from sidekick.shared.persistence.models import CommunicationDraftRow, JournalEntryRow
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import TxSession


class SqlOperationStatusStore(StoreBase):
    def read_state(
        self, owner_id: UUID, stages: tuple[tuple[str, str], ...]
    ) -> tuple[OperationState, dict[str, Any] | None]:
        # A plain (READ COMMITTED) transaction, so a write that commits after its lock was tried
        # is seen by the row read that follows.
        def read(session: TxSession) -> tuple[OperationState, dict[str, Any] | None]:
            state: OperationState = "unknown"
            record: dict[str, Any] | None = None
            for operation, key in stages:
                state, record = self.idempotency_state(
                    session, actor_id=owner_id, operation=operation, key=key
                )
                if state == "in_progress":
                    break
            return state, record

        return self.transaction(read)

    def record_version(self, owner_id: UUID, kind: RecordKind, record_id: UUID) -> int | None:
        if kind == "journal_entry":
            statement = select(JournalEntryRow.version).where(
                JournalEntryRow.id == record_id, JournalEntryRow.owner_id == owner_id
            )
        else:
            statement = select(CommunicationDraftRow.version).where(
                CommunicationDraftRow.id == record_id, CommunicationDraftRow.owner_id == owner_id
            )
        return self.transaction(lambda session: session.scalar(statement))
