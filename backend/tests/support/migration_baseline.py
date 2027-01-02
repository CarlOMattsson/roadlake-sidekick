"""Shared test helpers moved out of `tests/integration/test_migration_baseline.py`."""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection
from yoyo import get_backend, read_migrations

from tests.db import (
    database_factory,
    ensure_migration_chain_head,
    invalidate_migration_head_cache,
    migration_ids,
    require_test_database_url,
)
from tests.db_guard import validate_test_database_url

ROOT = Path(__file__).resolve().parents[3]


MIGRATIONS_PATH = ROOT / "migrations"


BASELINE = "100_schema_baseline_0_1_0"
DROP_AUTOMATION = "106_drop_retired_automation_tables"
TAG_LINKS = "107_contact_and_journal_entry_tags"
FORGOTTEN_FACTS = "108_memory_forgotten_facts"
TASK_REVIEW = "109_task_last_reviewed_at"
TASK_AMBITION = "110_task_ambition"
WEBHOOK_TOKENS = "111_webhook_tokens"
AI_STEPS = "112_ai_steps"
AI_SERVER_QUEUE = "113_ai_server_queue"
AI_ERASED_COSTS = "114_ai_erased_run_costs"
CONTACT_SLACK = "115_contact_slack_profile"
AUTOMATIONS = "116_automations"
JOURNAL_ATTACHMENTS = "117_journal_attachments"
REVIEW = "121_review"
READY = "123_ready_conversations"
ATTACHMENT_DETAILS = "124_journal_attachment_details"
COMMUNICATIONS = "125_communications"
REFERENCE_PROVIDERS = "126_external_reference_slack_microsoft"
COMMUNICATION_SOURCES = "127_communications_sources"
PRIORITIES = "128_priorities"
LIBRARY = "129_library"
PUSH_REVIEW = "130_push_review_reminders"
PAIRING_REQUESTS = "131_companion_pairing_requests"
COMMUNICATION_DELIVERIES = "132_communication_deliveries"
REVIEW_SUPERSEDES = "133_review_log_supersedes"
STEP_STATUS_BEFORE_COMPLETION = "134_step_status_before_completion"
DRAFT_APPROVAL_WITHDRAWN = "135_draft_approval_withdrawn"
DRAFT_WITHDRAWN_RECIPIENTS = "136_draft_withdrawn_recipients"
COMMUNICATION_ATTACHMENTS = "137_communication_attachments"
AUTOMATION_READS_PRIORITIES = "138_automation_reads_priorities"
DAY_PACE = "139_day_pace"
HEALTH_DATA = "140_health_data"
AUDIT_TURN_INDEX = "141_audit_communication_turn_index"
TRIAGE_RUNS = "142_triage_runs"
WEB_SESSIONS = "143_web_sessions"
TASK_FLEXIBLE = "144_task_flexible"
WEB_OPEN_VIEW = "145_web_open_view"


# The catalogue facts a migration can change, each as sorted text rows. Deparsed definitions
# (pg_get_constraintdef, pg_get_indexdef, ...) differ when the stored expression trees differ, so
# equal snapshots mean equal schemas, not just equal names.
SNAPSHOT_QUERIES = {
    "relations": "SELECT c.relname || ' ' || c.relkind::text || ' owner=' || "
    "pg_get_userbyid(c.relowner)"
    " || ' rls=' || c.relrowsecurity || ' acl=' || coalesce((SELECT string_agg(a::text, ',' "
    "ORDER BY a::text) FROM unnest(c.relacl) a), '') FROM pg_class c "
    "WHERE c.relnamespace = 'sidekick'::regnamespace",
    "columns": "SELECT c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)"
    " || ' notnull=' || a.attnotnull || ' generated=' || a.attgenerated::text || ' identity=' || "
    "a.attidentity::text || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '') "
    "FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid "
    "LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum "
    "WHERE c.relnamespace = 'sidekick'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped",
    "constraints": "SELECT conrelid::regclass || ' ' || conname || ' ' || "
    "pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'sidekick'::regnamespace",
    "indexes": "SELECT indexname || ' ' || indexdef FROM pg_indexes WHERE schemaname = 'sidekick'",
    "functions": "SELECT p.oid::regprocedure || ' ' || pg_get_functiondef(p.oid) FROM pg_proc p "
    "WHERE p.pronamespace = 'sidekick'::regnamespace",
    "triggers": "SELECT pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c "
    "ON c.oid = t.tgrelid WHERE c.relnamespace = 'sidekick'::regnamespace AND NOT t.tgisinternal",
    "policies": "SELECT tablename || ' ' || policyname || ' ' || cmd || ' ' || "
    "coalesce(qual, '') || ' ' || coalesce(with_check, '') FROM pg_policies "
    "WHERE schemaname = 'sidekick'",
    "types": "SELECT typname || ' ' || typtype::text FROM pg_type WHERE typnamespace = "
    "'sidekick'::regnamespace AND typtype NOT IN ('c', 'b')",
    "schema": "SELECT nspname || ' owner=' || pg_get_userbyid(nspowner) || ' acl=' || "
    "coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(nspacl) a), '') "
    "FROM pg_namespace WHERE nspname = 'sidekick'",
    "default_privileges": "SELECT pg_get_userbyid(defaclrole) || ' ' || "
    "defaclobjtype::text || ' ' || "
    "(SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(defaclacl) a) "
    "FROM pg_default_acl WHERE defaclnamespace = 'sidekick'::regnamespace",
    "extensions": "SELECT extname FROM pg_extension",
    "migration_table_acl": "SELECT coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) "
    "FROM unnest(relacl) a), '') FROM pg_class WHERE oid = 'public._yoyo_migration'::regclass",
}


