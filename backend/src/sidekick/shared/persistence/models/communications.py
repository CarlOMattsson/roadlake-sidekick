"""Mappings for the Communications room: the matters the owner follows, the reply being drafted and
the attempts to send it.

The application role can read, insert, update and delete matters and drafts (migrations 125 and
127): a matter is trashed first and erased only from the trash, and its draft follows it. `title`,
`note`, `body`, `destination_label`, `recipients` and `subject` are the owner's and Claude's own
text; nothing here is logged. An attempt to send (migration 132) is written once, its outcome
alone is updated, and it leaves with its draft; triggers refuse a rewritten approval or outcome.

`CommunicationSourceContextRow` is the one table that may hold text read in another service. It is
UNLOGGED (migration 127), never exported and never read into memory; every row expires within 24
hours. Nothing but the Communications use cases may read or write it.
"""

from datetime import date, datetime
from typing import Any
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
from sqlalchemy.dialects.postgresql import JSONB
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
        ForeignKeyConstraint(
            ["source_reference_id", "owner_id"],
            [f"{SCHEMA}.external_references.id", f"{SCHEMA}.external_references.owner_id"],
            name="fk_communication_items_source_reference_owner",
            ondelete="SET NULL (source_reference_id)",
        ),
        ForeignKeyConstraint(
            ["review_id", "owner_id"],
            [f"{SCHEMA}.communication_reviews.id", f"{SCHEMA}.communication_reviews.owner_id"],
            name="fk_communication_items_review_owner",
            ondelete="SET NULL (review_id)",
        ),
        CheckConstraint(
            "account_label IS NULL OR (char_length(account_label) BETWEEN 1 AND 60 "
            "AND length(btrim(account_label)) > 0)",
            name="ck_communication_items_account_label",
        ),
        CheckConstraint(
            "source_kind <> 'manual' OR (account_label IS NULL AND source_reference_id IS NULL)",
            name="ck_communication_items_manual_source",
        ),
        CheckConstraint(
            "resolution IS NULL OR state = 'resolved'", name="ck_communication_items_resolution"
        ),
        Index(
            "ix_communication_items_source",
            "owner_id",
            "source_kind",
            postgresql_where=text("trashed_at IS NULL AND source_kind <> 'manual'"),
        ),
        Index(
            "ix_communication_items_source_reference",
            "source_reference_id",
            postgresql_where=text("source_reference_id IS NOT NULL"),
        ),
        Index(
            "ix_communication_items_review",
            "review_id",
            postgresql_where=text("review_id IS NOT NULL"),
        ),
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
    source_kind: Mapped[str] = mapped_column(
        String(12), default="manual", server_default=text("'manual'")
    )
    account_label: Mapped[str | None] = mapped_column(String(60))
    source_reference_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    resolution: Mapped[str | None] = mapped_column(String(16))


