"""An entry saved already kept out of memory is saved together with that choice, or not at all.

The exclusion marker is written in the transaction that creates the entry, so there is no moment
when the entry exists and the memory sync could read it, whatever the quiet period.
"""

from datetime import UTC, date, datetime
from typing import Any
from unittest.mock import patch
from uuid import UUID

import pytest
from sqlalchemy import select, text

from sidekick.api.app import Container, create_container
from sidekick.memory.application.settings import set_exclusion as real_set_exclusion
from sidekick.memory.domain import MemoryKind
from sidekick.shared.errors import IdempotencyKeyReusedError
from sidekick.shared.persistence.models import JournalEntryRow, JournalSourceRow, MemorySourceRow
from sidekick.shared.types import Actor
from sidekick.structured.journal import write_journal_entry_structured
from tests.db import database_factory
from tests.support.settings import make_settings

WRITER = frozenset({"journal:write"})
READER_WRITER = frozenset({"journal:read", "journal:write"})


def _write(container: Container, actor: Actor, key: str, **fields: Any) -> Any:
    return write_journal_entry_structured(
        container,
        actor,
        journal_date=date(2026, 7, 21),
        title=fields.pop("title", "Privat"),
        source_text="Inte för minnet.",
        idempotency_key=key,
        **fields,
    )


def _rows(factory: Any, owner: UUID) -> tuple[list[UUID], list[UUID], list[MemorySourceRow]]:
    with factory() as session:
        entries = list(
            session.scalars(select(JournalEntryRow.id).where(JournalEntryRow.owner_id == owner))
        )
        sources = list(
            session.scalars(select(JournalSourceRow.id).where(JournalSourceRow.owner_id == owner))
        )
        markers = list(
            session.scalars(select(MemorySourceRow).where(MemorySourceRow.owner_id == owner))
        )
    return entries, sources, markers


def _setup(username: str) -> tuple[Any, Container, UUID]:
    factory = database_factory()
    container = create_container(make_settings(), factory)
    return factory, container, container.auth.provision_user(username, "Owner")


@pytest.mark.integration
def test_a_failing_exclusion_leaves_no_entry_and_a_retry_saves_both() -> None:
    factory, container, owner = _setup("first-save-atomic")
    actor = Actor(owner, READER_WRITER)

    with (
        patch("sidekick.structured.journal.set_exclusion", side_effect=RuntimeError("marker")),
        pytest.raises(RuntimeError),
    ):
        _write(container, actor, "first-save-atomic-1", memory_excluded=True)

    assert _rows(factory, owner) == ([], [], [])

    saved = _write(container, actor, "first-save-atomic-1", memory_excluded=True)

    entries, sources, markers = _rows(factory, owner)
    assert entries == [saved.entry.id] and len(sources) == 1
    assert [(row.source_id, row.excluded, row.retained_at) for row in markers] == [
        (saved.entry.id, True, None)
    ]


@pytest.mark.integration
def test_the_entry_and_its_marker_are_one_commit_and_nothing_shows_in_between() -> None:
    factory, container, owner = _setup("first-save-one-commit")
    actor = Actor(owner, READER_WRITER)
    seen_from_outside: list[int] = []

    def watching(*args: Any, **kwargs: Any) -> Any:
        # Another connection, while the entry is created but not committed: it sees nothing, so
        # the memory sync, whatever its quiet period, cannot see the entry before its marker.
        with factory() as other:
            seen_from_outside.append(
                len(
                    list(
                        other.scalars(
                            select(JournalEntryRow.id).where(JournalEntryRow.owner_id == owner)
                        )
                    )
                )
            )
        return real_set_exclusion(*args, **kwargs)

    with patch("sidekick.structured.journal.set_exclusion", side_effect=watching):
        saved = _write(container, actor, "first-save-one-commit-1", memory_excluded=True)

    assert seen_from_outside == [0]
    with factory() as session:
        stamps = session.execute(
            text(
                "SELECT (SELECT xmin::text FROM sidekick.journal_entries WHERE id = :entry), "
                "(SELECT xmin::text FROM sidekick.memory_sources WHERE source_id = :entry)"
            ),
            {"entry": saved.entry.id},
        ).one()
    assert stamps[0] == stamps[1]


@pytest.mark.integration
def test_the_key_is_held_to_the_choice_and_a_replay_leaves_a_taken_back_entry_alone() -> None:
    factory, container, owner = _setup("first-save-replay")
    actor = Actor(owner, READER_WRITER)

    kept = _write(container, actor, "first-save-replay-1", memory_excluded=True)
    same = _write(container, actor, "first-save-replay-1", memory_excluded=True)
    assert same.entry.id == kept.entry.id and same.entry.memory_excluded is True
    with pytest.raises(IdempotencyKeyReusedError):
        _write(container, actor, "first-save-replay-1")

    # The owner takes the entry back into memory; the same call again changes nothing.
    with container.memory_store.begin() as session:
        real_set_exclusion(
            container.memory_store,
            session,
            actor,
            kind=MemoryKind.JOURNAL_ENTRY,
            source_id=kept.entry.id,
            excluded=False,
            id_key=None,
            now=datetime.now(UTC),
        )
    again = _write(container, actor, "first-save-replay-1", memory_excluded=True)
    assert again.entry.id == kept.entry.id
    assert again.entry.memory_excluded is False
    assert all(not row.excluded for row in _rows(factory, owner)[2])


@pytest.mark.integration
def test_a_key_from_a_client_that_never_sends_the_field_works_as_before() -> None:
    _, container, owner = _setup("first-save-old-client")
    actor = Actor(owner, READER_WRITER)

    first = _write(container, actor, "first-save-old-client-1")
    second = _write(container, actor, "first-save-old-client-1", memory_excluded=False)

    assert second.entry.id == first.entry.id
    assert first.entry.memory_excluded is False


@pytest.mark.integration
def test_a_write_only_caller_is_told_the_truth_about_what_it_asked_for() -> None:
    _, container, owner = _setup("first-save-write-only")
    actor = Actor(owner, WRITER)

    kept = _write(container, actor, "first-save-write-only-1", memory_excluded=True)
    plain = _write(container, actor, "first-save-write-only-2", title="Vanlig")

    assert kept.entry.memory_excluded is True
    assert plain.entry.memory_excluded is False
