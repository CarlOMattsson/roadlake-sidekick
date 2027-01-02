"""How the owner's priority board is kept: the two counts behind the priority insights on Start.

The board is stale when nobody changed or confirmed it for a while. A top priority is quiet when it
has a confirmed link to a live record and no Task those links reach was completed lately. The
counts are owner-scoped, need the board scope (and the Task scope for the quiet one) and carry no
title.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import pytest

from sidekick.priorities.application import BoardUpkeep
from sidekick.shared.errors import PermissionDeniedError
from sidekick.shared.types import Actor
from tests.support.priority_tier_world import World

pytestmark = pytest.mark.integration

QUIET_DAYS = 14


def _upkeep(world: World, actor: Actor | None = None) -> BoardUpkeep | None:
    return world.container.priorities.upkeep(
        actor or world.reader, now=datetime.now(UTC), quiet_days=QUIET_DAYS
    )


def _complete(world: World, task_id: UUID, days_ago: int) -> None:
    world.sql(
        "UPDATE sidekick.tasks SET status = 'completed', "
        "completed_at = now() - make_interval(days => :days) WHERE id = :id",
        id=task_id,
        days=days_ago,
    )


def test_an_empty_board_has_no_upkeep() -> None:
    world = World("upkeep-empty")

    assert _upkeep(world) is None


def test_the_days_since_the_board_was_last_changed_or_confirmed() -> None:
    world = World("upkeep-idle")
    world.rank("top", title="Anything")
    world.sql("UPDATE sidekick.priority_boards SET reviewed_at = now() - interval '50 days'")

    kept = _upkeep(world)

    assert kept is not None
    assert kept.days_since_reviewed == 50


def test_a_top_priority_with_a_confirmed_link_is_quiet_until_a_linked_task_is_completed() -> None:
    world = World("upkeep-quiet")
    project = world.project("Rent")
    task = world.task("Pay the rent", project_id=project)
    world.rank("top", ("project", project))

    kept = _upkeep(world)
    assert kept is not None
    assert kept.quiet_top == 1

    _complete(world, task.id, days_ago=20)
    stale = _upkeep(world)
    assert stale is not None
    assert stale.quiet_top == 1

    other = world.task("Sign the lease", project_id=project)
    _complete(world, other.id, days_ago=3)
    moving = _upkeep(world)
    assert moving is not None
    assert moving.quiet_top == 0


@pytest.mark.parametrize("kind", ["project", "process", "domain", "contact"])
def test_a_completed_task_the_link_reaches_ends_the_quiet(kind: str) -> None:
    world = World(f"upkeep-reach-{kind}")
    area = world.domain("Home")
    project = world.project("Rent", area)
    process = world.process("Monthly close", area)
    contact = world.contact("Anna")
    reached = {
        "project": world.task("In project", project_id=project),
        "process": world.task("In process", process_id=process),
        "domain": world.task("In area", domain_id=area),
        "contact": world.task("With contact", contact_ids=(contact,)),
    }
    named = {"project": project, "process": process, "domain": area, "contact": contact}
    world.rank("top", (kind, named[kind]))
    quiet = _upkeep(world)
    assert quiet is not None
    assert quiet.quiet_top == 1

    _complete(world, reached[kind].id, days_ago=1)

    kept = _upkeep(world)
    assert kept is not None
    assert kept.quiet_top == 0


def test_work_done_in_a_project_archived_since_still_ends_the_quiet_of_its_area() -> None:
    world = World("upkeep-archived-project")
    area = world.domain("Home")
    project = world.project("Rent", area)
    task = world.task("In project", project_id=project)
    world.rank("top", ("domain", area))
    _complete(world, task.id, days_ago=1)
    world.sql("UPDATE sidekick.projects SET archived_at = now() WHERE id = :id", id=project)

    kept = _upkeep(world)

    assert kept is not None
    assert kept.quiet_top == 0


def test_a_task_linked_directly_is_quiet_while_it_is_open() -> None:
    world = World("upkeep-direct")
    task = world.task("Write the thesis")
    world.rank("top", ("task", task.id))

    kept = _upkeep(world)

    assert kept is not None
    assert kept.quiet_top == 1


def test_only_a_top_priority_with_a_confirmed_link_to_a_live_record_can_be_quiet() -> None:
    world = World("upkeep-only-confirmed")
    guessed = world.project("Guessed")
    done = world.project("Done")
    world.rank("top", ("project", guessed), status="unverified")
    world.rank("top")  # no link at all
    world.rank("top", ("project", done))
    world.rank("important", ("project", world.project("Important")))
    world.sql("UPDATE sidekick.projects SET status = 'completed' WHERE id = :id", id=done)

    kept = _upkeep(world)

    assert kept is not None
    assert kept.quiet_top == 0


def test_a_trashed_task_does_not_count_as_work_done() -> None:
    world = World("upkeep-trashed")
    project = world.project("Rent")
    task = world.task("Pay the rent", project_id=project)
    world.rank("top", ("project", project))
    _complete(world, task.id, days_ago=1)
    world.sql("UPDATE sidekick.tasks SET trashed_at = now() WHERE id = :id", id=task.id)

    kept = _upkeep(world)

    assert kept is not None
    assert kept.quiet_top == 1


def test_another_owners_completed_task_never_ends_the_quiet() -> None:
    mine = World("upkeep-mine")
    theirs = World("upkeep-theirs", mine)
    project = mine.project("Rent")
    mine.task("Mine", project_id=project)
    mine.rank("top", ("project", project))
    their_task = theirs.task("Theirs")
    _complete(theirs, their_task.id, days_ago=1)

    kept = _upkeep(mine)

    assert kept is not None
    assert kept.quiet_top == 1
    assert _upkeep(theirs) is None


def test_the_quiet_count_needs_the_task_scope_and_the_board_needs_its_own() -> None:
    world = World("upkeep-scopes")
    project = world.project("Rent")
    world.rank("top", ("project", project))

    without_tasks = _upkeep(world, Actor(world.owner, frozenset({"priorities:read"})))
    assert without_tasks is not None
    assert without_tasks.quiet_top == 0

    with pytest.raises(PermissionDeniedError):
        _upkeep(world, world.blind)
