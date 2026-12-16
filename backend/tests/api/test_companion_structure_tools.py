"""The structure of Work on the device tool gateway (ADR-016): Domains, Processes, Projects, tags
and saved views, nineteen tools.

The tools are the ones Claude calls; these tests check what the device edge adds: the capability of
each row, that a write needs more than its own capability, that a refused call changes nothing and
echoes nothing, and that a Domain, Process, Project or saved view written from the phone is the
owner's own, found again by the same tools and by the use cases behind the MCP tools.
"""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS
from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_work import SECRET_NAMES, seed_work

BASE = "/companion/v1/tools/"
READ = "companion:tasks:read"
WRITE = "companion:work:write"
FULL = {READ, WRITE}
SECRET = "Hemlig struktur Zebulon"
READ_TOOLS = (
    "get_work_hierarchy",
    "list_domains",
    "get_domain",
    "list_processes",
    "get_process",
    "list_projects",
    "get_project",
    "list_tags",
    "list_saved_work_views",
)
WRITE_TOOLS = (
    "create_domain",
    "update_domain",
    "create_process",
    "update_process",
    "create_project",
    "update_project",
    "create_saved_work_view",
    "update_saved_work_view",
    "archive_saved_work_view",
    "restore_saved_work_view",
)
VIEW = {"view": "list", "context": "all"}


def headers(token: str, key: str | None = None) -> dict[str, str]:
    return {**bearer(token), **({"Idempotency-Key": key} if key else {})}


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], write: bool = True
) -> Any:
    key = f"structure-key-{uuid4().hex[:12]}" if write else None
    return client.post(BASE + tool, headers=headers(token, key), json=body)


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


def test_the_reads_are_rows_under_the_work_read_capability_and_the_writes_need_both() -> None:
    assert set(READ_TOOLS + WRITE_TOOLS) <= set(DEVICE_TOOLS)
    for name in READ_TOOLS:
        assert DEVICE_TOOLS[name].capability == READ and DEVICE_TOOLS[name].also is None, name
    # A write answers with the record it wrote, so it needs the read capability too.
    for name in WRITE_TOOLS:
        assert DEVICE_TOOLS[name].capability == WRITE, name
        assert DEVICE_TOOLS[name].also == READ, name


