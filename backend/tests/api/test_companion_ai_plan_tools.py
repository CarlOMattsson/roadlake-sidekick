"""The plan for AI steps of a Task on the device tool gateway (ADR-016): reading and writing the
plan, approving it (the owner's decision), listing the steps and reading, cancelling and reviewing
a run.

The tools are the ones Claude calls; these tests check what the device edge adds: which capability
opens each row, that a write needs the capability that reads Tasks too, that approving is a
capability of its own and takes the ticket the plan's read handed this device, that nothing that
needs `ai:run` or runs a step on the server is reachable, and that another owner's plan, run and
text stay out of every answer and log line.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from sidekick.shared.auth import COMPANION_SCOPES
from sidekick.work.domain.ai_runs import AiRunResult, AiUsage
from sidekick.work.domain.ai_spec import ResultFormat
from tests.support.companion import (
    bearer,
    companion_app,
    create_task,
    owner,
    owner_actor,
    paired_token,
)

BASE = "/companion/v1/tools/"
READ = "companion:tasks:read"
WRITE = "companion:work:write"
DECIDE = "companion:work:decide"
READS = ("get_ai_plan", "list_ai_steps", "get_ai_step_run")
WRITES = ("set_ai_plan", "cancel_ai_step_run", "review_ai_step_result")
DECISIONS = ("approve_ai_plan", "run_ai_plan")
ROWS = (*READS, *WRITES, *DECISIONS)
SECRET_TASK = "Hemlig uppgift om apoteket"
SECRET_STEP = "Hemligt AI-steg slå upp öppettider"
SECRET_GOAL = "Hemligt mål hitta apotekets telefonnummer"
SECRET_RESULT = "Hemligt resultat apoteket stänger sex"
SECRETS = (SECRET_TASK, SECRET_STEP, SECRET_GOAL, SECRET_RESULT)
STEPS = [{"performer": "ai", "title": SECRET_STEP, "ai_spec": {"goal": SECRET_GOAL}}]


def call(
    client: TestClient,
    token: str,
    tool: str,
    body: dict[str, Any] | None = None,
    *,
    key: bool = True,
) -> Any:
    headers = bearer(token)
    if key:
        headers["Idempotency-Key"] = f"plan-{uuid4().hex[:16]}"
    return client.post(f"{BASE}{tool}", headers=headers, json=body or {})


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1"
    return dict(body["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    for secret in SECRETS:
        assert secret not in response.text


def read_plan(client: TestClient, token: str, task_id: UUID) -> Any:
    return call(client, token, "get_ai_plan", {"task_id": str(task_id)}, key=False)


def propose(client: TestClient, token: str, task: Any) -> dict[str, Any]:
    body = {"task_id": str(task.id), "task_version": task.version, "steps": STEPS}
    return structured(call(client, token, "set_ai_plan", body))["plan"]


def approve(
    client: TestClient,
    token: str,
    plan: dict[str, Any],
    *,
    ticket: str | None = None,
    seen_task_cap_usd: float | None = None,
) -> Any:
    """Approve the plan as the phone does: with the ticket the plan's read handed it (bound to the
    phone and to the digest it was shown), unless one is given."""

    task_id = plan["task_id"]
    if ticket is None:
        read = read_plan(client, token, UUID(task_id))
        assert read.status_code == 200, read.text
        ticket = read.json()["tickets"][f"approve_ai_plan:{task_id}"]
    body: dict[str, Any] = {"task_id": task_id, "digest": plan["digest"], "decision_ticket": ticket}
    if seen_task_cap_usd is not None:
        body["seen_task_cap_usd"] = seen_task_cap_usd
    return call(client, token, "approve_ai_plan", body)


def with_result(app: FastAPI, user_id: UUID, plan: dict[str, Any]) -> dict[str, Any]:
    """Start the approved plan's AI step as Claude Code would and report a result, which leaves
    the run waiting for the owner's review. Starting is not a device act, so it is done here."""

    runs = app.state.container.ai_runs
    actor = owner_actor(user_id)
    step_id = UUID(plan["steps"][0]["step"]["id"])
    started = runs.start_step(actor, step_id, idempotency_key=f"start-{uuid4()}")
    reported = runs.report(
        actor,
        started.run.id,
        run_version=started.run.version,
        outcome="result",
        idempotency_key=f"report-{uuid4()}",
        usage=AiUsage(),
        result=AiRunResult(format=ResultFormat.TEXT, text=SECRET_RESULT, summary="Found"),
    )
    return {"id": str(reported.id), "version": reported.version}


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def test_the_ai_rows_are_the_reviewed_ones_and_starting_a_step_is_never_a_row() -> None:
    assert {name for name in DEVICE_TOOLS if "ai_" in name and name != "get_ai_usage"} == set(ROWS)
    for name in READS:
        assert DEVICE_TOOLS[name].capability == READ and DEVICE_TOOLS[name].also is None
    for name in WRITES:
        assert (DEVICE_TOOLS[name].capability, DEVICE_TOOLS[name].also) == (WRITE, READ)
    assert (DEVICE_TOOLS["approve_ai_plan"].capability, DEVICE_TOOLS["approve_ai_plan"].also) == (
        DECIDE,
        READ,
    )
    assert DEVICE_TOOLS["approve_ai_plan"].capability_class == "decide"
    # Running the plan on the server spends the owner's budget: the same capability and ticket.
    assert (DEVICE_TOOLS["run_ai_plan"].capability, DEVICE_TOOLS["run_ai_plan"].also) == (
        DECIDE,
        READ,
    )
    # Each answers with a version or a digest, so none is put off for later.
    assert {DEVICE_TOOLS[name].offline for name in ROWS} == {Offline.NONE}
    # Starting a step and reporting its result need `ai:run`, which no device holds.
    for name in ("start_ai_step", "report_ai_step_result"):
        assert name not in DEVICE_TOOLS and name in NOT_ON_DEVICES
    assert "run_ai_plan" in DEVICE_TOOLS and "run_ai_plan" not in NOT_ON_DEVICES


