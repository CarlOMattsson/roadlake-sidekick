"""The Steps of a Task on the device tool gateway (ADR-016): listing, creating, changing, checking
off, archiving and restoring a Step, archiving and restoring an Action, and taking an external
reference off a Task.

The tools are the ones Claude calls; these tests check what the device edge adds: each row's
capability (a read, a write that also needs the capability that reads Tasks, and an erase for the
one destructive row), that a refused call changes nothing and echoes nothing, and that what a phone
writes is the owner's own, found again by the same tools.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES
from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_work import seed_work

BASE = "/companion/v1/tools/"
READ = "companion:tasks:read"
WRITE = "companion:work:write"
ERASE = "companion:work:erase"
SECRET = "Hemlig stegsak Zebulon"
READS = ("list_task_steps",)
WRITES = (
    "create_task_step",
    "update_task_step",
    "complete_task_step",
    "archive_task_step",
    "restore_task_step",
    "archive_step_action",
    "restore_step_action",
)
ERASES = ("unlink_external_reference_from_task",)
STEP_TOOLS = (*READS, *WRITES, *ERASES)
REFERENCE = {
    "kind": "document",
    "provider": "other",
    "account_ref": "konto-1",
    "external_id": "dok-1",
    "title": SECRET,
    "url": "https://example.com/dok-1",
}


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], *, write: bool = True
) -> Any:
    key = {"Idempotency-Key": f"step-key-{uuid4().hex[:12]}"} if write else {}
    return client.post(BASE + tool, headers={**bearer(token), **key}, json=body)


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


def test_the_step_rows_sit_under_the_capabilities_work_already_has() -> None:
    for name in STEP_TOOLS:
        row = DEVICE_TOOLS[name]
        assert name not in NOT_ON_DEVICES
        expected = READ if name in READS else ERASE if name in ERASES else WRITE
        assert row.capability == expected, name
        assert row.also == (None if name in READS else READ), name
    # Taking something away for good is the erase class and nothing else here is.
    assert {name for name in STEP_TOOLS if DEVICE_TOOLS[name].capability_class == "erase"} == set(
        ERASES
    )


@pytest.mark.integration
def test_a_phone_works_a_step_from_creation_to_restore_and_an_action_to_restore(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        task_id = str(work.task.id)
        created = structured(
            post(client, token, "create_task_step", {"task_id": task_id, "title": "Ring banken"})
        )["step"]
        listed = structured(
            post(client, token, "list_task_steps", {"task_id": task_id}, write=False)
        )
        assert "Ring banken" in [item["title"] for item in listed["items"]]
        renamed = structured(
            post(
                client,
                token,
                "update_task_step",
                {
                    "step_id": created["id"],
                    "version": created["version"],
                    "changes": {"title": "Ring kundtjänst"},
                },
            )
        )["step"]
        assert renamed["title"] == "Ring kundtjänst"
        done = structured(
            post(
                client,
                token,
                "complete_task_step",
                {"step_id": created["id"], "version": renamed["version"]},
            )
        )["step"]
        assert done["status"] == "completed"
        archived = structured(
            post(
                client,
                token,
                "archive_task_step",
                {"step_id": created["id"], "version": done["version"]},
            )
        )["step"]
        assert archived["archived_at"] is not None
        restored = structured(
            post(
                client,
                token,
                "restore_task_step",
                {"step_id": created["id"], "version": archived["version"]},
            )
        )["step"]
        assert restored["archived_at"] is None

        action = structured(
            post(
                client,
                token,
                "create_step_action",
                {"step_id": str(work.step.id), "title": "Skicka mail"},
            )
        )["action"]
        gone = structured(
            post(
                client,
                token,
                "archive_step_action",
                {"action_id": action["id"], "version": action["version"]},
            )
        )["action"]
        assert gone["archived_at"] is not None
        back = structured(
            post(
                client,
                token,
                "restore_step_action",
                {"action_id": action["id"], "version": gone["version"]},
            )
        )["action"]
        assert back["archived_at"] is None


@pytest.mark.integration
def test_a_phone_takes_an_external_reference_off_a_task_only_with_the_erase_capability(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    task_id = str(work.task.id)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        linked = structured(
            post(client, full, "link_external_reference_to_task", {"task_id": task_id, **REFERENCE})
        )
        assert linked["linked"] is True
        references = structured(
            post(client, full, "list_task_external_references", {"task_id": task_id}, write=False)
        )["items"]
        body = {"task_id": task_id, "reference_id": references[0]["id"]}

        # Writing is not erasing, and the erase capability alone does not read Tasks.
        for scopes in ({READ, WRITE}, {ERASE}, {WRITE, ERASE}):
            token = paired_token(client, app, user_id, scopes=scopes)
            forbidden(post(client, token, "unlink_external_reference_from_task", body))
        still = structured(
            post(client, full, "list_task_external_references", {"task_id": task_id}, write=False)
        )["items"]
        assert [item["id"] for item in still] == [references[0]["id"]]

        eraser = paired_token(client, app, user_id, scopes={READ, ERASE})
        removed = structured(post(client, eraser, "unlink_external_reference_from_task", body))
        assert removed["linked"] is False
        left = structured(
            post(client, full, "list_task_external_references", {"task_id": task_id}, write=False)
        )["items"]
        assert left == []


@pytest.mark.integration
def test_each_step_row_is_forbidden_without_its_capability_and_changes_nothing(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    task_id = str(work.task.id)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        step = structured(
            post(client, full, "create_task_step", {"task_id": task_id, "title": SECRET})
        )["step"]
        action = structured(
            post(
                client,
                full,
                "create_step_action",
                {"step_id": str(work.step.id), "title": SECRET},
            )
        )["action"]
        step_ref = {"step_id": step["id"], "version": step["version"]}
        action_ref = {"action_id": action["id"], "version": action["version"]}
        calls: dict[str, dict[str, Any]] = {
            "list_task_steps": {"task_id": task_id},
            "create_task_step": {"task_id": task_id, "title": SECRET},
            "update_task_step": {**step_ref, "changes": {"title": SECRET}},
            "complete_task_step": step_ref,
            "archive_task_step": step_ref,
            "restore_task_step": step_ref,
            "archive_step_action": action_ref,
            "restore_step_action": action_ref,
        }
        assert set(calls) == set(READS) | set(WRITES)

        # A read capability does not write; a write capability alone does not read Tasks; and the
        # capabilities of other rooms open none of the rows.
        read_only = paired_token(client, app, user_id, scopes={READ})
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        other = paired_token(
            client, app, user_id, scopes={"companion:contacts:read", "companion:library:read"}
        )
        for tool, body in calls.items():
            is_read = tool in READS
            forbidden(post(client, other, tool, body, write=not is_read))
            if is_read:
                assert structured(post(client, read_only, tool, body, write=False))["items"]
                forbidden(post(client, write_only, tool, body, write=False))
            else:
                forbidden(post(client, read_only, tool, body))
                forbidden(post(client, write_only, tool, body))

        # Nothing a refused call tried was done: the step and its action are as they were made.
        listed = structured(
            post(client, full, "list_task_steps", {"task_id": task_id}, write=False)
        )
        found = {item["id"]: item for item in listed["items"]}
        assert found[step["id"]]["title"] == SECRET
        assert found[step["id"]]["version"] == step["version"]
        assert found[step["id"]]["archived_at"] is None
