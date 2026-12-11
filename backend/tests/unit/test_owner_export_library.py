"""The reading library in the owner export (from format 16): the six collections, the ids a restore
rewrites, the refusal of rows the tables' CHECKs and unique indexes would refuse, the older formats
that have none, and that no plan or refusal repeats what the owner saved."""

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from sidekick.owner_export.catalogue import (
    ACCEPTED_SCHEMA_HEADS_BY_FORMAT,
    COLLECTIONS_ADDED_IN_FORMAT_16,
    EXCLUDED_COLLECTIONS,
    EXPORT_FORMAT_VERSION,
    EXPORT_SOURCES,
    FORMAT_WITHOUT_DELIVERIES,
    FORMAT_WITHOUT_LIBRARY,
    SCHEMA_CHAIN,
    SOURCES_BY_NAME,
    ExportRefused,
    excluded_collections_for,
    source_fields,
)
from sidekick.owner_export.document import build_export_document, export_checksum, verify_export
from sidekick.owner_export.restore_plan import build_restore_plan, verify_restorable
from sidekick.owner_export.restore_remap import (
    remapped_restore_rows,
    restore_id,
    restore_source_order,
)
from tests.support.older_export_formats import (
    as_format_9,
    as_format_14,
    as_format_15,
    as_format_16,
)

OWNER_ID = UUID("00000000-0000-7000-8000-000000000001")
TARGET_ID = UUID("00000000-0000-7000-8000-0000000000aa")
ITEM_ID = UUID("00000000-0000-7000-8000-000000000051")
OTHER_ITEM_ID = UUID("00000000-0000-7000-8000-000000000052")
PAGE_ID = UUID("00000000-0000-7000-8000-000000000053")
REVISION_ID = UUID("00000000-0000-7000-8000-000000000054")
FACT_ID = UUID("00000000-0000-7000-8000-000000000055")
OTHER_FACT_ID = UUID("00000000-0000-7000-8000-000000000056")
PROPOSAL_ID = UUID("00000000-0000-7000-8000-000000000057")
CARD_ID = UUID("00000000-0000-7000-8000-000000000058")
STAMP = "2026-12-05T09:00:00+00:00"
LATER = "2026-12-05T10:00:00+00:00"
TITLE = "SECRET-TITLE of the article"
URL = "https://example.org/SECRET-PATH"
CAPTURE = "SECRET-CAPTURE pasted by the owner"
PROMPT = "SECRET-PROMPT of a fact"
ANSWER = "SECRET-ANSWER of a fact"
KEY = "a" * 64
OTHER_KEY = "b" * 64


def _settings(**overrides: object) -> dict[str, object]:
    return {
        "owner_id": str(OWNER_ID),
        "enabled": True,
        "vault_mirror": False,
        "guide_note": None,
        "version": 3,
        "created_at": STAMP,
        "updated_at": LATER,
        **overrides,
    }


def _item(**overrides: object) -> dict[str, object]:
    return {
        "id": str(ITEM_ID),
        "owner_id": str(OWNER_ID),
        "title": TITLE,
        "url": URL,
        "url_key": KEY,
        "source_domain": "example.org",
        "capture_text": None,
        "import_sha": None,
        "body_markdown": "A neutralised body",
        "body_truncated": False,
        "summary": "A summary",
        "processing": "processed",
        "captured_via": "claude",
        "reading_state": "read",
        "skimmed_at": STAMP,
        "read_at": LATER,
        "read_next": False,
        "read_next_at": None,
        "reading_minutes": 7,
        "vault_slug": "an-article",
        "version": 2,
        "created_at": STAMP,
        "updated_at": LATER,
        "trashed_at": None,
        **overrides,
    }


def _page(**overrides: object) -> dict[str, object]:
    return {
        "id": str(PAGE_ID),
        "owner_id": str(OWNER_ID),
        "title": "A topic",
        "title_key": "a topic",
        "body_markdown": "What the owner has read",
        "written_by": "claude",
        "revision": 2,
        "vault_slug": "a-topic",
        "version": 2,
        "created_at": STAMP,
        "updated_at": LATER,
        "trashed_at": None,
        **overrides,
    }


