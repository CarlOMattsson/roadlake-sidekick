"""The decision tickets of a reply draft: what the app may ask the owner to decide, and its proof.

A ticket is given for one decision about one draft as it reads now, bound to the digest of what the
app shows. One for `approve` does not revoke, and one for another text is worth nothing.
"""

from __future__ import annotations

from typing import Annotated, Final, Literal

from pydantic import Field

from sidekick.communications.delivery import DraftView
from sidekick.communications.delivery_service import (
    WRITE_SCOPE,
    Decision,
    decisions_for,
    needs_newer_client,
)
from sidekick.communications.domain import ItemState, draft_digest
from sidekick.mcp.decision_ticket import TicketEntry, decision_action
from sidekick.shared.types import Actor

DECIDE_TOOL: Final = "decide_communication_draft"


ShowsDigest = Annotated[
    Literal["v3"] | None,
    Field(description="App only. Never write it."),
]
"""The newest digest version the calling app says it can show in full (attachments and delivery
mode). It is an argument of the call, since not every host passes the request `_meta` on, and it
is never stored: it opens a ticket for that answer only, and a model sees no ticket."""


def decision_entries(
    actor: Actor, view: DraftView, item_state: ItemState, shows_digest: str | None
) -> list[TicketEntry]:
    """One entry for each decision the owner can make now; none for one who may only read, and
    none to approve for an app that cannot show all of the reply."""

    if WRITE_SCOPE not in actor.scopes:
        return []
    digest = draft_digest(view.draft)
    outdated = needs_newer_client(view.draft, shows_digest)
    return [
        TicketEntry(decision_action(DECIDE_TOOL, decision.value), str(view.draft.id), digest)
        for decision in decisions_for(view, item_state)
        if not (outdated and decision is Decision.APPROVE)
    ]
