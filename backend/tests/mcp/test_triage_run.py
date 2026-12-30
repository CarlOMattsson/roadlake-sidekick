"""The run as a whole: who may do what, resuming, earlier answers, the change poll and logs."""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client

from sidekick.contacts.application.models import CreateContactCommand
from sidekick.mcp.decision_ticket import TICKET_ARGUMENT, TicketEntry
from sidekick.shared.types import Actor
from sidekick.tasks.domain import TaskStatus
from sidekick.triage.domain.run import PURGE_AFTER
from sidekick.triage.persistence import SqlTriageStore
from sidekick.triage.retention import purge
from tests.support.triage_mcp import (
    SECRET,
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


LATER = PURGE_AFTER + timedelta(days=1)
NEVER_SEEN = "0" * 64


def _only(actor: Actor, *scopes: str) -> Actor:
    return Actor(actor.user_id, frozenset(scopes))


async def _app_finishes(world: World, run_id: str, to: str) -> dict[str, Any]:
    opened = await call(world, "get_triage_run", {"run_id": run_id})
    assert opened.structured_content is not None
    run = opened.structured_content["run"]
    return await ok(
        world,
        "finish_triage_run",
        {
            "run_id": run_id,
            "to": to,
            "expected_version": run["version"],
            "idempotency_key": new_key(),
            TICKET_ARGUMENT: tickets_of(opened)[f"finish_triage_run.{to}:{run_id}"],
        },
    )


@pytest.mark.asyncio
async def test_a_key_that_may_read_and_propose_investigates_but_changes_nothing() -> None:
    world = build_world()
    task = world.task("Renew the permit")
    investigator = _only(world.owner, "tasks:read", "tasks:propose")
    async with world.client:
        world.act_as(_only(world.owner, "tasks:read"))
        assert (await refused(world, "start_triage_run", {"idempotency_key": new_key()}))[
            "code"
        ] == "forbidden"

        world.act_as(investigator)
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Renew the permit"]
        assert tickets == {}
        update = {
            "task_id": str(task.id),
            "version": task.version,
            "changes": {"title": "Changed"},
            "idempotency_key": new_key(),
        }
        assert (await refused(world, "update_task", update))["code"] == "forbidden"
        # Even with a ticket that fits, deciding needs tasks:write.
        ticket = world.sign(TicketEntry("decide_triage_item", row["item_id"], row["digest"]))
        denied = await refused(world, "decide_triage_item", decision_args(row, ticket))
        assert denied["code"] == "forbidden"
    assert world.read(task).title == "Renew the permit"
    assert world.read(task).status is TaskStatus.TODO


@pytest.mark.asyncio
async def test_another_owner_reaches_no_run_row_decision_task_or_contact() -> None:
    world = build_world()
    world.task("Mine")
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Mine"]
        applied = await ok(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row))
        )
        mine = world.owner
        world.act_as(world.stranger)
        for tool, arguments in (
            ("get_triage_run", {"run_id": run_id}),
            ("get_triage_batch", {"run_id": run_id}),
            ("get_triage_chapter", {"run_id": run_id, "chapter": "already_answered"}),
            ("get_triage_item", {"item_id": row["item_id"]}),
            (
                "submit_triage_verdicts",
                {
                    "run_id": run_id,
                    "pass_number": 1,
                    "verdicts": [verdict(row, seen=NEVER_SEEN)],
                    "idempotency_key": new_key(),
                },
            ),
        ):
            assert (await refused(world, tool, arguments))["code"] == "not_found", tool
        theirs = {
            "decision_id": applied["decision"]["id"],
            "expected_version": 1,
            "idempotency_key": new_key(),
            TICKET_ARGUMENT: "v1.not-a-ticket",
        }
        assert (await refused(world, "undo_triage_decision", theirs))["code"] != "internal_error"
        assert (await ok(world, "get_triage_run", {}))["run"] is None

        # The stranger's own run cannot point at the owner's Task or Contact.
        world.container.tasks.create(world.stranger, title="Theirs", idempotency_key=new_key())
        contact = world.container.contacts.create(
            mine, CreateContactCommand(display_name="Robin Example"), "triage-run-contact"
        )
        their_run = await start(world)
        their_row = (await batch(world, their_run))["rows"][0]
        answered = await submit(
            world,
            their_run,
            [
                verdict(
                    their_row,
                    "merge",
                    reason="replaced",
                    merge_into_task_id=row["task"]["id"],
                )
            ],
        )
        assert answered["results"][0]["refusal"] == "merge_target_unavailable"
        answered = await submit(world, their_run, [verdict(their_row, contact_id=str(contact.id))])
        assert answered["results"][0]["refusal"] == "unknown_contact"


