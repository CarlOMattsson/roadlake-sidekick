"""One yes over several rows: who may give it, what it is bound to, and how it is taken back."""

from __future__ import annotations

import contextlib
import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastmcp import Client

from sidekick.mcp.change_source import APP_ORIGIN_META, OwnerDecisionsFromTheApp
from sidekick.mcp.decision_ticket import TICKET_ARGUMENT, TicketEntry
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.shared.errors import ConflictError
from sidekick.shared.types import Actor
from sidekick.tasks.application.models import ReviewDecisionItem
from sidekick.tasks.domain import TaskStatus
from sidekick.tasks.domain.review import ReviewDecision
from sidekick.triage.application.common import read_context
from sidekick.triage.application.groups import GroupApproval, example_ids, group_digest
from sidekick.triage.domain.codes import Chapter
from sidekick.triage.domain.item import TriageItem
from tests.support.ai_steps import admin_rows, approved_plan, step_ids
from tests.support.triage_mcp import (
    SECRET,
    World,
    batch,
    build_world,
    call,
    chapter,
    checked_run,
    decide_ticket,
    decision_args,
    group_args,
    group_key,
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

KEEP = {"verdict": "keep", "reason": None}


async def _keeps(world: World, count: int = 3) -> tuple[list[Any], str]:
    """`count` Tasks and a ready run that keeps each of them: one group in `stays`."""

    tasks = [world.task(f"Row {number}") for number in range(count)]
    if count <= 25:
        run_id = await ready_run(world, {task.title: KEEP for task in tasks})
        return tasks, run_id
    run_id = await start(world)
    while rows := (await batch(world, run_id))["rows"]:
        await submit(world, run_id, [verdict(row, "keep") for row in rows])
    await submit(world, run_id, [], finish=True)
    return tasks, run_id


def _versions(world: World, tasks: list[Any]) -> list[int]:
    return [world.read(task).version for task in tasks]


def _stopped(answer: dict[str, Any]) -> list[tuple[str, str]]:
    return sorted((row["item_id"], row["why"]) for row in answer.get("stopped_rows", []))


def _why(answer: dict[str, Any]) -> list[str]:
    return [why for _, why in _stopped(answer)]


def _titles(shown: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["task"]["title"]: row for row in shown["rows"]}


def _signer(world: World) -> Any:
    guard = next(
        item
        for item in world.server.server.middleware
        if isinstance(item, OwnerDecisionsFromTheApp)
    )
    return guard._tickets  # pyright: ignore[reportPrivateUsage]


def _group_ticket(world: World, digest: str, **kwargs: Any) -> str:
    return world.sign(TicketEntry("approve_triage_group.desktop", digest, digest), **kwargs)


# --- who is offered a group ---------------------------------------------------------------------


@pytest.mark.asyncio
async def test_only_a_desktop_that_may_write_is_offered_a_group() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world)
        shown, tickets = await chapter(world, run_id, "stays")
        group = shown["group"]
        assert group["item_ids"] == [row["item_id"] for row in shown["rows"]]
        assert len(group["example_item_ids"]) == 3 and group["left_out_item_ids"] == []
        assert group["rejected_warning"] is False
        assert group_key(shown) in tickets
        for surface in ("other", None):
            other, others = await chapter(world, run_id, "stays", surface=surface)
            assert other["group"] is None
            assert not [key for key in others if key.startswith("approve_triage_group")]
        world.act_as(Actor(world.owner.user_id, frozenset({"tasks:read"})))
        reader, none = await chapter(world, run_id, "stays")
    assert reader["group"] is None and none == {}
    assert _versions(world, tasks) == [1, 1, 1]


@pytest.mark.asyncio
async def test_a_paired_device_is_never_a_desktop() -> None:
    world = build_world()
    async with world.client:
        _, run_id = await _keeps(world)
        shown, tickets = await chapter(world, run_id, "stays")
    device = create_mcp_server(
        world.container,
        actor_provider=lambda: world.owner,
        enable_auth=False,
        channel=Channel(client_id=lambda: "companion:0001", change_source="you", http=False),
    )
    async with Client(device) as phone:
        answer = await phone.call_tool(
            "get_triage_chapter", {"run_id": run_id, "chapter": "stays", "surface": "desktop"}
        )
        assert answer.structured_content is not None
        assert answer.structured_content["surface"] == "other"
        assert answer.structured_content["group"] is None
        assert not [key for key in tickets_of(answer) if key.startswith("approve_triage_group")]
        # Neither the ticket a desktop was handed nor one of the device's own approves a group.
        guard = next(
            item for item in device.middleware if isinstance(item, OwnerDecisionsFromTheApp)
        )
        own = guard._tickets.issue(  # pyright: ignore[reportPrivateUsage]
            TicketEntry(
                "approve_triage_group.desktop", shown["group"]["digest"], shown["group"]["digest"]
            ),
            owner=str(world.owner.user_id),
            client="companion:0001",
        )
        for ticket in (tickets[group_key(shown)], own):
            result = await phone.call_tool(
                "approve_triage_group",
                group_args(shown, tickets, **{TICKET_ARGUMENT: ticket}),
                raise_on_error=False,
            )
            assert result.is_error and result.structured_content is not None
            assert result.structured_content["code"] == "forbidden"