@pytest.mark.integration
def test_a_phone_maintains_the_whole_hierarchy(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        domain = structured(post(client, token, "create_domain", {"name": SECRET}))["domain"]
        process = structured(
            post(
                client,
                token,
                "create_process",
                {"domain_id": domain["id"], "name": "Rutin", "description": "Varje vecka"},
            )
        )["process"]
        project = structured(
            post(
                client,
                token,
                "create_project",
                {"domain_id": domain["id"], "title": "Bygge", "target_date": "2027-03-01"},
            )
        )["project"]

        changed_domain = structured(
            post(
                client,
                token,
                "update_domain",
                {
                    "domain_id": domain["id"],
                    "version": domain["version"],
                    "changes": {"accent": "teal", "tags": ["hem"]},
                },
            )
        )["domain"]
        assert changed_domain["accent"] == "teal" and changed_domain["version"] > domain["version"]
        changed_process = structured(
            post(
                client,
                token,
                "update_process",
                {
                    "process_id": process["id"],
                    "version": process["version"],
                    "changes": {"cadence": "weekly"},
                },
            )
        )["process"]
        assert changed_process["cadence"] == "weekly"
        changed_project = structured(
            post(
                client,
                token,
                "update_project",
                {
                    "project_id": project["id"],
                    "version": project["version"],
                    "changes": {"status": "paused", "tags": ["hem"]},
                },
            )
        )["project"]
        assert changed_project["status"] == "paused" and changed_project["tags"] == ["hem"]

        domains = structured(post(client, token, "list_domains", {}, write=False))
        assert [item["id"] for item in domains["domains"]] == [domain["id"]]
        processes = structured(post(client, token, "list_processes", {}, write=False))
        assert [item["id"] for item in processes["processes"]] == [process["id"]]
        projects = structured(post(client, token, "list_projects", {}, write=False))
        assert [item["id"] for item in projects["projects"]] == [project["id"]]
        paused = structured(post(client, token, "list_projects", {"status": "paused"}, write=False))
        assert [item["id"] for item in paused["projects"]] == [project["id"]]
        for tool, key, record in (
            ("get_domain", "domain_id", domain),
            ("get_process", "process_id", process),
            ("get_project", "project_id", project),
        ):
            got = structured(post(client, token, tool, {key: record["id"]}, write=False))
            assert next(iter(got.values()))["id"] == record["id"]
        tags = structured(post(client, token, "list_tags", {}, write=False))
        assert "hem" in {tag["slug"] for tag in tags["tags"]}
        nodes = structured(post(client, token, "get_work_hierarchy", {}, write=False))["nodes"]
        assert {node["id"] for node in nodes} == {domain["id"], process["id"], project["id"]}


@pytest.mark.integration
def test_a_phone_keeps_saved_views(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        view = structured(
            post(client, token, "create_saved_work_view", {"name": SECRET, "definition": VIEW})
        )["saved_view"]
        renamed = structured(
            post(
                client,
                token,
                "update_saved_work_view",
                {"view_id": view["id"], "version": view["version"], "name": "Ny"},
            )
        )["saved_view"]
        assert renamed["name"] == "Ny" and renamed["version"] > view["version"]
        archived = structured(
            post(
                client,
                token,
                "archive_saved_work_view",
                {"view_id": view["id"], "version": renamed["version"]},
            )
        )["saved_view"]
        listed = structured(post(client, token, "list_saved_work_views", {}, write=False))
        assert listed["saved_views"] == []
        everything = structured(
            post(client, token, "list_saved_work_views", {"include_archived": True}, write=False)
        )
        assert [item["id"] for item in everything["saved_views"]] == [view["id"]]
        restored = structured(
            post(
                client,
                token,
                "restore_saved_work_view",
                {"view_id": view["id"], "version": archived["version"]},
            )
        )["saved_view"]
        assert restored["id"] == view["id"]
        listed = structured(post(client, token, "list_saved_work_views", {}, write=False))
        assert [item["id"] for item in listed["saved_views"]] == [view["id"]]


@pytest.mark.integration
def test_a_stale_version_is_a_conflict_and_a_retry_with_the_same_key_repeats_the_answer(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        key = "structure-key-retry-0001"
        first = client.post(
            BASE + "create_domain", headers=headers(token, key), json={"name": SECRET}
        )
        again = client.post(
            BASE + "create_domain", headers=headers(token, key), json={"name": SECRET}
        )
        assert first.status_code == again.status_code == 200
        assert structured(first)["domain"]["id"] == structured(again)["domain"]["id"]
        listed = structured(post(client, token, "list_domains", {}, write=False))
        assert len(listed["domains"]) == 1
        domain = structured(first)["domain"]
        stale = post(
            client,
            token,
            "update_domain",
            {
                "domain_id": domain["id"],
                "version": domain["version"] + 5,
                "changes": {"accent": "rose"},
            },
        )
        assert stale.status_code == 409 and SECRET not in stale.text


@pytest.mark.integration
def test_the_hierarchy_lists_its_tasks_only_with_the_tasks_capability(app: FastAPI) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ})
        answer = structured(
            post(client, token, "get_work_hierarchy", {"include_tasks": True}, write=False)
        )
        assert [task["id"] for task in answer["tasks"]] == [str(work.task.id)]
        # A device paired for writing alone reaches nothing, not even the nodes.
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        forbidden(post(client, write_only, "get_work_hierarchy", {}, write=False))


@pytest.mark.integration
def test_a_structure_written_from_the_phone_is_the_owners_and_nobody_elses(app: FastAPI) -> None:
    user_id = owner(app)
    other_id = owner(app, "other")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        other = paired_token(client, app, other_id, scopes=FULL)
        domain = structured(post(client, token, "create_domain", {"name": SECRET}))["domain"]
        view = structured(
            post(client, token, "create_saved_work_view", {"name": SECRET, "definition": VIEW})
        )["saved_view"]
        for tool in ("list_domains", "list_processes", "list_projects", "list_saved_work_views"):
            seen = post(client, other, tool, {}, write=False)
            assert SECRET not in seen.text and next(iter(structured(seen).values())) == []
        assert structured(post(client, other, "get_work_hierarchy", {}, write=False))["nodes"] == []
        missing = post(client, other, "get_domain", {"domain_id": domain["id"]}, write=False)
        assert missing.status_code == 404 and SECRET not in missing.text
        for tool, body in (
            (
                "update_domain",
                {
                    "domain_id": domain["id"],
                    "version": domain["version"],
                    "changes": {"accent": "rose"},
                },
            ),
            (
                "create_project",
                {"domain_id": domain["id"], "title": SECRET},
            ),
            (
                "create_process",
                {"domain_id": domain["id"], "name": SECRET},
            ),
            (
                "archive_saved_work_view",
                {"view_id": view["id"], "version": view["version"]},
            ),
        ):
            refused = post(client, other, tool, body)
            assert refused.status_code == 404 and SECRET not in refused.text, tool
        assert (
            structured(post(client, token, "list_saved_work_views", {}, write=False))[
                "saved_views"
            ][0]["id"]
            == view["id"]
        )


def _arguments(tool: str) -> dict[str, Any]:
    some, version = str(uuid4()), 1
    return {
        "get_work_hierarchy": {},
        "list_domains": {},
        "get_domain": {"domain_id": some},
        "list_processes": {},
        "get_process": {"process_id": some},
        "list_projects": {},
        "get_project": {"project_id": some},
        "list_tags": {},
        "list_saved_work_views": {},
        "create_domain": {"name": SECRET},
        "update_domain": {"domain_id": some, "version": version, "changes": {"name": SECRET}},
        "create_process": {"domain_id": some, "name": SECRET},
        "update_process": {"process_id": some, "version": version, "changes": {"name": SECRET}},
        "create_project": {"domain_id": some, "title": SECRET},
        "update_project": {"project_id": some, "version": version, "changes": {"title": SECRET}},
        "create_saved_work_view": {"name": SECRET, "definition": VIEW},
        "update_saved_work_view": {"view_id": some, "version": version, "name": SECRET},
        "archive_saved_work_view": {"view_id": some, "version": version},
        "restore_saved_work_view": {"view_id": some, "version": version},
    }[tool]


@pytest.mark.integration
@pytest.mark.parametrize("tool", READ_TOOLS)
@pytest.mark.parametrize("held", [set(), {WRITE}, {"companion:contacts:read"}])
def test_a_read_without_the_work_read_capability_is_forbidden(
    app: FastAPI, tool: str, held: set[str]
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=held or {"companion:push"})
        forbidden(post(client, token, tool, _arguments(tool), write=False))


@pytest.mark.integration
@pytest.mark.parametrize("tool", WRITE_TOOLS)
@pytest.mark.parametrize("held", [{READ}, {WRITE}, {"companion:contacts:write", READ}])
def test_a_write_without_both_capabilities_is_forbidden_before_anything_runs(
    app: FastAPI, tool: str, held: set[str]
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=held)
        forbidden(post(client, token, tool, _arguments(tool)))
        # Nothing was written by the refused call.
        full = paired_token(client, app, user_id, scopes=FULL)
        assert structured(post(client, full, "list_domains", {}, write=False))["domains"] == []
        assert (
            structured(post(client, full, "list_saved_work_views", {}, write=False))["saved_views"]
            == []
        )


@pytest.mark.integration
def test_the_device_lists_the_structure_tools_it_may_call(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes=FULL)
        listed = client.get("/companion/v1/device", headers=bearer(full)).json()["tools"]
        assert set(READ_TOOLS + WRITE_TOOLS) <= set(listed)
        read_only = paired_token(client, app, user_id, scopes={READ})
        tools = client.get("/companion/v1/device", headers=bearer(read_only)).json()["tools"]
        assert set(READ_TOOLS) <= set(tools) and not set(tools) & set(WRITE_TOOLS)


@pytest.mark.integration
def test_a_refusal_never_echoes_what_the_phone_sent(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        for tool, body in (
            ("create_domain", {"name": SECRET, "unknown_field": SECRET}),
            ("create_domain", {"name": f"{SECRET}\u0000"}),
            ("create_domain", {"name": ""}),
            ("create_saved_work_view", {"name": SECRET, "definition": {"context": SECRET}}),
        ):
            response = post(client, token, tool, body)
            assert response.status_code == 422, response.text
            assert response.json()["code"] == "validation_error"
            assert SECRET not in response.text
        in_body = post(
            client,
            token,
            "create_domain",
            {"name": SECRET, "idempotency_key": "body-key-0000001"},
        )
        assert in_body.status_code == 422 and SECRET not in in_body.text
        missing_key = client.post(
            BASE + "create_domain", headers=headers(token), json={"name": SECRET}
        )
        assert missing_key.status_code == 422 and SECRET not in missing_key.text


@pytest.mark.integration
def test_logs_name_the_operation_and_never_the_structure(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    seed_work(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=FULL)
        with caplog.at_level(logging.DEBUG):
            post(client, token, "create_domain", {"name": SECRET})
            post(client, token, "create_domain", {"name": f"{SECRET}\u0000"})
            post(client, token, "get_work_hierarchy", {"include_tasks": True}, write=False)
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert SECRET not in logged
    assert not any(name in logged for name in SECRET_NAMES.values())
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert {"tool.create_domain", "tool.get_work_hierarchy"} <= operations
