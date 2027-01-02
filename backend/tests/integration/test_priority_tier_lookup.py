"""The tier a Task takes from the owner's priority board (phase 2.1 of issue #62).

A Task takes the best tier among the priorities in force whose verified link names it directly or
its project, process, area or contact, and only while the linked record is alive. The lookup is
owner-scoped and asks the database once for the whole page.
"""

from __future__ import annotations

from uuid import UUID

import pytest

from tests.db import count_statements
from tests.support.automation_rows import Sql
from tests.support.priority_tier_world import World

pytestmark = pytest.mark.integration


def test_a_task_linked_directly_takes_the_tier_of_the_priority() -> None:
    world = World("tier-direct")
    linked, other = world.task("Linked"), world.task("Other")
    world.rank("important", ("task", linked.id))

    assert world.tiers(linked, other) == {"Linked": "important", "Other": None}


def test_a_task_takes_the_tier_through_its_project_process_area_or_contact() -> None:
    world = World("tier-through")
    area = world.domain("Home")
    project = world.project("Rent", area)
    process = world.process("Monthly close", area)
    contact = world.contact("Anna")
    in_project = world.task("In project", project_id=project)
    in_process = world.task("In process", process_id=process)
    in_area = world.task("In area", domain_id=area)
    with_contact = world.task("With contact", contact_ids=(contact,))
    none = world.task("Nothing")
    world.rank("top", ("project", project))
    world.rank("important", ("process", process))
    world.rank("not_now", ("domain", area))
    world.rank("important", ("contact", contact))

    # The project's and the process's own priority beat the area they sit in; a Task of the area
    # itself, with no project or process, takes the area's tier.
    assert world.tiers(in_project, in_process, in_area, with_contact, none) == {
        "In project": "top",
        "In process": "important",
        "In area": "not_now",
        "With contact": "important",
        "Nothing": None,
    }


def test_a_task_in_a_project_also_takes_the_tier_of_the_projects_area() -> None:
    world = World("tier-area")
    area = world.domain("Home")
    project = world.project("Rent", area)
    task = world.task("In project", project_id=project)
    world.rank("important", ("domain", area))

    assert world.tiers(task) == {"In project": "important"}


@pytest.mark.parametrize(
    "closing",
    [
        "UPDATE sidekick.projects SET archived_at = now() WHERE id = :id",
        "UPDATE sidekick.projects SET status = 'completed' WHERE id = :id",
        "UPDATE sidekick.projects SET trashed_at = now() WHERE id = :id",
    ],
    ids=["archived", "completed", "trashed"],
)
def test_a_closed_project_does_not_pass_on_the_tier_of_its_area(closing: str) -> None:
    world = World("tier-closed-project")
    area = world.domain("Home")
    closed, running = world.project("Closed", area), world.project("Running", area)
    in_closed = world.task("In closed", project_id=closed)
    in_running = world.task("In running", project_id=running)
    world.rank("top", ("domain", area))
    world.sql(closing, id=closed)

    assert world.tiers(in_closed, in_running) == {"In closed": None, "In running": "top"}


@pytest.mark.parametrize(
    "closing",
    [
        "UPDATE sidekick.processes SET status = 'archived' WHERE id = :id",
        "UPDATE sidekick.processes SET status = 'completed' WHERE id = :id",
    ],
    ids=["archived", "completed"],
)
def test_a_closed_process_does_not_pass_on_the_tier_of_its_area(closing: str) -> None:
    world = World("tier-closed-process")
    area = world.domain("Home")
    closed, running = world.process("Closed", area), world.process("Running", area)
    in_closed = world.task("In closed", process_id=closed)
    in_running = world.task("In running", process_id=running)
    world.rank("top", ("domain", area))
    world.sql(closing, id=closed)

    assert world.tiers(in_closed, in_running) == {"In closed": None, "In running": "top"}


def test_a_task_in_a_closed_project_keeps_the_tier_of_its_own_links() -> None:
    world = World("tier-closed-own")
    area = world.domain("Home")
    project = world.project("Closed", area)
    contact = world.contact("Anna")
    task = world.task("With contact", project_id=project, contact_ids=(contact,))
    world.rank("top", ("domain", area))
    world.rank("important", ("contact", contact))
    world.sql("UPDATE sidekick.projects SET archived_at = now() WHERE id = :id", id=project)

    assert world.tiers(task) == {"With contact": "important"}


