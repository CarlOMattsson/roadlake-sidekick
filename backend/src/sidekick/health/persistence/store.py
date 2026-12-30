"""SQL for consents, the deletion record, holds and measured days, owner-filtered."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from sidekick.health.domain.categories import (
    MEASURED,
    Basis,
    Category,
    ExerciseKind,
    Purpose,
)
from sidekick.health.domain.consent import Consent, ConsentStatus
from sidekick.health.domain.data import Stored
from sidekick.health.domain.guard import Deletion
from sidekick.health.domain.records import DaySummary
from sidekick.health.persistence.rows import (
    HealthConsentRow,
    HealthDailySummaryRow,
    HealthDeletionRow,
    HealthGuardRow,
    HealthHoldRow,
)
from sidekick.shared.persistence.stores.base import StoreBase

_CONSENT = HealthConsentRow
_DAY = HealthDailySummaryRow
_GUARD_LOCK = "sidekick:health-guard"


def _consent_of(row: HealthConsentRow) -> Consent:
    state: ConsentStatus = "paused" if row.state == "paused" else "active"
    return Consent(
        Purpose(row.purpose),
        row.consent_id,
        row.version,
        state,
        row.device_id,
        row.granted_at,
    )


class SqlConsentStore(StoreBase):
    """Consents, holds, the deletion record and the row that names the guard file."""

    @staticmethod
    def consent(
        session: Session, owner_id: UUID, purpose: Purpose, *, lock: bool = False
    ) -> Consent | None:
        """With `lock`, the row is held until the transaction ends: an upload and a withdrawal
        of one category cannot both pass their check (ADR-018, section 5)."""

        statement = select(_CONSENT).where(
            _CONSENT.owner_id == owner_id, _CONSENT.purpose == purpose.value
        )
        if lock:
            statement = statement.with_for_update()
        row = session.scalar(statement.execution_options(populate_existing=True))
        return None if row is None else _consent_of(row)

    @staticmethod
    def consents(session: Session, owner_id: UUID) -> list[Consent]:
        rows = session.scalars(
            select(_CONSENT)
            .where(_CONSENT.owner_id == owner_id)
            .order_by(_CONSENT.purpose)
            .execution_options(populate_existing=True)
        )
        return [_consent_of(row) for row in rows]

    @staticmethod
    def save_consent(session: Session, owner_id: UUID, consent: Consent) -> None:
        values = {
            "consent_id": consent.consent_id,
            "version": consent.version,
            "state": consent.state,
            "device_id": consent.device_id,
            "granted_at": consent.granted_at,
        }
        statement = insert(_CONSENT).values(
            owner_id=owner_id, purpose=consent.purpose.value, **values
        )
        session.execute(
            statement.on_conflict_do_update(
                index_elements=[_CONSENT.owner_id, _CONSENT.purpose], set_=values
            )
        )

    @staticmethod
    def remove_consent(
        session: Session, owner_id: UUID, purpose: Purpose, *, granted_by: datetime | None = None
    ) -> None:
        statement = delete(_CONSENT).where(
            _CONSENT.owner_id == owner_id, _CONSENT.purpose == purpose.value
        )
        if granted_by is not None:
            statement = statement.where(_CONSENT.granted_at <= granted_by)
        session.execute(statement)

    @staticmethod
    def paused(session: Session) -> list[tuple[UUID, Purpose]]:
        statement = (
            select(HealthConsentRow.owner_id, HealthConsentRow.purpose)
            .where(HealthConsentRow.state == "paused")
            .order_by(HealthConsentRow.owner_id, HealthConsentRow.purpose)
        )
        return [(owner, Purpose(purpose)) for owner, purpose in session.execute(statement)]

    @staticmethod
    def consent_owners(session: Session) -> set[UUID]:
        return set(session.scalars(select(_CONSENT.owner_id).distinct()))

    @staticmethod
    def held(session: Session, owner_id: UUID) -> bool:
        statement = select(HealthHoldRow.owner_id).where(HealthHoldRow.owner_id == owner_id)
        return session.scalar(statement) is not None

    @staticmethod
    def hold(session: Session, owner_id: UUID, reason: str, at: datetime) -> None:
        session.execute(
            insert(HealthHoldRow)
            .values(owner_id=owner_id, reason=reason, held_at=at)
            .on_conflict_do_nothing()
        )

    @staticmethod
    def release(session: Session, owner_id: UUID) -> None:
        session.execute(delete(HealthHoldRow).where(HealthHoldRow.owner_id == owner_id))

    @staticmethod
    def lock_guard(session: Session) -> None:
        """Serialise the processes that compare the database with the guard file."""

        session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(_GUARD_LOCK, 0))))

    @staticmethod
    def guard(session: Session) -> tuple[UUID, int] | None:
        row = session.execute(select(HealthGuardRow.instance_id, HealthGuardRow.sequence)).first()
        return None if row is None else (row.instance_id, row.sequence)

    @staticmethod
    def create_guard(session: Session, instance_id: UUID, sequence: int) -> None:
        session.execute(
            insert(HealthGuardRow)
            .values(singleton=True, instance_id=instance_id, sequence=sequence)
            .on_conflict_do_nothing()
        )

    @staticmethod
    def next_sequence(session: Session) -> int:
        """Take the next number; the row lock orders the deletions of concurrent transactions."""

        statement = (
            update(HealthGuardRow)
            .values(sequence=HealthGuardRow.sequence + 1)
            .returning(HealthGuardRow.sequence)
        )
        return int(session.execute(statement).scalar_one())

    @staticmethod
    def raise_sequence(session: Session, sequence: int) -> None:
        session.execute(
            update(HealthGuardRow)
            .where(HealthGuardRow.sequence < sequence)
            .values(sequence=sequence)
        )

    @staticmethod
    def deletions(session: Session) -> list[Deletion]:
        rows = session.scalars(select(HealthDeletionRow).order_by(HealthDeletionRow.sequence))
        return [
            Deletion(
                row.sequence,
                row.owner_id,
                Purpose(row.purpose),
                row.day,
                row.cut_off,
                row.withdrawn,
            )
            for row in rows
        ]

    @staticmethod
    def add_deletion(session: Session, deletion: Deletion) -> None:
        session.execute(
            insert(HealthDeletionRow)
            .values(
                sequence=deletion.sequence,
                owner_id=deletion.owner_id,
                purpose=deletion.purpose.value,
                day=deletion.day,
                cut_off=deletion.cut_off,
                withdrawn=deletion.withdrawn,
            )
            .on_conflict_do_nothing()
        )

    @staticmethod
    def prune_deletions(session: Session, before: datetime) -> None:
        session.execute(delete(HealthDeletionRow).where(HealthDeletionRow.cut_off <= before))


class SqlSummaryStore(SqlConsentStore):
    """The measured days, and the `CategoryData` of the measured categories."""

    categories = MEASURED

    @staticmethod
    def delete_category(session: Session, owner_id: UUID, category: Category) -> None:
        session.execute(
            delete(_DAY).where(_DAY.owner_id == owner_id, _DAY.category == category.value)
        )

    @staticmethod
    def delete_day(session: Session, owner_id: UUID, category: Category, day: date) -> bool:
        statement = delete(_DAY).where(
            _DAY.owner_id == owner_id, _DAY.category == category.value, _DAY.day == day
        )
        return bool(session.execute(statement.returning(_DAY.day)).all())

    @staticmethod
    def delete_stored_before(
        session: Session,
        owner_id: UUID,
        category: Category,
        day: date | None,
        cut_off: datetime,
    ) -> int:
        statement = delete(_DAY).where(
            _DAY.owner_id == owner_id,
            _DAY.category == category.value,
            _DAY.stored_at <= cut_off,
        )
        if day is not None:
            statement = statement.where(_DAY.day == day)
        return len(session.execute(statement.returning(_DAY.day)).all())

    @staticmethod
    def stored(session: Session, owner_id: UUID) -> list[Stored]:
        statement = (
            select(_DAY.category, func.count(), func.max(_DAY.day))
            .where(_DAY.owner_id == owner_id)
            .group_by(_DAY.category)
            .order_by(_DAY.category)
        )
        return [
            Stored(Category(category), count, newest)
            for category, count, newest in session.execute(statement)
        ]

    @staticmethod
    def owners(session: Session) -> set[UUID]:
        return set(session.scalars(select(_DAY.owner_id).distinct()))

    @staticmethod
    def prune(session: Session, last_expired: date) -> int:
        outcome = session.execute(delete(_DAY).where(_DAY.day <= last_expired).returning(_DAY.day))
        return len(outcome.all())

    @staticmethod
    def save_day(
        session: Session,
        owner_id: UUID,
        category: Category,
        summary: DaySummary,
        *,
        stored_at: datetime,
        consent_id: UUID,
    ) -> None:
        values = {
            "value": summary.value,
            "basis": summary.basis.value,
            "source": summary.source,
            "sessions": summary.sessions,
            "kinds": None if summary.kinds is None else ",".join(summary.kinds),
            "read_at": summary.read_at,
            "stored_at": stored_at,
            "consent_id": consent_id,
        }
        statement = insert(_DAY).values(
            owner_id=owner_id, category=category.value, day=summary.day, **values
        )
        session.execute(
            statement.on_conflict_do_update(
                index_elements=[_DAY.owner_id, _DAY.category, _DAY.day],
                set_=values,
                where=_DAY.read_at <= summary.read_at,
            )
        )

    @staticmethod
    def days(
        session: Session, owner_id: UUID, category: Category, first: date, last: date
    ) -> list[DaySummary]:
        statement = (
            select(_DAY)
            .where(
                _DAY.owner_id == owner_id,
                _DAY.category == category.value,
                _DAY.day >= first,
                _DAY.day <= last,
            )
            .order_by(_DAY.day)
            .execution_options(populate_existing=True)
        )
        return [
            DaySummary(
                day=row.day,
                value=row.value,
                basis=Basis(row.basis),
                source=row.source,
                read_at=row.read_at,
                sessions=row.sessions,
                kinds=None
                if row.kinds is None
                else tuple(ExerciseKind(kind) for kind in row.kinds.split(",")),
            )
            for row in session.scalars(statement)
        ]
