"""Mappings for the reading library: settings, sources, wiki pages, facts and the vault manifest.

The application role may do all four operations (migration 129) except that it never deletes
`library_settings` and never updates a page revision or a link between a source and a page: those
rows are written and erased, not changed. Titles, addresses, texts and facts are the owner's
reading and third-party text; nothing here is logged.
"""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CHAR,
    Boolean,
    CheckConstraint,
    Computed,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .base import SCHEMA, Base


def _owned(column: str, table: str, name: str) -> ForeignKeyConstraint:
    """A link to a row of `table` that must belong to the same owner and leaves with it."""

    return ForeignKeyConstraint(
        [column, "owner_id"],
        [f"{SCHEMA}.{table}.id", f"{SCHEMA}.{table}.owner_id"],
        name=name,
        ondelete="CASCADE",
    )


class LibrarySettingsRow(Base):
    """One row per owner, written on first use. The library is off until the owner turns it on."""

    __tablename__ = "library_settings"
    __table_args__ = (
        CheckConstraint("version >= 1", name="ck_library_settings_version"),
        {"schema": SCHEMA},
    )
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    vault_mirror: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    guide_note: Mapped[str | None] = mapped_column(String(4000))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LibraryItemRow(Base):
    """One saved source.

    `capture_text` is raw text waiting to be processed and is never rendered; `body_markdown` is
    neutralised. One untrashed source per owner holds a `url_key`, and one source in all holds an
    `import_sha` (the digest of an imported vault file).
    """

    __tablename__ = "library_items"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_library_items_id_owner"),
        CheckConstraint("length(btrim(title)) > 0", name="ck_library_items_title"),
        CheckConstraint(
            "(url IS NULL AND url_key IS NULL AND source_domain IS NULL) "
            "OR (url IS NOT NULL AND url ~ '^https?://' "
            "AND url_key IS NOT NULL AND source_domain IS NOT NULL)",
            name="ck_library_items_url",
        ),
        CheckConstraint(
            "capture_text IS NULL OR char_length(capture_text) <= 200000",
            name="ck_library_items_capture_text",
        ),
        CheckConstraint(
            "body_markdown IS NULL OR char_length(body_markdown) <= 60000",
            name="ck_library_items_body",
        ),
        CheckConstraint(
            "(processing = 'unprocessed' AND body_markdown IS NULL) "
            "OR (processing = 'processed' AND capture_text IS NULL)",
            name="ck_library_items_processing",
        ),
        CheckConstraint(
            "captured_via IN ('claude', 'app', 'companion', 'vault')",
            name="ck_library_items_captured_via",
        ),
        CheckConstraint(
            "(reading_state = 'added' AND skimmed_at IS NULL AND read_at IS NULL) "
            "OR (reading_state = 'skimmed' AND skimmed_at IS NOT NULL AND read_at IS NULL) "
            "OR (reading_state = 'read' AND read_at IS NOT NULL)",
            name="ck_library_items_reading",
        ),
        CheckConstraint(
            "read_next = (read_next_at IS NOT NULL)", name="ck_library_items_read_next"
        ),
        CheckConstraint(
            "reading_minutes IS NULL OR reading_minutes BETWEEN 1 AND 600",
            name="ck_library_items_reading_minutes",
        ),
        CheckConstraint("vault_slug ~ '^[a-z0-9-]{1,60}$'", name="ck_library_items_vault_slug"),
        CheckConstraint("version >= 1", name="ck_library_items_version"),
        Index(
            "uq_library_items_url_key",
            "owner_id",
            "url_key",
            unique=True,
            postgresql_where=text("url_key IS NOT NULL AND trashed_at IS NULL"),
        ),
        Index(
            "uq_library_items_import_sha",
            "owner_id",
            "import_sha",
            unique=True,
            postgresql_where=text("import_sha IS NOT NULL"),
        ),
        Index("ix_library_items_owner_created", "owner_id", "created_at", "id"),
        Index(
            "ix_library_items_trashed",
            "owner_id",
            "trashed_at",
            postgresql_where=text("trashed_at IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    url: Mapped[str | None] = mapped_column(String(2048))
    url_key: Mapped[str | None] = mapped_column(CHAR(64))
    source_domain: Mapped[str | None] = mapped_column(String(253))
    capture_text: Mapped[str | None] = mapped_column(Text)
    import_sha: Mapped[str | None] = mapped_column(CHAR(64))
    body_markdown: Mapped[str | None] = mapped_column(Text)
    body_truncated: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    summary: Mapped[str | None] = mapped_column(String(1200))
    processing: Mapped[str] = mapped_column(String(12))
    captured_via: Mapped[str] = mapped_column(String(12))
    reading_state: Mapped[str] = mapped_column(
        String(8), default="added", server_default=text("'added'")
    )
    skimmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    read_next: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    read_next_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reading_minutes: Mapped[int | None] = mapped_column(SmallInteger)
    vault_slug: Mapped[str] = mapped_column(String(60))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    trashed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    search_vector: Mapped[str | None] = mapped_column(
        TSVECTOR,
        Computed(
            "setweight(to_tsvector('simple', coalesce(title, '')), 'A') || "
            "setweight(to_tsvector('simple', coalesce(summary, '')), 'B') || "
            "setweight(to_tsvector('simple', coalesce(body_markdown, '')), 'C')",
            persisted=True,
        ),
    )


class LibraryPageRow(Base):
    """One wiki page. An empty body is a topic nobody has written about yet."""

    __tablename__ = "library_pages"
    __table_args__ = (
        UniqueConstraint("id", "owner_id", name="uq_library_pages_id_owner"),
        CheckConstraint(
            "length(btrim(title)) > 0 AND length(title_key) > 0", name="ck_library_pages_title"
        ),
        CheckConstraint("char_length(body_markdown) <= 40000", name="ck_library_pages_body"),
        CheckConstraint("written_by IN ('claude', 'you')", name="ck_library_pages_written_by"),
        CheckConstraint("revision >= 1", name="ck_library_pages_revision"),
        CheckConstraint("vault_slug ~ '^[a-z0-9-]{1,60}$'", name="ck_library_pages_vault_slug"),
        CheckConstraint("version >= 1", name="ck_library_pages_version"),
        Index(
            "uq_library_pages_title_key",
            "owner_id",
            "title_key",
            unique=True,
            postgresql_where=text("trashed_at IS NULL"),
        ),
        Index(
            "ix_library_pages_trashed",
            "owner_id",
            "trashed_at",
            postgresql_where=text("trashed_at IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(200))
    title_key: Mapped[str] = mapped_column(String(200))
    body_markdown: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    written_by: Mapped[str] = mapped_column(String(8))
    revision: Mapped[int] = mapped_column(Integer, default=1)
    vault_slug: Mapped[str] = mapped_column(String(60))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    trashed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    search_vector: Mapped[str | None] = mapped_column(
        TSVECTOR,
        Computed(
            "setweight(to_tsvector('simple', coalesce(title, '')), 'A') || "
            "setweight(to_tsvector('simple', coalesce(body_markdown, '')), 'C')",
            persisted=True,
        ),
    )


class LibraryPageRevisionRow(Base):
    """What a page said at one revision. Written once; the application keeps the latest ones."""

    __tablename__ = "library_page_revisions"
    __table_args__ = (
        _owned("page_id", "library_pages", "fk_library_page_revisions_page_owner"),
        UniqueConstraint("page_id", "revision", name="uq_library_page_revisions_page_revision"),
        CheckConstraint("revision >= 1", name="ck_library_page_revisions_revision"),
        CheckConstraint(
            "char_length(body_markdown) <= 40000", name="ck_library_page_revisions_body"
        ),
        CheckConstraint(
            "written_by IN ('claude', 'you')", name="ck_library_page_revisions_written_by"
        ),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    page_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    revision: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(200))
    body_markdown: Mapped[str] = mapped_column(Text)
    written_by: Mapped[str] = mapped_column(String(8))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class LibraryItemPageRow(Base):
    """This source belongs to this page. A row is written and erased, never changed."""

    __tablename__ = "library_item_pages"
    __table_args__ = (
        _owned("item_id", "library_items", "fk_library_item_pages_item_owner"),
        _owned("page_id", "library_pages", "fk_library_item_pages_page_owner"),
        Index("ix_library_item_pages_page", "page_id", "item_id"),
        {"schema": SCHEMA},
    )
    item_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    page_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))


class LibraryFactRow(Base):
    """One question and answer pair, proposed by Claude and accepted or rejected by the owner.

    `prompt` and `answer` never change after the row was written: editing a fact is a new fact and
    the old one in the trash, so a card never silently changes what it asks.
    """

    __tablename__ = "library_facts"
    __table_args__ = (
        _owned("item_id", "library_items", "fk_library_facts_item_owner"),
        UniqueConstraint("id", "owner_id", name="uq_library_facts_id_owner"),
        CheckConstraint('"position" BETWEEN 0 AND 19', name="ck_library_facts_position"),
        CheckConstraint(
            "length(btrim(prompt)) > 0 AND length(btrim(answer)) > 0", name="ck_library_facts_text"
        ),
        CheckConstraint(
            "(source_url IS NULL AND source_key IS NULL) "
            "OR (source_url IS NOT NULL AND source_url ~ '^https?://' AND source_key IS NOT NULL)",
            name="ck_library_facts_source",
        ),
        CheckConstraint(
            "(state = 'proposed' AND decided_at IS NULL) "
            "OR (state IN ('accepted', 'rejected') AND decided_at IS NOT NULL)",
            name="ck_library_facts_state",
        ),
        CheckConstraint("written_by IN ('claude', 'you')", name="ck_library_facts_written_by"),
        CheckConstraint("version >= 1", name="ck_library_facts_version"),
        Index(
            "ix_library_facts_item",
            "owner_id",
            "item_id",
            postgresql_where=text("item_id IS NOT NULL AND trashed_at IS NULL"),
        ),
        Index(
            "ix_library_facts_source_key",
            "owner_id",
            "source_key",
            postgresql_where=text("source_key IS NOT NULL AND trashed_at IS NULL"),
        ),
        Index("ix_library_facts_proposal", "owner_id", "proposal_id"),
        Index("ix_library_facts_owner_created", "owner_id", "created_at"),
        {"schema": SCHEMA},
    )
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True)
    owner_id: Mapped[UUID] = mapped_column(ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"))
    item_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    proposal_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    position: Mapped[int] = mapped_column(SmallInteger)
    prompt: Mapped[str] = mapped_column(String(200))
    answer: Mapped[str] = mapped_column(String(300))
    source_key: Mapped[str | None] = mapped_column(CHAR(64))
    source_url: Mapped[str | None] = mapped_column(String(2048))
    source_title: Mapped[str | None] = mapped_column(String(200))
    state: Mapped[str] = mapped_column(
        String(10), default="proposed", server_default=text("'proposed'")
    )
    written_by: Mapped[str] = mapped_column(String(8))
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    trashed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LibraryVaultFileRow(Base):
    """What Sidekick last wrote to one file of the vault folder. Derived, never exported."""

    __tablename__ = "library_vault_files"
    __table_args__ = (
        CheckConstraint(
            "(record_kind IN ('item', 'page') AND record_id IS NOT NULL) "
            "OR (record_kind IN ('index', 'guide') AND record_id IS NULL)",
            name="ck_library_vault_files_record",
        ),
        CheckConstraint(
            "state IN ('ok', 'edited_outside', 'orphan')", name="ck_library_vault_files_state"
        ),
        Index(
            "ix_library_vault_files_record",
            "owner_id",
            "record_id",
            postgresql_where=text("record_id IS NOT NULL"),
        ),
        {"schema": SCHEMA},
    )
    owner_id: Mapped[UUID] = mapped_column(
        ForeignKey(f"{SCHEMA}.users.id", ondelete="CASCADE"), primary_key=True
    )
    rel_path: Mapped[str] = mapped_column(String(300), primary_key=True)
    record_kind: Mapped[str] = mapped_column(String(8))
    record_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    written_sha: Mapped[str] = mapped_column(CHAR(64))
    written_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    state: Mapped[str] = mapped_column(String(16))
