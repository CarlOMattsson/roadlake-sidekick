"""Mapping of what a page of the browser workspace has open: at most one row per web session.

The next report overwrites the row, so there is no history. It goes when the session is cleared or
revoked, and the automation worker removes one that is too old to be read. It holds closed words and
ids only and is left out of the owner export.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base


class WebOpenViewRow(Base):
    """What one web session has open."""

    __tablename__ = "web_open_views"
    __table_args__ = (
        CheckConstraint(
            "(object_kind IS NULL) = (object_id IS NULL)", name="ck_web_open_views_object"
        ),
        CheckConstraint("cardinality(marked_task_ids) <= 25", name="ck_web_open_views_marked"),
        {"schema": SCHEMA},
    )

    session_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey(f"{SCHEMA}.personal_access_tokens.id", ondelete="CASCADE"),
        primary_key=True,
    )
    owner_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"), nullable=False
    )
    room: Mapped[str] = mapped_column(String(16), nullable=False)
    view: Mapped[str] = mapped_column(String(16), nullable=False)
    object_kind: Mapped[str | None] = mapped_column(String(16))
    object_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    marked_task_ids: Mapped[list[UUID]] = mapped_column(ARRAY(PGUUID(as_uuid=True)), nullable=False)
    seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