class CommunicationDraftRow(Base):
    """The reply for a matter: its text, where it goes and the owner's approval of exactly that. At
    most one per matter is open, and it follows the matter."""

    __tablename__ = "communication_drafts"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_communication_drafts_id_owner"),
        ForeignKeyConstraint(
            ["reply_reference_id", "owner_id"],
            [f"{SCHEMA}.external_references.id", f"{SCHEMA}.external_references.owner_id"],
            name="fk_communication_drafts_reply_reference_owner",
            ondelete="SET NULL (reply_reference_id)",
        ),
        CheckConstraint(
            "CASE WHEN provider IS NULL THEN account_label IS NULL AND recipients = '[]'::jsonb "
            "AND subject IS NULL AND reply_reference_id IS NULL ELSE provider <> 'manual' END",
            name="ck_communication_drafts_service",
        ),
        CheckConstraint(
            "account_label IS NULL OR (char_length(account_label) BETWEEN 1 AND 60 "
            "AND length(btrim(account_label)) > 0)",
            name="ck_communication_drafts_account_label",
        ),
        CheckConstraint(
            "CASE WHEN jsonb_typeof(recipients) = 'array' "
            "THEN jsonb_array_length(recipients) <= 20 "
            "AND NOT jsonb_path_exists(recipients, 'strict $[*] ? (@.type() <> \"string\")') "
            "ELSE false END",
            name="ck_communication_drafts_recipients",
        ),
        CheckConstraint(
            "subject IS NULL OR (char_length(subject) BETWEEN 1 AND 200 "
            "AND length(btrim(subject)) > 0)",
            name="ck_communication_drafts_subject",
        ),
        CheckConstraint(
            "(approved_at IS NOT NULL) = (state IN ('approved', 'delivery_pending', "
            "'provider_draft', 'sent', 'failed', 'delivery_unknown')) "
            "AND (approved_digest IS NOT NULL) = "
            "(approved_at IS NOT NULL AND body_purged_at IS NULL) "
            "AND (approved_digest IS NULL OR approved_digest ~ '^[0-9a-f]{64}$')",
            name="ck_communication_drafts_approval",
        ),
        CheckConstraint(
            "CASE WHEN state = 'sent' THEN closed_at IS NOT NULL ELSE state NOT IN ('approved', "
            "'delivery_pending', 'provider_draft', 'failed', 'delivery_unknown') "
            "OR closed_at IS NULL END",
            name="ck_communication_drafts_delivery_open",
        ),
        CheckConstraint(
            "body_purged_at IS NULL OR (state IN ('sent', 'provider_draft', 'failed', "
            "'cancelled') AND body = '' AND attachments = '[]'::jsonb)",
            name="ck_communication_drafts_purged",
        ),
        CheckConstraint(
            "delivery_mode IN ('send', 'provider_draft') "
            "AND (provider IS NOT NULL OR delivery_mode = 'send')",
            name="ck_communication_drafts_delivery_mode",
        ),
        CheckConstraint(
            "CASE WHEN jsonb_typeof(attachments) = 'array' "
            "THEN jsonb_array_length(attachments) <= 10 "
            "AND (provider IS NOT NULL OR attachments = '[]'::jsonb) "
            "AND jsonb_array_length(jsonb_path_query_array(attachments, "
            '\'strict $[*] ? (@.file_name.type() == "string" '
            '&& @.media_type.type() == "string" && @.size_bytes.type() == "number" '
            '&& (@.sha256.type() == "string" || @.sha256.type() == "null"))\')) '
            "= jsonb_array_length(attachments) ELSE false END",
            name="ck_communication_drafts_attachments",
        ),
        Index(
            "ix_communication_drafts_reply_reference",
            "reply_reference_id",
            postgresql_where=text("reply_reference_id IS NOT NULL"),
        ),
        Index(
            "ix_communication_drafts_sent_text",
            "closed_at",
            postgresql_where=text("state = 'sent' AND body_purged_at IS NULL"),
        ),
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
    provider: Mapped[str | None] = mapped_column(String(12))
    account_label: Mapped[str | None] = mapped_column(String(60))
    recipients: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    subject: Mapped[str | None] = mapped_column(String(200))
    reply_reference_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    approved_digest: Mapped[str | None] = mapped_column(String(64))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    body_purged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approval_withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approval_withdrawn_fields: Mapped[list[str] | None] = mapped_column(JSONB)
    approval_withdrawn_recipients: Mapped[dict[str, list[str]] | None] = mapped_column(JSONB)
    delivery_mode: Mapped[str] = mapped_column(
        String(16), default="send", server_default=text("'send'")
    )
    attachments: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    approval_withdrawn_attachments: Mapped[dict[str, list[dict[str, Any]]] | None] = mapped_column(
        JSONB
    )


