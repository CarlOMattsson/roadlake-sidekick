"""Mapping of the health tables (migration 140). None has a key to another feature's table."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Integer,
    String,
    true,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from sidekick.shared.persistence.models.base import SCHEMA, Base

_OWNER = f"{SCHEMA}.users.id"


def _owner_key() -> Mapped[UUID]:
    return mapped_column(
        PGUUID(as_uuid=True), ForeignKey(_OWNER, ondelete="CASCADE"), primary_key=True
    )


class HealthConsentRow(Base):
    __tablename__ = "health_consents"
    __table_args__ = (
        CheckConstraint("state IN ('active', 'paused')", name="ck_health_consents_state"),
        CheckConstraint("version >= 1", name="ck_health_consents_version"),
        {"schema": SCHEMA},
    )

    owner_id: Mapped[UUID] = _owner_key()
    purpose: Mapped[str] = mapped_column(String(24), primary_key=True)
    consent_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(8), nullable=False)
    device_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class HealthDailySummaryRow(Base):
    __tablename__ = "health_daily_summaries"
    __table_args__ = (
        CheckConstraint("value >= 1", name="ck_health_daily_summaries_value"),
        {"schema": SCHEMA},
    )

    owner_id: Mapped[UUID] = _owner_key()
    category: Mapped[str] = mapped_column(String(24), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    value: Mapped[int] = mapped_column(Integer, nullable=False)
    basis: Mapped[str] = mapped_column(String(24), nullable=False)
    source: Mapped[str] = mapped_column(String(150), nullable=False)
    sessions: Mapped[int | None] = mapped_column(Integer)
    kinds: Mapped[str | None] = mapped_column(String(60))
    """Exercise kinds, comma separated, from the closed list."""
    read_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    stored_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consent_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)


class HealthDeletionRow(Base):
    __tablename__ = "health_deletions"
    __table_args__ = ({"schema": SCHEMA},)

    sequence: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    owner_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    purpose: Mapped[str] = mapped_column(String(24), nullable=False)
    day: Mapped[date | None] = mapped_column(Date)
    cut_off: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    withdrawn: Mapped[bool] = mapped_column(Boolean, nullable=False)


class HealthGuardRow(Base):
    __tablename__ = "health_guard"
    __table_args__ = (
        CheckConstraint("singleton", name="ck_health_guard_singleton"),
        CheckConstraint("sequence >= 0", name="ck_health_guard_sequence"),
        {"schema": SCHEMA},
    )

    singleton: Mapped[bool] = mapped_column(Boolean, primary_key=True, server_default=true())
    instance_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    sequence: Mapped[int] = mapped_column(BigInteger, nullable=False)


class HealthHoldRow(Base):
    __tablename__ = "health_holds"
    __table_args__ = ({"schema": SCHEMA},)

    owner_id: Mapped[UUID] = _owner_key()
    reason: Mapped[str] = mapped_column(String(24), nullable=False)
    held_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