def test_the_best_tier_among_several_links_wins() -> None:
    world = World("tier-best")
    contact = world.contact("Anna")
    project = world.project("Rent")
    task = world.task("Both", project_id=project, contact_ids=(contact,))
    world.rank("not_now", ("project", project))
    world.rank("important", ("contact", contact))
    world.rank("top", ("task", task.id), ("contact", contact))

    assert world.tiers(task) == {"Both": "top"}


def test_an_unverified_link_an_ended_priority_or_a_dead_target_gives_nothing() -> None:
    world = World("tier-ignored")
    guessed = world.task("Guessed")
    ended = world.task("Ended")
    project_done = world.project("Done project")
    in_done_project = world.task("In done project", project_id=project_done)
    project_trashed = world.project("Trashed project")
    in_trashed_project = world.task("In trashed project", project_id=project_trashed)
    area = world.domain("Archived area")
    in_archived_area = world.task("In archived area", domain_id=area)
    contact = world.contact("Gone")
    with_gone_contact = world.task("With archived contact", contact_ids=(contact,))
    finished = world.task("Finished itself")
    world.rank("top", ("task", guessed.id), status="unverified")
    world.rank(
        "top",
        ("task", ended.id),
        active_from=Sql("now() - interval '2 days'"),
        active_until=Sql("now() - interval '1 day'"),
        ended_reason="removed",
    )
    world.rank("top", ("project", project_done))
    world.rank("top", ("project", project_trashed))
    world.rank("important", ("domain", area))
    world.rank("important", ("contact", contact))
    world.rank("important", ("task", finished.id))
    world.sql("UPDATE sidekick.projects SET status = 'completed' WHERE id = :id", id=project_done)
    world.sql("UPDATE sidekick.projects SET trashed_at = now() WHERE id = :id", id=project_trashed)
    world.sql("UPDATE sidekick.domains SET status = 'archived' WHERE id = :id", id=area)
    world.sql(
        "UPDATE sidekick.contacts SET archived = true, archived_at = now() WHERE id = :id",
        id=contact,
    )
    world.sql(
        "UPDATE sidekick.tasks SET status = 'completed', completed_at = now() WHERE id = :id",
        id=finished.id,
    )

    found = world.tiers(
        guessed,
        ended,
        in_done_project,
        in_trashed_project,
        in_archived_area,
        with_gone_contact,
        finished,
    )
    assert set(found.values()) == {None}


def test_another_owners_board_never_applies() -> None:
    mine = World("tier-mine")
    theirs = World("tier-theirs", mine)
    my_task, their_task = mine.task("Mine"), theirs.task("Theirs")
    theirs.rank("top", ("task", their_task.id))

    assert mine.tiers(my_task) == {"Mine": None}
    # Asking for the other owner's Task as me finds nothing, and it never reveals its tier.
    assert mine.container.priorities.tiers_for_tasks(mine.reader, [their_task.id]) == {}
    assert theirs.tiers(their_task) == {"Theirs": "top"}


def test_a_caller_without_the_board_scope_gets_no_tier_and_no_error() -> None:
    world = World("tier-blind")
    task = world.task("Linked")
    world.rank("top", ("task", task.id))

    assert world.tiers(task, actor=world.blind) == {"Linked": None}
    assert world.tiers(task) == {"Linked": "top"}


def test_the_whole_page_costs_the_same_number_of_statements_as_two_tasks() -> None:
    world = World("tier-count")
    project = world.project("Rent")
    contact = world.contact("Anna")
    world.rank("top", ("project", project))
    world.rank("important", ("contact", contact))
    few = [world.task(f"Few {n}", project_id=project) for n in range(2)]
    many = [world.task(f"Many {n}", project_id=project, contact_ids=(contact,)) for n in range(12)]

    def statements(ids: list[UUID]) -> int:
        with count_statements(world.factory) as seen:
            found = world.container.priorities.tiers_for_tasks(world.reader, ids)
        assert len(found) == len(ids)
        return len(seen)

    assert statements([t.id for t in few]) == statements([t.id for t in many])
