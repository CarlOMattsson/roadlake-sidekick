"""Keeping deleted data deleted, also through a restore (ADR-018, sections 5 and 6).

Each deletion adds an entry to the database in the transaction that deletes, and the same entries
are then written to a guard file outside the database. Comparing the two tells what happened:

- the file is ahead: an older dump was put back, so the missing deletions are applied again;
- the file is behind: a write failed, and it is written again (until it succeeds, `file_ok` is
  False and the owner is shown);
- at the start, no file of this instance but health data: everything is held until the owner
  answers, because nothing says what was deleted since;
- a phone has seen a higher sequence than the database: database and file come from the same old
  moment (a disk image), so everything is held.

Held data is in the tables but readable by nobody, and no upload is accepted. A neutral copy
holds everything for as long as it is neutral. An instance started with the health features off
holds what it has.

Only one kind of process keeps the guard: the API, which says so with `claim`. It alone creates
the guard row, applies recorded deletions and writes a lasting hold, and only with a guard
directory it can read and write. Any other process (the local MCP server, a worker) may have been
started elsewhere and see another directory, so when the database and the file it sees do not
vouch for each other it refuses everything for itself and writes nothing. The one exception takes
access away: turning Claude's consents off still works there.
"""

from __future__ import annotations

import logging
from dataclasses import replace
from datetime import date, datetime
from uuid import UUID, uuid4

from sidekick.health.application.data import HealthData
from sidekick.health.application.ports import ConsentStore
from sidekick.health.domain.categories import Purpose
from sidekick.health.domain.consent import CLAUDE_PURPOSES
from sidekick.health.domain.guard import (
    ENTRY_RETENTION,
    Deletion,
    GuardFileError,
    GuardFiles,
    GuardState,
    gathered,
)
from sidekick.shared.errors.core import ConflictError, InternalFaultError
from sidekick.shared.types import Clock, TxSession

_LOGGER = logging.getLogger("sidekick.health")

HOLD_NO_GUARD = "guard_file_missing"
HOLD_PHONE_AHEAD = "newer_phone"
HOLD_DISABLED = "features_off"


