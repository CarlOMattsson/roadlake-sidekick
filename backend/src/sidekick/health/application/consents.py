"""Consent, pause, withdrawal, deletion and the answer about held data (ADR-018, sections 4 to 6).

Every change locks the consent row it concerns, so it has a definite order against an upload.
Granting and deleting need scopes that no token and no connector can hold. Each act appends one
audit row with the purpose and nothing else.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date, tzinfo
from typing import Literal
from uuid import UUID, uuid4

from sidekick.health.application.data import HealthData
from sidekick.health.application.gate import GuardSummary, HealthGate, SeenSequence
from sidekick.health.application.guard import GuardService
from sidekick.health.application.ports import ConsentStore
from sidekick.health.application.retention import last_expired_day, today_in
from sidekick.health.domain.categories import (
    Category,
    Purpose,
    storage_purpose,
    stored_category,
)
from sidekick.health.domain.consent import (
    CLAUDE_PURPOSES,
    CONSENT_SCOPE,
    CONSENT_VERSION,
    ERASE_SCOPE,
    READ_SCOPE,
    WRITE_SCOPE,
    Consent,
    require_owner_actor,
)
from sidekick.shared.errors import ConflictError
from sidekick.shared.errors.core import ValidationError
from sidekick.shared.types import Actor, Clock, TxSession


@dataclass(frozen=True, slots=True)
class HeldData:
    newest_day: date | None
    categories: tuple[Category, ...]
    rows: int
    claude: tuple[Purpose, ...]


@dataclass(frozen=True, slots=True)
class Overview:
    consents: dict[Purpose, Consent]
    held: HeldData | None
    guard: GuardSummary


class ConsentService:
    def __init__(
        self,
        store: ConsentStore,
        data: HealthData,
        guard: GuardService,
        clock: Clock,
        zone: tzinfo,
    ) -> None:
        self._store = store
        self._data = data
        self._guard = guard
        self._gate = HealthGate(store, guard)
        self._zone = zone
        self._clock = clock

    def overview(self, actor: Actor, seen: SeenSequence | None = None) -> Overview:
        require_owner_actor(actor, READ_SCOPE)
        self._gate.begin(seen)

        def read(session: TxSession) -> Overview:
            consents = {item.purpose: item for item in self._store.consents(session, actor.user_id)}
            held = None
            if self._gate.held(session, actor.user_id):
                today = today_in(self._clock, self._zone)
                self._data.prune(session, last_expired_day(today))
                held = self._held_data(session, actor.user_id, consents)
            return Overview(consents, held, self._gate.summary(session))

        return self._store.transaction(read)

    def guard_summary(self) -> GuardSummary:
        self._gate.begin()
        return self._gate.current_guard()

    def grant(self, actor: Actor, device_id: UUID, purpose: Purpose, version: int) -> Consent:
        """A yes to the current text: a new `consent_id`, held by this phone."""

        require_owner_actor(actor, CONSENT_SCOPE)
        return self._grant(actor, device_id, purpose, version)

    def claude_sharing(self, actor: Actor) -> frozenset[Purpose]:
        """Which of Claude's two consents are on."""

        require_owner_actor(actor, READ_SCOPE)
        self._gate.begin()
        standing = self._store.transaction(
            lambda session: list(self._store.consents(session, actor.user_id))
        )
        return frozenset(
            item.purpose
            for item in standing
            if item.purpose in CLAUDE_PURPOSES and item.allows_writing
        )

    def claude_paused(self, owner_id: UUID) -> bool:
        """Whether the owner has paused Claude: something is paused and nothing is on."""

        standing = self._store.transaction(
            lambda session: list(self._store.consents(session, owner_id))
        )
        claude = [item for item in standing if item.purpose in CLAUDE_PURPOSES and item.current]
        return bool(claude) and not any(item.allows_writing for item in claude)

    def share_with_claude(
        self,
        actor: Actor,
        purpose: Purpose,
        *,
        on: bool,
        version: int,
        key: str,
        correlation_id: str,
    ) -> None:
        """Turn one of Claude's two consents on or off from the app drawn in Claude.

        The caller is the app-only MCP tool alone, which the server opens with a decision ticket
        the app got together with the text: the owner's own tap (section 4). It can turn on
        nothing but Claude's reading; no category is stored or deleted this way.
        """

        require_owner_actor(actor, WRITE_SCOPE)
        if purpose not in CLAUDE_PURPOSES:
            raise ValidationError("only Claude's access is switched here")
        self._gate.begin()

        def write(session: TxSession) -> None:
            def execute() -> dict[str, bool]:
                if on:
                    # Already on, whoever turned it on: that consent stands as it is.
                    self._store.lock_guard(session)
                    current = self._store.consent(session, actor.user_id, purpose, lock=True)
                    if current is not None and current.allows_writing:
                        self._gate.refuse_held(session, actor.user_id)
                    elif version != CONSENT_VERSION:
                        raise ValidationError("the consent text has changed")
                    else:
                        self._grant_in(session, actor, None, purpose, correlation_id)
                else:
                    self._withdraw(session, actor.user_id, purpose)
                    self._audit(
                        session,
                        actor.user_id,
                        "health.consent_withdrawn",
                        purpose,
                        correlation_id,
                    )
                return {"on": on}

            # A retry of the same tap does nothing more: an "on" sent again after a later "off"
            # leaves it off.
            self._store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="set_health_sharing",
                key=key,
                payload={"part": purpose.value, "on": on, "version": version},
                execute=execute,
                replay=lambda record: record,
            )

        self._store.transaction(write)
        self._guard.flush()

    def _grant(
        self, actor: Actor, device_id: UUID | None, purpose: Purpose, version: int
    ) -> Consent:
        if version != CONSENT_VERSION:
            raise ValidationError("the consent text has changed")
        self._gate.begin()
        return self._store.transaction(
            lambda session: self._grant_in(session, actor, device_id, purpose, None)
        )

    def _grant_in(
        self,
        session: TxSession,
        actor: Actor,
        device_id: UUID | None,
        purpose: Purpose,
        correlation_id: str | None,
    ) -> Consent:
        self._store.lock_guard(session)
        self._gate.refuse_held(session, actor.user_id)
        current = self._store.consent(session, actor.user_id, purpose, lock=True)
        if current is not None and current.allows_writing and current.device_id == device_id:
            return current
        consent = Consent(purpose, uuid4(), CONSENT_VERSION, "active", device_id, self._clock.now())
        self._store.save_consent(session, actor.user_id, consent)
        self._audit(session, actor.user_id, "health.consent_granted", purpose, correlation_id)
        return consent

    def pause(self, actor: Actor, purpose: Purpose, *, paused: bool) -> Consent:
        require_owner_actor(actor, CONSENT_SCOPE)
        self._gate.begin()

        def write(session: TxSession) -> Consent:
            self._store.lock_guard(session)
            self._gate.refuse_held(session, actor.user_id)
            current = self._store.consent(session, actor.user_id, purpose, lock=True)
            if current is None or not current.current:
                raise ConflictError(reason="not_shared")
            consent = replace(current, state="paused" if paused else "active")
            if consent != current:
                self._store.save_consent(session, actor.user_id, consent)
                # A new number, so that an older dump put back is seen to be older.
                self._store.next_sequence(session)
                event = "health.consent_paused" if paused else "health.consent_resumed"
                self._audit(session, actor.user_id, event, purpose)
            return consent

        consent = self._store.transaction(write)
        self._guard.flush()
        return consent

    def withdraw(self, actor: Actor, purpose: Purpose) -> None:
        """End the consent; a category's data is deleted in the same transaction."""

        require_owner_actor(actor, ERASE_SCOPE)
        self._end(actor, purpose)

    def _end(self, actor: Actor, purpose: Purpose) -> None:
        self._gate.begin()

        def write(session: TxSession) -> None:
            self._withdraw(session, actor.user_id, purpose)
            self._audit(session, actor.user_id, "health.consent_withdrawn", purpose)

        self._store.transaction(write)
        self._guard.flush()

    def delete_category(self, actor: Actor, category: Category) -> Consent | None:
        """Delete a category's data and keep collecting, under a new `consent_id`."""

        require_owner_actor(actor, ERASE_SCOPE)
        self._gate.begin()
        purpose = storage_purpose(category)

        def write(session: TxSession) -> Consent | None:
            self._store.lock_guard(session)
            current = self._store.consent(session, actor.user_id, purpose, lock=True)
            self._data.delete_category(session, actor.user_id, category)
            self._guard.record(session, actor.user_id, purpose)
            self._audit(session, actor.user_id, "health.data_deleted", purpose)
            if current is None:
                return None
            renewed = replace(current, consent_id=uuid4())
            self._store.save_consent(session, actor.user_id, renewed)
            return renewed

        renewed = self._store.transaction(write)
        self._guard.flush()
        return renewed

    def answer_held(
        self,
        actor: Actor,
        device_id: UUID,
        answer: Literal["keep", "delete"],
        seen: SeenSequence | None = None,
    ) -> None:
        """The owner's one question after a restore: keep and turn on again, or delete."""

        require_owner_actor(actor, CONSENT_SCOPE if answer == "keep" else ERASE_SCOPE)
        self._gate.begin(seen)

        def write(session: TxSession) -> None:
            # Locked before anything is read: a withdrawal is either done or comes after.
            self._store.lock_guard(session)
            # Refusing for itself alone leaves nothing to answer, and nothing may be changed.
            if self._guard.doubtful:
                raise ConflictError(reason="held")
            if not self._guard.held(session, actor.user_id):
                return
            if answer == "keep":
                self._keep(session, actor.user_id, device_id)
            else:
                self._delete_everything(session, actor.user_id)
            self._store.release(session, actor.user_id)
            # A neutral copy stays held whatever the answer was.
            if self._guard.held(session, actor.user_id):
                raise ConflictError(reason="held")
            if seen is not None:
                current = self._store.guard(session)
                if current is not None and current[0] == seen[0]:
                    self._guard.raise_sequence(session, seen[1])
            event = "health.restore_kept" if answer == "keep" else "health.restore_deleted"
            self._audit(session, actor.user_id, event, None)

        self._store.transaction(write)
        self._guard.flush()

    def _held_data(
        self, session: TxSession, owner_id: UUID, consents: dict[Purpose, Consent]
    ) -> HeldData:
        stored = self._data.stored(session, owner_id)
        return HeldData(
            newest_day=max((item.newest_day for item in stored), default=None),
            categories=tuple(item.category for item in stored),
            rows=sum(item.rows for item in stored),
            claude=tuple(purpose for purpose in consents if stored_category(purpose) is None),
        )

    def _keep(self, session: TxSession, owner_id: UUID, device_id: UUID) -> None:
        """Turn on again what still has data. Claude's access is a yes of its own and is asked
        again, and a category without data is granted again when the owner wants it."""

        kept = {storage_purpose(item.category) for item in self._data.stored(session, owner_id)}
        for consent in self._store.consents(session, owner_id):
            if consent.purpose not in kept:
                self._store.remove_consent(session, owner_id, consent.purpose)
                continue
            self._store.save_consent(
                session, owner_id, replace(consent, consent_id=uuid4(), device_id=device_id)
            )

    def _delete_everything(self, session: TxSession, owner_id: UUID) -> None:
        standing = {item.purpose for item in self._store.consents(session, owner_id)}
        stored = {storage_purpose(i.category) for i in self._data.stored(session, owner_id)}
        for purpose in Purpose:
            if purpose in standing | stored:
                self._withdraw(session, owner_id, purpose)

    def _withdraw(self, session: TxSession, owner_id: UUID, purpose: Purpose) -> None:
        """Accepted also while data is held: it deletes, and keeping never brings it back."""

        self._store.lock_guard(session)
        self._store.consent(session, owner_id, purpose, lock=True)
        self._store.remove_consent(session, owner_id, purpose)
        category = stored_category(purpose)
        if category is not None:
            self._data.delete_category(session, owner_id, category)
        self._guard.record(session, owner_id, purpose, withdrawn=True)

    def _audit(
        self,
        session: TxSession,
        owner_id: UUID,
        event: str,
        purpose: Purpose | None,
        correlation_id: str | None = None,
    ) -> None:
        self._store.append_audit(
            session,
            actor_id=owner_id,
            event=event,
            outcome="success",
            target_type=None if purpose is None else purpose.value,
            correlation_id=correlation_id,
        )
