"""What Communications erases on a timer, against the real database.

`purge` erases the source-context rows that have expired and the reviews older than 90 days, a
bounded batch of each per run, across every owner. A matter keeps its `last_checked_at` when its
review goes; only the link is cleared.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.communications import retention
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import PurgeCounts, purge
from sidekick.communications.sources import REVIEW_RETENTION
from sidekick.shared.auth import AuthService
from sidekick.work.worker import purge_communications
from tests.db import database_factory
from tests.support.communication_rows import insert_context, insert_item, insert_review

NOW = datetime(2026, 7, 21, 12, 0, tzinfo=UTC)


class World:
    def __init__(self) -> None:
        self.factory: sessionmaker[Session] = database_factory()
        auth = AuthService(self.factory, "pepper" * 8)
        self.owner = auth.provision_user("purge-owner", "Owner")
        self.other = auth.provision_user("purge-other", "Other")
        self.store = SqlCommunicationStore(self.factory)

    def item(self, owner: UUID | None = None, **overrides: object) -> str:
        with self.factory.begin() as session:
            return insert_item(
                session.connection(), str(owner or self.owner), source_kind="gmail", **overrides
            )

    def context(self, item: str, owner: UUID | None = None, *, expires_in: timedelta) -> str:
        """A context row created an hour before `expires_in` from NOW, so it is valid at insert."""

        with self.factory.begin() as session:
            return insert_context(
                session.connection(),
                str(owner or self.owner),
                item,
                created_at=NOW - timedelta(hours=1),
                expires_at=NOW + expires_in,
            )

    def review(self, owner: UUID | None = None, *, age: timedelta) -> str:
        started = NOW - age
        with self.factory.begin() as session:
            return insert_review(
                session.connection(),
                str(owner or self.owner),
                started_at=started,
                window_from=started - timedelta(days=1),
                window_to=started,
            )

    def ids(self, table: str) -> set[str]:
        with self.factory() as session:
            return {
                str(value)
                for value in session.scalars(text(f"SELECT id FROM sidekick.{table}"))  # noqa: S608
            }

    def purge(self) -> PurgeCounts:
        return purge(self.store, lambda: NOW)


@pytest.fixture
def world() -> World:
    return World()


@pytest.mark.integration
def test_only_context_that_has_expired_is_erased(world: World) -> None:
    item = world.item()
    expired = world.context(item, expires_in=timedelta(seconds=-1))
    at_the_moment = world.context(item, expires_in=timedelta(0))
    later = world.context(item, expires_in=timedelta(seconds=1))
    long_after = world.context(item, expires_in=timedelta(hours=22))

    counts = world.purge()

    assert counts == PurgeCounts(context_rows=2, reviews=0)
    assert world.ids("communication_source_context") == {later, long_after}
    assert expired not in world.ids("communication_source_context")
    assert at_the_moment not in world.ids("communication_source_context")


@pytest.mark.integration
def test_only_reviews_older_than_ninety_days_are_erased(world: World) -> None:
    old = world.review(age=REVIEW_RETENTION + timedelta(days=1))
    just_old = world.review(age=REVIEW_RETENTION + timedelta(seconds=1))
    at_the_limit = world.review(age=REVIEW_RETENTION)
    young = world.review(age=REVIEW_RETENTION - timedelta(days=1))
    fresh = world.review(age=timedelta(0))

    counts = world.purge()

    assert counts == PurgeCounts(context_rows=0, reviews=2)
    assert world.ids("communication_reviews") == {at_the_limit, young, fresh}
    assert {old, just_old}.isdisjoint(world.ids("communication_reviews"))


@pytest.mark.integration
def test_a_matter_keeps_its_check_time_when_its_review_is_erased(world: World) -> None:
    checked = NOW - timedelta(days=95)
    review = world.review(age=timedelta(days=95))
    item = world.item(review_id=review, last_checked_at=checked)
    kept_review = world.review(age=timedelta(days=1))
    kept_item = world.item(review_id=kept_review, last_checked_at=NOW - timedelta(days=1))

    world.purge()

    with world.factory() as session:
        rows = {
            str(row.id): row
            for row in session.execute(
                text(
                    "SELECT id, review_id::text AS review_id, last_checked_at "
                    "FROM sidekick.communication_items"
                )
            )
        }
    assert world.ids("communication_items") == {item, kept_item}
    assert rows[item].review_id is None
    assert rows[item].last_checked_at == checked
    assert rows[kept_item].review_id == kept_review


@pytest.mark.integration
def test_the_purge_works_in_batches_and_a_later_run_clears_the_rest(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(retention, "PURGE_BATCH", 2)
    item = world.item()
    for _ in range(5):
        world.context(item, expires_in=timedelta(minutes=-5))
    survivor = world.context(item, expires_in=timedelta(hours=1))
    for _ in range(3):
        world.review(age=timedelta(days=100))
    young = world.review(age=timedelta(days=1))

    runs = [world.purge() for _ in range(4)]

    assert runs == [
        PurgeCounts(context_rows=2, reviews=2),
        PurgeCounts(context_rows=2, reviews=1),
        PurgeCounts(context_rows=1, reviews=0),
        PurgeCounts(context_rows=0, reviews=0),
    ]
    assert world.ids("communication_source_context") == {survivor}
    assert world.ids("communication_reviews") == {young}


@pytest.mark.integration
def test_the_purge_covers_every_owner(world: World) -> None:
    mine = world.item()
    theirs = world.item(world.other)
    mine_expired = world.context(mine, expires_in=timedelta(minutes=-1))
    theirs_expired = world.context(theirs, world.other, expires_in=timedelta(minutes=-1))
    theirs_live = world.context(theirs, world.other, expires_in=timedelta(hours=1))
    world.review(age=timedelta(days=120))
    world.review(world.other, age=timedelta(days=120))
    their_young = world.review(world.other, age=timedelta(days=2))

    counts = world.purge()

    assert counts == PurgeCounts(context_rows=2, reviews=2)
    assert world.ids("communication_source_context") == {theirs_live}
    assert {mine_expired, theirs_expired}.isdisjoint(world.ids("communication_source_context"))
    assert world.ids("communication_reviews") == {their_young}
    assert world.ids("communication_items") == {mine, theirs}


@pytest.mark.integration
def test_a_second_run_finds_nothing_more_to_erase(world: World) -> None:
    item = world.item()
    world.context(item, expires_in=timedelta(minutes=-1))
    world.review(age=timedelta(days=100))

    first = world.purge()
    second = world.purge()

    assert first == PurgeCounts(context_rows=1, reviews=1)
    assert second == PurgeCounts(context_rows=0, reviews=0)


@pytest.mark.integration
def test_an_empty_database_purges_nothing(world: World) -> None:
    assert world.purge() == PurgeCounts(context_rows=0, reviews=0)


@pytest.mark.integration
def test_the_worker_step_erases_what_has_expired_and_returns_only_counts(world: World) -> None:
    long_ago = datetime.now(UTC) - timedelta(days=200)
    item = world.item()
    with world.factory.begin() as session:
        connection = session.connection()
        insert_context(
            connection,
            str(world.owner),
            item,
            created_at=long_ago,
            expires_at=long_ago + timedelta(hours=24),
        )
        live = insert_context(connection, str(world.owner), item)
        insert_review(
            connection,
            str(world.owner),
            started_at=long_ago,
            window_from=long_ago,
            window_to=long_ago,
        )
        young = insert_review(connection, str(world.owner))

    counts = purge_communications(world.store)

    assert counts == PurgeCounts(context_rows=1, reviews=1)
    assert world.ids("communication_source_context") == {live}
    assert world.ids("communication_reviews") == {young}