@pytest.mark.integration
def test_a_phone_proposes_reads_approves_and_reviews_a_plan(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        plan = propose(client, token, task)
        assert plan["state"] == "draft"
        assert plan["task_id"] == str(task.id)

        read = read_plan(client, token, task.id)
        assert structured(read)["plan"]["digest"] == plan["digest"]
        # The read hands the phone the ticket the approval is bound to, never a model.
        assert f"approve_ai_plan:{task.id}" in read.json()["tickets"]

        approved = structured(approve(client, token, plan))["plan"]
        assert approved["state"] == "approved"

        listed = structured(call(client, token, "list_ai_steps", {"state": "ready"}, key=False))
        assert [item["task_id"] for item in listed["items"]] == [str(task.id)]

        run = with_result(app, user_id, approved)
        shown = structured(
            call(client, token, "get_ai_step_run", {"run_id": run["id"]}, key=False)
        )["run"]
        assert shown["state"] == "to_review"
        assert SECRET_RESULT not in str(shown)
        with_text = structured(
            call(
                client,
                token,
                "get_ai_step_run",
                {"run_id": run["id"], "include_content": True},
                key=False,
            )
        )
        assert SECRET_RESULT in str(with_text)

        reviewed = structured(
            call(
                client,
                token,
                "review_ai_step_result",
                {"run_id": run["id"], "run_version": run["version"], "decision": "accept"},
            )
        )["run"]
        assert reviewed["state"] == "accepted"


@pytest.mark.integration
def test_a_phone_cancels_a_queued_run_it_can_read(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        approved = structured(approve(client, token, propose(client, token, task)))["plan"]
        run = app.state.container.ai_runs.start_step(
            owner_actor(user_id),
            UUID(approved["steps"][0]["step"]["id"]),
            idempotency_key=f"start-{uuid4()}",
        ).run
        body = {"run_id": str(run.id), "run_version": run.version}
        cancelled = structured(call(client, token, "cancel_ai_step_run", body))["run"]
        assert cancelled["state"] == "cancelled"


@pytest.mark.integration
def test_each_row_needs_its_capability_and_a_write_needs_the_read_capability_too(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        plan = propose(client, full, task)
        by_task = {"task_id": str(task.id)}
        run_id = str(uuid4())
        bodies = {
            "get_ai_plan": by_task,
            "list_ai_steps": {},
            "get_ai_step_run": {"run_id": run_id},
            "set_ai_plan": {**by_task, "task_version": plan["task_version"], "steps": STEPS},
            "cancel_ai_step_run": {"run_id": run_id, "run_version": 1},
            "review_ai_step_result": {"run_id": run_id, "run_version": 1, "decision": "accept"},
            "approve_ai_plan": {**by_task, "digest": plan["digest"], "decision_ticket": "v1.0.n.m"},
            "run_ai_plan": {**by_task, "digest": plan["digest"], "decision_ticket": "v1.0.n.m"},
        }
        assert set(bodies) == set(ROWS)

        # Nothing opens without a capability, and the write and the decide capability alone open
        # no row: the capability that reads Tasks comes with them.
        for held in (set[str](), {WRITE}, {DECIDE}, {WRITE, DECIDE}):
            token = paired_token(client, app, user_id, scopes={"companion:push", *held})
            for tool, body in bodies.items():
                forbidden(call(client, token, tool, body))

        # Reading is not writing, and writing is not deciding (and the reverse).
        reader = paired_token(client, app, user_id, scopes={READ})
        for tool in READS:
            assert call(client, reader, tool, bodies[tool], key=False).status_code != 403
        for tool in (*WRITES, *DECISIONS):
            forbidden(call(client, reader, tool, bodies[tool]))
        writer = paired_token(client, app, user_id, scopes={READ, WRITE})
        forbidden(approve(client, writer, plan, ticket="v1.0.nonce.mac"))
        forbidden(call(client, writer, "run_ai_plan", bodies["run_ai_plan"]))
        decider = paired_token(client, app, user_id, scopes={READ, DECIDE})
        forbidden(call(client, decider, "set_ai_plan", bodies["set_ai_plan"]))

        # Another room's capabilities open none of them.
        other = paired_token(
            client,
            app,
            user_id,
            scopes={
                "companion:automations:read",
                "companion:automations:decide",
                "companion:control:read",
                "companion:suggestions:decide",
                "companion:work:erase",
            },
        )
        for tool, body in bodies.items():
            forbidden(call(client, other, tool, body))
        assert call(client, "rsc_not-a-token", "get_ai_plan", by_task).status_code == 401

        # Nothing a refused call tried was done.
        assert structured(read_plan(client, full, task.id))["plan"]["state"] == "draft"


@pytest.mark.integration
def test_an_approval_needs_the_ticket_and_holds_only_for_the_exact_plan(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        plan = propose(client, token, task)
        body = {"task_id": str(task.id), "digest": plan["digest"]}
        # The model-facing tool takes no approval without the proof the owner saw this plan.
        refused = call(client, token, "approve_ai_plan", body)
        assert refused.status_code != 200, refused.text
        assert structured(read_plan(client, token, task.id))["plan"]["state"] == "draft"

        # The ticket and the digest the owner was shown, then the plan is changed.
        shown = read_plan(client, token, task.id).json()["tickets"][f"approve_ai_plan:{task.id}"]
        changed = [{**STEPS[0], "title": "Hemligt nytt steg"}]
        structured(
            call(
                client,
                token,
                "set_ai_plan",
                {"task_id": str(task.id), "task_version": plan["task_version"], "steps": changed},
            )
        )
        stale = approve(client, token, plan, ticket=shown)
        assert stale.status_code in (403, 409, 422), stale.text
        assert structured(read_plan(client, token, task.id))["plan"]["state"] != "approved"


@pytest.mark.integration
def test_an_approval_holds_only_for_the_task_cap_the_phone_showed(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        plan = propose(client, token, task)
        seen = plan["task_cap_usd"]
        refused = approve(client, token, plan, seen_task_cap_usd=seen + 1)
        assert refused.status_code == 409, refused.text
        assert refused.json()["reason"] == "plan_changed"
        for secret in SECRETS:
            assert secret not in refused.text
        assert structured(read_plan(client, token, task.id))["plan"]["state"] == "draft"

        approved = approve(client, token, plan, seen_task_cap_usd=seen)
        assert structured(approved)["plan"]["state"] == "approved"


@pytest.mark.integration
def test_a_phone_never_reaches_another_owners_plan_or_run(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    task = create_task(app, mine, SECRET_TASK)
    with TestClient(app) as client:
        mine_token = paired_token(client, app, mine, scopes={READ, WRITE, DECIDE})
        theirs_token = paired_token(client, app, theirs, scopes={READ, WRITE, DECIDE})
        plan = propose(client, mine_token, task)
        approved = structured(approve(client, mine_token, plan))["plan"]
        run = with_result(app, mine, approved)
        mine_ticket = read_plan(client, mine_token, task.id).json()["tickets"][
            f"approve_ai_plan:{task.id}"
        ]
        mine_run_ticket = run_ticket(client, mine_token, task.id)
        by_task = {"task_id": str(task.id)}
        assert structured(call(client, theirs_token, "list_ai_steps", key=False))["items"] == []
        responses = [
            read_plan(client, theirs_token, task.id),
            call(client, theirs_token, "get_ai_step_run", {"run_id": run["id"]}, key=False),
            call(
                client,
                theirs_token,
                "set_ai_plan",
                {**by_task, "task_version": approved["task_version"], "steps": STEPS},
            ),
            call(
                client,
                theirs_token,
                "cancel_ai_step_run",
                {"run_id": run["id"], "run_version": run["version"]},
            ),
            call(
                client,
                theirs_token,
                "review_ai_step_result",
                {"run_id": run["id"], "run_version": run["version"], "decision": "reject"},
            ),
            # The owner's own ticket is bound to the owner's phone: it opens nothing for another.
            approve(client, theirs_token, approved, ticket=mine_ticket),
            run_plan(client, theirs_token, approved, ticket=mine_run_ticket),
        ]
        for response in responses:
            assert response.status_code in (403, 404, 422), response.text
            for secret in SECRETS:
                assert secret not in response.text
        again = structured(
            call(client, mine_token, "get_ai_step_run", {"run_id": run["id"]}, key=False)
        )
        assert again["run"]["state"] == "to_review"


@pytest.mark.integration
def test_starting_and_reporting_are_not_routes_at_all(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        approved = structured(approve(client, token, propose(client, token, task)))["plan"]
        step_id = approved["steps"][0]["step"]["id"]
        for tool, body in (
            ("start_ai_step", {"step_id": step_id}),
            ("report_ai_step_result", {"run_id": str(uuid4()), "run_version": 1}),
        ):
            assert call(client, token, tool, body).status_code == 404, tool
        listed = structured(call(client, token, "list_ai_steps", {"state": "ready"}, key=False))
        # The step is still waiting to be started by Claude Code: nothing here ran it.
        assert [item["step_id"] for item in listed["items"]] == [step_id]


@pytest.mark.integration
def test_the_gateway_lists_the_ai_tools_a_device_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:

        def listed(*scopes: str) -> set[str]:
            token = paired_token(client, app, user_id, scopes=set(scopes))
            tools = client.get("/companion/v1/device", headers=bearer(token)).json()["tools"]
            return {name for name in tools if name in ROWS}

        assert listed(READ, WRITE, DECIDE) == set(ROWS)
        assert listed(READ) == set(READS)
        assert listed(READ, WRITE) == {*READS, *WRITES}
        assert listed(WRITE, DECIDE) == set()


@pytest.mark.integration
def test_no_log_line_carries_the_text_of_a_plan_or_a_result(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        with caplog.at_level(logging.DEBUG):
            plan = propose(client, token, task)
            approved = structured(approve(client, token, plan))["plan"]
            run = with_result(app, user_id, approved)
            call(
                client,
                token,
                "get_ai_step_run",
                {"run_id": run["id"], "include_content": True},
                key=False,
            )
            call(client, token, "list_ai_steps", key=False)
    logged = " ".join(str(vars(item)) for item in caplog.records)
    assert logged
    for secret in SECRETS:
        assert secret not in logged


@pytest.mark.integration
def test_a_device_with_every_capability_is_still_listed_among_the_connections(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        everything = paired_token(client, app, user_id, scopes=set(COMPANION_SCOPES))
        listed = structured(call(client, everything, "list_connections", key=False))
        device = next(item for item in listed["items"] if item["kind"] == "companion_device")
        assert sorted(device["capabilities"]) == sorted(COMPANION_SCOPES)
        assert DECIDE in device["capabilities"]


def run_ticket(client: TestClient, token: str, task_id: UUID | str) -> str:
    read = read_plan(client, token, UUID(str(task_id)))
    assert read.status_code == 200, read.text
    return str(read.json()["tickets"][f"run_ai_plan:{task_id}"])


def run_plan(
    client: TestClient, token: str, plan: dict[str, Any], *, ticket: str | None = None
) -> Any:
    """Run the approved plan on the server as the phone does: with the ticket the plan's read
    handed it, unless one is given."""

    task_id = plan["task_id"]
    body = {
        "task_id": task_id,
        "digest": plan["digest"],
        "decision_ticket": ticket or run_ticket(client, token, task_id),
    }
    return call(client, token, "run_ai_plan", body)


def step_states(client: TestClient, token: str) -> list[str]:
    items = structured(call(client, token, "list_ai_steps", key=False))["items"]
    return [str(item["status"]) for item in items]


@pytest.mark.integration
def test_a_phone_queues_the_next_step_with_the_ticket_and_is_never_given_ai_run() -> None:
    app = companion_app(ai_runner_enabled=True)
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        approved = structured(approve(client, token, propose(client, token, task)))["plan"]

        # Without the proof the owner saw this plan, nothing is queued and nothing is spent.
        refused = call(
            client, token, "run_ai_plan", {"task_id": str(task.id), "digest": approved["digest"]}
        )
        assert refused.status_code != 200, refused.text
        assert step_states(client, token) == ["ready"]

        ticket = run_ticket(client, token, task.id)
        queued = structured(run_plan(client, token, approved, ticket=ticket))["plan"]
        assert queued["task_id"] == str(task.id)
        assert step_states(client, token) != ["ready"]

        # The ticket is spent: the same one queues nothing more.
        again = run_plan(client, token, approved, ticket=ticket)
        assert again.status_code in (403, 409, 422), again.text

    # Running the plan is the owner's right to change a Task, never the right to run a step.
    assert "ai:run" not in COMPANION_SCOPES


@pytest.mark.integration
def test_running_the_plan_is_refused_while_the_server_does_not_run_steps(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        approved = structured(approve(client, token, propose(client, token, task)))["plan"]
        # The use case's own price check: a server with no runner configured spends nothing.
        response = run_plan(client, token, approved)
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "conflict"
        assert response.json()["reason"] == "ai_runner_off"
        assert step_states(client, token) == ["ready"]


@pytest.mark.integration
def test_running_the_plan_stops_at_the_spending_cap() -> None:
    app = companion_app(ai_runner_enabled=True, ai_monthly_cap_usd=0.01)
    user_id = owner(app)
    task = create_task(app, user_id, SECRET_TASK)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, DECIDE})
        approved = structured(approve(client, token, propose(client, token, task)))["plan"]
        response = run_plan(client, token, approved)
        assert response.status_code == 409, response.text
        assert response.json()["reason"] == "ai_budget_reached"
        assert step_states(client, token) == ["ready"]
