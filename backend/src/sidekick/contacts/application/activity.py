"""Recording a Contact command in the activity history, when a ledger is wired in."""

from collections.abc import Mapping
from datetime import datetime

from sidekick.contacts.domain.activity import ContactActivityRecorder
from sidekick.contacts.domain.contact import Contact
from sidekick.shared.types import Actor, TxSession


def record_contact_activity(
    ledger: ContactActivityRecorder | None,
    session: TxSession,
    *,
    contact: Contact,
    operation: str,
    actor: Actor,
    occurred_at: datetime,
    correlation_id: str | None,
    evidence: Mapping[str, object] | None = None,
) -> None:
    """One activity entry for `operation` on `contact`, in the command's own transaction.

    `evidence` holds field names and ids, never the values of a Contact's fields.
    """

    if ledger is None:
        return
    ledger.record_contact(
        session,
        contact=contact,
        operation=operation,
        actor_id=actor.user_id,
        actor_type="user",
        occurred_at=occurred_at,
        correlation_id=correlation_id,
        evidence=evidence,
    )
