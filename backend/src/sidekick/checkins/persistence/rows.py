"""Mapping of `health_checkin_answers` (migration 140): one whole number per answered question."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, Date, DateTime, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from sidekick.shared.persistence.models.base import SCHEMA, Base


class HealthCheckinAnswerRow(Base):
    __tablename__ = "health_checkin_answers"
    __table_args__ = (
        CheckConstraint(
            "slot IN ('morning', 'midday', 'evening', 'day')",
            name="ck_health_checkin_answers_slot",
        ),
        CheckConstraint("instrument_version >= 1", name="ck_health_checkin_answers_version"),
        {"schema": SCHEMA},
    )

    owner_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    slot: Mapped[str] = mapped_column(String(8), primary_key=True)
    """The part of the day, or `day` for a question asked without one."""
    instrument_id: Mapped[str] = mapped_column(String(24), primary_key=True)
    question_key: Mapped[str] = mapped_column(String(24), primary_key=True)
    instrument_version: Mapped[int] = mapped_column(Integer, nullable=False)
    value: Mapped[int] = mapped_column(Integer, nullable=False)
    stored_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    """Server time of storing; a restore compares it with a later deletion. No answer shows it."""
    consent_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
