"""A triage run over the MCP tools: the assistant proposes, and only the owner changes a Task.

The tests act as both callers. The model calls its four tools with no ticket. The app reads a
result, takes the ticket out of its `_meta` and sends it with the decision.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.mcp.decision_ticket import TICKET_ARGUMENT, TicketEntry
from sidekick.shared.errors import ConflictError
from sidekick.tasks.domain import TaskStatus
from sidekick.triage.application.decisions import OwnerChoice
from tests.support.triage_mcp import (
    SECRET,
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

# --- the model changes nothing ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_model_investigates_and_no_task_changes() -> None:
    world = build_world()
    target = world.task("Frames, new order")
    tasks = [world.task(f"Task {name}") for name in ("done", "drop", "keep", "merge")] + [target]
    before = {task.id: (world.content(task), world.read(task).version) for task in tasks}
    async with world.client:
        run_id = await start(world)
        rows = {row["title"]: row for row in (await batch(world, run_id))["rows"]}
        first = await submit(
            world,
            run_id,
            [
                verdict(rows["Task done"]),
                verdict(rows["Task drop"], "drop", reason="quiet"),
                verdict(rows["Task keep"], "keep"),
                verdict(
                    rows["Task merge"],
                    "merge",
                    reason="replaced",
                    merge_into_task_id=str(target.id),
                ),
                verdict(rows["Frames, new order"], "keep"),
            ],
        )
        assert all(entry["recorded"] for entry in first["results"])
        assert first["closing_unchecked"] == 3

        # The second pass is blind: the rows carry the Task and nothing that was said about it.
        again = await call(world, "get_triage_batch", {"run_id": run_id, "pass_number": 2})
        assert again.structured_content is not None
        assert {row["title"] for row in again.structured_content["rows"]} == {
            "Task done",
            "Task drop",
            "Task merge",
        }
        seen = str([again.structured_content, [block.model_dump() for block in again.content]])
        assert SECRET not in seen
        assert "verdict" not in str(again.structured_content)

        second = await submit(
            world,
            run_id,
            [verdict(row) for row in again.structured_content["rows"]],
            pass_number=2,
            finish=True,
        )
        assert second["run"]["state"] == "ready"
        opened = await call(world, "get_triage_run", {})
    assert not opened.is_error
    for task in tasks:
        assert (world.content(task), world.read(task).version) == before[task.id]
    # A ticket reaches the app in `_meta` only.
    tickets = tickets_of(opened)
    assert set(tickets) == {
        f"finish_triage_run.closed:{run_id}",
        f"finish_triage_run.cancelled:{run_id}",
    }
    visible = str([opened.structured_content, [block.model_dump() for block in opened.content]])
    assert all(ticket not in visible for ticket in tickets.values())


@pytest.mark.asyncio
async def test_a_decision_without_a_ticket_or_with_a_wrong_one_is_refused() -> None:
    world = build_world()
    one = world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row, other = rows["One"], rows["Two"]
        bare = await refused(world, "decide_triage_item", decision_args(row, None))
        assert (bare["code"], bare["reason"]) == ("forbidden", "app_only")
        other_row = await refused(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, other))
        )
        assert other_row["reason"] == "app_only"
        foreign = world.sign(
            TicketEntry("decide_triage_item", row["item_id"], row["digest"]), client="elsewhere"
        )
        assert (await refused(world, "decide_triage_item", decision_args(row, foreign)))[
            "reason"
        ] == "app_only"
        # A ticket is for the digest the owner was shown: another digest does not fit it.
        changed = {**row, "digest": "0" * 64}
        assert (
            await refused(
                world, "decide_triage_item", decision_args(changed, decide_ticket(tickets, row))
            )
        )["reason"] == "app_only"
        # And a ticket that does fit a digest the row no longer has writes nothing.
        stale = world.sign(TicketEntry("decide_triage_item", row["item_id"], "0" * 64))
        answer = await refused(world, "decide_triage_item", decision_args(changed, stale))
        assert answer["reason"] == "triage_row_changed"
        finish = {
            "run_id": run_id,
            "to": "closed",
            "expected_version": 1,
            "idempotency_key": new_key(),
        }
        assert (await refused(world, "finish_triage_run", finish))["reason"] == "app_only"
        undo = {"decision_id": str(uuid4()), "expected_version": 1, "idempotency_key": new_key()}
        assert (await refused(world, "undo_triage_decision", undo))["reason"] == "app_only"
    assert world.read(one).status is TaskStatus.TODO


# --- stale, exact undo, merge -------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_changed_task_is_shown_as_stale_and_nothing_is_written() -> None:
    world = build_world()
    task = world.task("Order the frames")
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Order the frames"]
        world.edit(task, description="Measured again")
        answer = await refused(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        assert answer["reason"] == "triage_task_changed"
        after, fresh = await run_rows(world, run_id)
        rejected = await refused(
            world,
            "decide_triage_item",
            decision_args(
                after["Order the frames"],
                world.sign(
                    TicketEntry(
                        "decide_triage_item", row["item_id"], after["Order the frames"]["digest"]
                    )
                ),
                "reject",
            ),
        )
        assert rejected["reason"] == "triage_task_changed"
    shown = after["Order the frames"]
    assert (shown["stale"], shown["blocked"], shown["state"]) == (True, "stale", "proposed")
    assert fresh == {}
    assert world.read(task).status is TaskStatus.TODO


@pytest.mark.asyncio
async def test_one_decision_is_applied_once_and_undone_exactly() -> None:
    world = build_world()
    task = world.task("Call the plumber")
    step = world.container.steps.create_step(
        world.owner, task.id, title="Find the number", idempotency_key=new_key()
    )
    before = world.content(task)
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Call the plumber"]
        arguments = decision_args(row, decide_ticket(tickets, row))
        applied = await call(world, "decide_triage_item", arguments)
        assert applied.structured_content is not None
        decided = applied.structured_content["rows"][0]
        assert (decided["state"], decided["outcome"]["final_verdict"]) == ("approved", "done")
        assert world.read(task).status is TaskStatus.COMPLETED
        version = world.read(task).version

        # The same call again, as after a lost answer: the same result and no second write.
        replay_ticket = world.sign(TicketEntry("decide_triage_item", row["item_id"], row["digest"]))
        replayed = await ok(
            world, "decide_triage_item", {**arguments, TICKET_ARGUMENT: replay_ticket}
        )
        assert replayed["decision"] == applied.structured_content["decision"]
        assert world.read(task).version == version

        undo_ticket = tickets_of(applied)[f"undo_triage_decision:{replayed['decision']['id']}"]
        undone = await ok(
            world,
            "undo_triage_decision",
            {
                "decision_id": replayed["decision"]["id"],
                "expected_version": replayed["decision"]["version"],
                "decision_ticket": undo_ticket,
                "idempotency_key": new_key(),
            },
        )
    assert undone["decision"]["undone"]
    assert (undone["rows"][0]["state"], undone["rows"][0]["stale"]) == ("proposed", False)
    assert world.content(task) == before
    assert world.container.steps.get_step(world.owner, step.id).status is TaskStatus.TODO


@pytest.mark.asyncio
async def test_undo_refuses_a_task_changed_after_the_decision() -> None:
    world = build_world()
    task = world.task("Pay the fee")
    async with world.client:
        run_id = await ready_run(world, {"Pay the fee": {"verdict": "keep", "reason": None}})
        rows, tickets = await run_rows(world, run_id)
        row = rows["Pay the fee"]
        applied = await ok(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        world.edit(task, title="Pay it")
        decision = applied["decision"]
        answer = await refused(
            world,
            "undo_triage_decision",
            {
                "decision_id": decision["id"],
                "expected_version": decision["version"],
                "decision_ticket": world.sign(
                    TicketEntry("undo_triage_decision", decision["id"], str(decision["version"]))
                ),
                "idempotency_key": new_key(),
            },
        )
    assert answer["reason"] == "changed_since_decision"
    assert world.read(task).title == "Pay it"


@pytest.mark.asyncio
async def test_merge_archives_only_the_duplicate_and_change_can_choose_otherwise() -> None:
    world = build_world()
    duplicate = world.task("Frames")
    target = world.task("Order the frames")
    moved = world.task("Plan the trip")
    before = (world.content(target), world.read(target).version)
    async with world.client:
        run_id = await ready_run(
            world,
            {
                "Frames": {
                    "verdict": "merge",
                    "reason": "replaced",
                    "merge_into_task_id": str(target.id),
                },
                "Order the frames": {"verdict": "keep", "reason": None},
                "Plan the trip": {"verdict": "question", "reason": None},
            },
        )
        rows, tickets = await run_rows(world, run_id)
        question = rows["Plan the trip"]
        assert question["blocked"] == "question"
        assert (
            await refused(
                world,
                "decide_triage_item",
                decision_args(question, decide_ticket(tickets, question)),
            )
        )["reason"] == "triage_question"
        merge = rows["Frames"]
        await ok(world, "decide_triage_item", decision_args(merge, decide_ticket(tickets, merge)))
        rows, tickets = await run_rows(world, run_id)
        question = rows["Plan the trip"]
        changed = await ok(
            world,
            "decide_triage_item",
            decision_args(
                question,
                decide_ticket(tickets, question),
                "change",
                final_verdict="move",
                when="2031-03-04",
            ),
        )
    assert world.read(duplicate).archived_at is not None
    assert (world.content(target), world.read(target).version) == before
    assert changed["rows"][0]["state"] == "changed"
    due = world.read(moved).due_at
    assert due is not None and due.date().isoformat() == "2031-03-04"


@pytest.mark.asyncio
@pytest.mark.parametrize(("verdict_name", "reason"), [("drop", "quiet"), ("merge", "replaced")])
async def test_a_task_the_decision_archived_has_no_page(verdict_name: str, reason: str) -> None:
    world = build_world()
    closed = world.task("Frames")
    target = world.task("Order the frames")
    chosen: dict[str, Any] = {"verdict": verdict_name, "reason": reason}
    if verdict_name == "merge":
        chosen["merge_into_task_id"] = str(target.id)
    async with world.client:
        run_id = await ready_run(
            world, {"Frames": chosen, "Order the frames": {"verdict": "keep", "reason": None}}
        )
        rows, tickets = await run_rows(world, run_id)
        row = rows["Frames"]
        assert row["task"]["available"]
        applied = await ok(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        task = applied["rows"][0]["task"]
        # What get_task answers is what the field says; the row still names the Task.
        assert (await refused(world, "get_task", {"task_id": str(closed.id)}))[
            "code"
        ] == "not_found"
        assert (task["available"], task["title"]) == (False, "Frames")


@pytest.mark.asyncio
async def test_two_decisions_at_once_apply_the_row_once() -> None:
    world = build_world()
    task = world.task("Book the sweep")
    async with world.client:
        run_id = await ready_run(world)
        rows, _ = await run_rows(world, run_id)
    row = rows["Book the sweep"]
    triage = world.container.triage

    def decide() -> str:
        try:
            triage.decisions.decide(
                world.owner,
                UUID(row["item_id"]),
                row["digest"],
                OwnerChoice("approve"),
                idempotency_key=new_key(),
            )
        except ConflictError as error:
            return str(error.reason)
        return "applied"

    version = world.read(task).version
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = sorted(job.result() for job in [pool.submit(decide), pool.submit(decide)])
    assert outcomes == ["applied", "triage_not_open"]
    assert world.read(task).version == version + 1