@pytest.mark.asyncio
async def test_the_model_cannot_approve_a_group_with_what_it_sees() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world)
        (tool,) = [
            tool for tool in await world.client.list_tools() if tool.name == "approve_triage_group"
        ]
        assert (tool.meta or {})["ui"]["visibility"] == ["app"]
        read = await call(
            world,
            "get_triage_chapter",
            {"run_id": run_id, "chapter": "stays", "surface": "desktop"},
        )
        shown = read.structured_content
        assert shown is not None
        tickets = tickets_of(read)
        visible = str([shown, [block.model_dump() for block in read.content]])
        assert all(ticket not in visible for ticket in tickets.values())
        arguments = group_args(shown, tickets)
        del arguments[TICKET_ARGUMENT]
        bare = await refused(world, "approve_triage_group", arguments)
        marked = await world.client.call_tool(
            "approve_triage_group",
            arguments,
            meta={APP_ORIGIN_META: "app"},
            raise_on_error=False,
        )
        assert marked.is_error and marked.structured_content is not None
        row = shown["rows"][0]
        borrowed = await refused(
            world,
            "approve_triage_group",
            {**arguments, TICKET_ARGUMENT: decide_ticket(tickets, row)},
        )
    for answer in (bare, marked.structured_content, borrowed):
        assert (answer["code"], answer["reason"]) == ("forbidden", "app_only")
    assert _versions(world, tasks) == [1, 1, 1]


# --- the approval ------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_group_is_approved_once_with_one_audit_row_per_task() -> None:
    world = build_world()
    before_audit = admin_rows("SELECT count(*) FROM sidekick.audit_events")[0][0]
    async with world.client:
        tasks = [world.task(f"Row {number}") for number in range(4)]
        run_id = await checked_run(world, {"Row 3": {"reason": "quiet", "verdict": "drop"}})
        shown, tickets = await chapter(world, run_id, "already_answered")
        assert len(shown["group"]["item_ids"]) == 3
        arguments = group_args(shown, tickets)
        applied = await call(world, "approve_triage_group", arguments)
        assert not applied.is_error, applied.structured_content
        answer = applied.structured_content
        assert answer is not None
        decision = answer["decision"]
        assert (decision["kind"], decision["item_count"], decision["undone"]) == ("group", 3, False)
        assert [row["state"] for row in answer["rows"]] == ["approved"] * 3
        assert {row["outcome"]["decision_id"] for row in answer["rows"]} == {decision["id"]}
        assert f"undo_triage_decision:{decision['id']}" in tickets_of(applied)
        versions = _versions(world, tasks)

        # The same call again with a fresh ticket, as after a lost answer: nothing is written twice.
        replay = await ok(
            world,
            "approve_triage_group",
            {**arguments, TICKET_ARGUMENT: _group_ticket(world, shown["group"]["digest"])},
        )
        assert replay["decision"] == decision
        # The first ticket is spent, and a fresh one does not approve decided rows.
        spent = await refused(
            world, "approve_triage_group", {**arguments, "idempotency_key": new_key()}
        )
        assert spent["reason"] == "app_only"
        again = await refused(
            world,
            "approve_triage_group",
            {
                **arguments,
                TICKET_ARGUMENT: _group_ticket(world, shown["group"]["digest"]),
                "idempotency_key": new_key(),
            },
        )
        assert again["reason"] == "triage_group_changed" and _why(again) == ["decided"] * 3
        assert _versions(world, tasks) == versions
    assert [world.read(task).status for task in tasks] == [TaskStatus.COMPLETED] * 3 + [
        TaskStatus.TODO
    ]
    events = dict(
        admin_rows(
            "SELECT event, count(*) FROM sidekick.audit_events "
            "WHERE event LIKE 'triage.%' OR event LIKE 'task.%' GROUP BY event"
        )
    )
    assert events["triage.row_approved"] == 3
    assert events["triage.group_approved"] == 1
    assert events["task.updated"] == 3
    assert before_audit == 0


