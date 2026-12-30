"""`/companion/v1/tools/<name>`: the device tool gateway (ADR-016).

Each route runs the MCP tool of its name in process on the private device server, so these tests
check what is new at the edge: which tool is reachable, which capability opens it, that the
tool's own middleware chain, idempotency and error tree answer for a device exactly as for Claude,
and that nothing a device holds reaches the public `/mcp` entrance.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from sidekick.companion.device_tools import DEVICE_TOOLS
from tests.support.companion import bearer, companion_app, owner, paired_token

PRIORITIES = "/companion/v1/tools/get_priorities"
SET_PRIORITIES = "/companion/v1/tools/set_priorities"
READ = {"companion:priorities:read"}
WRITE_ONLY = {"companion:priorities:write"}
FULL = {"companion:priorities:read", "companion:priorities:write"}
# What the capability that reads Tasks opens besides the structure: the board, the steps and the
# plan for AI steps with its steps and runs.
TASK_READS = (
    "get_work_board",
    "list_step_actions",
    "list_task_external_references",
    "list_task_steps",
    "get_ai_plan",
    "list_ai_steps",
    "get_ai_step_run",
)
SECRET_TITLE = "Hemlig prioritering om skilsmässan"


def headers(token: str, key: str | None = "prio-key-00000001") -> dict[str, str]:
    return {**bearer(token), **({"Idempotency-Key": key} if key else {})}


def add_change(title: str = SECRET_TITLE) -> dict[str, Any]:
    return {"op": "add", "tier": "top", "title": title}


def read_board(client: TestClient, token: str) -> dict[str, Any]:
    response = client.post(PRIORITIES, headers=headers(token, None), json={})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1" and body["tool"] == "get_priorities"
    return body["structured"]


def set_board(
    client: TestClient, token: str, version: int, *changes: dict[str, Any], key: str | None = None
) -> Any:
    return client.post(
        SET_PRIORITIES,
        headers=headers(token, key or "prio-key-00000001"),
        json={"expected_version": version, "changes": list(changes)},
    )


def problem(response: Any, status: int, code: str, reason: str | None = None) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code and body["api_version"] == "companion.v1"
    assert body.get("reason") == reason
    assert SECRET_TITLE not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


@pytest.mark.integration
def test_a_device_reads_and_changes_the_board_through_the_same_tool_as_claude(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        board = read_board(client, token)
        saved = set_board(client, token, board["version"], add_change())
        assert saved.status_code == 200, saved.text
        assert saved.json()["tool"] == "set_priorities"
        assert "tickets" not in saved.json()
        after = read_board(client, token)
        assert after["version"] > board["version"]
        assert SECRET_TITLE in str(after)
        # Only the structured content comes back, never the text a model would be told.
        assert set(saved.json()) == {"api_version", "tool", "structured"}


@pytest.mark.integration
def test_the_change_is_the_owners_own_and_carries_the_request_correlation_id(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        board = read_board(client, token)
        correlation = str(uuid4())
        saved = client.post(
            SET_PRIORITIES,
            headers={**headers(token), "X-Correlation-ID": correlation},
            json={"expected_version": board["version"], "changes": [add_change("Ring mamma")]},
        )
        assert saved.status_code == 200, saved.text
    with app.state.container.session_factory() as session:
        rows = session.execute(
            text(
                "SELECT source, correlation_id FROM sidekick.audit_events "
                "WHERE correlation_id::text = :correlation"
            ),
            {"correlation": correlation},
        ).all()
    assert rows, "the change left no audit row with the request's correlation id"
    assert {source for source, _ in rows} == {"you"}


@pytest.mark.integration
def test_a_repeated_key_replays_and_a_reused_key_with_other_data_conflicts(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        version = read_board(client, token)["version"]
        first = set_board(client, token, version, add_change("Första"))
        again = set_board(client, token, version, add_change("Första"))
        assert first.status_code == again.status_code == 200
        assert again.json()["structured"] == first.json()["structured"]
        reused = set_board(client, token, version, add_change("Något annat"))
        # As for Claude: a plain conflict, the tool names no reason for a reused key.
        problem(reused, 409, "conflict")


@pytest.mark.integration
def test_a_stale_version_is_the_tools_conflict(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        version = read_board(client, token)["version"]
        first = set_board(client, token, version, add_change("A"), key="prio-key-00000002")
        assert first.status_code == 200
        stale = set_board(client, token, version, add_change("B"), key="prio-key-00000003")
        problem(stale, 409, "conflict", "stale_version")


@pytest.mark.integration
def test_a_missing_key_a_key_in_the_body_and_bad_arguments_are_refused_without_echo(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        version = read_board(client, token)["version"]
        no_key = client.post(
            SET_PRIORITIES,
            headers=headers(token, None),
            json={"expected_version": version, "changes": [add_change()]},
        )
        problem(no_key, 422, "validation_error")
        in_body = client.post(
            SET_PRIORITIES,
            headers=headers(token),
            json={
                "expected_version": version,
                "changes": [add_change()],
                "idempotency_key": "body-key-0000001",
            },
        )
        problem(in_body, 422, "validation_error")
        extra = client.post(
            SET_PRIORITIES,
            headers=headers(token),
            json={"expected_version": version, "changes": [add_change()], SECRET_TITLE: 1},
        )
        problem(extra, 422, "validation_error")
        wrong = client.post(
            SET_PRIORITIES,
            headers=headers(token),
            json={"expected_version": version, "changes": [{"op": SECRET_TITLE}]},
        )
        problem(wrong, 422, "validation_error")
        not_an_object = client.post(PRIORITIES, headers=headers(token, None), json=[SECRET_TITLE])
        problem(not_an_object, 422, "validation_error")
        nul = client.post(
            SET_PRIORITIES,
            headers=headers(token),
            json={"expected_version": version, "changes": [add_change("a\u0000b")]},
        )
        problem(nul, 422, "validation_error")


@pytest.mark.integration
def test_the_device_needs_the_capability_of_the_row_and_its_read_capability_for_a_write(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        read_only = paired_token(client, app, user_id, scopes=READ)
        assert read_board(client, read_only)["version"] >= 1
        refused = set_board(client, read_only, 1, add_change())
        problem(refused, 403, "forbidden", "capability_missing")
        write_only = paired_token(client, app, user_id, scopes=WRITE_ONLY)
        problem(
            set_board(client, write_only, 1, add_change()), 403, "forbidden", "capability_missing"
        )
        problem(
            client.post(PRIORITIES, headers=headers(write_only, None), json={}),
            403,
            "forbidden",
            "capability_missing",
        )
        other_room = paired_token(client, app, user_id, scopes={"companion:tasks:read"})
        problem(
            client.post(PRIORITIES, headers=headers(other_room, None), json={}),
            403,
            "forbidden",
            "capability_missing",
        )
        # Nothing was written by the refused calls.
        full = paired_token(client, app, user_id, scopes=FULL)
        assert SECRET_TITLE not in str(read_board(client, full))


@pytest.mark.integration
def test_a_call_without_a_valid_device_credential_is_refused_before_the_body_is_read(
    app: FastAPI,
) -> None:
    with TestClient(app) as client:
        assert client.post(PRIORITIES, json={}).status_code == 401
        assert (
            client.post(PRIORITIES, headers=bearer("rsc_not-a-token"), json={}).status_code == 401
        )


@pytest.mark.integration
@pytest.mark.parametrize(
    "name",
    [
        "get_task",  # a tool that exists but is not a row
        "begin_communication_delivery",  # a tool that needs a scope no device holds
        "start_automation_run",
        "not_a_tool",
        "../device",
        "get_priorities/extra",
        "GET_PRIORITIES",
    ],
)
def test_a_tool_that_is_not_a_row_is_a_404_and_nothing_runs(app: FastAPI, name: str) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        response = client.post(f"/companion/v1/tools/{name}", headers=headers(token), json={})
        assert response.status_code in (404, 405)
        assert response.json().get("code") in ("not_found", "method_not_allowed", None)


@pytest.mark.integration
def test_only_post_reaches_a_tool_route(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        for method in ("get", "put", "delete"):
            response = getattr(client, method)(PRIORITIES, headers=headers(token, None))
            assert response.status_code in (404, 405)


WORK_STRUCTURE_READS = [
    "get_work_hierarchy",
    "list_domains",
    "get_domain",
    "list_processes",
    "get_process",
    "list_projects",
    "get_project",
    "list_tags",
    "list_saved_work_views",
]


@pytest.mark.integration
def test_device_lists_the_tools_it_may_call_now(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL | {"companion:tasks:read"})
        listed = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert listed == [
            "get_priorities",
            "set_priorities",
            *WORK_STRUCTURE_READS,
            *TASK_READS,
        ]
        read = paired_token(client, app, user_id, scopes=READ)
        assert client.get("/companion/v1/device", headers=bearer(read)).json()["tools"] == [
            "get_priorities"
        ]
        narrow = paired_token(client, app, user_id, scopes={"companion:tasks:read"})
        # The capability that reads Tasks opens the reads of the Work structure, board and steps.
        assert client.get("/companion/v1/device", headers=bearer(narrow)).json()["tools"] == [
            *WORK_STRUCTURE_READS,
            *TASK_READS,
        ]
    assert set(DEVICE_TOOLS) == {
        "add_contact_alias",
        "approve_ai_plan",
        "add_shopping_items",
        "answer_review",
        "approve_automation",
        "archive_contact",
        "archive_saved_work_view",
        "archive_step_action",
        "archive_task_step",
        "cancel_ai_step_run",
        "complete_step_action",
        "complete_task_step",
        "create_contact",
        "create_domain",
        "create_journal_source",
        "create_manual_journal_entry",
        "create_process",
        "create_project",
        "create_saved_work_view",
        "create_shopping_list",
        "create_step_action",
        "create_task_step",
        "create_tasks",
        "decide_communication_draft",
        "decide_review_facts",
        "exclude_from_memory",
        "get_ai_plan",
        "get_ai_step_run",
        "finalize_journal_draft",
        "get_ai_usage",
        "get_automation",
        "get_automation_report",
        "get_communication_item",
        "get_communications",
        "get_contact_context",
        "get_daily_journal_summary",
        "get_domain",
        "get_journal_day",
        "get_journal_draft",
        "get_journal_entry",
        "get_journal_source",
        "get_library_item",
        "get_library_page",
        "get_memory_status",
        "get_operation_status",
        "get_priorities",
        "get_process",
        "get_project",
        "get_review",
        "get_review_card",
        "get_shopping_list",
        "get_today_brief",
        "get_work_board",
        "get_work_hierarchy",
        "link_contact_to_project",
        "link_contact_to_task",
        "link_external_reference_to_task",
        "list_ai_steps",
        "list_assistant_activity",
        "list_automations",
        "list_connections",
        "list_contacts",
        "list_domains",
        "list_journal_entries",
        "list_library",
        "list_pending_journal",
        "list_processes",
        "list_projects",
        "list_ready_conversations",
        "list_recent_changes",
        "list_review_facts",
        "list_saved_work_views",
        "list_shopping_lists",
        "list_step_actions",
        "list_tags",
        "list_task_contacts",
        "list_task_external_references",
        "list_task_steps",
        "mark_automation_report_seen",
        "process_library_capture",
        "propose_review_facts",
        "reject_journal_draft",
        "recall_memory",
        "remove_contact_alias",
        "reorder_step_actions",
        "reorder_task_steps",
        "reorder_work_board_column",
        "reschedule_tasks",
        "restore_contact",
        "restore_saved_work_view",
        "restore_step_action",
        "restore_task_step",
        "review_ai_step_result",
        "review_tasks",
        "revoke_connection",
        "run_ai_plan",
        "save_automation",
        "save_communication_draft",
        "save_communication_items",
        "save_library_page",
        "save_ready_conversation",
        "save_to_library",
        "search_library",
        "set_ai_plan",
        "set_daily_journal_summary",
        "set_day_pace",
        "search",
        "set_memory_settings",
        "set_priorities",
        "set_shopping_item_purchased",
        "set_shopping_items_purchased",
        "show_work_changes",
        "skip_ready_conversation",
        "start_ready_conversation",
        "suspend_review_card",
        "trash_review_fact",
        "unlink_contact_from_project",
        "unlink_contact_from_task",
        "unlink_external_reference_from_task",
        "update_contact",
        "update_domain",
        "update_journal_draft",
        "update_journal_entry",
        "update_library_item",
        "update_library_settings",
        "update_process",
        "update_project",
        "update_review_settings",
        "update_saved_work_view",
        "update_shopping_item",
        "update_shopping_list",
        "update_step_action",
        "update_task_step",
        "write_journal_entry",
        "restore_journal_photo",
        "trash_journal_photo",
        "update_journal_photo",
    }


@pytest.mark.integration
def test_a_device_credential_does_not_open_the_public_mcp_entrance(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        response = client.post(
            "/mcp/",
            headers={
                **bearer(token),
                "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        )
        assert response.status_code == 401


@pytest.mark.integration
def test_logs_name_the_operation_and_never_the_arguments(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        version = read_board(client, token)["version"]
        with caplog.at_level(logging.DEBUG):
            set_board(client, token, version, add_change(), key=f"prio-{uuid4().hex[:12]}")
            set_board(client, token, version, add_change("x" * 500), key="prio-key-00000009")
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert SECRET_TITLE not in logged and "xxxxxxxxxx" not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert "tool.set_priorities" in operations