class CommunicationDeliveryRow(Base):
    """One attempt to send one approved draft, with its outcome; never any of the text."""

    __tablename__ = "communication_deliveries"
    __table_args__ = (
        ForeignKeyConstraint(
            ["draft_id", "owner_id"],
            [f"{SCHEMA}.communication_drafts.id", f"{SCHEMA}.communication_drafts.owner_id"],
            name="fk_communication_deliveries_draft_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["message_reference_id", "owner_id"],
            [f"{SCHEMA}.external_references.id", f"{SCHEMA}.external_references.owner_id"],
            name="fk_communication_deliveries_message_reference_owner",
            ondelete="SET NULL (message_reference_id)",
        ),
        CheckConstraint(
            "CASE WHEN digest IS NULL THEN outcome <> 'pending' ELSE digest ~ '^[0-9a-f]{64}$' END",
            name="ck_communication_deliveries_digest",
        ),
        CheckConstraint(
            "outcome IN ('pending', 'drafted', 'sent', 'failed', 'unknown')",
            name="ck_communication_deliveries_outcome",
        ),
        CheckConstraint(
            "(outcome = 'pending') = (outcome_at IS NULL)",
            name="ck_communication_deliveries_outcome_at",
        ),
        CheckConstraint(
            "CASE outcome WHEN 'pending' THEN evidence IS NULL "
            "WHEN 'unknown' THEN evidence IS NULL OR evidence = 'agent_reported' "
            "ELSE evidence IS NOT NULL AND evidence IN ('agent_reported', 'source_verified') END",
            name="ck_communication_deliveries_evidence",
        ),
        CheckConstraint(
            "CASE outcome WHEN 'failed' THEN error_code IS NOT NULL "
            "WHEN 'unknown' THEN true ELSE error_code IS NULL END",
            name="ck_communication_deliveries_error",
        ),
        CheckConstraint(
            "error_code IS NULL OR error_code NOT IN ('attachment_too_large', "
            "'draft_discarded') OR outcome = 'failed'",
            name="ck_communication_deliveries_failed_only",
        ),
        CheckConstraint(
            "message_reference_id IS NULL OR outcome IN ('sent', 'drafted')",
            name="ck_communication_deliveries_message",
        ),
        CheckConstraint(
            "(outcome <> 'drafted' OR drafted_at IS NOT NULL) "
            "AND (drafted_at IS NULL OR outcome IN ('drafted', 'sent', 'failed'))",
            name="ck_communication_deliveries_drafted",
        ),
        Index(
            "uq_communication_deliveries_live",
            "draft_id",
            unique=True,
            postgresql_where=text("outcome <> 'failed'"),
        ),
        Index("ix_communication_deliveries_draft", "owner_id", "draft_id", "started_at"),
        Index(
            "ix_communication_deliveries_drafted",
            "drafted_at",
            postgresql_where=text("drafted_at IS NOT NULL"),
        ),
        Index(
            "ix_communication_deliveries_pending",
            "started_at",
            postgresql_where=text("outcome = 'pending'"),
        ),
        Index(
            "ix_communication_deliveries_message_reference",
            "message_reference_id",
            postgresql_where=text("message_reference_id IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    draft_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    digest: Mapped[str | None] = mapped_column(String(64))
    client_id: Mapped[str] = mapped_column(String(500))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    outcome: Mapped[str] = mapped_column(
        String(8), default="pending", server_default=text("'pending'")
    )
    outcome_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    evidence: Mapped[str | None] = mapped_column(String(16))
    message_reference_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    error_code: Mapped[str | None] = mapped_column(String(24))
    drafted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CommunicationReviewRow(Base):
    """What Claude looked at in one source: the window, what was searched and what was out of reach.

    Counts and short notes in Claude's own words; never message text. Erased after 90 days.
    """

    __tablename__ = "communication_reviews"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_communication_reviews_id_owner"),
        CheckConstraint("source_kind <> 'manual'", name="ck_communication_reviews_source"),
        CheckConstraint(
            "account_label IS NULL OR (char_length(account_label) BETWEEN 1 AND 60 "
            "AND length(btrim(account_label)) > 0)",
            name="ck_communication_reviews_account",
        ),
        CheckConstraint("window_from <= window_to", name="ck_communication_reviews_window"),
        CheckConstraint(
            "(scope_note IS NULL OR char_length(scope_note) BETWEEN 1 AND 300) "
            "AND (not_accessed_note IS NULL OR char_length(not_accessed_note) BETWEEN 1 AND 300)",
            name="ck_communication_reviews_notes",
        ),
        CheckConstraint("item_count >= 0", name="ck_communication_reviews_count"),
        Index("ix_communication_reviews_owner_source", "owner_id", "source_kind", "started_at"),
        Index("ix_communication_reviews_started", "started_at"),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    source_kind: Mapped[str] = mapped_column(String(12))
    account_label: Mapped[str | None] = mapped_column(String(60))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    window_from: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    window_to: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    scope_note: Mapped[str | None] = mapped_column(String(300))
    not_accessed_note: Mapped[str | None] = mapped_column(String(300))
    item_count: Mapped[int] = mapped_column(Integer)


class CommunicationSourceContextRow(Base):
    """Text Claude read in another service, kept next to a matter for at most 24 hours.

    The table is UNLOGGED: its content never reaches the write-ahead log. `expires_at` is set by
    the server and the table refuses a row that lives longer than a day. Never exported, never read
    into memory, never copied to an event, an audit row or an idempotency record.
    """

    __tablename__ = "communication_source_context"
    __table_args__ = (
        ForeignKeyConstraint(
            ["item_id", "owner_id"],
            [f"{SCHEMA}.communication_items.id", f"{SCHEMA}.communication_items.owner_id"],
            name="fk_communication_source_context_item_owner",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["source_reference_id", "owner_id"],
            [f"{SCHEMA}.external_references.id", f"{SCHEMA}.external_references.owner_id"],
            name="fk_communication_source_context_reference_owner",
            ondelete="SET NULL (source_reference_id)",
        ),
        CheckConstraint(
            "kind IN ('summary', 'excerpt')", name="ck_communication_source_context_kind"
        ),
        CheckConstraint(
            "char_length(content) BETWEEN 1 AND 4000",
            name="ck_communication_source_context_content",
        ),
        CheckConstraint("source_kind <> 'manual'", name="ck_communication_source_context_source"),
        CheckConstraint(
            "expires_at > created_at AND expires_at <= created_at + interval '24 hours'",
            name="ck_communication_source_context_expiry",
        ),
        Index("ix_communication_source_context_item", "owner_id", "item_id", "expires_at"),
        Index("ix_communication_source_context_expires", "expires_at"),
        {"schema": SCHEMA, "prefixes": ["UNLOGGED"]},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    item_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(String(8))
    content: Mapped[str] = mapped_column(String(4000))
    source_kind: Mapped[str] = mapped_column(String(12))
    source_reference_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
