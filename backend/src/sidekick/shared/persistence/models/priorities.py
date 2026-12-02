"""Mappings for the priority board: what matters most to the owner now, and what mattered before.

The application role can read, insert and update both tables and cannot delete (migration 128): a
priority is ended, never erased, and the closed rows are the history. `title` and `note` are the
owner's and Claude's own words about what matters to the owner; nothing here is logged.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base


class PriorityBoardRow(Base):
    """One row per owner: the version of the whole board, and when the owner last saw it right."""

    __tablename__ = "priority_boards"
    __table_args__ = (
        CheckConstraint("version >= 1", name="ck_priority_boards_version"),
        {"schema": SCHEMA},
    )
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"), primary_key=True
    )
    version: Mapped[int] = mapped_column(Integer)
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PriorityRow(Base):
    """One period a priority was in force; the row in force has no `active_until`."""

    __tablename__ = "priorities"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_priorities_id_owner"),
        CheckConstraint("tier IN ('top', 'important', 'not_now')", name="ck_priorities_tier"),
        CheckConstraint('"position" BETWEEN 1 AND 3', name="ck_priorities_position"),
        CheckConstraint(
            "char_length(title) BETWEEN 1 AND 80 AND length(btrim(title)) > 0",
            name="ck_priorities_title",
        ),
        CheckConstraint(
            "note IS NULL OR char_length(note) BETWEEN 1 AND 280", name="ck_priorities_note"
        ),
        CheckConstraint(
            "interpretation IS NULL OR char_length(interpretation) BETWEEN 1 AND 120",
            name="ck_priorities_interpretation",
        ),
        CheckConstraint("written_by IN ('you', 'claude')", name="ck_priorities_written_by"),
        CheckConstraint(
            "active_until IS NULL OR active_until > active_from", name="ck_priorities_period"
        ),
        CheckConstraint(
            "(active_until IS NULL AND ended_reason IS NULL AND succeeded_by IS NULL) "
            "OR (active_until IS NOT NULL AND ended_reason IS NOT NULL "
            "AND ended_reason IN ('removed', 'moved', 'relinked'))",
            name="ck_priorities_ended",
        ),
        CheckConstraint(
            "succeeded_by IS NULL OR ended_reason IN ('moved', 'relinked')",
            name="ck_priorities_succeeded",
        ),
        ExcludeConstraint(
            ("owner_id", "="),
            ("tier", "="),
            ("position", "="),
            name="uq_priorities_active_slot",
            using="btree",
            where=text("active_until IS NULL"),
            deferrable=True,
            initially="IMMEDIATE",
        ),
        Index("ix_priorities_owner_period", "owner_id", "active_from", "active_until"),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey(f"{SCHEMA}.priority_boards.owner_id", ondelete="CASCADE")
    )
    tier: Mapped[str] = mapped_column(String(10))
    position: Mapped[int] = mapped_column(SmallInteger)
    title: Mapped[str] = mapped_column(String(80))
    note: Mapped[str | None] = mapped_column(String(280))
    interpretation: Mapped[str | None] = mapped_column(String(120))
    written_by: Mapped[str] = mapped_column(String(8))
    active_from: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    active_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ended_reason: Mapped[str | None] = mapped_column(String(10))
    succeeded_by: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))


class PriorityLinkRow(Base):
    """One link of a priority to a record: unverified until the owner confirms it.

    A priority holds up to three, by `position`. The row is written with its priority and only
    `status` changes afterwards; it goes away with the linked record (the foreign key cascades).
    """

    __tablename__ = "priority_links"
    __table_args__ = (
        ForeignKeyConstraint(
            ["priority_id", "owner_id"],
            [f"{SCHEMA}.priorities.id", f"{SCHEMA}.priorities.owner_id"],
            name="fk_priority_links_priority_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["domain_id", "owner_id"],
            [f"{SCHEMA}.domains.id", f"{SCHEMA}.domains.owner_id"],
            name="fk_priority_links_domain_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["project_id", "owner_id"],
            [f"{SCHEMA}.projects.id", f"{SCHEMA}.projects.owner_id"],
            name="fk_priority_links_project_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["process_id", "owner_id"],
            [f"{SCHEMA}.processes.id", f"{SCHEMA}.processes.owner_id"],
            name="fk_priority_links_process_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["contact_id", "owner_id"],
            [f"{SCHEMA}.contacts.id", f"{SCHEMA}.contacts.owner_id"],
            name="fk_priority_links_contact_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["task_id", "owner_id"],
            [f"{SCHEMA}.tasks.id", f"{SCHEMA}.tasks.owner_id"],
            name="fk_priority_links_task_owner",
            ondelete="CASCADE",
        ),
        CheckConstraint('"position" BETWEEN 1 AND 3', name="ck_priority_links_position"),
        CheckConstraint(
            "num_nonnulls(domain_id, project_id, process_id, contact_id, task_id) = 1",
            name="ck_priority_links_one_record",
        ),
        CheckConstraint("status IN ('unverified', 'verified')", name="ck_priority_links_status"),
        Index(
            "ix_priority_links_domain",
            "domain_id",
            postgresql_where=text("domain_id IS NOT NULL"),
        ),
        Index(
            "ix_priority_links_project",
            "project_id",
            postgresql_where=text("project_id IS NOT NULL"),
        ),
        Index(
            "ix_priority_links_process",
            "process_id",
            postgresql_where=text("process_id IS NOT NULL"),
        ),
        Index(
            "ix_priority_links_contact",
            "contact_id",
            postgresql_where=text("contact_id IS NOT NULL"),
        ),
        Index(
            "ix_priority_links_task",
            "task_id",
            postgresql_where=text("task_id IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    priority_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    position: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    domain_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    project_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    process_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    contact_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    task_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    status: Mapped[str] = mapped_column(String(10))
