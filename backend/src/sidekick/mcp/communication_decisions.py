"""The decision tickets of a reply draft: what the app may ask the owner to decide, and its proof.

A ticket is given for one decision about one draft as it reads now, bound to the digest of what the
app shows. One for `approve` does not revoke, and one for another text is worth nothing.
"""

from __future__ import annotations

from typing import Final

from sidekick.communications.delivery import DraftView
from sidekick.communications.delivery_service import WRITE_SCOPE, decisions_for
from sidekick.communications.domain import ItemState, draft_digest
from sidekick.mcp.decision_ticket import TicketEntry, decision_action
from sidekick.shared.types import Actor

DECIDE_TOOL: Final = "decide_communication_draft"


def decision_entries(actor: Actor, view: DraftView, item_state: ItemState) -> list[TicketEntry]:
    """One entry for each decision the owner can make now; none for one who may only read."""

    if WRITE_SCOPE not in actor.scopes:
        return []
    digest = draft_digest(view.draft)
    return [
        TicketEntry(decision_action(DECIDE_TOOL, decision.value), str(view.draft.id), digest)
        for decision in decisions_for(view, item_state)
    ]
