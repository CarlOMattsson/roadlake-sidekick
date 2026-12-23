"""The reading library survives an export and a restore into another owner: the settings, the
sources (read, unprocessed and trashed), the pages with their revisions, the links between them and
the facts keep their texts and stamps under new ids, the facts of one proposal stay together, and a
card of a fact follows the restored fact. A restore of a format 15 export leaves the target without
a library, and a document the tables would refuse is refused before anything is written."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container, create_container
from sidekick.owner_export.catalogue import EXPORT_FORMAT_VERSION, ExportRefused
from sidekick.owner_export.document import export_checksum
from sidekick.owner_export.export import OwnerExportService
from sidekick.owner_export.restore import OwnerRestoreService
from sidekick.owner_export.restore_plan import build_restore_plan
from sidekick.shared.persistence.models import (
    LibraryFactRow,
    LibraryItemPageRow,
    LibraryItemRow,
    LibraryPageRevisionRow,
    LibraryPageRow,
    LibrarySettingsRow,
    LibraryVaultFileRow,
    ReviewCardRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.library_rows import (
    URL_KEY,
    insert_fact,
    insert_item,
    insert_item_page,
    insert_library_settings,
    insert_page,
    insert_revision,
    insert_vault_file,
)
from tests.support.older_export_formats import as_format_15
from tests.support.review_rows import insert_card
from tests.support.settings import make_settings

READ = "An article about leases"
CAPTURED = "A pasted note"
TRASHED = "A source in the trash"
PAGE = "Housing"
URL = "https://example.org/leases"
CAPTURE = "Raw text pasted from the phone"
BODY = "A neutralised body about leases"
GUIDE = "Write short pages"
PROMPT_ONE = "How long is the notice?"
PROMPT_TWO = "Who pays the deposit?"
PROMPT_THREE = "What is a sublease?"
READ_AT = datetime(2026, 12, 2, 18, 30, tzinfo=UTC)
SKIMMED_AT = datetime(2026, 12, 1, 8, 0, tzinfo=UTC)
TRASHED_AT = datetime(2026, 12, 4, 9, 0, tzinfo=UTC)


@dataclass
class Env:
    factory: sessionmaker[Session]
    owner: UUID
    target: UUID
    proposal: UUID

    @property
    def store(self) -> StoreBase:
        return StoreBase(self.factory)

    def export(self) -> dict[str, Any]:
        return OwnerExportService(self.store).export(Actor(self.owner, frozenset()))

    def restore(self, document: dict[str, Any]) -> None:
        plan = build_restore_plan(document, self.target)
        assert plan.status == "ready", plan.unresolved_references
        OwnerRestoreService(self.store).restore(
            document,
            target_owner_id=self.target,
            expected_plan_checksum=plan.plan_checksum,
            refold=False,
        )

    def rows(self, row_type: Any, owner: UUID) -> list[Any]:
        def read(session: Session) -> list[Any]:
            found = session.scalars(select(row_type).where(row_type.owner_id == owner)).all()
            session.expunge_all()
            return list(found)

        return self.store.transaction(read)

    def count(self, row_type: Any, owner: UUID) -> int:
        return self.store.transaction(
            lambda s: (
                s.scalar(
                    select(func.count()).select_from(row_type).where(row_type.owner_id == owner)
                )
                or 0
            )
        )

    def items(self, owner: UUID) -> dict[str, LibraryItemRow]:
        return {row.title: row for row in self.rows(LibraryItemRow, owner)}

    def facts(self, owner: UUID) -> dict[str, LibraryFactRow]:
        return {row.prompt: row for row in self.rows(LibraryFactRow, owner)}


@pytest.fixture
def env() -> Env:
    factory = database_factory()
    container: Container = create_container(make_settings(), factory)
    owner = container.auth.provision_user("library-restore-source", "Source")
    target = container.auth.provision_user("library-restore-target", "Target")
    proposal = uuid4()

    def seed(session: Session) -> None:
        connection, who = session.connection(), str(owner)
        insert_library_settings(connection, who, enabled=True, guide_note=GUIDE, version=4)
        read = insert_item(
            connection,
            who,
            title=READ,
            url=URL,
            url_key=URL_KEY,
            source_domain="example.org",
            body_markdown=BODY,
            summary="A short summary",
            reading_state="read",
            skimmed_at=SKIMMED_AT,
            read_at=READ_AT,
            reading_minutes=6,
            vault_slug="leases",
        )
        captured = insert_item(
            connection,
            who,
            title=CAPTURED,
            processing="unprocessed",
            capture_text=CAPTURE,
            captured_via="companion",
            read_next=True,
            read_next_at=SKIMMED_AT,
            vault_slug="a-pasted-note",
        )
        insert_item(
            connection,
            who,
            title=TRASHED,
            vault_slug="in-the-trash",
            import_sha="c" * 64,
            trashed_at=TRASHED_AT,
        )
        page = insert_page(
            connection, who, title=PAGE, body_markdown="Leases and deposits", revision=2
        )
        insert_revision(connection, who, page, revision=1, title=PAGE, body_markdown="Leases")
        insert_revision(connection, who, page, revision=2, title=PAGE, written_by="you")
        insert_item_page(connection, who, read, page)
        insert_item_page(connection, who, captured, page)
        first = insert_fact(
            connection,
            who,
            item_id=read,
            proposal_id=str(proposal),
            prompt=PROMPT_ONE,
            state="accepted",
            decided_at=READ_AT,
        )
        insert_fact(
            connection,
            who,
            item_id=read,
            proposal_id=str(proposal),
            position=1,
            prompt=PROMPT_TWO,
            state="rejected",
            decided_at=READ_AT,
        )
        insert_fact(
            connection,
            who,
            proposal_id=str(uuid4()),
            prompt=PROMPT_THREE,
            source_url=URL,
            source_key=URL_KEY,
            source_title="Leases",
        )
        insert_card(connection, who, library_fact_id=first)
        insert_vault_file(connection, who)

    StoreBase(factory).transaction(seed)
    return Env(factory, owner, target, proposal)


def _reseal(document: dict[str, Any]) -> None:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)


@pytest.mark.integration
def test_an_export_carries_the_library_and_not_the_vault_manifest(env: Env) -> None:
    document = env.export()

    counts = document["manifest"]["collection_counts"]
    assert document["format_version"] == EXPORT_FORMAT_VERSION
    assert {name: counts[name] for name in counts if name.startswith("library_")} == {
        "library_settings": 1,
        "library_items": 3,
        "library_pages": 1,
        "library_page_revisions": 2,
        "library_item_pages": 2,
        "library_facts": 3,
    }
    assert "library_vault_files" not in document["collections"]
    assert "library_vault_files" in document["excluded"]
    assert all("search_vector" not in row for row in document["collections"]["library_items"])


@pytest.mark.integration
def test_a_restore_carries_the_sources_pages_revisions_links_and_facts(env: Env) -> None:
    env.restore(env.export())

    source, restored = env.items(env.owner), env.items(env.target)
    assert set(restored) == set(source) == {READ, CAPTURED, TRASHED}
    assert {row.id for row in restored.values()}.isdisjoint({row.id for row in source.values()})
    assert all(row.owner_id == env.target for row in restored.values())
    read = restored[READ]
    assert (read.url, read.url_key, read.body_markdown) == (URL, URL_KEY, BODY)
    assert (read.reading_state, read.skimmed_at, read.read_at) == ("read", SKIMMED_AT, READ_AT)
    assert (read.reading_minutes, read.vault_slug, read.version) == (6, "leases", 1)
    captured = restored[CAPTURED]
    assert (captured.processing, captured.capture_text, captured.body_markdown) == (
        "unprocessed",
        CAPTURE,
        None,
    )
    assert (captured.read_next, captured.read_next_at) == (True, SKIMMED_AT)
    assert (restored[TRASHED].trashed_at, restored[TRASHED].import_sha) == (TRASHED_AT, "c" * 64)
    [settings] = env.rows(LibrarySettingsRow, env.target)
    assert (settings.enabled, settings.vault_mirror, settings.guide_note) == (True, False, GUIDE)
    assert settings.version == 4
    assert env.count(LibraryItemRow, env.owner) == 3
    assert env.count(LibraryVaultFileRow, env.owner) == 1


@pytest.mark.integration
def test_the_pages_revisions_and_links_follow_the_restored_rows(env: Env) -> None:
    env.restore(env.export())

    [page] = env.rows(LibraryPageRow, env.target)
    revisions = env.rows(LibraryPageRevisionRow, env.target)
    links = env.rows(LibraryItemPageRow, env.target)
    items = env.items(env.target)
    assert (page.title, page.revision) == (PAGE, 2)
    assert sorted(row.revision for row in revisions) == [1, 2]
    assert all(row.page_id == page.id for row in revisions)
    assert {(row.item_id, row.page_id) for row in links} == {
        (items[READ].id, page.id),
        (items[CAPTURED].id, page.id),
    }
    [source_page] = env.rows(LibraryPageRow, env.owner)
    assert page.id != source_page.id


@pytest.mark.integration
def test_the_facts_keep_their_proposal_group_their_source_and_their_card(env: Env) -> None:
    env.restore(env.export())

    facts, items = env.facts(env.target), env.items(env.target)
    first, second, third = facts[PROMPT_ONE], facts[PROMPT_TWO], facts[PROMPT_THREE]
    assert (first.item_id, second.item_id, third.item_id) == (items[READ].id, items[READ].id, None)
    assert first.proposal_id == second.proposal_id != third.proposal_id
    assert first.proposal_id != env.proposal
    assert (first.state, first.decided_at, second.state) == ("accepted", READ_AT, "rejected")
    assert (third.source_url, third.source_key, third.source_title) == (URL, URL_KEY, "Leases")
    [card] = env.rows(ReviewCardRow, env.target)
    assert card.library_fact_id == first.id
    [source_card] = env.rows(ReviewCardRow, env.owner)
    assert source_card.library_fact_id == env.facts(env.owner)[PROMPT_ONE].id != first.id


@pytest.mark.integration
def test_a_format_15_export_restores_and_leaves_the_target_without_a_library(env: Env) -> None:
    document = as_format_15(env.export())
    document["collections"]["review_cards"] = []
    document["manifest"]["collection_counts"]["review_cards"] = 0
    _reseal(document)

    env.restore(document)

    for row_type in (LibrarySettingsRow, LibraryItemRow, LibraryPageRow, LibraryFactRow):
        assert env.count(row_type, env.target) == 0
    assert env.count(LibraryItemRow, env.owner) == 3


@pytest.mark.integration
def test_a_card_whose_fact_is_missing_is_refused_with_the_plan_and_writes_nothing(
    env: Env,
) -> None:
    document = env.export()
    document["collections"]["library_facts"] = []
    document["manifest"]["collection_counts"]["library_facts"] = 0
    _reseal(document)

    plan = build_restore_plan(document, env.target)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("review_cards[0].library_fact_id",)
    with pytest.raises(ExportRefused, match="restore plan is blocked"):
        OwnerRestoreService(env.store).restore(
            document,
            target_owner_id=env.target,
            expected_plan_checksum=plan.plan_checksum,
            refold=False,
        )
    assert env.count(LibraryItemRow, env.target) == 0


@pytest.mark.integration
def test_an_edited_address_is_refused_with_the_plan_by_position_only(env: Env) -> None:
    document = env.export()
    rows = document["collections"]["library_items"]
    position = next(i for i, row in enumerate(rows) if row["title"] == READ)
    rows[position]["url"] = "javascript:alert(1)"
    _reseal(document)

    with pytest.raises(ExportRefused, match=rf"library_items\[{position}\]") as refused:
        build_restore_plan(document, env.target)

    assert READ not in str(refused.value)
    assert "javascript" not in str(refused.value)
    assert env.count(LibraryItemRow, env.target) == 0
