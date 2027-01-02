"""The use cases of the open view: the page reports and clears it, Claude reads it.

The report holds ids only. A read resolves each id under the caller's own scopes through the use
case of its kind, so titles and versions are the current ones. A record the caller may not read, or
that is not there, is answered as withheld: present, with its kind and nothing else, so the answer
does not tell those two apart. The read changes nothing and hands out nothing that approves.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol
from uuid import UUID

from sidekick.open_view.domain import (
    READ_SCOPES,
    SEEN_LIFETIME,
    ObjectKind,
    OpenObject,
    OpenView,
    Room,
    SeenView,
    View,
)
from sidekick.shared.auth import RUNNER_SCOPES
from sidekick.shared.errors import NotFoundError, PermissionDeniedError
from sidekick.shared.types import Actor, Clock, TransactionalStore, TxSession

# The title and version of one record, read with the scopes of the actor.
RecordReader = Callable[[Actor, UUID], tuple[str, int]]


class OpenViewStore(TransactionalStore, Protocol):
    def put(
        self, session: TxSession, owner_id: UUID, session_id: UUID, view: OpenView, now: datetime
    ) -> None:
        """Overwrite the session's row; nothing is written for a session that was revoked."""
        ...

    def remove(self, session: TxSession, session_id: UUID) -> None: ...

    def latest(
        self, session: TxSession, owner_id: UUID, *, seen_after: datetime, now: datetime
    ) -> SeenView | None:
        """The owner's most recently seen view of a session that still signs in."""
        ...

    def remove_seen_before(self, session: TxSession, before: datetime) -> int: ...


@dataclass(frozen=True, slots=True)
class OpenRecord:
    """A record that is open or marked. Withheld: `id`, `title` and `version` are empty."""

    kind: ObjectKind
    id: UUID | None = None
    title: str | None = None
    version: int | None = None

    @property
    def withheld(self) -> bool:
        return self.id is None


@dataclass(frozen=True, slots=True)
class OpenViewLook:
    room: Room
    view: View
    seen_seconds_ago: int
    object: OpenRecord | None
    marked: tuple[OpenRecord, ...]


class OpenViewService:
    def __init__(
        self,
        store: OpenViewStore,
        clock: Clock,
        readers: Mapping[ObjectKind, RecordReader],
    ) -> None:
        self.store = store
        self._clock = clock
        self._readers = readers

    def report(self, owner_id: UUID, session_id: UUID, view: OpenView) -> None:
        """What a signed-in page has open now. A task marked twice is kept once."""

        marked = tuple(dict.fromkeys(view.marked_task_ids))
        stored = OpenView(view.room, view.view, view.object, marked)
        now = self._clock.now()
        self.store.transaction(
            lambda session: self.store.put(session, owner_id, session_id, stored, now)
        )

    def clear(self, session_id: UUID) -> None:
        self.store.transaction(lambda session: self.store.remove(session, session_id))

    def look(self, actor: Actor) -> OpenViewLook | None:
        """What the owner's page has open, or `None` when nothing was seen recently.

        It is what the owner looks at, so no automation or AI step is told.
        """

        if actor.scopes & RUNNER_SCOPES:
            raise PermissionDeniedError("not for automations", reason="run_session")
        if not actor.scopes.intersection(READ_SCOPES):
            raise PermissionDeniedError(f"one of {', '.join(READ_SCOPES)} is required")
        now = self._clock.now()
        seen = self.store.transaction(
            lambda session: self.store.latest(
                session, actor.user_id, seen_after=now - SEEN_LIFETIME, now=now
            )
        )
        if seen is None:
            return None
        view = seen.view
        return OpenViewLook(
            room=view.room,
            view=view.view,
            seen_seconds_ago=max(0, int((now - seen.seen_at).total_seconds())),
            object=None if view.object is None else self._read(actor, view.object),
            marked=tuple(
                self._read(actor, OpenObject("task", task_id)) for task_id in view.marked_task_ids
            ),
        )

    def _read(self, actor: Actor, wanted: OpenObject) -> OpenRecord:
        try:
            title, version = self._readers[wanted.kind](actor, wanted.id)
        except (NotFoundError, PermissionDeniedError):
            return OpenRecord(wanted.kind)
        return OpenRecord(wanted.kind, wanted.id, title, version)

    def prune(self) -> int:
        """Delete every row that is too old to be read, of any owner; returns how many went."""

        before = self._clock.now() - SEEN_LIFETIME
        return self.store.transaction(
            lambda session: self.store.remove_seen_before(session, before)
        )
