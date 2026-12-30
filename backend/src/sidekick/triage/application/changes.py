"""What changed since a marker, for an open app to know when to read again.

The source is the audit trail, which every write leaves a row in. Only ids and the kind of record
are answered, and only of the kinds the session may read. The poll looks a little before the
marker, so a write that committed late is not missed, and stays silent when it finds only what it
found the last time.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final
from uuid import UUID

from sidekick.shared.errors import InvalidInputError, PermissionDeniedError
from sidekick.shared.types import Actor, Clock, CursorCodec, TxSession
from sidekick.triage.application.ports import ChangeEvent, TriageStorePort

OVERLAP: Final = timedelta(seconds=10)
MAX_CHANGES: Final = 50
_QUERY: Final = "triage:changes:v1"
_SCAN_LIMIT: Final = 500

# The audit target types an app may ask about, and the scope that reads each. A kind that is not
# here is never answered.
_KINDS_BY_SCOPE: Final[dict[str, tuple[str, ...]]] = {
    "tasks:read": (
        "task",
        "step",
        "action",
        "task_contact",
        "task_board",
        "external_reference",
        "triage_run",
        "triage_item",
    ),
    "projects:read": ("project", "process", "domain", "project_contact", "saved_view"),
    "contacts:read": ("contact", "contact_alias"),
    "journal:read": (
        "journal_entry",
        "journal_draft",
        "journal_source",
        "journal_summary",
        "journal_attachment",
    ),
    "shopping:read": ("shopping", "shopping_item"),
    "priorities:read": ("priority",),
    "communications:read": ("communication_item", "communication_draft"),
    "library:read": ("library_item", "library_page"),
}
# A link between a Contact and a Task or Project is audited with the Contact's id.
_CARRIES_CONTACT_ID: Final = ("task_contact", "project_contact")
KIND_SCOPES: Final[dict[str, frozenset[str]]] = {
    kind: frozenset(
        {scope, "contacts:read"} if kind in _CARRIES_CONTACT_ID else {scope},
    )
    for scope, kinds in _KINDS_BY_SCOPE.items()
    for kind in kinds
}
_READ_SCOPES: Final = frozenset(scope for needed in KIND_SCOPES.values() for scope in needed)


@dataclass(frozen=True, slots=True)
class Changes:
    cursor: str
    kinds: tuple[str, ...] = ()
    ids: tuple[UUID, ...] = ()
    resync: bool = False
    """More changed than is listed: read everything again."""


def _fingerprint(events: list[ChangeEvent]) -> str:
    joined = ",".join(sorted(str(event.id) for event in events))
    return hashlib.sha256(joined.encode()).hexdigest()[:16]


class TriageChangesService:
    def __init__(self, store: TriageStorePort, clock: Clock, cursor_codec: CursorCodec) -> None:
        self.store = store
        self.clock = clock
        self.cursor_codec = cursor_codec

    def poll(self, actor: Actor, cursor: str | None = None) -> Changes:
        """The kinds and ids changed since `cursor`; the first call only hands out a cursor."""

        # A session that may read none of the kinds has nothing to poll.
        if not actor.scopes & _READ_SCOPES:
            raise PermissionDeniedError
        since, seen = self._decode(actor.user_id, cursor)
        now = self.clock.now()

        def read(session: TxSession) -> list[ChangeEvent]:
            start = (since or now) - OVERLAP
            return self.store.changes_since(session, actor.user_id, start, _SCAN_LIMIT + 1)

        events = self.store.transaction(read)
        full = len(events) > _SCAN_LIMIT
        visible = [
            event
            for event in events
            if (needed := KIND_SCOPES.get(event.target_type)) is not None and needed <= actor.scopes
        ]
        window = [event for event in visible if event.occurred_at > now - OVERLAP]
        marker = self.cursor_codec.encode_position(
            actor.user_id, f"{now.isoformat()}|{_fingerprint(window)}", _QUERY
        )
        if since is None:
            return Changes(marker)
        newer = any(event.occurred_at > since for event in visible)
        if not full and not newer and _fingerprint(visible) == seen:
            return Changes(marker)
        ids = tuple(dict.fromkeys(event.target_id for event in visible))
        return Changes(
            cursor=marker,
            kinds=tuple(sorted({event.target_type for event in visible})),
            ids=ids[:MAX_CHANGES],
            resync=full or len(ids) > MAX_CHANGES,
        )

    def _decode(self, owner_id: UUID, cursor: str | None) -> tuple[datetime | None, str]:
        token = self.cursor_codec.decode_position(owner_id, cursor, _QUERY)
        if token is None:
            return None, ""
        moment, _, seen = token.partition("|")
        try:
            return datetime.fromisoformat(moment), seen
        except ValueError as error:
            raise InvalidInputError("invalid pagination cursor") from error
