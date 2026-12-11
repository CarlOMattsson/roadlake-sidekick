"""What every library use case shares: the owner's switch, the two scopes and the write envelope.

Reading needs `library:read` and writing `library:write`, and the read scope as well, because a
write answers with the record. Every use case but the settings is refused while the owner has the
library off. Titles, addresses and texts are never logged or audited: an audit record carries an
event and ids, and a replay record holds ids and flags only.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime, tzinfo
from typing import Any, Final, cast
from uuid import UUID

from sidekick.library.application.store import LibraryStore
from sidekick.library.domain.errors import LibraryOffError
from sidekick.library.domain.records import (
    MAX_GUIDE_NOTE_CHARS,
    Author,
    LibrarySettings,
    default_settings,
)
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors import ValidationError
from sidekick.shared.observability import NoopTelemetryAdapter, TelemetryPort
from sidekick.shared.owner_day import day_start
from sidekick.shared.types import UNSET, Actor, Clock, CursorCodec, TxSession, UnsetType
from sidekick.work.domain.ai_spec import clean_text

READ_SCOPE: Final = "library:read"
WRITE_SCOPE: Final = "library:write"


def current_author() -> Author:
    """`you` for a change made in the app, else `claude` (also when unknown)."""

    return Author.YOU if current_change_source() == "you" else Author.CLAUDE


class LibraryUseCases:
    def __init__(
        self,
        store: LibraryStore,
        clock: Clock,
        cursors: CursorCodec,
        zone: tzinfo,
        telemetry: TelemetryPort | None = None,
    ) -> None:
        self.store = store
        self.clock = clock
        self.cursors = cursors
        self.zone = zone
        self.telemetry = telemetry or NoopTelemetryAdapter()

    def today(self) -> datetime:
        """When the owner's day began: the window of the daily caps."""

        return day_start(self.clock.now(), self.zone)

    def require_on(self, session: TxSession, owner_id: UUID) -> LibrarySettings:
        """The owner's settings, or a refusal while the library is off."""

        settings = self.store.get_settings(session, owner_id)
        if settings is None or not settings.enabled:
            raise LibraryOffError
        return settings

    def read[T](self, actor: Actor, operation: Callable[[TxSession], T]) -> T:
        """Run a read of the library in one transaction."""

        actor.require(READ_SCOPE)

        def run(session: TxSession) -> T:
            self.require_on(session, actor.user_id)
            return operation(session)

        return self.store.transaction(run)

    def write[T](
        self,
        actor: Actor,
        name: str,
        *,
        key: str,
        payload: dict[str, Any],
        execute: Callable[[TxSession], dict[str, Any]],
        answer: Callable[[TxSession, dict[str, Any]], T],
        needs_library: bool = True,
    ) -> T:
        """Run a write once per key. `execute` returns ids and flags; `answer` reads the rest.

        A retry runs only `answer`, so it shows the records as they are now.
        """

        actor.require(WRITE_SCOPE)
        actor.require(READ_SCOPE)

        def run(session: TxSession) -> T:
            if needs_library:
                self.require_on(session, actor.user_id)
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation=name,
                key=key,
                payload=payload,
                execute=lambda: execute(session),
                replay=lambda result: result,
            )
            return answer(session, record)

        return self.store.transaction(run)

    def audit(
        self,
        session: TxSession,
        actor: Actor,
        event: str,
        target_type: str,
        target_id: UUID,
        *,
        correlation_id: str | None,
        related_id: UUID | None = None,
    ) -> None:
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=event,
            outcome="success",
            target_type=target_type,
            target_id=target_id,
            related_id=related_id,
            correlation_id=correlation_id,
        )
        self.telemetry.count("sidekick.library.changes", {"kind": event})


class LibrarySettingsService(LibraryUseCases):
    """The owner's switch for the library and for the folder mirror."""

    def get(self, actor: Actor) -> LibrarySettings:
        """The settings, readable while the library is off."""

        actor.require(READ_SCOPE)
        return self.store.transaction(lambda session: self._current(session, actor.user_id))

    def update(
        self,
        actor: Actor,
        *,
        idempotency_key: str,
        expected_version: int | None = None,
        enabled: bool | UnsetType = UNSET,
        vault_mirror: bool | UnsetType = UNSET,
        guide_note: str | UnsetType | None = UNSET,
        correlation_id: str | None = None,
    ) -> LibrarySettings:
        """Change what was sent. Turning the library off keeps everything in it."""

        changes: dict[str, Any] = {}
        if not isinstance(enabled, UnsetType):
            changes["enabled"] = enabled
        if not isinstance(vault_mirror, UnsetType):
            changes["vault_mirror"] = vault_mirror
        if not isinstance(guide_note, UnsetType):
            changes["guide_note"] = _guide_note(guide_note)

        def execute(session: TxSession) -> dict[str, Any]:
            current = self._current(session, actor.user_id)
            changed = {
                name: value for name, value in changes.items() if getattr(current, name) != value
            }
            if changed:
                updated = replace(
                    current, **changed, version=current.version + 1, updated_at=self.clock.now()
                )
                self.store.save_settings(session, updated, expected_version or current.version)
                self.audit(
                    session,
                    actor,
                    "library.settings_updated",
                    "library_settings",
                    actor.user_id,
                    correlation_id=correlation_id,
                )
            return {}

        return self.write(
            actor,
            "update_library_settings",
            key=idempotency_key,
            payload={**changes, "expected_version": expected_version},
            execute=execute,
            answer=lambda session, _: self._current(session, actor.user_id),
            needs_library=False,
        )

    def _current(self, session: TxSession, owner_id: UUID) -> LibrarySettings:
        return self.store.get_settings(session, owner_id) or default_settings(
            owner_id, self.clock.now()
        )


def _guide_note(value: str | None) -> str | None:
    """The owner's own words on how their library is kept, as plain text; empty means none."""

    if value is None:
        return None
    text = clean_text(value, multiline=True).strip()
    if len(text) > MAX_GUIDE_NOTE_CHARS:
        raise ValidationError("guide note is too long")
    return text or None


def id_of(record: dict[str, Any], name: str = "id") -> UUID:
    """The id a replay record holds under `name`."""

    return UUID(cast("str", record[name]))
