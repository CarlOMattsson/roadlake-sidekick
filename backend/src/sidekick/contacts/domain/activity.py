"""The port a Contact command records its user-visible activity through.

Contact use cases depend on this protocol, not on the activity application layer; the
composition root injects the activity ledger, which satisfies it.
"""

from collections.abc import Mapping
from datetime import datetime
from typing import Protocol
from uuid import UUID

from sidekick.shared.types import TxSession

from .contact import Contact


class ContactActivityRecorder(Protocol):
    """Records one Contact command in the activity history, inside the command's transaction."""

    def record_contact(
        self,
        session: TxSession,
        /,
        *,
        contact: Contact,
        operation: str,
        actor_id: UUID,
        actor_type: str,
        occurred_at: datetime,
        correlation_id: str | None = None,
        evidence: Mapping[str, object] | None = None,
    ) -> UUID: ...
