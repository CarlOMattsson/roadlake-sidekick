"""SQL for check-in answers, owner-filtered in every statement."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from sidekick.checkins.persistence.rows import HealthCheckinAnswerRow
from sidekick.health.domain.categories import Category
from sidekick.health.domain.data import Stored
from sidekick.health.domain.records import CheckinRow
from sidekick.shared.persistence.stores.base import StoreBase

_ROW = HealthCheckinAnswerRow


class SqlCheckinStore(StoreBase):
    """Also the `CategoryData` of `check_ins`."""

    categories = (Category.CHECK_INS,)

    @staticmethod
    def delete_category(session: Session, owner_id: UUID, category: Category) -> None:
        del category  # the one this store holds
        session.execute(delete(_ROW).where(_ROW.owner_id == owner_id))

    @staticmethod
    def delete_day(session: Session, owner_id: UUID, category: Category, day: date) -> bool:
        del category
        outcome = session.execute(
            delete(_ROW).where(_ROW.owner_id == owner_id, _ROW.day == day).returning(_ROW.day)
        )
        return bool(outcome.all())

    @staticmethod
    def delete_stored_before(
        session: Session,
        owner_id: UUID,
        category: Category,
        day: date | None,
        cut_off: datetime,
    ) -> int:
        del category
        statement = delete(_ROW).where(_ROW.owner_id == owner_id, _ROW.stored_at <= cut_off)
        if day is not None:
            statement = statement.where(_ROW.day == day)
        return len(session.execute(statement.returning(_ROW.day)).all())

    @staticmethod
    def stored(session: Session, owner_id: UUID) -> list[Stored]:
        count, newest = session.execute(
            select(func.count(), func.max(_ROW.day)).where(_ROW.owner_id == owner_id)
        ).one()
        return [Stored(Category.CHECK_INS, count, newest)] if count else []

    @staticmethod
    def owners(session: Session) -> set[UUID]:
        return set(session.scalars(select(_ROW.owner_id).distinct()))

    @staticmethod
    def prune(session: Session, last_expired: date) -> int:
        outcome = session.execute(delete(_ROW).where(_ROW.day <= last_expired).returning(_ROW.day))
        return len(outcome.all())

    @staticmethod
    def replace(
        session: Session,
        owner_id: UUID,
        *,
        day: date,
        slot: str,
        instrument_id: str,
        instrument_version: int,
        answers: Mapping[str, int],
        stored_at: datetime,
        consent_id: UUID,
    ) -> None:
        # Answer by answer: a correction of one keeps the others. Answers to another version of
        # the questions are a different thing and go.
        session.execute(
            delete(_ROW).where(
                _ROW.owner_id == owner_id,
                _ROW.day == day,
                _ROW.slot == slot,
                _ROW.instrument_id == instrument_id,
                or_(
                    _ROW.question_key.in_(tuple(answers)),
                    _ROW.instrument_version != instrument_version,
                ),
            )
        )
        session.add_all(
            _ROW(
                owner_id=owner_id,
                day=day,
                slot=slot,
                instrument_id=instrument_id,
                question_key=key,
                instrument_version=instrument_version,
                value=value,
                stored_at=stored_at,
                consent_id=consent_id,
            )
            for key, value in answers.items()
        )
        session.flush()

    @staticmethod
    def answers(session: Session, owner_id: UUID, first: date, last: date) -> list[CheckinRow]:
        statement = (
            select(_ROW)
            .where(_ROW.owner_id == owner_id, _ROW.day >= first, _ROW.day <= last)
            .order_by(_ROW.day, _ROW.slot, _ROW.instrument_id, _ROW.question_key)
            .execution_options(populate_existing=True)
        )
        return [
            CheckinRow(
                day=row.day,
                slot=row.slot,
                instrument_id=row.instrument_id,
                instrument_version=row.instrument_version,
                question_key=row.question_key,
                value=row.value,
                stored_at=row.stored_at,
            )
            for row in session.scalars(statement)
        ]