@pytest.mark.asyncio
async def test_a_call_that_is_not_the_offered_group_is_refused() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world, 4)
        shown, tickets = await chapter(world, run_id, "stays")
        good = group_args(shown, tickets)
        rows = good["rows"]
        examples = good["shown_example_ids"]
        digest = shown["group"]["digest"]

        async def attempt(**changes: Any) -> dict[str, Any]:
            fresh = {TICKET_ARGUMENT: _group_ticket(world, digest), "idempotency_key": new_key()}
            return await refused(world, "approve_triage_group", {**good, **fresh, **changes})

        three = [row["item_id"] for row in rows[:3]]
        fewer = await attempt(rows=rows[:3], confirmed_count=3, shown_example_ids=three)
        more = await attempt(
            rows=[*rows, {"item_id": str(uuid4()), "item_digest": "0" * 64}], confirmed_count=5
        )
        order = await attempt(rows=[rows[1], rows[0], *rows[2:]])
        other_row = await attempt(rows=[{**rows[0], "item_digest": "0" * 64}, *rows[1:]])
        assert [a["reason"] for a in (fewer, order, other_row)] == ["triage_group_changed"] * 3
        assert _why(fewer) == [] and _why(order) == []
        # A row that is not of the run is not found, whoever's it is.
        assert more["code"] == "not_found" and _why(other_row) == ["row_changed"]
        for wrong in (
            {"confirmed_count": 3},
            {"shown_example_ids": examples[:2]},
            {"shown_example_ids": [str(uuid4())]},
            {"rows": [rows[0], *rows[:3]]},
        ):
            assert (await attempt(**wrong))["code"] == "validation_error"
        # A ticket for another digest, another client or another run of the clock does not hold.
        for ticket in (
            _group_ticket(world, "0" * 64),
            _group_ticket(world, digest, client="elsewhere"),
        ):
            assert (await attempt(**{TICKET_ARGUMENT: ticket}))["reason"] == "app_only"
        changed = await attempt(group_digest="0" * 64)
        assert changed["reason"] == "app_only"
        signer = _signer(world)
        clock = signer._clock  # pyright: ignore[reportPrivateUsage]
        late = _group_ticket(world, digest)
        signer._clock = lambda: time.time() + 15 * 60 + 1  # pyright: ignore[reportPrivateUsage]
        expired = await attempt(**{TICKET_ARGUMENT: late})
        signer._clock = clock  # pyright: ignore[reportPrivateUsage]
        assert expired["reason"] == "app_only"
        assert _versions(world, tasks) == [1] * 4
        # The ticket the app was handed still holds: a refused call gives it back.
        await ok(world, "approve_triage_group", good)


@pytest.mark.asyncio
async def test_a_group_holds_twenty_five_rows_and_never_twenty_six() -> None:
    world = build_world()
    async with world.client:
        _, run_id = await _keeps(world, 27)
        overview = await ok(world, "get_triage_run", {"run_id": run_id})
        assert [c["total"] for c in overview["chapters"]] == [25, 2]
        shown, tickets = await chapter(world, run_id, "stays")
        assert len(shown["group"]["item_ids"]) == 25
        extra, others = await chapter(world, run_id, "stays", 2)
        rows = group_args(shown, tickets)["rows"] + group_args(extra, others)["rows"][:1]
        answer = await call(
            world,
            "approve_triage_group",
            group_args(shown, tickets, rows=rows, confirmed_count=26),
        )
    # The input schema refuses it before the server reads anything.
    assert answer.is_error
    assert "rows" in str([block.model_dump() for block in answer.content])


@pytest.mark.asyncio
async def test_rows_that_must_be_read_alone_are_never_in_a_group() -> None:
    world = build_world()
    async with world.client:
        world.task("Ask one")
        world.task("Ask two")
        run_id = await ready_run(
            world,
            {name: {"verdict": "question", "reason": None} for name in ("Ask one", "Ask two")},
        )
        shown, tickets = await chapter(world, run_id, "check_yourself")
        assert len(shown["rows"]) == 2 and shown["group"] is None
        assert not [key for key in tickets if key.startswith("approve_triage_group")]

        # Even with a ticket the server would sign and the digest it would compute.
        answer = await refused(
            world, "approve_triage_group", _forged(world, shown, Chapter.CHECK_YOURSELF)
        )
    assert answer["code"] == "validation_error"