@pytest.mark.asyncio
async def test_three_hundred_rows_are_resumed_from_a_new_conversation() -> None:
    world = build_world()
    for number in range(300):
        world.task(f"Task {number:03d}")
    async with world.client:
        run_id = await start(world)
        for _ in range(5):
            rows = (await batch(world, run_id))["rows"]
            assert len(rows) == 25
            await submit(world, run_id, [verdict(row) for row in rows])
    # The conversation ends here. Another one asks to start and is given the same run.
    world.client = Client(world.server.server)
    async with world.client:
        again = await ok(world, "start_triage_run", {"idempotency_key": new_key()})
        assert (again["created"], again["run"]["id"]) == (False, run_id)
        assert again["run"]["not_investigated"] == 175
        seen: set[str] = set()
        answered: dict[str, Any] = {}
        while rows := (await batch(world, run_id))["rows"]:
            assert not seen & {row["item_id"] for row in rows}
            seen |= {row["item_id"] for row in rows}
            answered = await submit(world, run_id, [verdict(row) for row in rows])
        assert len(seen) == 175
        assert answered["run"]["not_investigated"] == 0
        unknown = verdict({"item_id": str(uuid4())}, seen=NEVER_SEEN)
        done = await submit(world, run_id, [unknown], finish=True)
        assert done["results"][0]["refusal"] == "unknown_item"
        overview = await ok(world, "get_triage_run", {})
    assert overview["run"]["state"] == "ready"
    assert sum(chapter["total"] for chapter in overview["chapters"]) == 300
    assert all(chapter["total"] <= 25 for chapter in overview["chapters"])


@pytest.mark.asyncio
async def test_submitting_is_idempotent_and_only_while_investigating() -> None:
    world = build_world()
    world.task("One")
    world.task("Two")
    async with world.client:
        run_id = await start(world)
        rows = {row["title"]: row for row in (await batch(world, run_id))["rows"]}
        arguments = {
            "run_id": run_id,
            "pass_number": 1,
            "verdicts": [verdict(rows["One"]), verdict(rows["One"] | {"item_id": str(uuid4())})],
            "idempotency_key": new_key(),
        }
        first = await ok(world, "submit_triage_verdicts", arguments)
        assert [entry["refusal"] for entry in first["results"]] == [None, "unknown_item"]
        replay = await ok(world, "submit_triage_verdicts", arguments)
        assert replay == first
        wrong = await submit(world, run_id, [verdict(rows["One"])])
        assert wrong["results"][0]["refusal"] == "wrong_pass"

        # The owner stops the investigation: what is written stands, the rest is not listed.
        ready = await _app_finishes(world, run_id, "ready")
        assert ready["run"]["state"] == "ready"
        assert sum(chapter["total"] for chapter in ready["chapters"]) == 1
        late = {
            "run_id": run_id,
            "pass_number": 1,
            "verdicts": [verdict(rows["Two"])],
            "idempotency_key": new_key(),
        }
        assert (await refused(world, "submit_triage_verdicts", late))["reason"] == (
            "triage_not_open"
        )
        assert (await batch(world, run_id))["rows"] == []


@pytest.mark.asyncio
async def test_a_rejected_proposal_does_not_come_back_without_something_new() -> None:
    world = build_world()
    task = world.task("Return the drill")
    async with world.client:
        first = await ready_run(world)
        rows, tickets = await run_rows(world, first)
        row = rows["Return the drill"]
        rejected = await ok(
            world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row), "reject")
        )
        assert rejected["rows"][0]["state"] == "rejected"
        await _app_finishes(world, first, "closed")

        second = await start(world)
        assert second != first
        fresh = (await batch(world, second))["rows"][0]
        same = verdict(fresh, sources=row["proposal"]["sources"])
        answered = await submit(world, second, [same])
        assert answered["results"][0]["refusal"] == "previously_rejected"
        new_source = {"title": "New", "url": "https://x.example/2", "kind": "web"}
        other = verdict(fresh, sources=[new_source])
        assert (await submit(world, second, [other]))["results"][0]["recorded"]
    assert world.read(task).status is TaskStatus.TODO


