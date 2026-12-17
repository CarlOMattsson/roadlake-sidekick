"""`list_journal_entries` answers how many entries each day of the range holds."""

from datetime import UTC, date, datetime
from typing import Any

import pytest
from fastmcp import Client

from sidekick.api.app import create_container
from sidekick.composition import Container
from sidekick.journal.domain.entry import JournalEntry
from sidekick.journal.domain.source import SourceType
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.errors import PermissionDeniedError, ValidationError
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

FIRST_DAY = date(2026, 7, 20)
SECOND_DAY = date(2026, 7, 21)
THIRD_DAY = date(2026, 7, 22)
WINDOW = {"from_date": "2026-07-20", "to_date": "2026-07-23"}


def _write(container: Container, actor: Actor, day: date, label: str) -> JournalEntry:
    source = container.journal_capture.create_source(
        actor,
        source_type=SourceType.MANUAL_TEXT,
        journal_date=day,
        occurred_at=datetime(day.year, day.month, day.day, 9, 0, tzinfo=UTC),
        source_recorded_at=None,
        raw_text=f"Synthetic source {label}.",
        language="sv",
        replaces_source_id=None,
        idempotency_key=f"counts-source-{label}",
    )
    return container.journal_capture.create_manual_entry(
        actor,
        source_id=source.id,
        title=f"Entry {label}",
        summary=None,
        key_points=(),
        idempotency_key=f"counts-entry-{label}",
    )


def _actor(container: Container, name: str, scopes: frozenset[str]) -> Actor:
    return Actor(container.auth.provision_user(name, name), scopes)


def _counts(structured: dict[str, Any]) -> dict[str, int]:
    return {row["journal_date"]: row["entry_count"] for row in structured["day_counts"]}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_day_counts_cover_the_whole_range_whatever_the_page_holds() -> None:
    container = create_container(make_settings(), database_factory())
    owner = _actor(container, "counts-owner", frozenset({"journal:read", "journal:write"}))
    _write(container, owner, FIRST_DAY, "a")
    _write(container, owner, FIRST_DAY, "b")
    archived = _write(container, owner, SECOND_DAY, "c")
    _write(container, owner, SECOND_DAY, "d")
    _write(container, owner, THIRD_DAY, "e")
    container.journal.archive_entry(
        owner,
        entry_id=archived.id,
        expected_version=archived.version,
        idempotency_key="counts-arch",
    )
    server = create_mcp_server(container, actor_provider=lambda: owner, enable_auth=False)

    async with Client(server) as client:
        page = await client.call_tool(
            "list_journal_entries", {**WINDOW, "limit": 1, "include_content": False}
        )
        # One entry on the page, yet every day of the range is counted; the archived one is not.
        assert len(page.structured_content["entries"]) == 1
        assert page.structured_content["next_cursor"] is not None
        assert _counts(page.structured_content) == {
            "2026-07-20": 2,
            "2026-07-21": 1,
            "2026-07-22": 1,
        }
        assert [row["journal_date"] for row in page.structured_content["day_counts"]] == [
            "2026-07-20",
            "2026-07-21",
            "2026-07-22",
        ]

        later = await client.call_tool(
            "list_journal_entries",
            {**WINDOW, "limit": 1, "cursor": page.structured_content["next_cursor"]},
        )
        assert _counts(later.structured_content) == _counts(page.structured_content)

        with_archived = await client.call_tool(
            "list_journal_entries", {**WINDOW, "include_archived": True}
        )
        assert _counts(with_archived.structured_content)["2026-07-21"] == 2

        narrow = await client.call_tool(
            "list_journal_entries", {"from_date": "2026-07-22", "to_date": "2026-07-22"}
        )
        assert _counts(narrow.structured_content) == {"2026-07-22": 1}

        empty = await client.call_tool(
            "list_journal_entries", {"from_date": "2026-08-01", "to_date": "2026-08-01"}
        )
        assert empty.structured_content["day_counts"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_day_counts_never_count_another_owners_entries() -> None:
    container = create_container(make_settings(), database_factory())
    scopes = frozenset({"journal:read", "journal:write"})
    owner = _actor(container, "counts-mine", scopes)
    other = _actor(container, "counts-theirs", scopes)
    _write(container, owner, FIRST_DAY, "mine")
    _write(container, other, FIRST_DAY, "theirs-1")
    _write(container, other, SECOND_DAY, "theirs-2")
    server = create_mcp_server(container, actor_provider=lambda: owner, enable_auth=False)

    async with Client(server) as client:
        listed = await client.call_tool("list_journal_entries", WINDOW)

    assert _counts(listed.structured_content) == {"2026-07-20": 1}
    assert "Entry theirs" not in str(listed.structured_content)


@pytest.mark.integration
def test_day_counts_need_the_journal_read_scope_and_a_bounded_range() -> None:
    container = create_container(make_settings(), database_factory())
    blind = _actor(container, "counts-blind", frozenset({"tasks:read"}))
    seeing = _actor(container, "counts-seeing", frozenset({"journal:read"}))

    with pytest.raises(PermissionDeniedError):
        container.journal.count_entries_by_day(blind, start_date=FIRST_DAY, end_date=THIRD_DAY)
    with pytest.raises(ValidationError):
        container.journal.count_entries_by_day(
            seeing, start_date=date(2025, 1, 1), end_date=date(2026, 1, 2)
        )
