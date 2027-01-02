"""The tier the priority board gives a Communications matter (phase 2.4 of issue #62).

A matter takes the best tier among the priorities in force whose verified link names its contact,
its project (or that project's area) or its task (or what the task itself takes), and only while
the linked record is alive. The lookup is owner-scoped, asks the database once for the whole page
and is read only with `priorities:read`.
"""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest

from sidekick.communications.application import ItemSave
from sidekick.communications.domain import ItemChange
from sidekick.shared.types import Actor
from tests.db import count_statements
from tests.support.automation_rows import Sql
from tests.support.priority_tier_world import World

pytestmark = pytest.mark.integration

WRITES = frozenset({"communications:write"})
READS = frozenset({"communications:read", "priorities:read"})
BLIND = frozenset({"communications:read"})


def _matter(world: World, title: str, **links: UUID) -> UUID:
    actor = Actor(world.owner, WRITES)
    [saved] = world.container.communications.save_items(
        actor,
        [ItemSave(None, None, ItemChange(title=title, **links))],
        idempotency_key=f"matter-{uuid4().hex}",
    )
    return saved.view.item.id


def _tiers(world: World, scopes: frozenset[str] = READS) -> dict[str, str | None]:
    """The tier of every matter of the owner, by title, as the queue reads them."""

    page = world.container.communications.list_queue(Actor(world.owner, scopes))
    return {
        view.item.title: view.priority_tier.value if view.priority_tier else None
        for view in page.items
    }


def test_a_matter_takes_the_tier_through_its_contact_project_area_or_task() -> None:
    world = World("matter-through")
    area = world.domain("Home")
    project = world.project("Rent", area)
    contact = world.contact("Anna")
    paying = world.task("Pay", project_id=project)
    direct = world.task("Direct")
    _matter(world, "By contact", contact_id=contact)
    _matter(world, "By project", project_id=project)
    _matter(world, "By area", project_id=world.project("In the area", area))
    _matter(world, "By task", task_id=direct.id)
    _matter(world, "By the task's project", task_id=paying.id)
    _matter(world, "Unreached", project_id=world.project("Garden"))
    _matter(world, "No link")
    world.rank("top", ("contact", contact))
    world.rank("important", ("project", project))
    world.rank("not_now", ("domain", area))
    world.rank("top", ("task", direct.id))

    assert _tiers(world) == {
        "By contact": "top",
        "By project": "important",
        "By area": "not_now",
        "By task": "top",
        "By the task's project": "important",
        "Unreached": None,
        "No link": None,
    }


def test_an_archived_project_does_not_pass_on_the_tier_of_its_area() -> None:
    world = World("matter-archived-project")
    area = world.domain("Home")
    archived, running = world.project("Archived", area), world.project("Running", area)
    _matter(world, "By archived", project_id=archived)
    _matter(
        world, "By a task in archived", task_id=world.task("In archived", project_id=archived).id
    )
    _matter(world, "By running", project_id=running)
    world.rank("top", ("domain", area))
    world.sql("UPDATE sidekick.projects SET archived_at = now() WHERE id = :id", id=archived)

    assert _tiers(world) == {
        "By archived": None,
        "By a task in archived": None,
        "By running": "top",
    }


def test_the_best_tier_among_several_links_wins() -> None:
    world = World("matter-best")
    contact = world.contact("Anna")
    project = world.project("Rent")
    _matter(world, "Both", contact_id=contact, project_id=project)
    world.rank("not_now", ("project", project))
    world.rank("important", ("contact", contact))

    assert _tiers(world) == {"Both": "important"}


def test_an_unverified_link_an_ended_priority_or_a_dead_target_gives_nothing() -> None:
    world = World("matter-ignored")
    guessed = world.contact("Guessed")
    ended = world.contact("Ended")
    gone = world.contact("Gone")
    done = world.project("Done")
    _matter(world, "Guessed", contact_id=guessed)
    _matter(world, "Ended", contact_id=ended)
    _matter(world, "Gone", contact_id=gone)
    _matter(world, "Done", project_id=done)
    world.rank("top", ("contact", guessed), status="unverified")
    world.rank(
        "top",
        ("contact", ended),
        active_from=Sql("now() - interval '2 days'"),
        active_until=Sql("now() - interval '1 day'"),
        ended_reason="removed",
    )
    world.rank("top", ("contact", gone))
    world.rank("top", ("project", done))
    world.sql(
        "UPDATE sidekick.contacts SET archived = true, archived_at = now() WHERE id = :id", id=gone
    )
    world.sql("UPDATE sidekick.projects SET status = 'completed' WHERE id = :id", id=done)

    assert set(_tiers(world).values()) == {None}


def test_another_owners_board_never_applies() -> None:
    mine = World("matter-mine")
    theirs = World("matter-theirs", mine)
    my_contact, their_contact = mine.contact("Mine"), theirs.contact("Theirs")
    _matter(mine, "Mine", contact_id=my_contact)
    _matter(theirs, "Theirs", contact_id=their_contact)
    theirs.rank("top", ("contact", their_contact))

    assert _tiers(mine) == {"Mine": None}
    assert _tiers(theirs) == {"Theirs": "top"}


def test_a_caller_without_the_board_scope_gets_no_tier_and_no_error() -> None:
    world = World("matter-blind")
    contact = world.contact("Anna")
    matter = _matter(world, "Linked", contact_id=contact)
    world.rank("top", ("contact", contact))

    assert _tiers(world, BLIND) == {"Linked": None}
    assert _tiers(world) == {"Linked": "top"}
    blind = Actor(world.owner, BLIND)
    assert world.container.communications.get_item(blind, matter).priority_tier is None
    seeing = Actor(world.owner, READS)
    detail = world.container.communications.get_item(seeing, matter)
    assert detail.priority_tier is not None
    assert detail.priority_tier.value == "top"


def test_the_whole_page_costs_the_same_number_of_statements_as_two_matters() -> None:
    world = World("matter-count")
    project = world.project("Rent")
    contact = world.contact("Anna")
    world.rank("top", ("project", project))
    world.rank("important", ("contact", contact))
    few = [_matter(world, f"Few {n}", project_id=project) for n in range(2)]
    many = [_matter(world, f"Many {n}", contact_id=contact) for n in range(12)]
    store = world.container.communications.store

    def statements(ids: list[UUID]) -> int:
        with count_statements(world.factory) as seen:
            found = store.transaction(
                lambda session: store.priority_tiers(session, world.owner, ids)
            )
        assert len(found) == len(ids)
        return len(seen)

    assert statements(few) == statements(many + few[:2])