def _revision(**overrides: object) -> dict[str, object]:
    return {
        "id": str(REVISION_ID),
        "owner_id": str(OWNER_ID),
        "page_id": str(PAGE_ID),
        "revision": 1,
        "title": "A topic",
        "body_markdown": "An earlier text",
        "written_by": "you",
        "created_at": STAMP,
        **overrides,
    }


def _link(**overrides: object) -> dict[str, object]:
    return {
        "item_id": str(ITEM_ID),
        "page_id": str(PAGE_ID),
        "owner_id": str(OWNER_ID),
        **overrides,
    }


def _fact(**overrides: object) -> dict[str, object]:
    return {
        "id": str(FACT_ID),
        "owner_id": str(OWNER_ID),
        "item_id": str(ITEM_ID),
        "proposal_id": str(PROPOSAL_ID),
        "position": 0,
        "prompt": PROMPT,
        "answer": ANSWER,
        "source_key": None,
        "source_url": None,
        "source_title": None,
        "state": "accepted",
        "written_by": "claude",
        "version": 1,
        "created_at": STAMP,
        "decided_at": LATER,
        "trashed_at": None,
        **overrides,
    }


def _card(**overrides: object) -> dict[str, object]:
    row = {field: None for field in source_fields(SOURCES_BY_NAME["review_cards"])}
    return {
        **row,
        "id": str(CARD_ID),
        "owner_id": str(OWNER_ID),
        "source_kind": "library_fact",
        "library_fact_id": str(FACT_ID),
        "fsrs_state": "new",
        "version": 1,
        "created_at": STAMP,
        "updated_at": STAMP,
        **overrides,
    }


def _reseal(document: dict[str, Any]) -> dict[str, Any]:
    document["manifest"] = {"collection_counts": document["manifest"]["collection_counts"]}
    document["manifest"]["sha256"] = export_checksum(document)
    return document


def _document(**collections: list[dict[str, object]]) -> dict[str, Any]:
    """A library with a source, a page, a revision, a link, a fact and its card, by default."""

    rows: dict[str, list[Any]] = {source.name: [] for source in EXPORT_SOURCES}
    rows.update(
        library_settings=[_settings()],
        library_items=[_item()],
        library_pages=[_page()],
        library_page_revisions=[_revision()],
        library_item_pages=[_link()],
        library_facts=[_fact()],
        review_cards=[_card()],
    )
    rows.update(collections)
    return build_export_document(
        OWNER_ID, rows, exported_at=datetime(2026, 12, 5, 12, 0, tzinfo=UTC)
    )


def test_the_export_carries_the_six_library_collections_of_format_16() -> None:
    assert EXPORT_FORMAT_VERSION == 18
    assert FORMAT_WITHOUT_LIBRARY == 15
    assert {
        "library_settings",
        "library_items",
        "library_pages",
        "library_page_revisions",
        "library_item_pages",
        "library_facts",
    } == COLLECTIONS_ADDED_IN_FORMAT_16
    names = [source.name for source in EXPORT_SOURCES]
    assert names.index("library_facts") < names.index("review_cards")

    document = _document()

    assert document["format_version"] == 18
    counts = verify_export(document).collection_counts
    assert [counts[name] for name in sorted(COLLECTIONS_ADDED_IN_FORMAT_16)] == [1] * 6
    verify_restorable(document)


def test_the_vault_manifest_is_derived_and_excluded_from_format_16_on() -> None:
    assert "library_vault_files" not in SOURCES_BY_NAME
    assert "library_vault_files" in EXCLUDED_COLLECTIONS
    assert "library_vault_files" in _document()["excluded"]
    assert "library_vault_files" not in excluded_collections_for("128_priorities")
    assert "library_vault_files" in excluded_collections_for("129_library")


def test_the_generated_search_vector_is_not_exported() -> None:
    assert "search_vector" not in source_fields(SOURCES_BY_NAME["library_items"])
    assert "search_vector" not in source_fields(SOURCES_BY_NAME["library_pages"])


