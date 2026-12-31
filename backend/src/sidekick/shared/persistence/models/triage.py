"""Mappings for triage: runs, their rows and the owner's decisions (migration 142).

The application role may read, insert and update the three tables and delete nothing. A row
leaves only with its Task, its run or its owner, through the foreign keys. `short`, `evidence`,
`person_label`, `next_step`, `sources`, `passes` and `previous` are personal text or what was
read about a Task: nothing here logs them, they are not part of the owner export and the worker
erases them 30 days after the run ends (`sidekick.triage.retention`).
"""

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    Date,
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
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base

_OPEN_RUN = "state IN ('investigating', 'ready')"


def _owned(column: str, parent: str, name: str, ondelete: str) -> ForeignKeyConstraint:
    """A reference that can only point at a row of the same owner."""

    return ForeignKeyConstraint(
        [column, "owner_id"],
        [f"{SCHEMA}.{parent}.id", f"{SCHEMA}.{parent}.owner_id"],
        name=name,
        ondelete=ondelete,
    )


class TriageRunRow(Base):
    __tablename__ = "triage_runs"
    __table_args__ = (
        _owned("project_id", "projects", "fk_triage_runs_project_owner", "SET NULL (project_id)"),
        _owned("domain_id", "domains", "fk_triage_runs_domain_owner", "SET NULL (domain_id)"),
        ForeignKeyConstraint(
            ["based_on_run_id", "owner_id"],
            [f"{SCHEMA}.triage_runs.id", f"{SCHEMA}.triage_runs.owner_id"],
            name="fk_triage_runs_based_on_owner",
        ),
        UniqueConstraint("id", "owner_id", name="uq_triage_runs_id_owner"),
        CheckConstraint(
            "state IN ('investigating', 'ready', 'closed', 'cancelled', 'expired')",
            name="ck_triage_runs_state",
        ),
        CheckConstraint("scope IN ('due', 'all_open')", name="ck_triage_runs_scope"),
        CheckConstraint(
            "task_total >= 0 AND rules_version >= 1 AND version >= 1",
            name="ck_triage_runs_counts",
        ),
        CheckConstraint(
            f"(closed_at IS NULL) = ({_OPEN_RUN})",
            name="ck_triage_runs_closed",
        ),
        CheckConstraint("state <> 'ready' OR ready_at IS NOT NULL", name="ck_triage_runs_ready"),
        Index(
            "uq_triage_runs_open",
            "owner_id",
            unique=True,
            postgresql_where=text(_OPEN_RUN),
        ),
        Index("ix_triage_runs_owner_created", "owner_id", "created_at", "id"),
        Index("ix_triage_runs_expiry", "expires_at", postgresql_where=text(_OPEN_RUN)),
        Index(
            "ix_triage_runs_purge",
            "closed_at",
            postgresql_where=text("closed_at IS NOT NULL AND purged_at IS NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    state: Mapped[str] = mapped_column(String(16))
    scope: Mapped[str] = mapped_column(String(8))
    project_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    domain_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    task_total: Mapped[int] = mapped_column(Integer)
    rules_version: Mapped[int] = mapped_column(Integer)
    based_on_run_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    investigated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ready_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    purged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TriageDecisionRow(Base):
    __tablename__ = "triage_decisions"
    __table_args__ = (
        _owned("run_id", "triage_runs", "fk_triage_decisions_run_owner", "CASCADE"),
        UniqueConstraint("id", "run_id", "owner_id", name="uq_triage_decisions_id_run_owner"),
        CheckConstraint(
            "(kind = 'single' AND item_count = 1 AND group_digest IS NULL) "
            "OR (kind = 'group' AND item_count BETWEEN 1 AND 25 AND group_digest IS NOT NULL)",
            name="ck_triage_decisions_kind",
        ),
        CheckConstraint("version >= 1", name="ck_triage_decisions_version"),
        CheckConstraint(
            "surface IN ('claude_desktop', 'browser')", name="ck_triage_decisions_surface"
        ),
        Index("ix_triage_decisions_run", "run_id", "decided_at"),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    run_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    kind: Mapped[str] = mapped_column(String(8))
    item_count: Mapped[int] = mapped_column(Integer)
    group_digest: Mapped[str | None] = mapped_column(CHAR(64))
    surface: Mapped[str | None] = mapped_column(String(16))
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    undone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, default=1)


class TriageItemRow(Base):
    __tablename__ = "triage_items"
    __table_args__ = (
        _owned("run_id", "triage_runs", "fk_triage_items_run_owner", "CASCADE"),
        _owned("task_id", "tasks", "fk_triage_items_task_owner", "CASCADE"),
        _owned("contact_id", "contacts", "fk_triage_items_contact_owner", "SET NULL (contact_id)"),
        _owned(
            "waiting_contact_id",
            "contacts",
            "fk_triage_items_waiting_contact_owner",
            "SET NULL (waiting_contact_id)",
        ),
        _owned(
            "merge_into_task_id",
            "tasks",
            "fk_triage_items_merge_owner",
            "SET NULL (merge_into_task_id)",
        ),
        _owned(
            "final_merge_into_task_id",
            "tasks",
            "fk_triage_items_final_merge_owner",
            "SET NULL (final_merge_into_task_id)",
        ),
        ForeignKeyConstraint(
            ["decision_id", "run_id", "owner_id"],
            [
                f"{SCHEMA}.triage_decisions.id",
                f"{SCHEMA}.triage_decisions.run_id",
                f"{SCHEMA}.triage_decisions.owner_id",
            ],
            name="fk_triage_items_decision_run_owner",
        ),
        UniqueConstraint("run_id", "task_id", name="uq_triage_items_run_task"),
        CheckConstraint(
            "state IN ('open', 'proposed', 'approved', 'changed', 'rejected')",
            name="ck_triage_items_state",
        ),
        CheckConstraint(
            "(state = 'open') = (verdict IS NULL) AND (verdict IS NULL) = (still_open IS NULL)",
            name="ck_triage_items_proposal",
        ),
        CheckConstraint(
            "reason IN ('already_answered', 'replaced', 'moment_passed', 'quiet', "
            "'someone_else', 'no_longer_relevant')",
            name="ck_triage_items_reason",
        ),
        CheckConstraint(
            "doubts <@ ARRAY['no_direct_evidence', 'conflicting_evidence', "
            "'inferred_from_silence', 'old_evidence', 'identity_unclear', 'other']"
            "::character varying[]",
            name="ck_triage_items_doubts",
        ),
        CheckConstraint(
            "(state IN ('approved', 'changed')) = (final_verdict IS NOT NULL) "
            "AND (state IN ('approved', 'changed', 'rejected')) = (decision_id IS NOT NULL) "
            "AND (state = 'rejected') = (rejected_at IS NOT NULL) "
            "AND (state = 'rejected') = (rejected_basis IS NOT NULL)",
            name="ck_triage_items_outcome",
        ),
        CheckConstraint(
            "CASE WHEN jsonb_typeof(sources) = 'array' "
            "THEN jsonb_array_length(sources) <= 5 ELSE false END "
            "AND cardinality(source_digests) <= 5",
            name="ck_triage_items_sources",
        ),
        CheckConstraint(
            "CASE WHEN jsonb_typeof(passes) = 'array' "
            "THEN jsonb_array_length(passes) <= 3 ELSE false END",
            name="ck_triage_items_passes",
        ),
        CheckConstraint(
            "chapter IN ('check_yourself', 'already_answered', 'replaced', 'moment_passed', "
            "'quiet', 'someone_else', 'no_longer_relevant', 'stays')",
            name="ck_triage_items_chapter",
        ),
        CheckConstraint(
            "(chapter IS NULL) = (part IS NULL) AND (chapter IS NULL) = (position IS NULL) "
            "AND (example IS NULL OR chapter IS NOT NULL) "
            "AND (example IS NULL OR example IN ('strongest', 'typical', 'weakest'))",
            name="ck_triage_items_placement",
        ),
        CheckConstraint(
            "task_basis ~ '^[0-9a-f]{64}$' "
            "AND (rejected_basis IS NULL OR rejected_basis ~ '^[0-9a-f]{64}$')",
            name="ck_triage_items_basis",
        ),
        CheckConstraint("version >= 1 AND queue_position >= 0", name="ck_triage_items_counts"),
        Index("ix_triage_items_queue", "run_id", "state", "queue_position"),
        Index("ix_triage_items_chapter", "run_id", "chapter", "part", "position"),
        Index("ix_triage_items_owner_task", "owner_id", "task_id"),
        Index(
            "ix_triage_items_decision",
            "decision_id",
            postgresql_where=text("decision_id IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    run_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    task_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    task_version: Mapped[int] = mapped_column(Integer)
    task_basis: Mapped[str] = mapped_column(CHAR(64))
    queue_position: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(16))
    verdict: Mapped[str | None] = mapped_column(String(16))
    reason: Mapped[str | None] = mapped_column(String(24))
    short: Mapped[str | None] = mapped_column(String(120))
    evidence: Mapped[str | None] = mapped_column(String(1200))
    evidence_on: Mapped[date | None] = mapped_column(Date)
    still_open: Mapped[bool | None] = mapped_column(Boolean)
    doubts: Mapped[list[str]] = mapped_column(
        ARRAY(String(24)), default=list, server_default=text("'{}'")
    )
    person_label: Mapped[str | None] = mapped_column(String(80))
    contact_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    merge_into_task_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    waiting_contact_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    follow_up_on: Mapped[date | None] = mapped_column(Date)
    next_step: Mapped[str | None] = mapped_column(String(200))
    sources: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    source_digests: Mapped[list[str]] = mapped_column(
        ARRAY(CHAR(64)), default=list, server_default=text("'{}'")
    )
    passes: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb")
    )
    chapter: Mapped[str | None] = mapped_column(String(24))
    part: Mapped[int | None] = mapped_column(SmallInteger)
    position: Mapped[int | None] = mapped_column(SmallInteger)
    example: Mapped[str | None] = mapped_column(String(12))
    final_verdict: Mapped[str | None] = mapped_column(String(16))
    final_merge_into_task_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    decision_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    previous: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    applied_task_version: Mapped[int | None] = mapped_column(Integer)
    rejected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rejected_basis: Mapped[str | None] = mapped_column(CHAR(64))
    version: Mapped[int] = mapped_column(Integer, default=1)
