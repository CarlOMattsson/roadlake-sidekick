"""The diary day's `communications` section: which matters count, the zone, names and scopes."""

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy.orm import Session, sessionmaker

from sidekick.composition import create_stores
from sidekick.journal.application.day import JournalDayService
from sidekick.mcp.rooms import room_actor_provider
from sidekick.shared.auth import AuthService
from sidekick.shared.persistence.models import (
    CommunicationDraftRow,
    CommunicationItemRow,
    ContactRow,
    DomainRow,
    ProjectRow,
    TaskRow,
)
from sidekick.shared.rooms import DEFAULT_ROOMS
from sidekick.shared.types import Actor, new_uuid7
from tests.db import database_factory
from tests.support.fakes import make_cursor_codec

READ = frozenset({"journal:read", "communications:read"})
NAMES = READ | {"contacts:read", "tasks:read", "projects:read"}
DAY = date(2026, 7, 21)
# Stockholm is UTC+2 in July, so the day runs 2026-07-20T22:00Z up to 2026-07-21T22:00Z.
START = datetime(2026, 7, 20, 22, 0, tzinfo=UTC)
END = START + timedelta(hours=24)
NOON = datetime(2026, 7, 21, 10, 0, tzinfo=UTC)
LONG_AGO = START - timedelta(days=30)


@dataclass(slots=True)
class Clock:
    def now(self) -> datetime:
        return NOON


@dataclass(slots=True)
class World:
    factory: sessionmaker[Session]
    journal: JournalDayService
    owner: UUID
    other: UUID

    def day(self, scopes: frozenset[str] = READ, owner: UUID | None = None) -> Any:
        actor = Actor(owner or self.owner, scopes)
        return self.journal.get_day(actor, journal_date=DAY).communications

    def add(self, *rows: Any) -> None:
        with self.factory.begin() as session:
            session.add_all(rows)


@pytest.fixture
def world() -> World:
    factory = database_factory()
    auth = AuthService(factory, "pepper" * 8)
    return World(
        factory=factory,
        journal=JournalDayService(create_stores(factory).journal, Clock(), make_cursor_codec()),
        owner=auth.provision_user("comm-owner", "Owner"),
        other=auth.provision_user("comm-other", "Other"),
    )


def _matter(owner: UUID, title: str, **extra: Any) -> CommunicationItemRow:
    """A matter last touched long before the day unless the test says otherwise."""

    values: dict[str, Any] = {
        "id": new_uuid7(),
        "owner_id": owner,
        "title": title,
        "state": "open",
        "created_by": "owner",
        "version": 1,
        "created_at": LONG_AGO,
        "updated_at": LONG_AGO,
        "changed_at": LONG_AGO,
        **extra,
    }
    return CommunicationItemRow(**values)


def _titles(communications: Any) -> list[str]:
    return [matter.title for matter in communications.matters]


@pytest.mark.integration
def test_a_matter_counts_when_created_changed_resolved_or_its_draft_was_saved_that_day(
    world: World,
) -> None:
    created = _matter(world.owner, "Ny", created_at=START, updated_at=START, changed_at=START)
    edited = _matter(world.owner, "Redigerad", updated_at=NOON, changed_at=NOON)
    resolved = _matter(
        world.owner,
        "Klar",
        state="resolved",
        resolved_at=NOON + timedelta(hours=1),
        updated_at=NOON + timedelta(hours=1),
        changed_at=NOON + timedelta(hours=1),
    )
    drafted = _matter(world.owner, "Utkast")
    untouched = _matter(world.owner, "Orörd")
    world.add(created, edited, resolved, drafted, untouched)
    world.add(
        CommunicationDraftRow(
            id=new_uuid7(),
            owner_id=world.owner,
            item_id=drafted.id,
            body="Hej",
            state="editing",
            last_edited_by="assistant",
            version=1,
            created_at=LONG_AGO,
            updated_at=NOON + timedelta(hours=2),
        )
    )

    day = world.day()

    assert _titles(day) == ["Ny", "Redigerad", "Klar", "Utkast"]
    assert [m.state for m in day.matters] == ["open", "open", "resolved", "open"]
    assert day.matters[3].touched_at == NOON + timedelta(hours=2)
    assert (day.ongoing, day.resolved, day.truncated) == (3, 1, False)


@pytest.mark.integration
def test_the_day_is_midnight_to_midnight_in_the_owners_zone(world: World) -> None:
    world.add(
        _matter(world.owner, "Första", updated_at=START, changed_at=START),
        _matter(world.owner, "Sista", updated_at=END - timedelta(seconds=1), changed_at=END),
        _matter(world.owner, "Före", updated_at=START - timedelta(seconds=1), changed_at=LONG_AGO),
        _matter(world.owner, "Efter", updated_at=END, changed_at=END),
    )

    assert _titles(world.day()) == ["Första", "Sista"]


@pytest.mark.integration
def test_a_deferred_matter_says_the_day_it_waits_until_in_the_owners_zone(world: World) -> None:
    # 23:30 UTC on the 24th is 01:30 on the 25th in Stockholm.
    until = datetime(2026, 7, 24, 23, 30, tzinfo=UTC)
    world.add(
        _matter(world.owner, "Väntar", state="deferred", deferred_until=until, updated_at=NOON)
    )

    matter = world.day().matters[0]

    assert (matter.state, matter.deferred_on) == ("deferred", date(2026, 7, 25))
    assert world.day().ongoing == 1