@pytest.mark.asyncio
async def test_a_row_placed_in_check_yourself_stays_alone_although_its_risk_fell() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world, 2)
        rows, _ = await run_rows(world, run_id)
        # As when what raised the score is gone: the place in the run is fixed, the score is not.
        store = world.container.triage.decisions.store
        moved: list[tuple[TriageItem, int]] = []
        for row in rows.values():
            item = _item(world, row["item_id"])
            assert item.placement is not None
            placement = replace(item.placement, chapter=Chapter.CHECK_YOURSELF)
            moved.append(
                (replace(item, placement=placement, version=item.version + 1), item.version)
            )
        store.transaction(lambda session: store.save_items(session, moved))
        shown, tickets = await chapter(world, run_id, "check_yourself")
        assert [row["score"] for row in shown["rows"]] == [0, 0] and shown["group"] is None
        assert not [key for key in tickets if key.startswith("approve_triage_group")]
        answer = await refused(
            world, "approve_triage_group", _forged(world, shown, Chapter.CHECK_YOURSELF)
        )
    assert answer["code"] == "validation_error"
    assert _versions(world, tasks) == [1, 1]


def _forged(world: World, shown: dict[str, Any], name: Chapter) -> dict[str, Any]:
    """The call for every row of a chapter read, with the digest and the ticket the server would
    make, whether or not it offered a group."""

    items = [_item(world, row["item_id"]) for row in shown["rows"]]
    digests = tuple((UUID(row["item_id"]), row["digest"]) for row in shown["rows"])
    triage = world.container.triage.decisions
    run = triage.store.transaction(
        lambda session: triage.store.get_run(session, world.owner.user_id, items[0].run_id)
    )
    context = triage.store.transaction(
        lambda session: read_context(
            session, world.owner, triage.store, triage.tasks, triage.keys, run
        )
    )
    examples = example_ids(context, items, triage.clock.now())
    digest = group_digest(triage.keys, run.id, name, 1, digests, examples, False)
    return {
        "run_id": str(run.id),
        "chapter": name.value,
        "part": 1,
        "group_digest": digest,
        "rows": [{"item_id": str(i), "item_digest": d} for i, d in digests],
        "confirmed_count": len(digests),
        "shown_example_ids": [str(i) for i in examples],
        "surface": "desktop",
        TICKET_ARGUMENT: _group_ticket(world, digest),
        "idempotency_key": new_key(),
    }


def _item(world: World, item_id: str) -> TriageItem:
    store = world.container.triage.decisions.store
    return store.transaction(
        lambda session: store.get_item(session, world.owner.user_id, UUID(item_id))
    )


def _with_steps(world: World, task_id: UUID) -> tuple[list[Any], list[Any]]:
    """Two Steps on the Task, the first with two Actions."""

    steps = [
        world.container.steps.create_step(
            world.owner, task_id, title=f"Step {number}", idempotency_key=new_key()
        )
        for number in range(2)
    ]
    actions = [
        world.container.steps.create_action(
            world.owner, steps[0].id, title=f"Action {number}", idempotency_key=new_key()
        )
        for number in range(2)
    ]
    return steps, actions