def test_the_heads_each_format_keeps_around_the_library() -> None:
    heads = [migration for migration, _ in SCHEMA_CHAIN]
    assert dict(SCHEMA_CHAIN)["129_library"] is False
    assert heads.index("129_library") < heads.index("130_push_review_reminders")
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_DELIVERIES] == {
        "129_library",
        "130_push_review_reminders",
        "131_companion_pairing_requests",
    }
    assert ACCEPTED_SCHEMA_HEADS_BY_FORMAT[FORMAT_WITHOUT_LIBRARY] == {"128_priorities"}


def test_a_restore_writes_the_sources_pages_and_facts_before_the_cards() -> None:
    order = [source.name for source in restore_source_order(_document()["collections"])]

    assert order.index("library_items") < order.index("library_item_pages")
    assert order.index("library_pages") < order.index("library_item_pages")
    assert order.index("library_pages") < order.index("library_page_revisions")
    assert order.index("library_items") < order.index("library_facts")
    assert order.index("library_facts") < order.index("review_cards")


def test_a_restore_rewrites_every_id_and_keeps_the_rest_as_written() -> None:
    rows = remapped_restore_rows(_document(), TARGET_ID)

    [settings] = rows["library_settings"]
    [item] = rows["library_items"]
    [page] = rows["library_pages"]
    [revision] = rows["library_page_revisions"]
    [link] = rows["library_item_pages"]
    [fact] = rows["library_facts"]
    [card] = rows["review_cards"]
    assert settings["owner_id"] == TARGET_ID
    assert (settings["enabled"], settings["version"]) == (True, 3)
    assert item["id"] == restore_id(ITEM_ID, TARGET_ID, "library_items") != ITEM_ID
    assert page["id"] == restore_id(PAGE_ID, TARGET_ID, "library_pages")
    assert revision["id"] == restore_id(REVISION_ID, TARGET_ID, "library_page_revisions")
    assert revision["page_id"] == page["id"]
    assert (link["item_id"], link["page_id"]) == (item["id"], page["id"])
    assert fact["id"] == restore_id(FACT_ID, TARGET_ID, "library_facts")
    assert fact["item_id"] == item["id"]
    assert card["library_fact_id"] == fact["id"]
    assert all(row["owner_id"] == TARGET_ID for row in (item, page, revision, link, fact, card))
    assert (item["title"], item["url"], item["url_key"]) == (TITLE, URL, KEY)
    assert item["read_at"] == datetime.fromisoformat(LATER)
    assert (fact["prompt"], fact["answer"], fact["state"]) == (PROMPT, ANSWER, "accepted")
    assert "search_vector" not in item


def test_the_facts_of_one_proposal_share_a_new_id_and_other_proposals_differ() -> None:
    other = UUID("00000000-0000-7000-8000-000000000059")
    document = _document(
        library_facts=[
            _fact(),
            _fact(id=str(OTHER_FACT_ID), position=1),
            _fact(id=str(CARD_ID), position=2, proposal_id=str(other)),
        ],
        review_cards=[],
    )

    first, second, third = remapped_restore_rows(document, TARGET_ID)["library_facts"]

    assert first["proposal_id"] == second["proposal_id"] != PROPOSAL_ID
    assert third["proposal_id"] != first["proposal_id"]
    assert build_restore_plan(document, TARGET_ID).status == "ready"


def test_a_trashed_source_and_page_are_exported_and_restored_with_their_dates() -> None:
    document = _document(
        library_items=[_item(trashed_at=LATER)], library_pages=[_page(trashed_at=LATER)]
    )

    rows = remapped_restore_rows(document, TARGET_ID)

    assert rows["library_items"][0]["trashed_at"] == datetime.fromisoformat(LATER)
    assert rows["library_pages"][0]["trashed_at"] == datetime.fromisoformat(LATER)


def test_a_card_whose_fact_is_not_in_the_export_blocks_the_plan_and_refuses_the_restore() -> None:
    document = _document(library_facts=[], review_cards=[_card()])

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == ("review_cards[0].library_fact_id",)
    with pytest.raises(ExportRefused, match=r"review_cards\[0\]\.library_fact_id"):
        verify_restorable(document)