@pytest.mark.integration
def test_trashed_matters_and_another_owners_matters_are_left_out(world: World) -> None:
    world.add(
        _matter(world.owner, "Min", updated_at=NOON, changed_at=NOON),
        _matter(world.owner, "Papperskorg", updated_at=NOON, changed_at=NOON, trashed_at=NOON),
        _matter(world.other, "Annans", updated_at=NOON, changed_at=NOON),
    )

    assert _titles(world.day()) == ["Min"]
    assert _titles(world.day(owner=world.other)) == ["Annans"]


@pytest.mark.integration
def test_without_communications_read_nothing_shows_and_the_counts_are_zero(world: World) -> None:
    world.add(_matter(world.owner, "Hemligt", updated_at=NOON, changed_at=NOON))

    day = world.day(scopes=frozenset({"journal:read", "contacts:read"}))

    assert day.matters == ()
    assert (day.ongoing, day.resolved) == (0, 0)


@pytest.mark.integration
def test_a_room_that_is_off_takes_the_scope_away_so_its_matters_are_absent(world: World) -> None:
    world.add(_matter(world.owner, "Ärende", updated_at=NOON, changed_at=NOON))
    everything = Actor(world.owner, NAMES)
    # Communications is opt-in: the default rooms leave it out, and the actor loses its scopes.
    off = room_actor_provider(lambda: everything, DEFAULT_ROOMS)()
    on = room_actor_provider(lambda: everything, (*DEFAULT_ROOMS, "communications"))()

    assert world.journal.get_day(off, journal_date=DAY).communications.matters == ()
    assert _titles(world.journal.get_day(on, journal_date=DAY).communications) == ["Ärende"]


@pytest.mark.integration
def test_the_person_task_and_project_are_named_only_for_an_actor_who_may_read_them(
    world: World,
) -> None:
    domain = DomainRow(
        id=new_uuid7(),
        owner_id=world.owner,
        name="Hemmet",
        status="active",
        created_at=LONG_AGO,
        updated_at=LONG_AGO,
        version=1,
    )
    contact = ContactRow(
        id=new_uuid7(),
        owner_id=world.owner,
        display_name="Anna Andersson",
        display_name_key="anna andersson",
        created_at=LONG_AGO,
        updated_at=LONG_AGO,
    )
    project = ProjectRow(
        id=new_uuid7(),
        owner_id=world.owner,
        domain_id=domain.id,
        title="Renovering",
        status="active",
        created_at=LONG_AGO,
        updated_at=LONG_AGO,
        version=1,
    )
    task = TaskRow(
        id=new_uuid7(),
        owner_id=world.owner,
        title="Boka hantverkare",
        status="todo",
        priority="normal",
        created_at=LONG_AGO,
        updated_at=LONG_AGO,
        version=1,
    )
    with world.factory.begin() as session:
        session.add_all([domain, contact])
        session.flush()
        session.add_all([project, task])
        session.flush()
        session.add(
            _matter(
                world.owner,
                "Offert",
                updated_at=NOON,
                changed_at=NOON,
                contact_id=contact.id,
                project_id=project.id,
                task_id=task.id,
            )
        )

    full = world.day(scopes=NAMES).matters[0]
    assert (full.contact_name, full.task_title, full.project_title) == (
        "Anna Andersson",
        "Boka hantverkare",
        "Renovering",
    )
    some = world.day(scopes=READ | {"tasks:read"}).matters[0]
    assert (some.contact_name, some.task_title, some.project_title) == (
        None,
        "Boka hantverkare",
        None,
    )
    bare = world.day().matters[0]
    assert (bare.contact_name, bare.task_title, bare.project_title) == (None, None, None)

    with world.factory.begin() as session:
        session.get(ContactRow, contact.id).trashed_at = NOON  # type: ignore[union-attr]
    assert world.day(scopes=NAMES).matters[0].contact_name is None


@pytest.mark.integration
def test_the_list_is_cut_at_fifty_earliest_first_with_the_true_counts(world: World) -> None:
    world.add(
        *(
            _matter(
                world.owner,
                f"Ärende {n:02d}",
                state="resolved" if n % 2 else "open",
                resolved_at=START + timedelta(minutes=n) if n % 2 else None,
                updated_at=START + timedelta(minutes=n),
                changed_at=START + timedelta(minutes=n),
            )
            for n in range(51)
        )
    )

    day = world.day()

    assert len(day.matters) == 50 and day.matters[0].title == "Ärende 00"
    assert (day.ongoing, day.resolved, day.truncated) == (26, 25, True)


@pytest.mark.integration
def test_a_deferred_matter_whose_day_has_passed_reads_as_open_with_no_deferred_day(
    world: World,
) -> None:
    world.add(
        _matter(
            world.owner,
            "Förfallen",
            state="deferred",
            deferred_until=NOON - timedelta(hours=1),
            updated_at=NOON,
        ),
        _matter(
            world.owner,
            "Väntar",
            state="deferred",
            deferred_until=NOON + timedelta(days=1),
            updated_at=NOON + timedelta(minutes=1),
        ),
    )

    passed, waiting = world.day().matters

    assert (passed.state, passed.deferred_on) == ("open", None)
    assert (waiting.state, waiting.deferred_on) == ("deferred", date(2026, 7, 22))