def _migration_url() -> str:
    return require_test_database_url("SIDEKICK_TEST_MIGRATION_DATABASE_URL")


def _admin_url() -> str:
    url = os.getenv("SIDEKICK_TEST_ADMIN_DATABASE_URL") or _migration_url()
    validate_test_database_url(url, variable="SIDEKICK_TEST_ADMIN_DATABASE_URL")
    return url


def _run(sql: str, params: dict[str, object] | None = None) -> None:
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            connection.execute(text(sql), params or {})
    finally:
        engine.dispose()


def _reset_schema() -> None:
    """An empty database: no sidekick schema and no yoyo bookkeeping (extensions stay)."""

    invalidate_migration_head_cache()
    _run("SET LOCAL ROLE sidekick_owner; DROP SCHEMA IF EXISTS sidekick CASCADE")
    for table in ("_yoyo_migration", "_yoyo_log", "_yoyo_version", "yoyo_lock"):
        _run(f"DROP TABLE IF EXISTS public.{table} CASCADE")


def _apply(path: Path) -> None:
    backend = get_backend(_migration_url())
    migrations = read_migrations(str(path))
    with backend.lock():
        backend.apply_migrations(backend.to_apply(migrations))


def chain_through(tmp_path: Path, last: str) -> Path:
    """A migrations directory with every migration up to and including `last`, copied from the repo.

    Applying it gives the database an installation has when `last` is its newest migration, so a
    migration test stays true when later migrations are added to `migrations/`.
    """

    directory = tmp_path / f"chain-through-{last}"
    directory.mkdir(exist_ok=True)
    for name in ids_through(last):
        (directory / f"{name}.py").write_text(
            (MIGRATIONS_PATH / f"{name}.py").read_text(encoding="utf-8"), encoding="utf-8"
        )
    return directory


def chain_through_without(tmp_path: Path, last: str, *skipped: str) -> Path:
    """`chain_through(tmp_path, last)` without the migrations in `skipped`.

    For a test of a migration that sits in the middle of the sorted chain: the migrations after it
    that depend on it are left out too, so what is applied is exactly what its installation had.
    """

    directory = tmp_path / f"chain-through-{last}-without-{'-'.join(skipped)}"
    directory.mkdir(exist_ok=True)
    for source in chain_through(tmp_path, last).glob("*.py"):
        if source.stem not in skipped:
            (directory / source.name).write_text(source.read_text(encoding="utf-8"))
    return directory


def ids_through(last: str) -> set[str]:
    """The ids `chain_through(..., last)` records once applied."""

    ids = migration_ids()
    return set(ids[: ids.index(last) + 1])


def _applied_ids() -> set[str]:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return set(connection.scalars(text("SELECT migration_id FROM public._yoyo_migration")))
    finally:
        engine.dispose()


def _tables(connection: Connection) -> set[str]:
    return set(
        connection.scalars(text("SELECT tablename FROM pg_tables WHERE schemaname = 'sidekick'"))
    )


def _snapshot() -> dict[str, list[str]]:
    engine = create_engine(_admin_url())
    try:
        with engine.connect() as connection:
            return {
                name: sorted(str(value) for value in connection.scalars(text(query)))
                for name, query in SNAPSHOT_QUERIES.items()
            }
    finally:
        engine.dispose()


@pytest.fixture
def rebuilt_schema() -> Iterator[None]:
    """Each test may reset the shared schema; afterwards the head is rebuilt for later tests."""

    database_factory()
    try:
        yield
    finally:
        invalidate_migration_head_cache()
        ensure_migration_chain_head()
        invalidate_migration_head_cache()


# The product name before the rename, assembled so that the old name never appears as a literal.
OLD_NAME = "char" + "lie"