def _change(world: World, change: str, steps: list[Any], actions: list[Any]) -> None:
    service = world.container.steps
    first, action = steps[0], actions[0]
    if change == "step":
        service.complete_step(
            world.owner, first.id, version=first.version, idempotency_key=new_key()
        )
    elif change == "new_step":
        service.create_step(world.owner, first.task_id, title="More", idempotency_key=new_key())
    elif change == "renamed_step":
        service.update_step(
            world.owner,
            first.id,
            version=first.version,
            title="Other",
            idempotency_key=new_key(),
        )
    elif change == "new_action":
        service.create_action(world.owner, steps[1].id, title="More", idempotency_key=new_key())
    elif change == "renamed_action":
        service.update_action(
            world.owner,
            action.id,
            version=action.version,
            title="Other",
            idempotency_key=new_key(),
        )
    elif change == "ticked_action":
        service.complete_action(
            world.owner, action.id, version=action.version, idempotency_key=new_key()
        )
    elif change == "reordered_steps":
        current = service.list_steps(world.owner, first.task_id).items
        service.reorder_steps(
            world.owner,
            first.task_id,
            items=[(step.id, step.version) for step in reversed(current)],
            idempotency_key=new_key(),
        )
    else:
        assert change == "reordered_actions"
        current_actions = service.list_actions(world.owner, first.id).items
        service.reorder_actions(
            world.owner,
            first.id,
            items=[(item.id, item.version) for item in reversed(current_actions)],
            idempotency_key=new_key(),
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "change",
    [
        "task",
        "step",
        "new_step",
        "renamed_step",
        "new_action",
        "renamed_action",
        "ticked_action",
        "decided",
        "priority",
    ],
)
async def test_one_row_changed_after_the_offer_stops_the_whole_group(change: str) -> None:
    world = build_world()
    async with world.client:
        tasks = [world.task(f"Row {number}") for number in range(3)]
        steps, actions = _with_steps(world, tasks[1].id)
        run_id = await ready_run(world, {task.title: KEEP for task in tasks})
        shown, tickets = await chapter(world, run_id, "stays")
        row = _titles(shown)["Row 1"]
        if change == "task":
            world.edit(tasks[1], description="Changed")
        elif change == "priority":
            world.edit(tasks[1], priority="high")
        elif change == "decided":
            await ok(
                world,
                "decide_triage_item",
                decision_args(row, decide_ticket(tickets, row), "reject"),
            )
        else:
            _change(world, change, steps, actions)
        versions = _versions(world, tasks)
        answer = await refused(world, "approve_triage_group", group_args(shown, tickets))
        rows, _ = await run_rows(world, run_id)
    assert answer["reason"] == "triage_group_changed"
    why = "decided" if change == "decided" else "task_changed"
    assert _stopped(answer) == [(row["item_id"], why)]
    assert _versions(world, tasks) == versions
    assert {rows["Row 0"]["state"], rows["Row 2"]["state"]} == {"proposed"}


@pytest.mark.asyncio
async def test_marking_a_row_flexible_after_the_offer_does_not_stop_the_group() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world)
        shown, tickets = await chapter(world, run_id, "stays")
        version = world.read(tasks[1]).version

        world.edit(tasks[1], flexible=True)

        assert world.read(tasks[1]).version > version
        again, _ = await chapter(world, run_id, "stays")
        assert again["group"]["digest"] == shown["group"]["digest"]
        assert [row["stale"] for row in again["rows"]] == [False] * 3
        result = await call(world, "approve_triage_group", group_args(shown, tickets))
        assert result.structured_content is not None, result
        assert not result.is_error, result.structured_content
        answer = dict(result.structured_content)
        assert answer["decision"]["item_count"] == 3
        undone = await ok(world, "undo_triage_decision", _undo_args(answer, tickets_of(result)))
    assert undone["skipped_item_ids"] == []
    assert world.read(tasks[1]).flexible is True


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["reordered_steps", "reordered_actions"])
async def test_the_order_of_steps_and_actions_is_not_a_change(change: str) -> None:
    world = build_world()
    async with world.client:
        tasks = [world.task(f"Row {number}") for number in range(3)]
        steps, actions = _with_steps(world, tasks[1].id)
        run_id = await ready_run(world, {task.title: KEEP for task in tasks})
        shown, tickets = await chapter(world, run_id, "stays")
        _change(world, change, steps, actions)
        applied = await ok(world, "approve_triage_group", group_args(shown, tickets))
    assert applied["decision"]["item_count"] == 3


@pytest.mark.asyncio
@pytest.mark.parametrize("decision", ["group", "single"])
@pytest.mark.parametrize("child", ["step", "action"])
async def test_a_step_or_action_waits_until_the_checked_decision_is_written(
    decision: str, child: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = build_world()
    tasks = [world.task(f"Row {number}") for number in range(2)]
    steps, actions = _with_steps(world, tasks[0].id)
    async with world.client:
        run_id = await checked_run(world)
        shown, tickets = await chapter(world, run_id, "already_answered")
        row = _titles(shown)["Row 0"]

        def tick() -> None:
            # Refused once the decision is written, since it closes the Step and the Action.
            with contextlib.suppress(ConflictError):
                _change(world, "step" if child == "step" else "ticked_action", steps, actions)

        writer = threading.Thread(target=tick)
        waited: list[bool] = []
        adapter = world.container.triage.decisions.tasks
        original = adapter.apply

        def apply(*args: Any, **kwargs: Any) -> Any:
            # Every row is read and checked here, and nothing is written yet.
            if not waited:
                writer.start()
                writer.join(timeout=3)
                waited.append(writer.is_alive())
            return original(*args, **kwargs)

        monkeypatch.setattr(adapter, "apply", apply)
        if decision == "group":
            await ok(world, "approve_triage_group", group_args(shown, tickets))
        else:
            await ok(world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row)))
        writer.join(timeout=30)
    assert waited == [True]


