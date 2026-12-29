"""Mapping of the owner's pace for today: at most one row per owner, only for one day.

The next choice overwrites the row, and a row of an earlier day is deleted by the next read, write
or worker pass that meets it. The row is left out of the owner export and of every database dump.
"""

from datetime import date
from uuid import UUID

from sqlalchemy import CheckConstraint, Date, ForeignKey, Integer, String
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base


class DayPaceRow(Base):
    """Today's pace of one owner."""

    __tablename__ = "day_pace"
    __table_args__ = (
        CheckConstraint("pace IN ('calmer', 'usual', 'extra')", name="ck_day_pace_pace"),
        CheckConstraint("version >= 1", name="ck_day_pace_version"),
        {"schema": SCHEMA},
    )

    owner_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    day: Mapped[date] = mapped_column(Date, nullable=False)
    pace: Mapped[str] = mapped_column(String(8), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