@pytest.mark.parametrize(
    ("collection", "row", "field"),
    [
        ("library_facts", _fact(item_id=str(OTHER_ITEM_ID)), "library_facts[0].item_id"),
        ("library_item_pages", _link(page_id=str(OTHER_ITEM_ID)), "library_item_pages[0].page_id"),
        ("library_item_pages", _link(item_id=str(OTHER_ITEM_ID)), "library_item_pages[0].item_id"),
        (
            "library_page_revisions",
            _revision(page_id=str(OTHER_ITEM_ID)),
            "library_page_revisions[0].page_id",
        ),
    ],
)
def test_a_link_to_a_row_that_is_not_in_the_export_blocks_the_plan(
    collection: str, row: dict[str, object], field: str
) -> None:
    document = _document(**{collection: [row]}, review_cards=[])

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "blocked"
    assert plan.unresolved_references == (field,)


@pytest.mark.parametrize(
    ("collection", "row"),
    [
        ("library_items", _item(reading_state="added")),
        ("library_items", _item(reading_state="skimmed", read_at=LATER)),
        ("library_items", _item(reading_state="read", read_at=None)),
        ("library_items", _item(reading_state="unknown")),
        ("library_items", _item(read_next=True, read_next_at=None)),
        ("library_items", _item(read_next=False, read_next_at=LATER)),
        ("library_items", _item(processing="unprocessed")),
        ("library_items", _item(capture_text=CAPTURE)),
        ("library_items", _item(processing="other")),
        ("library_items", _item(url="ftp://example.org/SECRET-PATH")),
        ("library_items", _item(url_key=None)),
        ("library_items", _item(url=None)),
        ("library_items", _item(source_domain=None)),
        ("library_items", _item(vault_slug="Not A Slug")),
        ("library_items", _item(vault_slug="-edge-")),
        ("library_items", _item(vault_slug=None)),
        ("library_items", _item(captured_via="telepathy")),
        ("library_pages", _page(vault_slug="x" * 61)),
        ("library_facts", _fact(state="proposed")),
        ("library_facts", _fact(state="accepted", decided_at=None)),
        ("library_facts", _fact(state="deleted")),
        ("library_facts", _fact(source_url=URL)),
        ("library_facts", _fact(source_key=KEY)),
        ("library_facts", _fact(source_url="javascript:alert(1)", source_key=KEY)),
    ],
)
def test_a_row_the_tables_checks_would_refuse_is_refused_by_position_only(
    collection: str, row: dict[str, object]
) -> None:
    document = _document(**{collection: [row]}, review_cards=[])

    with pytest.raises(ExportRefused, match=rf"{collection}\[0\]") as refused:
        build_restore_plan(document, TARGET_ID)
    with pytest.raises(ExportRefused, match=rf"{collection}\[0\]"):
        verify_restorable(document)

    for secret in (TITLE, URL, CAPTURE, PROMPT, ANSWER, "SECRET"):
        assert secret not in str(refused.value)


@pytest.mark.parametrize(
    ("collection", "rows"),
    [
        (
            "library_items",
            [_item(), _item(id=str(OTHER_ITEM_ID), vault_slug="another")],
        ),
        (
            "library_items",
            [
                _item(url=None, url_key=None, source_domain=None, import_sha=KEY),
                _item(
                    id=str(OTHER_ITEM_ID),
                    url=None,
                    url_key=None,
                    source_domain=None,
                    import_sha=KEY,
                    vault_slug="another",
                ),
            ],
        ),
        ("library_pages", [_page(), _page(id=str(OTHER_ITEM_ID), vault_slug="another")]),
        ("library_page_revisions", [_revision(), _revision(id=str(OTHER_ITEM_ID))]),
    ],
)
def test_two_rows_that_share_a_unique_key_are_refused_with_the_plan(
    collection: str, rows: list[dict[str, object]]
) -> None:
    document = _document(**{collection: rows}, library_facts=[], review_cards=[])

    with pytest.raises(ExportRefused, match=rf"{collection}\[1\]"):
        build_restore_plan(document, TARGET_ID)


def test_a_trashed_source_may_share_the_address_of_a_live_one() -> None:
    document = _document(
        library_items=[
            _item(trashed_at=LATER),
            _item(id=str(OTHER_ITEM_ID), vault_slug="another"),
        ],
        library_facts=[],
        review_cards=[],
    )

    assert build_restore_plan(document, TARGET_ID).status == "ready"


