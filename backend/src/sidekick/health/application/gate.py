"""The checks every health operation passes, in the transaction that acts (ADR-018, section 5).

An upload locks the consent row before it writes, and a withdrawal locks the same row before it
deletes, so one of the two comes first and the other sees it.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sidekick.health.application.guard import GuardService
from sidekick.health.application.ports import ConsentStore
from sidekick.health.domain.categories import Purpose
from sidekick.health.domain.consent import Consent
from sidekick.shared.errors import ConflictError
from sidekick.shared.types import TxSession

SeenSequence = tuple[UUID, int]
"""An instance id and the highest deletion sequence a phone has seen of it."""


@dataclass(frozen=True, slots=True)
class GuardSummary:
    instance_id: UUID
    sequence: int
    file_ok: bool


class HealthGate:
    def __init__(self, store: ConsentStore, guard: GuardService) -> None:
        self._store = store
        self._guard = guard

    def begin(self, seen: SeenSequence | None = None) -> None:
        """Compare with the guard file first; a phone that has seen more holds the data."""

        self._guard.reconcile()
        if seen is not None:
            self._guard.phone_has_seen(*seen)

    def summary(self, session: TxSession) -> GuardSummary:
        return GuardSummary(*self._guard.info(session))

    def current_guard(self) -> GuardSummary:
        return self._store.transaction(self.summary)

    def held(self, session: TxSession, owner_id: UUID) -> bool:
        return self._guard.held(session, owner_id)

    def refuse_held(self, session: TxSession, owner_id: UUID) -> None:
        if self.held(session, owner_id):
            raise ConflictError(reason="held")

    def require_upload(
        self,
        session: TxSession,
        owner_id: UUID,
        purpose: Purpose,
        *,
        device_id: UUID,
        consent_id: UUID,
    ) -> Consent:
        """The consent an upload was queued under, locked; else `consent_changed`, and the
        phone drops the upload."""

        self.refuse_held(session, owner_id)
        consent = self._store.consent(session, owner_id, purpose, lock=True)
        if (
            consent is None
            or consent.consent_id != consent_id
            or consent.device_id != device_id
            or not consent.allows_writing
        ):
            raise ConflictError(reason="consent_changed")
        return consent

    def require_consent(
        self, session: TxSession, owner_id: UUID, purpose: Purpose, *, lock: bool = False
    ) -> Consent:
        """A consent to the current text, else `not_shared`, which says nothing about data."""

        consent = self._store.consent(session, owner_id, purpose, lock=lock)
        if consent is None or not consent.current:
            raise ConflictError(reason="not_shared")
        return consent

    def require_claude_consent(
        self, session: TxSession, owner_id: UUID, purpose: Purpose
    ) -> Consent:
        """Claude's own consent, on and not paused; else `not_shared`. Locked, so that a
        withdrawal comes before what follows or waits until it is done."""

        consent = self.require_consent(session, owner_id, purpose, lock=True)
        if not consent.allows_writing:
            raise ConflictError(reason="not_shared")
        return consent
