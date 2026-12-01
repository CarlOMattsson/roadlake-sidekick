"""Mappings for the Communications room: the matters the owner follows, and the reply being drafted.

The application role can read, insert, update and delete both tables (migration 125): a matter is
trashed first and erased only from the trash, and its draft follows it. `title`, `note`, `body` and
`destination_label` are the owner's and Claude's own text; nothing here is logged.
"""

from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base


class CommunicationItemRow(Base):
    """One matter that waits on the owner somewhere else: who must act, where it stands."""

    __tablename__ = "communication_items"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_communication_items_id_owner"),
        ForeignKeyConstraint(
            ["contact_id", "owner_id"],
            [f"{SCHEMA}.contacts.id", f"{SCHEMA}.contacts.owner_id"],
            name="fk_communication_items_contact_owner",
            ondelete="SET NULL (contact_id)",
        ),
        ForeignKeyConstraint(
            ["project_id", "owner_id"],
            [f"{SCHEMA}.projects.id", f"{SCHEMA}.projects.owner_id"],
            name="fk_communication_items_project_owner",
            ondelete="SET NULL (project_id)",
        ),
        ForeignKeyConstraint(
            ["task_id", "owner_id"],
            [f"{SCHEMA}.tasks.id", f"{SCHEMA}.tasks.owner_id"],
            name="fk_communication_items_task_owner",
            ondelete="SET NULL (task_id)",
        ),
        CheckConstraint(
            "char_length(title) BETWEEN 1 AND 120 AND length(btrim(title)) > 0",
            name="ck_communication_items_title",
        ),
        CheckConstraint(
            "note IS NULL OR char_length(note) BETWEEN 1 AND 4000",
            name="ck_communication_items_note",
        ),
        CheckConstraint(
            "(state = 'deferred') = (deferred_until IS NOT NULL)",
            name="ck_communication_items_deferred",
        ),
        CheckConstraint(
            "(state = 'resolved') = (resolved_at IS NOT NULL)",
            name="ck_communication_items_resolved",
        ),
        CheckConstraint("version >= 1", name="ck_communication_items_version"),
        Index("ix_communication_items_owner_changed", "owner_id", "changed_at", "id"),
        Index(
            "ix_communication_items_owner_state",
            "owner_id",
            "state",
            "attention",
            postgresql_where=text("trashed_at IS NULL"),
        ),
        Index(
            "ix_communication_items_trashed",
            "owner_id",
            "trashed_at",
            postgresql_where=text("trashed_at IS NOT NULL"),
        ),
        Index(
            "ix_communication_items_contact",
            "contact_id",
            postgresql_where=text("contact_id IS NOT NULL"),
        ),
        Index(
            "ix_communication_items_project",
            "project_id",
            postgresql_where=text("project_id IS NOT NULL"),
        ),
        Index(
            "ix_communication_items_task",
            "task_id",
            postgresql_where=text("task_id IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(120))
    note: Mapped[str | None] = mapped_column(String(4000))
    attention: Mapped[str] = mapped_column(
        String(16), default="unknown", server_default=text("'unknown'")
    )
    responsibility: Mapped[str] = mapped_column(
        String(8), default="unknown", server_default=text("'unknown'")
    )
    state: Mapped[str] = mapped_column(String(8), default="open", server_default=text("'open'"))
    deferred_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    follow_up_on: Mapped[date | None] = mapped_column(Date)
    contact_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    project_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    task_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    created_by: Mapped[str] = mapped_column(String(9))
    version: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    trashed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CommunicationDraftRow(Base):
    """The reply being written for a matter; at most one per matter, and it follows the matter."""

    __tablename__ = "communication_drafts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["item_id", "owner_id"],
            [f"{SCHEMA}.communication_items.id", f"{SCHEMA}.communication_items.owner_id"],
            name="fk_communication_drafts_item_owner",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "destination_label IS NULL OR (char_length(destination_label) BETWEEN 1 AND 120 "
            "AND length(btrim(destination_label)) > 0)",
            name="ck_communication_drafts_destination",
        ),
        CheckConstraint("version >= 1", name="ck_communication_drafts_version"),
        Index(
            "uq_communication_drafts_open_item",
            "item_id",
            unique=True,
            postgresql_where=text("closed_at IS NULL"),
        ),
        Index("ix_communication_drafts_item", "owner_id", "item_id", "created_at"),
        Index("ix_communication_drafts_owner_updated", "owner_id", "updated_at"),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    item_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    body: Mapped[str] = mapped_column(String(10000), default="", server_default=text("''"))
    destination_label: Mapped[str | None] = mapped_column(String(120))
    state: Mapped[str] = mapped_column(
        String(24), default="editing", server_default=text("'editing'")
    )
    last_edited_by: Mapped[str] = mapped_column(String(9))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
