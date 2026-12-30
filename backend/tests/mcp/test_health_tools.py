"""The health tools through a real FastMCP client and a real database (ADR-018: HD-09, HD-12).

A scope opens a tool, the owner's consent decides the answer: without it the read and the record say
`not_shared`, the same with data as without. Claude's own access moves only by the app's ticket, no
tool deletes, and a work installation has none of them.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from fastmcp import Client
from fastmcp.client.client import CallToolResult
from sqlalchemy.orm import Session, sessionmaker

from sidekick.health.domain.categories import Purpose
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.shared.auth import MCP_SCOPES, RUNNER_SCOPES
from sidekick.shared.types import Actor
from tests.db import clean_database, database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.health import OWNER_SCOPES, HealthWorld, health_world

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

TOOLS = {"get_health", "record_check_in", "get_health_sharing", "set_health_sharing"}
SHARING = "com.roadlake.sidekick/decisionTickets"
CONNECTOR = frozenset(MCP_SCOPES) - RUNNER_SCOPES


@dataclass
class McpWorld:
    health: HealthWorld
    server: SwitchableServer

    @property
    def owner(self) -> Actor:
        return Actor(self.health.owner, CONNECTOR)

    async def call(
        self, name: str, /, actor: Actor | None = None, **arguments: Any
    ) -> CallToolResult:
        if name in ("record_check_in", "set_health_sharing"):
            arguments.setdefault("idempotency_key", f"health-{uuid4().hex}")
        async with self.server.client(actor or self.owner) as client:
            return await client.call_tool(name, arguments, raise_on_error=False)

    async def ok(self, name: str, /, **arguments: Any) -> dict[str, Any]:
        result = await self.call(name, **arguments)
        assert not result.is_error, result.structured_content
        assert result.structured_content is not None
        return result.structured_content

    async def refusal(self, name: str, /, actor: Actor | None = None, **arguments: Any) -> str:
        result = await self.call(name, actor, **arguments)
        assert result.is_error and result.structured_content is not None
        content = {**result.structured_content, "correlation_id": None}
        return str(content)


@pytest.fixture
def factory() -> Iterator[sessionmaker[Session]]:
    factory = database_factory()
    clean_database(factory)
    yield factory
    clean_database(factory)


def _world(factory: sessionmaker[Session], state: Path) -> McpWorld:
    health = health_world(factory, state)
    server = SwitchableServer.build(health.container, Actor(health.owner, CONNECTOR))
    return McpWorld(health, server)


@pytest.fixture
def world(factory: sessionmaker[Session], tmp_path: Path) -> McpWorld:
    return _world(factory, tmp_path)


ANSWERS: dict[str, Any] = {"instrument": "morning", "answers": {"energy": 4}}


async def _refusals(world: McpWorld) -> list[str]:
    return [
        await world.refusal("get_health"),
        await world.refusal("record_check_in", **ANSWERS),
    ]


async def test_without_the_consent_every_tool_answers_the_same_with_data_as_without(
    world: McpWorld,
) -> None:
    empty = await _refusals(world)
    # Storing is consented and there is data; Claude's access is not.
    world.health.grant(Purpose.SLEEP, Purpose.STEPS, Purpose.CHECK_INS)
    world.health.seed_summaries("sleep", 1, 2, 3, 4)
    world.health.seed_answer(1)

    assert await _refusals(world) == empty
    assert all("not_shared" in refused for refused in empty)


async def test_claude_reads_recorded_days_against_the_owners_own_average(
    world: McpWorld,
) -> None:
    world.health.grant(Purpose.STEPS, Purpose.SLEEP, Purpose.CLAUDE_MEASURED)
    # Day 2 has no value; days beyond the fourteen asked for still count in the average.
    # Today's steps are still growing: shown, not compared.
    world.health.seed_summaries("steps", 0, 1, 3, 4, 20)

    shared = await world.ok("get_health")

    today = world.health.today()
    # The answers are not shared with Claude: that part is absent, not empty.
    assert not {"check_ins", "trends", "questions", "about"} & set(shared)
    assert {item["category"] for item in shared["measured"]} == {"steps"}
    assert [item["day"] for item in shared["measured"]] == [
        (today - timedelta(days=ago)).isoformat() for ago in (4, 3, 1, 0)
    ]
    assert shared["latest"] == [
        {
            "category": "steps",
            "day": (today - timedelta(days=1)).isoformat(),
            "value": 400,
            "own_average": 400.0,
            "average_days": 3,
            "compared": "similar",
        }
    ]


async def test_the_operators_brake_hides_the_measured_values_and_nothing_else(
    factory: sessionmaker[Session], tmp_path: Path
) -> None:
    health = health_world(factory, tmp_path)
    health.restart(health_mcp_measured=False)
    world = McpWorld(
        health, SwitchableServer.build(health.container, Actor(health.owner, CONNECTOR))
    )
    health.grant(
        Purpose.STEPS, Purpose.CHECK_INS, Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS
    )
    health.seed_summaries("steps", 1)
    health.seed_answer(1)

    shared = await world.ok("get_health")
    assert not {"measured", "latest"} & set(shared)
    assert len(shared["check_ins"]) == 1


async def test_a_dictated_answer_needs_both_consents_and_is_read_back(world: McpWorld) -> None:
    world.health.grant(Purpose.CHECK_INS)
    assert "not_shared" in await world.refusal("record_check_in", **ANSWERS)
    world.health.grant(Purpose.CLAUDE_OWN_ANSWERS)

    receipt = await world.ok("record_check_in", **ANSWERS)
    shared = await world.ok("get_health", days=1)

    assert receipt == {
        "day": world.health.today().isoformat(),
        "slot": "morning",
        "instrument": "morning",
        "instrument_version": 1,
    }
    assert [entry["answers"] for entry in shared["check_ins"]] == [{"energy": 4}]
    assert "measured" not in shared and shared["about"]
    assert [(line["key"], line["direction"]) for line in shared["trends"]] == [("energy", None)]
    stress = next(item for item in shared["questions"] if item["key"] == "stress")
    assert stress["higher_is"] == "worse" and stress["text"]["sv"] and stress["text"]["en"]
    # A part of the day that is not the instrument's own is refused and writes nothing.
    await world.refusal("record_check_in", slot="evening", **ANSWERS)
    assert world.health.count("health_checkin_answers") == 1


async def test_an_answer_outside_the_scale_is_refused_without_repeating_it(
    world: McpWorld,
) -> None:
    world.health.grant(Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS)

    refused = await world.refusal(
        "record_check_in", instrument="morning", answers={"energy": 987654}
    )

    assert "987654" not in refused
    assert world.health.count("health_checkin_answers") == 0


async def test_another_owner_an_automation_and_a_missing_scope_are_refused(
    world: McpWorld,
) -> None:
    world.health.grant(
        Purpose.STEPS, Purpose.CHECK_INS, Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS
    )
    world.health.seed_summaries("steps", 1)
    stranger = Actor(world.health.container.auth.provision_user("health-other", "Other"), CONNECTOR)
    routine = Actor(world.health.owner, CONNECTOR | RUNNER_SCOPES)
    without = Actor(world.health.owner, CONNECTOR - OWNER_SCOPES)

    for actor in (stranger, routine, without):
        await world.refusal("get_health", actor)
        await world.refusal("record_check_in", actor, **ANSWERS)
    assert world.health.count("health_checkin_answers") == 0

    # With consents of their own, another owner still sees only their own empty days.
    for purpose in (
        Purpose.STEPS,
        Purpose.CHECK_INS,
        Purpose.CLAUDE_MEASURED,
        Purpose.CLAUDE_OWN_ANSWERS,
    ):
        world.health.grant(purpose, owner=stranger.user_id)
    world.health.seed_answer(1)
    theirs = (await world.call("get_health", stranger)).structured_content
    assert theirs is not None
    assert theirs["measured"] == [] and theirs["check_ins"] == []


async def test_the_owners_own_local_process_holds_every_scope_and_still_reads(
    world: McpWorld,
) -> None:
    world.health.grant(Purpose.STEPS, Purpose.CLAUDE_MEASURED)
    everything = Actor(world.health.owner, frozenset(MCP_SCOPES))
    server = create_mcp_server(
        world.health.container,
        actor_provider=lambda: everything,
        enable_auth=False,
        channel=Channel(owner_process=True),
    )

    async with Client(server) as client:
        result = await client.call_tool("get_health", {}, raise_on_error=False)

    assert not result.is_error


async def test_more_than_three_months_at_once_is_refused(world: McpWorld) -> None:
    assert (await world.call("get_health", days=93)).is_error


def _tickets(result: CallToolResult) -> dict[str, str]:
    return dict((result.meta or {})[SHARING])


async def test_claudes_access_moves_only_with_the_ticket_the_app_got_with_the_text(
    world: McpWorld,
) -> None:
    world.health.grant(Purpose.CHECK_INS)
    world.health.seed_answer(1)
    read = await world.call("get_health_sharing")
    assert read.structured_content is not None
    shown = read.structured_content
    assert shown["claude_own_answers"]["on"] is False and shown["claude_own_answers"]["text"]["sv"]
    tickets = _tickets(read)
    own = tickets["set_health_sharing.true:claude_own_answers"]
    # A ticket is in `_meta` alone, never where a model reads.
    assert own not in str(shown) and own not in str(read.content)
    version = shown["consent_version"]
    change: dict[str, Any] = {"part": "claude_own_answers", "on": True, "version": version}

    # No ticket, the other part's ticket, or the request's origin mark: nothing moves.
    other = tickets["set_health_sharing.true:claude_measured"]
    for attempt in ({}, {"decision_ticket": other}):
        assert "app_only" in await world.refusal("set_health_sharing", **change, **attempt)
    assert "not_shared" in await world.refusal("get_health")

    turned = await world.call("set_health_sharing", **change, decision_ticket=own)

    assert not turned.is_error, turned.structured_content
    assert turned.structured_content is not None
    assert turned.structured_content["claude_own_answers"]["on"] is True
    assert turned.structured_content["claude_measured"]["on"] is False
    assert len((await world.ok("get_health"))["check_ins"]) == 1

    off = _tickets(turned)["set_health_sharing.false:claude_own_answers"]
    await world.ok("set_health_sharing", **{**change, "on": False}, decision_ticket=off)
    assert "not_shared" in await world.refusal("get_health")
    # Switching a reader off deletes nothing.
    assert world.health.count("health_checkin_answers") == 1


async def test_start_says_that_health_is_there(world: McpWorld) -> None:
    assert (await world.ok("get_start"))["health"] is True
    without = Actor(world.health.owner, CONNECTOR - OWNER_SCOPES)
    start = (await world.call("get_start", without)).structured_content
    assert start is not None and "health" not in start


async def test_no_tool_the_model_sees_grants_and_a_work_installation_has_none(
    factory: sessionmaker[Session], tmp_path: Path
) -> None:
    health = health_world(factory, tmp_path)

    async def names() -> set[str]:
        server = SwitchableServer.build(health.container, Actor(health.owner, CONNECTOR))
        async with server.client(Actor(health.owner, CONNECTOR)) as client:
            return {tool.name for tool in await client.list_tools()}

    offered = await names()
    assert {name for name in offered if "health" in name or "check_in" in name} == TOOLS
    async with SwitchableServer.build(health.container, Actor(health.owner, CONNECTOR)).client(
        Actor(health.owner, CONNECTOR)
    ) as client:
        visibility = {
            tool.name: ((tool.meta or {}).get("ui") or {}).get("visibility")
            for tool in await client.list_tools()
        }
    assert visibility["set_health_sharing"] == visibility["get_health_sharing"] == ["app"]

    health.restart(health_enabled=False)

    assert await names() == offered - TOOLS
    async with SwitchableServer.build(health.container, Actor(health.owner, CONNECTOR)).client(
        Actor(health.owner, CONNECTOR)
    ) as client:
        assert "health" not in (await client.call_tool("get_start", {})).structured_content
    auth: Any = create_mcp_server(health.container).auth
    assert "tasks:read" in auth.scopes_supported
    assert not [scope for scope in auth.scopes_supported if scope.startswith("health:")]


# --- the second round ------------------------------------------------------------------------


async def test_an_answer_that_does_not_fit_says_what_would(world: McpWorld) -> None:
    world.health.grant(Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS)

    for answers in ({"energy": 987654}, {"mood_secret": 3}, {}):
        refused = await world.refusal("record_check_in", instrument="morning", answers=answers)
        assert "validation_error" in refused and "Request failed" not in refused
        assert "energy" in refused and "1-5" in refused
        assert "987654" not in refused and "mood_secret" not in refused


async def test_a_boolean_is_not_a_number_and_an_impossible_date_is_refused(
    world: McpWorld,
) -> None:
    world.health.grant(Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS)

    for name, arguments in (
        ("record_check_in", {"instrument": "morning", "answers": {"energy": True}}),
        ("record_check_in", {**ANSWERS, "instrument_version": True}),
        ("get_health", {"days": True}),
    ):
        assert (await world.call(name, **arguments)).is_error, arguments
    assert world.health.count("health_checkin_answers") == 0
    refused = await world.refusal("get_health", until="0001-01-01")
    assert "validation_error" in refused


async def test_a_paused_consent_for_claude_is_not_read_written_or_announced(
    world: McpWorld,
) -> None:
    world.health.grant(
        Purpose.STEPS, Purpose.CHECK_INS, Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS
    )
    world.health.seed_summaries("steps", 1)
    world.health.seed_answer(1)
    consents = world.health.container.health.consents

    for purpose in (Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS):
        consents.pause(world.health.actor, purpose, paused=True)

    assert "not_shared" in await world.refusal("get_health")
    assert "not_shared" in await world.refusal("record_check_in", **ANSWERS)
    assert "health" not in await world.ok("get_start")
    sharing = (await world.call("get_health_sharing")).structured_content
    assert sharing is not None
    assert not sharing["claude_measured"]["on"] and not sharing["claude_own_answers"]["on"]

    consents.pause(world.health.actor, Purpose.CLAUDE_MEASURED, paused=False)

    assert (await world.ok("get_health"))["measured"]


@pytest.mark.parametrize("run_tool", ["start_automation_run", "start_ai_step"])
async def test_a_session_that_has_run_something_reads_no_health_data_but_can_turn_off(
    world: McpWorld, run_tool: str
) -> None:
    world.health.grant(Purpose.STEPS, Purpose.CLAUDE_MEASURED)
    everything = Actor(world.health.owner, frozenset(MCP_SCOPES))
    server = create_mcp_server(
        world.health.container,
        actor_provider=lambda: everything,
        enable_auth=False,
        channel=Channel(owner_process=True),
    )

    async with Client(server) as client:
        before = (await client.call_tool("get_start", {})).structured_content
        assert before is not None and before["health"] is True
        key = f"run-{uuid4().hex}"
        arguments: dict[str, Any] = {"idempotency_key": key}
        if run_tool == "start_ai_step":
            arguments["step_id"] = str(uuid4())
        else:
            arguments |= {"automation_id": str(uuid4()), "runner": "claude", "occurrence": "manual"}
        await client.call_tool(run_tool, arguments, raise_on_error=False)

        # The switches stay readable: turning off must always be possible.
        read = await client.call_tool("get_health_sharing", {})
        assert read.structured_content is not None
        tickets = _tickets(read)

        def switch(on: bool) -> dict[str, Any]:
            return {
                "part": "claude_measured",
                "on": on,
                "version": read.structured_content["consent_version"],
                "idempotency_key": f"{key}-{on}",
                "decision_ticket": tickets[f"set_health_sharing.{str(on).lower()}:claude_measured"],
            }

        for name, sent in (
            ("get_health", {}),
            ("record_check_in", {**ANSWERS, "idempotency_key": key + "c"}),
            ("set_health_sharing", switch(True)),
        ):
            refused = await client.call_tool(name, sent, raise_on_error=False)
            assert refused.is_error and refused.structured_content is not None
            assert refused.structured_content["code"] == "forbidden", name
            assert "new conversation or restart Claude Desktop" in str(
                refused.structured_content
            ), name
        off = await client.call_tool("set_health_sharing", switch(False))
        assert off.structured_content is not None
        assert off.structured_content["claude_measured"]["on"] is False
        after = (await client.call_tool("get_start", {})).structured_content
        assert after is not None and "health" not in after


async def test_start_does_not_announce_health_to_a_token_that_would_be_refused(
    world: McpWorld,
) -> None:
    routine = Actor(world.health.owner, CONNECTOR | RUNNER_SCOPES)

    start = (await world.call("get_start", routine)).structured_content

    assert start is not None and "health" not in start


async def test_a_correction_of_one_answer_keeps_the_other(world: McpWorld) -> None:
    world.health.grant(Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS)
    await world.ok(
        "record_check_in", instrument="morning", answers={"energy": 2, "sleep_quality": 4}
    )

    await world.ok("record_check_in", instrument="morning", answers={"energy": 5})

    (entry,) = (await world.ok("get_health", days=1))["check_ins"]
    assert entry["answers"] == {"sleep_quality": 4, "energy": 5}


async def test_an_on_that_is_sent_again_after_an_off_does_not_turn_it_on(world: McpWorld) -> None:
    world.health.grant(Purpose.CHECK_INS)
    world.health.seed_answer(1)

    async def switch(on: bool, key: str, ticket_on: bool | None = None) -> CallToolResult:
        read = await world.call("get_health_sharing")
        kind = "true" if (on if ticket_on is None else ticket_on) else "false"
        ticket = _tickets(read)[f"set_health_sharing.{kind}:claude_own_answers"]
        return await world.call(
            "set_health_sharing",
            part="claude_own_answers",
            on=on,
            version=1
            if read.structured_content is None
            else read.structured_content["consent_version"],
            idempotency_key=key,
            decision_ticket=ticket,
        )

    # A ticket for turning off turns nothing on.
    refused = await switch(True, "share-wrong-ticket", ticket_on=False)
    assert refused.is_error and "app_only" in str(refused.structured_content)
    assert not (await switch(True, "share-on-0001")).is_error
    assert not (await switch(False, "share-off-0001")).is_error

    replayed = await switch(True, "share-on-0001")

    assert replayed.structured_content is not None
    assert replayed.structured_content["claude_own_answers"]["on"] is False
    assert "not_shared" in await world.refusal("get_health")


async def test_paused_check_ins_are_read_with_their_questions(world: McpWorld) -> None:
    world.health.grant(Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS)
    world.health.seed_answer(1)
    world.health.container.health.consents.pause(world.health.actor, Purpose.CHECK_INS, paused=True)

    shared = await world.ok("get_health")

    assert shared["check_ins"] and shared["about"]
    assert {item["key"] for item in shared["questions"]} >= {"energy", "stress"}
    assert "not_shared" in await world.refusal("record_check_in", **ANSWERS)


async def test_turning_on_what_is_on_leaves_the_phones_consent_as_it_is(world: McpWorld) -> None:
    world.health.grant(Purpose.CLAUDE_MEASURED)
    consents = world.health.container.health.consents
    before = consents.overview(world.health.actor).consents[Purpose.CLAUDE_MEASURED]

    read = await world.call("get_health_sharing")
    assert read.structured_content is not None
    done = await world.call(
        "set_health_sharing",
        part="claude_measured",
        on=True,
        version=read.structured_content["consent_version"],
        idempotency_key="share-on-again",
        decision_ticket=_tickets(read)["set_health_sharing.true:claude_measured"],
    )

    assert not done.is_error
    assert consents.overview(world.health.actor).consents[Purpose.CLAUDE_MEASURED] == before


async def test_a_token_that_runs_things_can_still_turn_claude_off(world: McpWorld) -> None:
    world.health.grant(Purpose.CLAUDE_MEASURED)
    routine = Actor(world.health.owner, CONNECTOR | RUNNER_SCOPES)
    read = await world.call("get_health_sharing", routine)
    assert read.structured_content is not None

    off = await world.call(
        "set_health_sharing",
        routine,
        part="claude_measured",
        on=False,
        version=read.structured_content["consent_version"],
        idempotency_key="share-off-routine",
        decision_ticket=_tickets(read)["set_health_sharing.false:claude_measured"],
    )

    assert off.structured_content is not None
    assert off.structured_content["claude_measured"]["on"] is False


async def test_get_health_says_whether_an_answer_would_be_recorded(world: McpWorld) -> None:
    world.health.grant(
        Purpose.STEPS, Purpose.CHECK_INS, Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS
    )
    consents = world.health.container.health.consents

    async def recording(actor: Actor | None = None) -> bool:
        shared = (await world.call("get_health", actor)).structured_content
        assert shared is not None
        return shared["recording"]

    assert await recording() is True
    assert await recording(Actor(world.health.owner, frozenset({"health:read"}))) is False
    for purpose in (Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS):
        consents.pause(world.health.actor, purpose, paused=True)

        assert await recording() is False, purpose
        assert "not_shared" in await world.refusal("record_check_in", **ANSWERS)
        consents.pause(world.health.actor, purpose, paused=False)

    consents.withdraw(world.health.actor, Purpose.CLAUDE_OWN_ANSWERS)

    assert await recording() is False