@pytest.mark.asyncio
async def test_a_closed_run_takes_no_decision_and_a_purged_one_no_undo() -> None:
    world = build_world()
    one, two = world.task("One"), world.task("Two")
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        applied = await ok(
            world,
            "decide_triage_item",
            decision_args(rows["One"], decide_ticket(tickets, rows["One"])),
        )
        await _app_finishes(world, run_id, "closed")

        rows, tickets = await run_rows(world, run_id)
        assert rows["Two"]["blocked"] == "run_not_ready"
        assert [key for key in tickets if key.startswith("decide_")] == []
        signed = world.sign(
            TicketEntry("decide_triage_item", rows["Two"]["item_id"], rows["Two"]["digest"])
        )
        late = await refused(world, "decide_triage_item", decision_args(rows["Two"], signed))
        assert late["reason"] == "triage_not_open"

        decision = applied["decision"]
        undo = {
            "decision_id": decision["id"],
            "expected_version": decision["version"],
            TICKET_ARGUMENT: tickets[f"undo_triage_decision:{decision['id']}"],
            "idempotency_key": new_key(),
        }
        purge(SqlTriageStore(world.container.session_factory), lambda: datetime.now(UTC) + LATER)
        assert (await refused(world, "undo_triage_decision", undo))["reason"] == "triage_not_open"
        purged, tickets = await run_rows(world, run_id)
    assert tickets == {}
    assert world.read(one).status is TaskStatus.COMPLETED
    assert world.read(two).status is TaskStatus.TODO
    assert all(row["proposal"]["evidence"] is None for row in purged.values())


@pytest.mark.asyncio
async def test_the_change_poll_names_what_changed_that_the_session_may_read() -> None:
    world = build_world()
    async with world.client:
        first = await ok(world, "poll_changes", {})
        assert (first["kinds"], first["ids"]) == ([], [])
        task = world.task("Compare the offers")
        changed = await ok(world, "poll_changes", {"cursor": first["cursor"]})
        assert "task" in changed["kinds"] and str(task.id) in changed["ids"]
        quiet = await ok(world, "poll_changes", {"cursor": changed["cursor"]})
        assert (quiet["kinds"], quiet["ids"], quiet["resync"]) == ([], [], False)

        # Every write of a run leaves an audit row, which is what the poll reads.
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows["Compare the offers"]
        before = await ok(world, "poll_changes", {"cursor": quiet["cursor"]})
        assert "triage_run" in before["kinds"]
        await ok(world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row)))
        after = await ok(world, "poll_changes", {"cursor": before["cursor"]})
        assert {"triage_item", "task"} <= set(after["kinds"])

        world.act_as(_only(world.owner, "shopping:read"))
        hidden = await ok(world, "poll_changes", {"cursor": first["cursor"]})
        assert (hidden["kinds"], hidden["ids"]) == ([], [])
        world.act_as(world.stranger)
        assert (await refused(world, "poll_changes", {"cursor": first["cursor"]}))[
            "code"
        ] == "validation_error"


@pytest.mark.asyncio
async def test_no_text_of_a_run_reaches_the_logs(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> None:
    caplog.set_level(logging.DEBUG, logger="sidekick")
    world = build_world()
    world.task(f"Title {SECRET}", description=f"Note {SECRET}")
    async with world.client:
        run_id = await ready_run(world)
        rows, tickets = await run_rows(world, run_id)
        row = rows[f"Title {SECRET}"]
        await ok(world, "get_triage_item", {"item_id": row["item_id"]})
        await ok(world, "decide_triage_item", decision_args(row, decide_ticket(tickets, row)))
        await refused(world, "decide_triage_item", decision_args(row, None))
        bad = {"run_id": run_id, "pass_number": 1, "verdicts": [{"short": SECRET}]}
        invalid = await call(world, "submit_triage_verdicts", bad | {"idempotency_key": new_key()})
        assert invalid.is_error
        assert SECRET not in str([block.model_dump() for block in invalid.content])
    logged = " ".join(str(vars(record)) for record in caplog.records)
    captured = capfd.readouterr()
    assert caplog.records
    for stream in (logged, captured.out, captured.err):
        assert SECRET not in stream
