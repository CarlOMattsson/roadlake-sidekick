"""The Work board and steps on the device tool gateway (ADR-016): the board, the order of its
columns and of Steps and actions, the actions of a Step, the batches of Tasks and the link of an
external reference.

The tools are the ones Claude calls; these tests check what the device edge adds: the capability of
each row, that a write also needs the capability that reads Tasks, that a batch above the tool's
own limit changes nothing, that a refused call echoes nothing, and that what a phone writes is the
owner's own, found again by the same tools and by the MCP use cases.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.shared.types import utc_now
from sidekick.tasks.application import UpdateTaskCommand
from tests.support.companion import (
    bearer,
    companion_app,
    create_task,
    owner,
    owner_actor,
    paired_token,
)
from tests.support.companion_work import seed_work

BASE = "/companion/v1/tools/"
READ = "companion:tasks:read"
WRITE = "companion:work:write"
CONTACTS = "companion:contacts:read"
FULL = {READ, WRITE}
SECRET = "Hemlig tavelsak Zebulon"
READS = ("get_work_board", "list_step_actions", "list_task_external_references")
WRITES = (
    "create_step_action",
    "update_step_action",
    "complete_step_action",
    "reorder_step_actions",
    "reorder_task_steps",
    "reorder_work_board_column",
    "create_tasks",
    "review_tasks",
    "reschedule_tasks",
    "link_external_reference_to_task",
)
BOARD_TOOLS = (*READS, *WRITES)
REFERENCE = {
    "kind": "document",
    "provider": "other",
    "account_ref": "konto-1",
    "external_id": "dok-1",
    "title": SECRET,
    "url": "https://example.com/dok-1",
}


def headers(token: str, key: str | None = None) -> dict[str, str]:
    return {**bearer(token), **({"Idempotency-Key": key} if key else {})}


def key() -> str:
    return f"board-key-{uuid4().hex[:12]}"


def post(
    client: TestClient,
    token: str,
    tool: str,
    body: dict[str, Any],
    write: bool = True,
    idempotency_key: str | None = None,
) -> Any:
    return client.post(
        BASE + tool,
        headers=headers(token, (idempotency_key or key()) if write else None),
        json=body,
    )


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert body["code"] == "forbidden" and body.get("reason") == "capability_missing"
    assert SECRET not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def test_every_board_tool_is_a_row_under_the_capabilities_work_already_has() -> None:
    for name in BOARD_TOOLS:
        row = DEVICE_TOOLS[name]
        # Nothing new: reading is the capability that reads Tasks, writing the Work write one.
        assert row.capability == (READ if name in READS else WRITE), name
        assert row.also == (None if name in READS else READ), name
    # No row takes anything away for good: nothing here is under the erase capability.
    assert all(DEVICE_TOOLS[name].capability_class != "erase" for name in BOARD_TOOLS)


@pytest.mark.integration
def test_a_phone_creates_tasks_reads_the_board_and_orders_a_column(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        created = structured(
            post(
                client,
                token,
                "create_tasks",
                {
                    "tasks": [
                        {"title": f"{SECRET} ett", "steps": ["Första", "Andra"]},
                        {"title": f"{SECRET} två"},
                    ]
                },
            )
        )
        assert created["count"] == 2
        first, second = created["tasks"]
        assert [step["title"] for step in first["steps"]] == ["Första", "Andra"]
        board = structured(post(client, token, "get_work_board", {}, write=False))
        column = board["columns"]["todo"]
        assert {card["id"] for card in column} == {first["id"], second["id"]}
        # Reversed: the column is complete, in the order the phone gives, at the versions it read.
        by_id = {card["id"]: card for card in column}
        placed = structured(
            post(
                client,
                token,
                "reorder_work_board_column",
                {
                    "status": "todo",
                    "items": [
                        {"task_id": task["id"], "version": by_id[task["id"]]["version"]}
                        for task in (second, first)
                    ],
                },
            )
        )
        assert [item["task_id"] for item in placed["items"]] == [second["id"], first["id"]]
        ordered = structured(post(client, token, "get_work_board", {}, write=False))
        assert [card["id"] for card in ordered["columns"]["todo"]] == [second["id"], first["id"]]
        assert "todo" in ordered["manually_ordered"]


@pytest.mark.integration
def test_a_phone_works_the_actions_and_the_order_of_a_step(app: FastAPI) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        step_id = str(work.step.id)
        one = structured(
            post(client, token, "create_step_action", {"step_id": step_id, "title": "Ring"})
        )["action"]
        two = structured(
            post(client, token, "create_step_action", {"step_id": step_id, "title": "Boka"})
        )["action"]
        listed = structured(post(client, token, "list_step_actions", {"step_id": step_id}, False))
        assert [item["title"] for item in listed["items"]] == ["Ring", "Boka"]
        done = structured(
            post(
                client,
                token,
                "complete_step_action",
                {"action_id": one["id"], "version": one["version"]},
            )
        )["action"]
        assert done["status"] == "completed"
        reopened = structured(
            post(
                client,
                token,
                "update_step_action",
                {
                    "action_id": one["id"],
                    "version": done["version"],
                    "changes": {"status": "open"},
                },
            )
        )["action"]
        assert reopened["status"] == "open"
        moved = structured(
            post(
                client,
                token,
                "reorder_step_actions",
                {
                    "step_id": step_id,
                    "items": [
                        {"id": two["id"], "version": two["version"]},
                        {"id": one["id"], "version": reopened["version"]},
                    ],
                },
            )
        )
        assert [item["id"] for item in moved["items"]] == [two["id"], one["id"]]
        # The Step itself: the one Step of the Task, put in order again.
        steps = structured(
            post(client, token, "reorder_task_steps", _step_order(app, user_id, work))
        )
        assert [item["id"] for item in steps["items"]] == [str(work.step.id)]


def _step_order(app: FastAPI, user_id: Any, work: Any) -> dict[str, Any]:
    step = app.state.container.steps.get_step(owner_actor(user_id), work.step.id)
    return {"task_id": str(work.task.id), "items": [{"id": str(step.id), "version": step.version}]}


@pytest.mark.integration
def test_a_phone_reschedules_and_reviews_tasks_and_links_a_reference(app: FastAPI) -> None:
    user_id = owner(app)
    one = create_task(app, user_id, title=f"{SECRET} flytt")
    two = create_task(app, user_id, title=f"{SECRET} genomgång")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        moved = structured(
            post(
                client,
                token,
                "reschedule_tasks",
                {
                    "items": [
                        {
                            "task_id": str(one.id),
                            "expected_version": one.version,
                            "when": "tomorrow",
                        }
                    ]
                },
            )
        )
        assert moved["count"] == 1 and moved["tasks"][0]["due_at"] is not None
        reviewed = structured(
            post(
                client,
                token,
                "review_tasks",
                {
                    "items": [
                        {
                            "task_id": str(two.id),
                            "expected_version": two.version,
                            "decision": "flag",
                        }
                    ]
                },
            )
        )
        assert reviewed["count"] == 1
        linked = structured(
            post(
                client,
                token,
                "link_external_reference_to_task",
                {"task_id": str(one.id), **REFERENCE},
            )
        )
        assert linked["linked"] is True
        references = structured(
            post(client, token, "list_task_external_references", {"task_id": str(one.id)}, False)
        )
        assert [item["title"] for item in references["items"]] == [SECRET]


@pytest.mark.integration
def test_a_repeated_key_creates_the_batch_once_and_a_batch_over_the_limit_changes_nothing(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        body = {"tasks": [{"title": f"{SECRET} en gång"}]}
        same = key()
        first = structured(post(client, token, "create_tasks", body, idempotency_key=same))
        again = structured(post(client, token, "create_tasks", body, idempotency_key=same))
        assert first["tasks"][0]["id"] == again["tasks"][0]["id"]
        other = post(
            client,
            token,
            "create_tasks",
            {"tasks": [{"title": f"{SECRET} annan"}]},
            idempotency_key=same,
        )
        assert other.status_code == 409 and other.json()["code"] == "conflict"
        assert SECRET not in other.text
        # Twenty-one in one call is refused whole.
        too_many = post(
            client,
            token,
            "create_tasks",
            {"tasks": [{"title": f"{SECRET} {n}"} for n in range(21)]},
        )
        assert too_many.status_code == 422 and SECRET not in too_many.text
        board = structured(post(client, token, "get_work_board", {}, write=False))
        assert sum(len(cards) for cards in board["columns"].values()) == 1


@pytest.mark.integration
def test_a_stale_version_is_a_conflict_and_changes_nothing(app: FastAPI) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, title=f"{SECRET} gammal")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        stale = post(
            client,
            token,
            "reschedule_tasks",
            {"items": [{"task_id": str(task.id), "expected_version": 99, "when": "tomorrow"}]},
        )
        assert stale.status_code == 409 and stale.json()["reason"] == "stale_version"
        assert SECRET not in stale.text
        board = structured(post(client, token, "get_work_board", {}, write=False))
        (card,) = board["columns"]["todo"]
        assert card["due_at"] is None


@pytest.mark.integration
def test_what_a_phone_writes_is_the_owners_and_nobody_elses(app: FastAPI) -> None:
    user_id = owner(app)
    other_id = owner(app, "other")
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        other = paired_token(client, app, other_id, scopes=FULL)
        created = structured(post(client, token, "create_tasks", {"tasks": [{"title": SECRET}]}))
        seen = structured(post(client, other, "get_work_board", {}, write=False))
        assert sum(len(cards) for cards in seen["columns"].values()) == 0
        task = created["tasks"][0]
        for tool, body, write in (
            ("create_step_action", {"step_id": str(work.step.id), "title": SECRET}, True),
            ("list_step_actions", {"step_id": str(work.step.id)}, False),
            (
                "reschedule_tasks",
                {"items": [{"task_id": task["id"], "expected_version": 1, "when": "tomorrow"}]},
                True,
            ),
            ("link_external_reference_to_task", {"task_id": task["id"], **REFERENCE}, True),
            ("list_task_external_references", {"task_id": task["id"]}, False),
        ):
            refused = post(client, other, tool, body, write)
            if write:
                assert refused.status_code == 404, (tool, refused.text)
            else:
                # A read answers a record of someone else with nothing of it.
                assert refused.status_code in (200, 404), (tool, refused.text)
                if refused.status_code == 200:
                    assert structured(refused)["items"] == []
            assert SECRET not in refused.text


@pytest.mark.integration
@pytest.mark.parametrize(
    ("tool", "held"),
    [
        *[(tool, {WRITE}) for tool in READS],  # a read is the read capability, not the write one
        *[(tool, {READ}) for tool in WRITES],  # a write needs the Work write capability
        *[(tool, {WRITE}) for tool in WRITES],  # and the one that reads the record it answers with
        *[(tool, {CONTACTS}) for tool in BOARD_TOOLS],  # another room's capability opens nothing
    ],
)
def test_a_call_without_every_capability_of_its_row_is_forbidden_before_anything_runs(
    app: FastAPI, tool: str, held: set[str]
) -> None:
    user_id = owner(app)
    task = create_task(app, user_id, title=SECRET)
    ids = {
        "step_id": str(uuid4()),
        "task_id": str(task.id),
        "action_id": str(uuid4()),
        "items": [{"task_id": str(task.id), "expected_version": task.version, "when": "tomorrow"}],
    }
    wanted = {
        "get_work_board": {},
        "list_step_actions": {"step_id": ids["step_id"]},
        "list_task_external_references": {"task_id": ids["task_id"]},
        "create_step_action": {"step_id": ids["step_id"], "title": SECRET},
        "update_step_action": {
            "action_id": ids["action_id"],
            "version": 1,
            "changes": {"title": SECRET},
        },
        "complete_step_action": {"action_id": ids["action_id"], "version": 1},
        "reorder_step_actions": {
            "step_id": ids["step_id"],
            "items": [{"id": ids["action_id"], "version": 1}],
        },
        "reorder_task_steps": {
            "task_id": ids["task_id"],
            "items": [{"id": ids["step_id"], "version": 1}],
        },
        "reorder_work_board_column": {
            "status": "todo",
            "items": [{"task_id": ids["task_id"], "version": task.version}],
        },
        "create_tasks": {"tasks": [{"title": SECRET}]},
        "review_tasks": {
            "items": [
                {
                    "task_id": ids["task_id"],
                    "expected_version": task.version,
                    "decision": "archive",
                }
            ]
        },
        "reschedule_tasks": {"items": ids["items"]},
        "link_external_reference_to_task": {"task_id": ids["task_id"], **REFERENCE},
    }[tool]
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=held)
        forbidden(post(client, token, tool, wanted, write=tool in WRITES))
        # Nothing was written by the refused call: the Task is where it was and no other exists.
        full = paired_token(client, app, user_id, scopes=FULL)
        board = structured(post(client, full, "get_work_board", {}, write=False))
        (card,) = board["columns"]["todo"]
        assert card["id"] == str(task.id) and card["version"] == task.version


@pytest.mark.integration
def test_a_board_reader_names_a_waiting_contact_only_with_the_capability_that_reads_it(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    actor = owner_actor(user_id)
    contact = app.state.container.contacts.create(
        actor, CreateContactCommand(display_name=SECRET), idempotency_key=f"c-{uuid4()}"
    )
    created = create_task(app, user_id, title="Väntar")
    task = app.state.container.tasks.update(
        actor,
        created.id,
        version=created.version,
        idempotency_key=f"w-{uuid4()}",
        command=UpdateTaskCommand(waiting_on_contact_id=contact.id, waiting_since=utc_now()),
    )
    with TestClient(app) as client:
        alone = paired_token(client, app, user_id, scopes={READ})
        card = structured(post(client, alone, "get_work_board", {}, write=False))["columns"][
            "todo"
        ][0]
        assert card["id"] == str(task.id) and SECRET not in str(card)
        with_contacts = paired_token(client, app, user_id, scopes={READ, CONTACTS})
        named = structured(post(client, with_contacts, "get_work_board", {}, write=False))
        assert SECRET in str(named["columns"]["todo"][0])


@pytest.mark.integration
def test_the_device_lists_the_board_tools_it_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        listed = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(BOARD_TOOLS) <= set(listed)
        read = paired_token(client, app, user_id, scopes={READ})
        tools = set(client.get("/companion/v1/device", headers=bearer(read)).json()["tools"])
        assert set(READS) <= tools and not tools & set(WRITES)
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        assert not set(
            client.get("/companion/v1/device", headers=bearer(write_only)).json()["tools"]
        ) & set(BOARD_TOOLS)


@pytest.mark.integration
def test_a_refusal_never_echoes_what_the_phone_sent(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        for body in (
            {"tasks": [{"title": SECRET, "unknown_field": SECRET}]},
            {"tasks": [{"title": f"{SECRET}\u0000"}]},
            {"tasks": [{"title": ""}]},
            {"tasks": []},
        ):
            response = post(client, token, "create_tasks", body)
            assert response.status_code == 422, response.text
            assert response.json()["code"] == "validation_error"
            assert SECRET not in response.text
        in_body = post(
            client,
            token,
            "create_tasks",
            {"tasks": [{"title": SECRET}], "idempotency_key": "body-key-0000001"},
        )
        assert in_body.status_code == 422 and SECRET not in in_body.text
        missing_key = client.post(
            BASE + "create_tasks", headers=headers(token), json={"tasks": [{"title": SECRET}]}
        )
        assert missing_key.status_code == 422 and SECRET not in missing_key.text
        board = structured(post(client, token, "get_work_board", {}, write=False))
        assert sum(len(cards) for cards in board["columns"].values()) == 0


@pytest.mark.integration
def test_logs_name_the_operation_and_never_the_task(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        with caplog.at_level(logging.DEBUG):
            post(client, token, "create_tasks", {"tasks": [{"title": SECRET}]})
            post(client, token, "create_tasks", {"tasks": [{"title": f"{SECRET}\u0000"}]})
            post(client, token, "get_work_board", {"q": SECRET}, write=False)
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert SECRET not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert {"tool.create_tasks", "tool.get_work_board"} <= operations
