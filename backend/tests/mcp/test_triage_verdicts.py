"""What a verdict was formed on, when an investigation may end, and what the owner is shown."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.contacts.application.models import CreateContactCommand
from sidekick.lifecycle.domain import RecordKind
from sidekick.mcp.decision_ticket import TICKET_ARGUMENT
from sidekick.tasks.domain import TaskStatus
from tests.support.ai_steps import approved_plan, step_ids
from tests.support.triage_mcp import (
    World,
    batch,
    build_world,
    call,
    decide_ticket,
    decision_args,
    new_key,
    ok,
    ready_run,
    refused,
    run_rows,
    start,
    submit,
    tickets_of,
    verdict,
)

pytestmark = pytest.mark.integration


def _by_title(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {row["title"]: row for row in rows}


def _outcomes(answer: dict[str, Any]) -> list[tuple[bool, str | None]]:
    return [(entry["recorded"], entry["refusal"]) for entry in answer["results"]]


# --- a verdict is about the Task it was formed on -----------------------------------------------


@pytest.mark.asyncio
async def test_a_task_changed_after_the_start_is_judged_as_it_is_now() -> None:
    world = build_world()
    task = world.task("Order the frames")
    async with world.client:
        run_id = await start(world)
        world.edit(task, description="Measured again")
        (row,) = (await batch(world, run_id))["rows"]
        assert row["note"] == "Measured again"
        await submit(world, run_id, [verdict(row)], finish=True)
        rows, tickets = await run_rows(world, run_id)
        shown = rows["Order the frames"]
        assert (shown["stale"], shown["blocked"]) == (False, None)
        await ok(world, "decide_triage_item", decision_args(shown, decide_ticket(tickets, shown)))
    assert world.read(task).status is TaskStatus.COMPLETED


@pytest.mark.asyncio
async def test_a_task_changed_between_the_batch_and_the_verdict_is_offered_again() -> None:
    world = build_world()
    task = world.task("Order the frames")
    async with world.client:
        run_id = await start(world)
        (row,) = (await batch(world, run_id))["rows"]
        world.edit(task, description="Measured again")
        answer = await submit(world, run_id, [verdict(row)])
        assert _outcomes(answer) == [(False, "task_changed")]
        assert answer["run"]["not_investigated"] == 1
        (again,) = (await batch(world, run_id))["rows"]
        assert (again["item_id"], again["passes"]) == (row["item_id"], 0)
        assert again["seen"] != row["seen"]
        assert _outcomes(await submit(world, run_id, [verdict(again)])) == [(True, None)]


@pytest.mark.asyncio
async def test_marking_a_task_flexible_or_fixed_is_not_a_changed_task() -> None:
    world = build_world()
    task = world.task("Order the frames")
    async with world.client:
        run_id = await start(world)
        (row,) = (await batch(world, run_id))["rows"]
        world.edit(task, flexible=True)
        answer = await submit(world, run_id, [verdict(row)], finish=True)
        assert _outcomes(answer) == [(True, None)]
        rows, tickets = await run_rows(world, run_id)
        shown = rows["Order the frames"]
        assert (shown["stale"], shown["blocked"]) == (False, None)

        world.edit(task, flexible=False)

        await ok(world, "decide_triage_item", decision_args(shown, decide_ticket(tickets, shown)))
    decided = world.read(task)
    assert (decided.status, decided.flexible) == (TaskStatus.COMPLETED, False)


@pytest.mark.asyncio
async def test_a_task_changed_between_the_two_passes_is_judged_again_on_the_new_content() -> None:
    world = build_world()
    task = world.task("Order the frames")
    async with world.client:
        run_id = await start(world)
        (first,) = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(first)])
        world.edit(task, description="Measured again")
        (second,) = (await batch(world, run_id, 2))["rows"]
        assert second["note"] == "Measured again"

        world.edit(task, description="Measured a third time")
        answer = await submit(world, run_id, [verdict(second)], pass_number=2)
        assert _outcomes(answer) == [(False, "task_changed")]
        (third,) = (await batch(world, run_id, 2))["rows"]
        assert third["passes"] == 1
        answer = await submit(world, run_id, [verdict(third)], pass_number=2, finish=True)
        assert _outcomes(answer) == [(True, None)]
        rows, _tickets = await run_rows(world, run_id)
    assert rows["Order the frames"]["stale"] is False


@pytest.mark.asyncio
async def test_a_card_moved_on_the_board_is_not_a_changed_task() -> None:
    world = build_world()
    first, second = world.task("One"), world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = (await batch(world, run_id))["rows"]
        world.container.task_board.reorder_board_column(
            world.owner,
            TaskStatus.TODO,
            items=[(task.id, world.read(task).version) for task in (second, first)],
            idempotency_key=new_key(),
        )
        answer = await submit(world, run_id, [verdict(row) for row in rows], finish=True)
    assert _outcomes(answer) == [(True, None), (True, None)]
    assert answer["run"]["state"] == "ready"


@pytest.mark.asyncio
async def test_the_mark_of_the_first_pass_does_not_carry_into_the_second() -> None:
    world = build_world()
    world.task("Order the frames")
    async with world.client:
        run_id = await start(world)
        (first,) = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(first)])
        # The Task is unchanged, but the second pass has not been fetched.
        answer = await submit(world, run_id, [verdict(first)], pass_number=2)
        assert _outcomes(answer) == [(False, "task_changed")]
        (second,) = (await batch(world, run_id, 2))["rows"]
        assert second["seen"] != first["seen"]
        answer = await submit(world, run_id, [verdict(second)], pass_number=2)
        assert _outcomes(answer) == [(True, None)]


# --- when an investigation may end --------------------------------------------------------------


@pytest.mark.asyncio
async def test_finish_is_refused_while_tasks_are_not_investigated() -> None:
    world = build_world()
    for number in range(30):
        world.task(f"Task {number}")
    async with world.client:
        run_id = await start(world)
        rows = (await batch(world, run_id))["rows"]
        answer = await submit(world, run_id, [verdict(row) for row in rows], finish=True)
        assert (answer["run"]["state"], answer["run"]["proposed"]) == ("investigating", 25)
        assert (answer["finish_refused"], answer["finish_waiting"]) == ("not_investigated", 5)
        empty = await submit(world, run_id, [], finish=True)
        assert (empty["finish_refused"], empty["finish_waiting"]) == ("not_investigated", 5)
        nothing = {
            "run_id": run_id,
            "pass_number": 1,
            "verdicts": [],
            "idempotency_key": new_key(),
        }
        assert (await refused(world, "submit_triage_verdicts", nothing))[
            "code"
        ] == "validation_error"

        rest = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(row) for row in rest])
        done = await submit(world, run_id, [], finish=True)
    assert (done["run"]["state"], done["finish_refused"], done["finish_waiting"]) == (
        "ready",
        None,
        0,
    )


@pytest.mark.asyncio
async def test_a_refused_row_holds_the_finish_back_and_the_others_are_saved() -> None:
    world = build_world()
    world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = _by_title((await batch(world, run_id))["rows"])
        arguments = {
            "run_id": run_id,
            "pass_number": 1,
            "verdicts": [verdict(rows["One"]), verdict(rows["Two"], short="")],
            "finish": True,
            "idempotency_key": new_key(),
        }
        answer = await ok(world, "submit_triage_verdicts", arguments)
        assert _outcomes(answer) == [(True, None), (False, "text_missing")]
        assert (answer["run"]["state"], answer["run"]["proposed"]) == ("investigating", 1)
        assert (answer["finish_refused"], answer["finish_waiting"]) == ("not_investigated", 1)
        assert await ok(world, "submit_triage_verdicts", arguments) == answer
        answer = await submit(world, run_id, [verdict(rows["Two"])], finish=True)
    assert (answer["run"]["state"], answer["finish_refused"]) == ("ready", None)


@pytest.mark.asyncio
async def test_a_refused_second_pass_holds_the_finish_back_once() -> None:
    world = build_world()
    world.task("One")
    async with world.client:
        run_id = await start(world)
        (first,) = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(first)])
        (second,) = (await batch(world, run_id, 2))["rows"]
        answer = await submit(
            world, run_id, [verdict(second, evidence="")], pass_number=2, finish=True
        )
        assert answer["run"]["state"] == "investigating"
        assert (answer["finish_refused"], answer["finish_waiting"]) == ("rows_refused", 1)
        # Ending without the second pass is allowed: that call refused nothing.
        answer = await submit(world, run_id, [], pass_number=2, finish=True)
    assert (answer["run"]["state"], answer["closing_unchecked"]) == ("ready", 1)


@pytest.mark.asyncio
async def test_a_row_that_is_unknown_or_in_the_wrong_pass_does_not_hold_the_finish_back() -> None:
    world = build_world()
    world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = _by_title((await batch(world, run_id))["rows"])
        await submit(world, run_id, [verdict(rows["One"])])
        unknown = {**rows["One"], "item_id": str(uuid4())}
        answer = await submit(
            world,
            run_id,
            [verdict(rows["One"]), verdict(rows["Two"]), verdict(unknown)],
            finish=True,
        )
    assert _outcomes(answer) == [(False, "wrong_pass"), (True, None), (False, "unknown_item")]
    assert answer["run"]["state"] == "ready"


@pytest.mark.asyncio
async def test_a_trashed_task_is_not_offered_and_holds_nothing_back() -> None:
    world = build_world()
    gone = world.task("Gone")
    world.task("Kept")
    async with world.client:
        run_id = await start(world)
        offered = _by_title((await batch(world, run_id))["rows"])
        world.container.lifecycle.trash(
            world.owner,
            RecordKind.TASK,
            gone.id,
            version=world.read(gone).version,
            idempotency_key=new_key(),
        )
        later = await batch(world, run_id)
        assert [row["title"] for row in later["rows"]] == ["Kept"]
        assert later["remaining"] == 1
        answer = await submit(world, run_id, [verdict(offered["Gone"])])
        assert _outcomes(answer) == [(False, "task_changed")]
        answer = await submit(world, run_id, [verdict(offered["Kept"])], finish=True)
    assert (answer["run"]["state"], answer["finish_refused"]) == ("ready", None)


# --- a closing row judged once ------------------------------------------------------------------


def _placed(row: dict[str, Any]) -> tuple[str, dict[str, int]]:
    return row["chapter"], {signal["flag"]: signal["points"] for signal in row["signals"]}


JUDGED_ONCE = ("check_yourself", {"judged_once": 3})


@pytest.mark.asyncio
async def test_a_run_finished_after_one_pass_leaves_closing_rows_to_be_read_alone() -> None:
    world = build_world()
    task = world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await ready_run(world, {"Two": {"verdict": "keep", "reason": None}})
        rows, tickets = await run_rows(world, run_id)
        assert _placed(rows["One"]) == JUDGED_ONCE
        assert _placed(rows["Two"]) == ("stays", {})
        # The row is computed again under lock, so the digest it was shown with still fits.
        await ok(
            world,
            "decide_triage_item",
            decision_args(rows["One"], decide_ticket(tickets, rows["One"])),
        )
    assert world.read(task).status is TaskStatus.COMPLETED


@pytest.mark.asyncio
async def test_a_refused_second_pass_leaves_the_row_judged_once() -> None:
    world = build_world()
    world.task("One")
    async with world.client:
        run_id = await start(world)
        (first,) = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(first)])
        (second,) = (await batch(world, run_id, 2))["rows"]
        await submit(world, run_id, [verdict(second, evidence="")], pass_number=2, finish=True)
        answer = await submit(world, run_id, [], pass_number=2, finish=True)
        assert answer["run"]["state"] == "ready"
        rows, _tickets = await run_rows(world, run_id)
    assert _placed(rows["One"]) == JUDGED_ONCE


@pytest.mark.asyncio
async def test_a_run_the_owner_ends_early_leaves_closing_rows_judged_once() -> None:
    world = build_world()
    world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = _by_title((await batch(world, run_id))["rows"])
        await submit(world, run_id, [verdict(rows["One"])])
        opened = await call(world, "get_triage_run", {"run_id": run_id})
        assert opened.structured_content is not None
        await ok(
            world,
            "finish_triage_run",
            {
                "run_id": run_id,
                "to": "ready",
                "expected_version": opened.structured_content["run"]["version"],
                "idempotency_key": new_key(),
                TICKET_ARGUMENT: tickets_of(opened)[f"finish_triage_run.ready:{run_id}"],
            },
        )
        shown, _tickets = await run_rows(world, run_id)
    assert _placed(shown["One"]) == JUDGED_ONCE


@pytest.mark.asyncio
async def test_two_agreeing_passes_are_not_flagged() -> None:
    world = build_world()
    world.task("One")
    async with world.client:
        run_id = await start(world)
        (first,) = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(first)])
        (second,) = (await batch(world, run_id, 2))["rows"]
        await submit(world, run_id, [verdict(second)], pass_number=2, finish=True)
        rows, _tickets = await run_rows(world, run_id)
    assert _placed(rows["One"]) == ("already_answered", {})
    assert rows["One"]["score"] == 0


async def _two_passes_with_between(world: World, between: Callable[[], object]) -> dict[str, Any]:
    """Every open Task judged `done` twice, with `between` run after the first pass."""

    async with world.client:
        run_id = await start(world)
        rows = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(row) for row in rows])
        between()
        again = (await batch(world, run_id, 2))["rows"]
        await submit(world, run_id, [verdict(row) for row in again], pass_number=2, finish=True)
        shown, _tickets = await run_rows(world, run_id)
    return shown


@pytest.mark.asyncio
async def test_two_passes_on_different_content_are_not_a_double_check() -> None:
    world = build_world()
    task = world.task("One")
    rows = await _two_passes_with_between(
        world, lambda: world.edit(task, description="Measured again")
    )
    assert _placed(rows["One"]) == JUDGED_ONCE


@pytest.mark.asyncio
async def test_a_card_moved_between_the_passes_keeps_the_double_check() -> None:
    world = build_world()
    first, second = world.task("One"), world.task("Two")
    rows = await _two_passes_with_between(
        world,
        lambda: world.container.task_board.reorder_board_column(
            world.owner,
            TaskStatus.TODO,
            items=[(task.id, world.read(task).version) for task in (second, first)],
            idempotency_key=new_key(),
        ),
    )
    assert _placed(rows["One"]) == _placed(rows["Two"]) == ("already_answered", {})


# --- what the owner is shown, and what is refused -----------------------------------------------


@pytest.mark.asyncio
async def test_a_row_shows_no_verdict_until_the_run_is_ready() -> None:
    world = build_world()
    world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = (await batch(world, run_id))["rows"]
        await submit(world, run_id, [verdict(rows[0])])
        item = await ok(world, "get_triage_item", {"item_id": rows[0]["item_id"]})
        assert (item["row"]["proposal"], item["passes"]) == (None, [])
        await submit(world, run_id, [verdict(rows[1])], finish=True)
        item = await ok(world, "get_triage_item", {"item_id": rows[0]["item_id"]})
    assert item["row"]["proposal"]["verdict"] == "done"
    assert [entry["number"] for entry in item["passes"]] == [1]


@pytest.mark.asyncio
async def test_a_merge_approved_for_a_target_with_another_title_is_refused() -> None:
    world = build_world()
    duplicate, target = world.task("Book the venue"), world.task("Book a venue")
    merge = {"verdict": "merge", "reason": "replaced", "merge_into_task_id": str(target.id)}
    async with world.client:
        run_id = await ready_run(
            world, {"Book the venue": merge, "Book a venue": {"verdict": "keep", "reason": None}}
        )
        rows, tickets = await run_rows(world, run_id)
        row = rows["Book the venue"]
        world.edit(target, title="Sell the car")
        answer = await refused(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        assert answer["reason"] == "triage_row_changed"
    assert world.read(duplicate).archived_at is None


@pytest.mark.asyncio
async def test_a_task_with_an_active_ai_run_is_not_closed_through_the_tools() -> None:
    world = build_world()
    view = approved_plan(world.container, world.owner)
    world.container.ai_runs.start_step(world.owner, step_ids(view)[0], idempotency_key=new_key())
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows[view.task.title]
        answer = await refused(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        assert answer["reason"] == "ai_run_active"
        after, _fresh = await run_rows(world, run_id)
    assert after[view.task.title]["state"] == "proposed"
    assert world.read(view.task).status is not TaskStatus.COMPLETED


@pytest.mark.asyncio
async def test_a_repeating_task_is_moved_and_never_done_through_the_tools() -> None:
    world = build_world()
    task = world.task(
        "Water the plants",
        due_at=world.container.tasks.clock.now(),
        recurrence={"frequency": "weekly"},
    )
    before = world.content(task)
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Water the plants"]
        assert (row["blocked"], row["task"]["repeats"]) == ("repeating", True)
        ticket = decide_ticket(tickets, row)
        for decision, extra in (("approve", {}), ("change", {"final_verdict": "done"})):
            answer = await refused(
                world, "decide_triage_item", decision_args(row, ticket, decision, **extra)
            )
            assert answer["reason"] == "repeating_not_reversible"
        assert world.content(task) == before
        moved = await call(
            world,
            "decide_triage_item",
            decision_args(row, ticket, "change", final_verdict="move", when="tomorrow"),
        )
        assert moved.structured_content is not None
        assert moved.structured_content["rows"][0]["state"] == "changed"
        assert tickets_of(moved)
    assert world.read(task).status is TaskStatus.TODO


@pytest.mark.asyncio
async def test_more_open_tasks_than_a_run_holds_is_said(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("sidekick.triage.task_adapter.MAX_REVIEW_CANDIDATES", 2)
    world = build_world()
    for number in range(3):
        world.task(f"Task {number}")
    async with world.client:
        started = await call(world, "start_triage_run", {"idempotency_key": new_key()})
        assert started.structured_content is not None
        output = started.structured_content
        assert (output["run"]["task_total"], output["more_open_tasks"]) == (2, True)
        assert "More than 2 open tasks" in str(started.content)
        continued = await ok(world, "start_triage_run", {"idempotency_key": new_key()})
    assert (continued["created"], continued["more_open_tasks"]) == (False, True)


@pytest.mark.asyncio
async def test_all_open_tasks_in_one_run_is_not_called_cut_short() -> None:
    world = build_world()
    world.task("One")
    async with world.client:
        started = await ok(world, "start_triage_run", {"idempotency_key": new_key()})
    assert started["more_open_tasks"] is False


# --- the change poll ----------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_contact_link_is_named_only_to_a_session_that_reads_contacts() -> None:
    world = build_world()
    task = world.task("Call them back")
    contact = world.container.contacts.create(
        world.owner, CreateContactCommand(display_name="Kim"), idempotency_key=new_key()
    )
    async with world.client:
        first = await ok(world, "poll_changes", {})
        world.container.contact_relations.link_task(
            world.owner, contact.id, task.id, idempotency_key=new_key()
        )
        full = await ok(world, "poll_changes", {"cursor": first["cursor"]})
        assert "task_contact" in full["kinds"]
        assert str(contact.id) in full["ids"]
        world.act_as(type(world.owner)(world.owner.user_id, frozenset({"tasks:read"})))
        blind = await ok(world, "poll_changes", {"cursor": first["cursor"]})
    assert "task_contact" not in blind["kinds"]
    assert str(UUID(str(contact.id))) not in blind["ids"]