@pytest.mark.asyncio
async def test_a_second_rejection_in_the_chapter_is_part_of_what_was_approved() -> None:
    world = build_world()
    async with world.client:
        tasks, run_id = await _keeps(world, 4)
        rows, tickets = await run_rows(world, run_id)
        rejected = []
        for title in ("Row 0", "Row 1"):
            done = await call(
                world,
                "decide_triage_item",
                decision_args(rows[title], decide_ticket(tickets, rows[title]), "reject"),
            )
            assert done.structured_content is not None
            rejected.append((done.structured_content["decision"], tickets_of(done)))
        shown, tickets = await chapter(world, run_id, "stays")
        assert shown["group"]["rejected_warning"] is True
        assert len(shown["group"]["item_ids"]) == 2
        decision, undo = rejected[0]
        await ok(
            world,
            "undo_triage_decision",
            {
                "decision_id": decision["id"],
                "expected_version": decision["version"],
                TICKET_ARGUMENT: undo[f"undo_triage_decision:{decision['id']}"],
                "idempotency_key": new_key(),
            },
        )
        answer = await refused(world, "approve_triage_group", group_args(shown, tickets))
    assert answer["reason"] == "triage_group_changed" and _why(answer) == []
    assert _versions(world, tasks) == [1] * 4


@pytest.mark.asyncio
async def test_an_active_ai_run_stops_the_group() -> None:
    world = build_world()
    view = approved_plan(world.container, world.owner)
    world.container.ai_runs.start_step(world.owner, step_ids(view)[0], idempotency_key=new_key())
    other = world.task("Another")
    async with world.client:
        run_id = await checked_run(world)
        shown, tickets = await chapter(world, run_id, "already_answered")
        answer = await refused(world, "approve_triage_group", group_args(shown, tickets))
    assert answer["reason"] == "triage_group_changed" and _why(answer) == ["ai_run_active"]
    assert answer["stopped_rows"][0]["item_id"] == _titles(shown)[view.task.title]["item_id"]
    assert world.read(other).status is TaskStatus.TODO


# --- merges within one group --------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("links", [{"A": "B", "B": "C"}, {"A": "B", "B": "A"}])
async def test_merges_in_a_chain_or_a_circle_are_not_approved(links: dict[str, str]) -> None:
    world = build_world()
    tasks = {name: world.task(name) for name in ("A", "B", "C", "D", "E")}
    async with world.client:
        run_id = await checked_run(world, {"C": KEEP})
        rows, _ = await run_rows(world, run_id)
        # A submission refuses these links, so they are written as a later race might leave them.
        store = world.container.triage.decisions.store
        changed: list[tuple[TriageItem, int]] = []
        for source, target in links.items():
            item = _item(world, rows[source]["item_id"])
            assert item.assessment is not None
            merge = replace(
                item.assessment,
                verdict=item.assessment.verdict.__class__.MERGE,
                merge_into_task_id=tasks[target].id,
            )
            passes = tuple(replace(p, verdict=merge.verdict) for p in item.passes)
            changed.append(
                (replace(item, assessment=merge, passes=passes, version=item.version), item.version)
            )
        store.transaction(lambda session: store.save_items(session, changed))
        shown, _tickets = await chapter(world, run_id, "already_answered")
        merging = {_titles(shown)[name]["item_id"] for name in links}
        assert shown["group"] is not None
        assert not merging & set(shown["group"]["item_ids"])
        assert merging <= set(shown["group"]["left_out_item_ids"])
        assert {_titles(shown)[name]["blocked"] for name in links} == {"merge_unavailable"}


# --- one undo for the whole group ---------------------------------------------------------------


async def _approved_group(world: World) -> tuple[list[Any], dict[str, Any], dict[str, str]]:
    """Three Tasks with Steps and Actions, all closed by one group approval."""

    tasks = [world.task(f"Row {number}") for number in range(3)]
    for task in tasks:
        step = world.container.steps.create_step(
            world.owner, task.id, title="Step", idempotency_key=new_key()
        )
        world.container.steps.create_action(
            world.owner, step.id, title="Action", idempotency_key=new_key()
        )
    run_id = await checked_run(world)
    shown, tickets = await chapter(world, run_id, "already_answered")
    result = await call(world, "approve_triage_group", group_args(shown, tickets))
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    assert all(world.read(task).status is TaskStatus.COMPLETED for task in tasks)
    return tasks, result.structured_content, tickets_of(result)


