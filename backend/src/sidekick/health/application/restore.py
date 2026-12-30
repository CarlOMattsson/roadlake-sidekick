"""What an import of an older copy may bring back (ADR-018, section 6).

A restored row is dropped when it is past retention or was stored at or before the cut-off of a
recorded deletion of its category (and day). The record is the database's own, the live guard file
and the sealed copy that travelled with the backup; entries name the exporting owner or the
target. Whatever is left is held until the owner answers: restored consent is not consent.
"""

from __future__ import annotations

from collections import Counter
from datetime import tzinfo
from uuid import UUID

from sidekick.health.application.data import HealthData
from sidekick.health.application.guard import GuardService
from sidekick.health.application.ports import ConsentStore
from sidekick.health.application.retention import last_expired_day, today_in
from sidekick.health.domain.categories import Category
from sidekick.health.domain.guard import Deletion, GuardFileError, GuardFiles, GuardState
from sidekick.shared.types import Clock, TxSession

HOLD_RESTORED = "restored"
SUMMARIES = "health_daily_summaries"
CHECKINS = "health_checkin_answers"
CONSENTS = "health_consents"


class HealthRestore:
    def __init__(
        self,
        store: ConsentStore,
        data: HealthData,
        guard: GuardService,
        files: GuardFiles,
        clock: Clock,
        zone: tzinfo,
    ) -> None:
        self._store = store
        self._data = data
        self._guard = guard
        self._files = files
        self._clock = clock
        self._zone = zone

    def written(self) -> None:
        """After the restore's commit: the record goes to the guard file."""

        self._guard.flush()

    def apply(
        self,
        session: TxSession,
        *,
        source_owner_id: UUID,
        target_owner_id: UUID,
        copied: GuardState | None,
    ) -> dict[str, int]:
        """Run in the restore's transaction, after its rows are written. Returns how many rows
        of each collection were not restored after all."""

        self._guard.ensure_row(session)
        before = self._counts(session, target_owner_id)
        today = today_in(self._clock, self._zone)
        self._data.prune(session, last_expired_day(today))
        owners = {source_owner_id, target_owner_id}
        for deletion, known in self._entries(session, copied):
            if deletion.owner_id not in owners:
                continue
            self._guard.apply(session, deletion, target_owner_id)
            if not known or deletion.owner_id != target_owner_id:
                # Remembered here too, so that the next older copy is treated the same.
                self._guard.record(
                    session,
                    target_owner_id,
                    deletion.purpose,
                    day=deletion.day,
                    withdrawn=deletion.withdrawn,
                    cut_off=deletion.cut_off,
                )
        after = self._counts(session, target_owner_id)
        if sum(after.values()):
            self._store.hold(session, target_owner_id, HOLD_RESTORED, self._clock.now())
        return dict(before - after)

    def _entries(
        self, session: TxSession, copied: GuardState | None
    ) -> list[tuple[Deletion, bool]]:
        """Every known deletion, and whether this database already records it."""

        recorded = [(item, True) for item in self._store.deletions(session)]
        try:
            live = self._files.read()
        except GuardFileError:
            live = None
        outside = [*(live.deletions if live else ()), *(copied.deletions if copied else ())]
        known = {item.meaning for item, _ in recorded}
        for item in outside:
            if item.meaning not in known:
                known.add(item.meaning)
                recorded.append((item, False))
        return recorded

    def _counts(self, session: TxSession, owner_id: UUID) -> Counter[str]:
        counts: Counter[str] = Counter()
        for item in self._data.stored(session, owner_id):
            name = CHECKINS if item.category is Category.CHECK_INS else SUMMARIES
            counts[name] += item.rows
        counts[CONSENTS] = len(self._store.consents(session, owner_id))
        return counts
