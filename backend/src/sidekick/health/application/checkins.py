"""Recording, reading and deleting the owner's answers (ADR-018, sections 1, 4 and 9).

An upload from the phone passes the same consent lock as a measured day. Claude records an answer
the owner dictates only when the owner has turned on both storing answers and Claude's access.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, tzinfo
from itertools import groupby
from typing import cast
from uuid import UUID

from sidekick.checkins.domain.instruments import (
    SLOTS,
    Instrument,
    Slot,
    find_instrument,
    offered_instruments,
    validate_answers,
)
from sidekick.health.application.data import HealthData
from sidekick.health.application.gate import HealthGate, SeenSequence
from sidekick.health.application.guard import GuardService
from sidekick.health.application.ports import CheckinStore, ConsentStore
from sidekick.health.application.retention import first_open_day, today_in
from sidekick.health.domain.categories import Category, Purpose
from sidekick.health.domain.consent import (
    ERASE_SCOPE,
    READ_SCOPE,
    WRITE_SCOPE,
    require_owner_actor,
)
from sidekick.health.domain.records import CheckinRow
from sidekick.shared.errors import ConflictError
from sidekick.shared.errors.core import ValidationError
from sidekick.shared.types import Actor, Clock, TxSession

_ConsentCheck = Callable[[TxSession], UUID]
"""Run in the writing transaction; returns the consent the rows are stored under, or refuses."""

_NO_SLOT = "day"
"""The stored slot of a question that is not asked by part of the day."""


@dataclass(frozen=True, slots=True)
class NewCheckin:
    instrument: str
    instrument_version: int
    day: date
    slot: Slot | None
    answers: Mapping[str, object]


@dataclass(frozen=True, slots=True)
class CheckinEntry:
    instrument: str
    instrument_version: int
    day: date
    slot: Slot | None
    answers: Mapping[str, int]


class CheckinService:
    def __init__(
        self,
        store: CheckinStore,
        consents: ConsentStore,
        data: HealthData,
        guard: GuardService,
        clock: Clock,
        zone: tzinfo,
    ) -> None:
        self._store = store
        self._consents = consents
        self._data = data
        self._guard = guard
        self._gate = HealthGate(consents, guard)
        self._clock = clock
        self._zone = zone

    def questions(self, actor: Actor) -> tuple[Instrument, ...]:
        """The questions in force, as data; reading them needs no consent."""

        require_owner_actor(actor, READ_SCOPE)
        return offered_instruments()

    def today(self) -> date:
        """The owner's calendar day."""

        return today_in(self._clock, self._zone)

    def record_from_device(
        self,
        actor: Actor,
        device_id: UUID,
        consent_id: UUID,
        checkin: NewCheckin,
        *,
        key: str,
        seen: SeenSequence | None = None,
    ) -> None:
        def consent(session: TxSession) -> UUID:
            return self._gate.require_upload(
                session,
                actor.user_id,
                Purpose.CHECK_INS,
                device_id=device_id,
                consent_id=consent_id,
            ).consent_id

        self._record(actor, checkin, consent, key=key, sent=str(consent_id), seen=seen)

    def record_dictated(self, actor: Actor, checkin: NewCheckin, *, key: str) -> None:
        """An answer the owner tells Claude. It says `not_shared` without both consents."""

        def consent(session: TxSession) -> UUID:
            return self._dictation_consent(session, actor.user_id)

        self._record(actor, checkin, consent, key=key, sent=None, seen=None)

    def recording_open(self, actor: Actor) -> bool:
        """Whether an answer the owner tells Claude would be recorded now."""

        if WRITE_SCOPE not in actor.scopes:
            return False
        require_owner_actor(actor, WRITE_SCOPE)
        self._gate.begin()

        def read(session: TxSession) -> bool:
            try:
                self._dictation_consent(session, actor.user_id)
            except ConflictError:
                return False
            return True

        return self._store.transaction(read)

    def _dictation_consent(self, session: TxSession, owner_id: UUID) -> UUID:
        """What a dictated answer needs: Claude's consent and the check-ins', both on."""

        self._require_claude(session, owner_id)
        standing = self._gate.require_consent(session, owner_id, Purpose.CHECK_INS, lock=True)
        if not standing.allows_writing:
            raise ConflictError(reason="not_shared")
        return standing.consent_id

    def history(
        self,
        actor: Actor,
        first: date,
        last: date,
        *,
        for_claude: bool = False,
        seen: SeenSequence | None = None,
    ) -> list[CheckinEntry]:
        """The answers of the days `first` to `last` that are still kept, oldest first."""

        require_owner_actor(actor, READ_SCOPE)
        self._gate.begin(seen)
        first = max(first, first_open_day(today_in(self._clock, self._zone)))

        def read(session: TxSession) -> Sequence[CheckinRow]:
            if for_claude:
                self._require_claude(session, actor.user_id)
            else:
                self._gate.refuse_held(session, actor.user_id)
            self._gate.require_consent(session, actor.user_id, Purpose.CHECK_INS)
            return self._store.answers(session, actor.user_id, first, last)

        return _entries(self._store.transaction(read))

    def delete_day(self, actor: Actor, day: date) -> None:
        require_owner_actor(actor, ERASE_SCOPE)
        self._gate.begin()

        def write(session: TxSession) -> None:
            # The same lock as an upload takes, so the two have an order.
            self._consents.consent(session, actor.user_id, Purpose.CHECK_INS, lock=True)
            if self._data.delete_day(session, actor.user_id, Category.CHECK_INS, day):
                self._guard.record(session, actor.user_id, Purpose.CHECK_INS, day=day)
                self._consents.append_audit(
                    session,
                    actor_id=actor.user_id,
                    event="health.data_deleted",
                    outcome="success",
                    target_type=Purpose.CHECK_INS.value,
                )

        self._store.transaction(write)
        self._guard.flush()

    def _require_claude(self, session: TxSession, owner_id: UUID) -> None:
        if self._gate.held(session, owner_id):
            raise ConflictError(reason="not_shared")
        self._gate.require_claude_consent(session, owner_id, Purpose.CLAUDE_OWN_ANSWERS)

    def _record(
        self,
        actor: Actor,
        checkin: NewCheckin,
        consent: _ConsentCheck,
        *,
        key: str,
        sent: str | None,
        seen: SeenSequence | None,
    ) -> None:
        require_owner_actor(actor, WRITE_SCOPE)
        instrument = self._instrument(checkin)
        answers = validate_answers(instrument, checkin.answers)
        today = today_in(self._clock, self._zone)
        if not first_open_day(today) <= checkin.day <= today:
            raise ValidationError("the day is outside what is kept")
        self._gate.begin(seen)
        slot = instrument.slot or _NO_SLOT
        day = checkin.day.isoformat()
        # No value in the payload: the recorded hash must not be guessable from the answers.
        payload = {
            "consent_id": sent,
            "day": day,
            "slot": slot,
            "instrument": instrument.id,
            "instrument_version": instrument.version,
        }

        def write(session: TxSession) -> None:
            def execute() -> dict[str, str]:
                consent_id = consent(session)
                self._store.replace(
                    session,
                    actor.user_id,
                    day=checkin.day,
                    slot=slot,
                    instrument_id=instrument.id,
                    instrument_version=instrument.version,
                    answers=answers,
                    stored_at=self._clock.now(),
                    consent_id=consent_id,
                )
                return {"consent_id": str(consent_id), "day": day}

            self._store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="health_checkin",
                key=key,
                payload=payload,
                execute=execute,
                replay=dict,
            )

        self._store.transaction(write)

    @staticmethod
    def _instrument(checkin: NewCheckin) -> Instrument:
        instrument = find_instrument(checkin.instrument, checkin.instrument_version)
        if instrument is None:
            raise ValidationError("unknown question version")
        if checkin.slot != instrument.slot:
            raise ValidationError("the question belongs to another part of the day")
        return instrument


def _entries(rows: Sequence[CheckinRow]) -> list[CheckinEntry]:
    def group(row: CheckinRow) -> tuple[date, int, str, int]:
        order = SLOTS.index(cast(Slot, row.slot)) if row.slot != _NO_SLOT else len(SLOTS)
        return (row.day, order, row.instrument_id, row.instrument_version)

    return [
        CheckinEntry(
            instrument=instrument,
            instrument_version=version,
            day=day,
            slot=None if order == len(SLOTS) else SLOTS[order],
            answers={row.question_key: row.value for row in answered},
        )
        for (day, order, instrument, version), answered in groupby(sorted(rows, key=group), group)
    ]