def test_an_unprocessed_capture_and_a_fact_without_a_source_are_restored() -> None:
    document = _document(
        library_items=[
            _item(
                processing="unprocessed",
                capture_text=CAPTURE,
                body_markdown=None,
                url=None,
                url_key=None,
                source_domain=None,
                reading_state="added",
                skimmed_at=None,
                read_at=None,
                read_next=True,
                read_next_at=STAMP,
            )
        ],
        library_facts=[
            _fact(item_id=None, state="proposed", decided_at=None),
            _fact(
                id=str(OTHER_FACT_ID),
                item_id=None,
                source_url=URL,
                source_key=OTHER_KEY,
                state="rejected",
                position=1,
            ),
        ],
        review_cards=[],
    )

    plan = build_restore_plan(document, TARGET_ID)

    assert plan.status == "ready"
    rows = remapped_restore_rows(document, TARGET_ID)
    assert rows["library_items"][0]["capture_text"] == CAPTURE
    assert [fact["item_id"] for fact in rows["library_facts"]] == [None, None]


def test_the_plan_names_collections_and_counts_but_never_what_was_saved() -> None:
    plan = build_restore_plan(_document(), TARGET_ID)

    assert plan.status == "ready"
    assert {collection.name for collection in plan.collections} >= COLLECTIONS_ADDED_IN_FORMAT_16
    text = str(plan.as_dict())
    for secret in (TITLE, URL, PROMPT, ANSWER, "SECRET"):
        assert secret not in text


def test_the_formats_before_have_no_library_and_restore_without_it() -> None:
    def current() -> dict[str, Any]:
        return _document(
            library_settings=[],
            library_items=[],
            library_pages=[],
            library_page_revisions=[],
            library_item_pages=[],
            library_facts=[],
            review_cards=[],
        )

    for older, version in (
        (as_format_15(current()), 15),
        (as_format_14(current()), 14),
        (as_format_9(current()), 9),
    ):
        assert older["format_version"] == version
        assert not COLLECTIONS_ADDED_IN_FORMAT_16 & set(older["collections"])
        verify_export(older)
        assert build_restore_plan(older, TARGET_ID).status == "ready"
        rows = remapped_restore_rows(older, TARGET_ID)
        assert all(rows[name] == [] for name in COLLECTIONS_ADDED_IN_FORMAT_16)


def test_a_format_15_export_is_read_only_at_its_own_head() -> None:
    verify_export(as_format_15(_document(), "128_priorities"))
    verify_export(as_format_16(_document(), "129_library"))
    with pytest.raises(ExportRefused, match="unsupported schema head"):
        verify_export(as_format_15(_document(), "129_library"))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_16))
def test_a_current_export_must_carry_each_collection(name: str) -> None:
    document = _document()
    del document["collections"][name]
    del document["manifest"]["collection_counts"][name]

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(document))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_16))
def test_an_older_export_cannot_carry_the_collections(name: str) -> None:
    older = as_format_15(_document())
    older["collections"][name] = []
    older["manifest"]["collection_counts"][name] = 0

    with pytest.raises(ExportRefused, match="collection catalogue does not match"):
        verify_export(_reseal(older))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_16))
def test_a_row_of_another_owner_is_refused(name: str) -> None:
    document = _document()
    document["collections"][name][0]["owner_id"] = str(TARGET_ID)

    with pytest.raises(ExportRefused, match="crosses the owner boundary"):
        verify_export(_reseal(document))


@pytest.mark.parametrize("name", sorted(COLLECTIONS_ADDED_IN_FORMAT_16))
def test_a_row_with_a_missing_or_extra_field_is_refused(name: str) -> None:
    dropped = {
        "library_settings": "version",
        "library_items": "title",
        "library_pages": "title_key",
        "library_page_revisions": "revision",
        "library_item_pages": "page_id",
        "library_facts": "answer",
    }
    missing = _document()
    del missing["collections"][name][0][dropped[name]]
    extra = _document()
    extra["collections"][name][0]["unexpected"] = 1

    for document in (missing, extra):
        with pytest.raises(ExportRefused, match="unexpected row shape"):
            verify_export(_reseal(document))