def _undo_args(answer: dict[str, Any], tickets: dict[str, str], **more: Any) -> dict[str, Any]:
    decision = answer["decision"]
    return {
        "decision_id": decision["id"],
        "expected_version": decision["version"],
        TICKET_ARGUMENT: tickets[f"undo_triage_decision:{decision['id']}"],
        "idempotency_key": new_key(),
        **more,
    }


def _steps(world: World, tasks: list[Any]) -> list[tuple[str, list[str]]]:
    found = []
    for task in tasks:
        for step in world.container.steps.list_steps(world.owner, task.id).items:
            actions = world.container.steps.list_actions(world.owner, step.id).items
            found.append((step.status.value, [action.status.value for action in actions]))
    return found


@pytest.mark.asyncio
async def test_one_undo_gives_every_task_step_and_action_its_earlier_content() -> None:
    world = build_world()
    async with world.client:
        tasks, answer, tickets = await _approved_group(world)
        closed_steps = _steps(world, tasks)
        undone = await ok(world, "undo_triage_decision", _undo_args(answer, tickets))
        before_tasks = [world.content(task) for task in tasks]
    assert undone["decision"]["undone"] and undone["skipped_item_ids"] == []
    assert [row["state"] for row in undone["rows"]] == ["proposed"] * 3
    assert all(content["status"] is TaskStatus.TODO for content in before_tasks)
    assert all(content["completed_at"] is None for content in before_tasks)
    assert closed_steps != _steps(world, tasks)
    assert _steps(world, tasks) == [("todo", ["open"])] * 3


@pytest.mark.asyncio
async def test_an_undo_with_a_changed_task_is_refused_or_skips_it() -> None:
    world = build_world()
    async with world.client:
        tasks, answer, tickets = await _approved_group(world)
        world.edit(tasks[1], title="Row 1 again")
        refusal = await refused(world, "undo_triage_decision", _undo_args(answer, tickets))
        changed = next(
            row["item_id"] for row in answer["rows"] if row["task"]["id"] == str(tasks[1].id)
        )
        assert refusal["reason"] == "changed_since_decision"
        assert _stopped(refusal) == [(changed, "task_changed")]
        assert all(world.read(task).status is TaskStatus.COMPLETED for task in tasks)

        skipping = _undo_args(answer, tickets, skip_changed=True)
        result = await call(world, "undo_triage_decision", skipping)
        assert not result.is_error, result.structured_content
        done = result.structured_content
        assert done is not None
        assert done["skipped_item_ids"] == [changed]
        assert done["decision"]["undone"]
        states = {row["item_id"]: row["state"] for row in done["rows"]}
        assert states.pop(changed) == "approved" and set(states.values()) == {"proposed"}
        left = next(row for row in done["rows"] if row["item_id"] == changed)
        assert left["outcome"]["decision_undone"] is True
        # Nothing is offered to undo it again.
        assert not [key for key in tickets_of(result) if key.startswith("undo_triage_decision")]
        assert [world.read(task).status for task in tasks] == [
            TaskStatus.TODO,
            TaskStatus.COMPLETED,
            TaskStatus.TODO,
        ]
        replay = await ok(
            world,
            "undo_triage_decision",
            {
                **skipping,
                TICKET_ARGUMENT: world.sign(
                    TicketEntry(
                        "undo_triage_decision",
                        answer["decision"]["id"],
                        str(answer["decision"]["version"]),
                    )
                ),
            },
        )
    assert replay["skipped_item_ids"] == [changed]


@pytest.mark.asyncio
async def test_a_flexible_mark_stops_neither_the_group_undo_nor_is_skipped() -> None:
    world = build_world()
    async with world.client:
        tasks, answer, tickets = await _approved_group(world)
        world.edit(tasks[1], flexible=True)
        undone = await ok(
            world, "undo_triage_decision", _undo_args(answer, tickets, skip_changed=True)
        )
    assert undone["skipped_item_ids"] == []
    assert [world.read(task).status for task in tasks] == [TaskStatus.TODO] * 3
    assert world.read(tasks[1]).flexible is True