class GuardService:
    def __init__(
        self,
        store: ConsentStore,
        data: HealthData,
        files: GuardFiles,
        clock: Clock,
        *,
        enabled: bool = True,
        neutral: bool = False,
    ) -> None:
        self._store = store
        self._data = data
        self._files = files
        self._clock = clock
        self._enabled = enabled
        self._neutral = neutral
        self._started = False
        self._keeper = False
        # This process cannot vouch for the record: everything is refused, nothing is written.
        self._doubt = False

    def claim(self) -> None:
        """This process keeps the guard. The API calls it; nothing else does."""

        self._keeper = True

    def reconcile(self) -> None:
        """Called at the start and before every health operation."""

        on_disk, damaged = self._read()
        if self._started and self._agrees(on_disk):
            self._doubt = False
            return
        if not self._keeper:
            self._doubt = not self._vouched(on_disk)
            if self._doubt:
                _LOGGER.warning("health data is not vouched for", extra={"outcome": "refused"})
            else:
                self.flush()
            return
        starting = not self._started

        def compare(session: TxSession) -> bool | None:
            """Whether the file is to be set aside; None when nothing may be decided."""

            self._store.lock_guard(session)
            current = self._store.guard(session)
            ours = current is not None and on_disk is not None and on_disk.instance_id == current[0]
            if not ours and not self._files.usable():
                return None
            owners = self._owners_with_data(session)
            if current is None:
                self._adopt(session, on_disk)
                # Data without the row that names its guard file cannot be trusted.
                self._hold(session, owners, HOLD_NO_GUARD)
                return damaged
            if on_disk is not None and ours:
                self._apply_newer(session, on_disk, current[1])
            elif starting or on_disk is not None:
                self._hold(session, owners, HOLD_NO_GUARD)
            if starting and not self._enabled and self._files.usable():
                self._hold(session, owners, HOLD_DISABLED)
            return damaged or (on_disk is not None and not ours)

        set_aside = self._store.transaction(compare)
        self._doubt = set_aside is None
        if set_aside is None:
            _LOGGER.error("health guard directory cannot be used", extra={"outcome": "refused"})
            return
        if set_aside:
            self._set_aside()
        self._started = True
        self.flush()

    def _vouched(self, on_disk: GuardState | None) -> bool:
        """Whether the file is this database's own and holds nothing the database has not."""

        current = self._store.transaction(self._store.guard)
        return (
            current is not None
            and on_disk is not None
            and on_disk.instance_id == current[0]
            and on_disk.sequence <= current[1]
        )

    def _read(self) -> tuple[GuardState | None, bool]:
        try:
            return self._files.read(), False
        except GuardFileError:
            _LOGGER.warning("health guard file is unreadable", extra={"outcome": "damaged"})
            return None, True

    def _agrees(self, on_disk: GuardState | None) -> bool:
        current = self._store.transaction(self._store.guard)
        return (
            current is not None
            and on_disk is not None
            and current == (on_disk.instance_id, on_disk.sequence)
        )

    def ensure_row(self, session: TxSession) -> None:
        """Make sure the row that names the guard file exists, for a restore into a new
        database; the file itself is read and written by `reconcile` and `flush`."""

        self._store.lock_guard(session)
        if self._store.guard(session) is None:
            self._adopt(session, self._read()[0])

    def _adopt(self, session: TxSession, on_disk: GuardState | None) -> None:
        if on_disk is None:
            self._store.create_guard(session, uuid4(), 0)
        else:
            self._store.create_guard(session, on_disk.instance_id, on_disk.sequence)

    def _apply_newer(self, session: TxSession, on_disk: GuardState, sequence: int) -> None:
        """Apply what the file records and this database does not, also under a number the
        database has given to something else."""

        if on_disk.sequence > sequence:
            self._pause(session, on_disk.paused)
        recorded = self._store.deletions(session)
        known = {item.meaning for item in recorded}
        numbers = {item.sequence for item in recorded}
        self._store.raise_sequence(session, on_disk.sequence)
        for deletion in on_disk.deletions:
            if deletion.meaning in known:
                continue
            self.apply(session, deletion, deletion.owner_id)
            if deletion.sequence in numbers:
                deletion = replace(deletion, sequence=self._store.next_sequence(session))
            self._store.add_deletion(session, deletion)

    def _pause(self, session: TxSession, paused: tuple[tuple[UUID, Purpose], ...]) -> None:
        for owner_id, purpose in paused:
            consent = self._store.consent(session, owner_id, purpose, lock=True)
            if consent is not None and consent.state != "paused":
                self._store.save_consent(session, owner_id, replace(consent, state="paused"))

    def apply(self, session: TxSession, deletion: Deletion, owner_id: UUID) -> int:
        """Apply one recorded deletion to rows that an older copy brought back."""

        dropped = self._data.apply(session, deletion, owner_id, deletion.cut_off)
        if deletion.withdrawn:
            self._store.remove_consent(
                session, owner_id, deletion.purpose, granted_by=deletion.cut_off
            )
        return dropped

    def _owners_with_data(self, session: TxSession) -> set[UUID]:
        return self._data.owners(session) | self._store.consent_owners(session)

    def _hold(self, session: TxSession, owners: set[UUID], reason: str) -> None:
        for owner_id in owners:
            self._store.hold(session, owner_id, reason, self._clock.now())

    def _set_aside(self) -> None:
        try:
            self._files.set_aside()
        except GuardFileError:
            _LOGGER.error("health guard file cannot be set aside", extra={"outcome": "failed"})

    def held(self, session: TxSession, owner_id: UUID) -> bool:
        return self._neutral or self._doubt or self._store.held(session, owner_id)

    @property
    def doubtful(self) -> bool:
        """Refusing for this process only, with no hold to answer."""

        return self._doubt

    def phone_has_seen(self, instance_id: UUID, sequence: int) -> None:
        """Hold everything when a phone has seen more deletions than this database knows."""

        def check(session: TxSession) -> None:
            current = self._store.guard(session)
            if current is None or current[0] != instance_id or sequence <= current[1]:
                return
            if self._keeper and self._files.usable():
                self._hold(session, self._owners_with_data(session), HOLD_PHONE_AHEAD)
            else:
                self._doubt = True

        self._store.transaction(check)

    def record(
        self,
        session: TxSession,
        owner_id: UUID,
        purpose: Purpose,
        *,
        day: date | None = None,
        withdrawn: bool = False,
        cut_off: datetime | None = None,
    ) -> None:
        """Note a deletion, in the transaction that deletes; `flush` writes it outside."""

        # A process that cannot vouch for the record changes nothing in it, except to note that
        # Claude's access was taken away: that must always be possible.
        if self._doubt:
            if not (withdrawn and purpose in CLAUDE_PURPOSES):
                raise ConflictError(reason="held")
            if not self._may_number(session):
                return
        self._store.add_deletion(
            session,
            Deletion(
                self._store.next_sequence(session),
                owner_id,
                purpose,
                day,
                cut_off or self._clock.now(),
                withdrawn,
            ),
        )

    def _may_number(self, session: TxSession) -> bool:
        """Whether a new entry can be numbered. Not without the guard row, and not in a database
        older than its file: a higher number would hide its age."""

        current = self._store.guard(session)
        if current is None:
            return False
        on_disk, _ = self._read()
        ahead = (
            on_disk is not None
            and on_disk.instance_id == current[0]
            and on_disk.sequence > current[1]
        )
        return not ahead

    def raise_sequence(self, session: TxSession, sequence: int) -> None:
        self._store.raise_sequence(session, sequence)

    def state(self) -> GuardState | None:
        """The database's record, for the guard file and its sealed copy beside the backups."""

        def read(session: TxSession) -> GuardState | None:
            self._store.prune_deletions(session, self._clock.now() - ENTRY_RETENTION)
            current = self._store.guard(session)
            if current is None:
                return None
            return GuardState(
                *current,
                tuple(self._store.deletions(session)),
                tuple(self._store.paused(session)),
            )

        return self._store.transaction(read)

    def sealed_record(self) -> GuardState | None:
        """What goes into the copy beside the backups: the database's record and the guard
        file's, so that a copy made from an older dump before the API has seen it loses nothing."""

        state = self.state()
        on_disk, _ = self._read()
        if state is None:
            return on_disk
        return gathered(state, [on_disk], self._clock.now())

    def flush(self) -> bool:
        """Write the record to the guard file; False when that did not succeed."""

        # A file written here would make this process vouch for itself.
        if self._doubt:
            return False
        state = self.state()
        if state is None:
            return True
        try:
            self._files.merge(state, self._clock.now())
        except GuardFileError:
            _LOGGER.error("health guard file write failed", extra={"outcome": "failed"})
            return False
        return True

    def info(self, session: TxSession) -> tuple[UUID, int, bool]:
        """The instance id, the highest sequence, and whether the guard file holds them."""

        current = self._store.guard(session)
        if current is None:
            raise InternalFaultError("the health guard row is missing")
        on_disk, _ = self._read()
        written = (
            on_disk is not None
            and on_disk.instance_id == current[0]
            and on_disk.sequence >= current[1]
        )
        return current[0], current[1], written
