"""Ask whether one write was recorded, from the idempotency key its client sent with it.

A write that got no answer (the connection dropped) leaves the app unsure whether it happened.
`OperationStatusService.status` answers from the replay record the write left, so the app need
not read the data again and guess. The answer is `recorded`, `in_progress` (a write for the key
holds its lock right now) or `unknown` (no record, which is also what another owner's key is), and
for a recorded write the kind, id and version of the record it made. Never a title, text,
recipient, subject or digest: the replay record holds identifiers only, and the version is read
from the record's own row, owner-filtered.

The operation is one of a closed list, each with the read scope its room asks for, so the call
reveals no more than reading the record would. Only the actor's own keys are ever looked at.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Final, Literal, Protocol
from uuid import UUID

from sidekick.shared.errors import ValidationError
from sidekick.shared.types import (
    MAX_IDEMPOTENCY_KEY_LENGTH,
    MIN_IDEMPOTENCY_KEY_LENGTH,
    Actor,
    TransactionalStore,
)

OperationName = Literal["write_journal_entry", "decide_communication_draft"]
OperationState = Literal["recorded", "unknown", "in_progress"]
RecordKind = Literal["journal_entry", "communication_draft"]

# The read scopes of the two rooms. A test keeps them equal to what the rooms' own reads require.
JOURNAL_READ_SCOPE: Final = "journal:read"
COMMUNICATIONS_READ_SCOPE: Final = "communications:read"


@dataclass(frozen=True, slots=True)
class StoredOperation:
    """One idempotency record a write leaves: the operation name it is stored under and the
    suffix its key gets (a write that makes two records keys each of them off the client's key)."""

    operation: str
    key_suffix: str = ""


@dataclass(frozen=True, slots=True)
class OperationSpec:
    scope: str
    # In the order the write takes them; the last one's replay record names the record it made.
    stages: tuple[StoredOperation, ...]
    kind: RecordKind
    id_field: str


OPERATIONS: Final[dict[str, OperationSpec]] = {
    # `write_journal_entry` saves a source and its entry in one transaction, one record each.
    "write_journal_entry": OperationSpec(
        JOURNAL_READ_SCOPE,
        (
            StoredOperation("create_journal_source", ":source"),
            StoredOperation("create_manual_journal_entry", ":entry"),
        ),
        "journal_entry",
        "entry_id",
    ),
    "decide_communication_draft": OperationSpec(
        COMMUNICATIONS_READ_SCOPE,
        (StoredOperation("decide_communication_draft"),),
        "communication_draft",
        "id",
    ),
}


@dataclass(frozen=True, slots=True)
class ResultRef:
    """The record a write made: its kind and id, and its version as it reads now (None when the
    record is gone)."""

    kind: RecordKind
    id: UUID
    version: int | None


@dataclass(frozen=True, slots=True)
class OperationStatus:
    status: OperationState
    result_ref: ResultRef | None = None


class OperationStatusStore(TransactionalStore, Protocol):
    def read_state(
        self, owner_id: UUID, stages: tuple[tuple[str, str], ...]
    ) -> tuple[OperationState, dict[str, Any] | None]:
        """The state of a write that took these (operation, key) records, and its last record."""
        ...

    def record_version(self, owner_id: UUID, kind: RecordKind, record_id: UUID) -> int | None:
        """The version of the owner's record, or None when there is no such record of theirs."""
        ...


class OperationStatusService:
    def __init__(self, store: OperationStatusStore) -> None:
        self._store = store

    def status(self, actor: Actor, *, operation: str, idempotency_key: str) -> OperationStatus:
        spec = OPERATIONS.get(operation)
        if spec is None:
            raise ValidationError("unknown operation")
        if not MIN_IDEMPOTENCY_KEY_LENGTH <= len(idempotency_key) <= MAX_IDEMPOTENCY_KEY_LENGTH:
            raise ValidationError("invalid idempotency key")
        actor.require(spec.scope)
        stages = tuple(
            (stage.operation, idempotency_key + stage.key_suffix) for stage in spec.stages
        )
        state, record = self._store.read_state(actor.user_id, stages)
        if state != "recorded" or record is None:
            return OperationStatus("unknown" if state == "recorded" else state)
        try:
            record_id = UUID(str(record[spec.id_field]))
        except (KeyError, ValueError):
            # A record that names no record is not a write the caller can build on.
            return OperationStatus("unknown")
        version = self._store.record_version(actor.user_id, spec.kind, record_id)
        return OperationStatus("recorded", ResultRef(spec.kind, record_id, version))