@pytest.mark.asyncio
async def test_skip_changed_is_for_a_group_only() -> None:
    world = build_world()
    async with world.client:
        world.task("Alone")
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Alone"]
        done = await call(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        assert done.structured_content is not None
        answer = await refused(
            world,
            "undo_triage_decision",
            _undo_args(done.structured_content, tickets_of(done), skip_changed=True),
        )
    assert answer["code"] == "validation_error"


# --- at the same time ---------------------------------------------------------------------------


def _together(*jobs: Callable[[], object]) -> list[str]:
    """Run the jobs at once; each answers `ok` or the reason it was refused. A deadlock, or any
    other error, fails the test."""

    barrier = threading.Barrier(len(jobs))

    def run(job: Callable[[], object]) -> str:
        barrier.wait()
        try:
            job()
        except ConflictError as error:
            return str(error.reason)
        return "ok"

    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        return [future.result() for future in [pool.submit(run, job) for job in jobs]]


def _approve(world: World, shown: dict[str, Any]) -> Callable[[], object]:
    """The use case itself, so that two calls can run on their own threads."""

    group = shown["group"]
    digests = {row["item_id"]: row["digest"] for row in shown["rows"]}
    approval = GroupApproval(
        run_id=UUID(shown["run"]["id"]),
        chapter=Chapter(shown["chapter"]),
        part=shown["part"],
        group_digest=group["digest"],
        rows=tuple((UUID(item), digests[item]) for item in group["item_ids"]),
        confirmed_count=len(group["item_ids"]),
        shown_example_ids=tuple(UUID(item) for item in group["example_item_ids"]),
    )
    return lambda: world.container.triage.decisions.approve_group(
        world.owner, approval, idempotency_key=new_key()
    )


@pytest.mark.asyncio
async def test_two_groups_at_once_apply_each_row_once() -> None:
    world = build_world()
    tasks = [world.task(f"Row {number}") for number in range(6)]
    async with world.client:
        run_id = await checked_run(world, {f"Row {number}": KEEP for number in range(3)})
        keeps, _ = await chapter(world, run_id, "stays")
        closes, _ = await chapter(world, run_id, "already_answered")
    first, second, other = _together(
        _approve(world, keeps), _approve(world, keeps), _approve(world, closes)
    )
    assert sorted([first, second]) == ["ok", "triage_group_changed"]
    assert other == "ok"
    assert [world.read(task).version for task in tasks] == [2] * 6


@pytest.mark.asyncio
async def test_a_group_and_other_writes_at_once_never_leave_a_part_of_it() -> None:
    world = build_world()
    tasks = [world.task(f"Row {number:02d}") for number in range(12)]
    steps = [
        world.container.steps.create_step(
            world.owner, task.id, title="Step", idempotency_key=new_key()
        )
        for task in tasks[:4]
    ]
    actions = [
        world.container.steps.create_action(
            world.owner, step.id, title="Action", idempotency_key=new_key()
        )
        for step in steps
    ]
    async with world.client:
        run_id = await checked_run(world)
        shown, _ = await chapter(world, run_id, "already_answered")
    assert len(shown["group"]["item_ids"]) == 12

    def edit() -> None:
        for task in reversed(tasks[4:8]):
            world.edit(task, description="Edited meanwhile")

    def tick() -> None:
        world.container.steps.complete_step(
            world.owner, steps[3].id, version=steps[3].version, idempotency_key=new_key()
        )

    def act() -> None:
        world.container.steps.complete_action(
            world.owner, actions[2].id, version=actions[2].version, idempotency_key=new_key()
        )

    def review() -> None:
        world.container.task_bulk.review(
            world.owner,
            [
                ReviewDecisionItem(
                    task_id=task.id, expected_version=1, decision=ReviewDecision.KEEP
                )
                for task in reversed(tasks[8:])
            ],
            idempotency_key=new_key(),
        )

    outcomes = _together(_approve(world, shown), edit, tick, act, review)
    approved = outcomes[0] == "ok"
    assert outcomes[0] in ("ok", "triage_group_changed")
    completed = [world.read(task).status is TaskStatus.COMPLETED for task in tasks]
    assert completed == [approved] * 12


# --- logs ---------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_no_text_of_a_group_reaches_the_logs_or_a_refusal(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> None:
    caplog.set_level(logging.DEBUG, logger="sidekick")
    world = build_world()
    tasks = [world.task(f"Title {SECRET} {number}") for number in range(3)]
    async with world.client:
        run_id = await checked_run(world)
        shown, tickets = await chapter(world, run_id, "already_answered")
        world.edit(tasks[0], description=f"Note {SECRET}")
        answer = await refused(world, "approve_triage_group", group_args(shown, tickets))
        assert SECRET not in str(answer)
        shown, tickets = await chapter(world, run_id, "already_answered")
        applied = await ok(world, "approve_triage_group", group_args(shown, tickets))
        assert applied["decision"]["item_count"] == 2
    logged = " ".join(str(vars(record)) for record in caplog.records)
    captured = capfd.readouterr()
    assert caplog.records
    for stream in (logged, captured.out, captured.err):
        assert SECRET not in stream
