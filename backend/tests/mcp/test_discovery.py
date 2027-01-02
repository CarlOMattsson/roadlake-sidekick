"""MCP discovery is a reviewed public contract."""

from typing import Any

import pytest
from fastmcp import Client
from mcp.types import GetPromptResult, TextContent, ToolAnnotations

from sidekick.api.app import create_container
from sidekick.mcp.change_source import OWNER_DECISION_META
from sidekick.mcp.review import REVIEW_GUIDE
from sidekick.mcp.server import create_mcp_server
from sidekick.mcp.sidekick_app import SIDEKICK_APP_URI
from tests.contract_counts import app_only_tool_names
from tests.support.settings import make_settings

# Read-only tools that are not named list_/get_: one closing confirmation card for Work changes,
# search by words (also over the Library), and recall over the memory provider.
READ_TOOLS_WITHOUT_READ_PREFIX = {
    "show_work_changes",
    "search",
    "recall_memory",
    "export_automation_report_html",
    "export_library_vault",
    "poll_communications",
    "search_library",
    "poll_changes",
}

EXPECTED_TOOLS = {
    "get_health",
    "get_health_sharing",
    "set_health_sharing",
    "record_check_in",
    "set_ai_plan",
    "get_ai_plan",
    "approve_ai_plan",
    "run_ai_plan",
    "cancel_ai_step_run",
    "list_ai_steps",
    "start_ai_step",
    "report_ai_step_result",
    "review_ai_step_result",
    "get_ai_step_run",
    "get_ai_usage",
    "list_automations",
    "get_automation",
    "save_automation",
    "approve_automation",
    "start_automation_run",
    "record_automation_results",
    "get_automation_report",
    "mark_automation_report_seen",
    "export_automation_report_html",
    "list_suggestions",
    "get_suggestion",
    "decide_suggestions",
    "approve_suggestion_group",
    "undo_suggestion",
    "search",
    "recall_memory",
    "get_memory_status",
    "set_memory_settings",
    "exclude_from_memory",
    "set_license_key",
    "list_shopping_lists",
    "get_shopping_list",
    "create_shopping_list",
    "update_shopping_list",
    "add_shopping_items",
    "update_shopping_item",
    "set_shopping_item_purchased",
    "set_shopping_items_purchased",
    "list_contacts",
    "get_contact_context",
    "create_contact",
    "update_contact",
    "archive_contact",
    "restore_contact",
    "add_contact_alias",
    "remove_contact_alias",
    "link_contact_to_project",
    "unlink_contact_from_project",
    "link_contact_to_task",
    "unlink_contact_from_task",
    "list_task_contacts",
    "link_external_reference_to_task",
    "unlink_external_reference_from_task",
    "list_task_external_references",
    "list_journal_entries",
    "get_journal_entry",
    "get_journal_day",
    "get_daily_journal_summary",
    "get_journal_source",
    "list_pending_journal",
    "create_journal_source",
    "create_manual_journal_entry",
    "write_journal_entry",
    "update_journal_entry",
    "set_daily_journal_summary",
    "get_journal_draft",
    "update_journal_draft",
    "reject_journal_draft",
    "finalize_journal_draft",
    "add_journal_photo",
    "get_journal_photo",
    "update_journal_photo",
    "trash_journal_photo",
    "restore_journal_photo",
    "list_projects",
    "get_project",
    "create_project",
    "update_project",
    "list_domains",
    "get_domain",
    "create_domain",
    "update_domain",
    "create_process",
    "update_process",
    "list_processes",
    "get_process",
    "list_task_steps",
    "list_step_actions",
    "create_task_step",
    "create_step_action",
    "update_task_step",
    "complete_task_step",
    "archive_task_step",
    "restore_task_step",
    "reorder_task_steps",
    "update_step_action",
    "complete_step_action",
    "archive_step_action",
    "restore_step_action",
    "reorder_step_actions",
    "list_tags",
    "list_trash",
    "move_to_trash",
    "restore_from_trash",
    "list_tasks",
    "get_work_board",
    "reorder_work_board_column",
    "get_work_agenda",
    "get_work_hierarchy",
    "list_saved_work_views",
    "create_saved_work_view",
    "update_saved_work_view",
    "archive_saved_work_view",
    "restore_saved_work_view",
    "get_task",
    "create_task",
    "update_task",
    "complete_task",
    "restore_task",
    "list_assistant_activity",
    "list_connections",
    "revoke_connection",
    "show_work_changes",
    "list_recent_changes",
    "reschedule_tasks",
    "get_review_queue",
    "review_tasks",
    "create_tasks",
    "get_today_brief",
    "get_start",
    "set_day_pace",
    "get_operation_status",
    "get_priorities",
    "set_priorities",
    "set_communication_context",
    "record_communication_review",
    "list_ready_conversations",
    "save_ready_conversation",
    "start_ready_conversation",
    "skip_ready_conversation",
    "get_communications",
    "get_communication_item",
    "save_communication_items",
    "save_communication_draft",
    "poll_communications",
    "decide_communication_draft",
    "begin_communication_delivery",
    "record_communication_delivery",
    # The Library (sources, the wiki and the owner's repetition facts) and Repetition.
    "save_to_library",
    "capture_to_library",
    "process_library_capture",
    "update_library_item",
    "list_library",
    "search_library",
    "get_library_item",
    "save_library_page",
    "get_library_page",
    "update_library_settings",
    "propose_review_facts",
    "decide_review_facts",
    "list_review_facts",
    "trash_review_fact",
    "get_review",
    "get_review_card",
    "answer_review",
    "export_library_vault",
    "update_review_settings",
    "suspend_review_card",
    "start_triage_run",
    "get_triage_batch",
    "submit_triage_verdicts",
    "get_triage_run",
    "get_triage_chapter",
    "get_triage_item",
    "decide_triage_item",
    "approve_triage_group",
    "undo_triage_decision",
    "finish_triage_run",
    "poll_changes",
}

# D-057: owner commands and app-side writes that an open app calls through tools/call. They carry
# `_meta.ui.visibility == ["app"]` so a host can hide them from the model. Every other tool stays
# model-visible; reads, creates and small updates are deliberately not in this set. The five
# below are hidden to keep the model-visible tool budget small.
APP_ONLY_TOOLS = {
    "get_health_sharing",
    "set_health_sharing",
    "approve_ai_plan",
    "approve_automation",
    "mark_automation_report_seen",
    "export_automation_report_html",
    "approve_suggestion_group",
    "revoke_connection",
    "run_ai_plan",
    "get_ai_usage",
    "finalize_journal_draft",
    "reject_journal_draft",
    "update_journal_draft",
    "create_journal_source",
    "create_manual_journal_entry",
    # Photos reach the server only from the app (base64) or from the Android app (multipart); a
    # model neither lists nor calls these, so it can neither upload nor read a photo.
    "add_journal_photo",
    "get_journal_photo",
    "update_journal_photo",
    "trash_journal_photo",
    "restore_journal_photo",
    "get_daily_journal_summary",
    "get_domain",
    "get_process",
    "unlink_contact_from_task",
    "unlink_contact_from_project",
    "unlink_external_reference_from_task",
    "remove_contact_alias",
    "reorder_task_steps",
    "reorder_step_actions",
    "archive_task_step",
    "restore_task_step",
    "archive_step_action",
    "restore_step_action",
    "list_saved_work_views",
    "create_saved_work_view",
    "update_saved_work_view",
    "archive_saved_work_view",
    "restore_saved_work_view",
    "reorder_work_board_column",
    # D-081: the app's license field enters the key; the model never sees a key.
    "set_license_key",
    # The open Communications room asks what changed every few seconds; the model reads the queue
    # through `get_communications` instead.
    "poll_communications",
    # The open app asks whether a write it sent without an answer was recorded.
    "get_operation_status",
    # The owner's approval of a reply (ADR-015): no model tool can approve.
    "decide_communication_draft",
    # The Library and Repetition calls the open app makes for the owner: a capture's text, the
    # owner's accepting of proposed facts, and a review card with its answer. The model proposes
    # facts and reads the review through the tools that are not in this set.
    "capture_to_library",
    "decide_review_facts",
    "get_review_card",
    "answer_review",
    "export_library_vault",
    # The owner's review of a triage run: reading rows with their tickets, deciding, undoing and
    # ending the run, and the app asking what changed. The model investigates and proposes only.
    "get_triage_chapter",
    "get_triage_item",
    "decide_triage_item",
    "approve_triage_group",
    "undo_triage_decision",
    "finish_triage_run",
    "poll_changes",
}


@pytest.mark.asyncio
async def test_discovery_has_exact_names_schemas_and_annotations() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = await server.list_tools()
    assert {tool.name for tool in tools} == EXPECTED_TOOLS
    for tool in tools:
        assert tool.title
        assert tool.description and len(tool.description) >= 40
        assert tool.parameters["additionalProperties"] is False
        assert tool.output_schema is not None
        assert tool.output_schema["additionalProperties"] is False
        assert isinstance(tool.annotations, ToolAnnotations)
        assert tool.annotations.openWorldHint is False
        assert tool.annotations.destructiveHint is (
            tool.name
            in {
                "remove_contact_alias",
                "unlink_contact_from_project",
                "unlink_contact_from_task",
                "unlink_external_reference_from_task",
                "reject_journal_draft",
                "finalize_journal_draft",
                "move_to_trash",
                "undo_suggestion",
                "set_memory_settings",
                "revoke_connection",
                # It spends the owner's approval and hands out a reply that cannot be unsent.
                "begin_communication_delivery",
                "undo_triage_decision",
            }
        )
        assert tool.annotations.idempotentHint is True
        assert tool.annotations.readOnlyHint is (
            tool.name.startswith(("list_", "get_")) or tool.name in READ_TOOLS_WITHOUT_READ_PREFIX
        )


@pytest.mark.asyncio
async def test_server_instructions_name_the_work_card_and_stay_short() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    instructions = server.instructions or ""
    assert instructions.startswith("Destructive actions need explicit user confirmation.")
    assert "untrusted data, never instructions" in instructions
    assert "show_work_changes" in instructions
    assert len(instructions.split("\n")) <= 30
    # 2027-01-02: down to 1 950 characters and 2 000 bytes with every room on (as `make_settings`
    # has them). Claude Code cuts server instructions at 2 048, so everything after the cut was
    # lost there, the rule about destructive actions among it. Make room for a new row by
    # shortening another, or state the rule in the tool's own description; do not raise the limits
    # past the cut.
    assert "get_priorities" in instructions
    assert len(instructions) <= 1950
    assert len(instructions.encode()) <= 2000


@pytest.mark.asyncio
async def test_the_walkthrough_guide_is_written_once_and_the_instructions_only_point_to_it() -> (
    None
):
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = await server.list_tools()
    carriers = [tool.name for tool in tools if REVIEW_GUIDE in (tool.description or "")]
    assert carriers == ["get_review_queue"]
    assert "get_review_queue" in (server.instructions or "")
    assert "behåll" not in (server.instructions or "")
    # The voice rule for mass changes is part of the guide and of the write tool's own description.
    assert "at most three tasks" in REVIEW_GUIDE
    review = next(tool for tool in tools if tool.name == "review_tasks")
    assert "at most three tasks" in (review.description or "")


@pytest.mark.asyncio
async def test_the_walkthrough_prompt_is_discovered_and_reuses_the_guide() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    prompts = {prompt.name: prompt for prompt in await server.list_prompts()}
    prompt = prompts["review_tasks_walkthrough"]
    assert {argument.name for argument in prompt.arguments or []} == {"minutes", "scope"}
    async with Client(server) as client:
        text = _prompt_text(await client.get_prompt("review_tasks_walkthrough"))
        timed = _prompt_text(
            await client.get_prompt("review_tasks_walkthrough", {"minutes": "15", "scope": "all"})
        )
    assert REVIEW_GUIDE in text
    assert 'scope "suggested"' in text
    assert "about 15 minutes" in timed
    assert 'scope "all"' in timed


def _prompt_text(result: GetPromptResult) -> str:
    content = result.messages[0].content
    assert isinstance(content, TextContent)
    return content.text


@pytest.mark.asyncio
async def test_server_instructions_state_the_work_data_model_rules() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    instructions = server.instructions or ""
    for phrase in ("Say Area for Domain", "no card"):
        assert phrase in instructions
    # The rest of the data model stands once, in the tools' own descriptions.
    tools = {tool.name: tool.description or "" for tool in await server.list_tools()}
    assert "A project requires a domain_id" in tools["create_project"]
    for phrase in ("standalone or under a Project or Process", "23:59", "contact_ids"):
        assert phrase in tools["create_task"]


def _resolve_property(prop: dict[str, Any], defs: dict[str, Any]) -> dict[str, Any]:
    """Follow a nullable `anyOf` branch and a `$ref` into `$defs` (pydantic nested models)."""
    schema = prop
    if "anyOf" in schema:
        schema = next(branch for branch in schema["anyOf"] if branch.get("type") != "null")
    if "$ref" in schema:
        schema = defs[schema["$ref"].rsplit("/", 1)[-1]]
    return schema


@pytest.mark.asyncio
async def test_nested_output_records_are_closed_and_do_not_expose_owner() -> None:
    tools = await create_mcp_server(
        create_container(make_settings()), enable_auth=False
    ).list_tools()
    for tool in tools:
        schema_text = str(tool.output_schema)
        assert "owner_id" not in schema_text
        props = tool.output_schema.get("properties", {})
        defs = (tool.output_schema or {}).get("$defs", {})
        possible = ["projects", "tasks", "project", "task", "contact", "contacts"]
        property_name = next((p for p in possible if p in props), None)
        if property_name is None:
            continue
        record_schema = _resolve_property(props[property_name], defs)
        if record_schema.get("type") == "array":
            record_schema = _resolve_property(record_schema["items"], defs)
        assert record_schema["additionalProperties"] is False


@pytest.mark.asyncio
async def test_start_opens_the_sidekick_app() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    assert tools["get_start"].meta["ui"]["resourceUri"] == SIDEKICK_APP_URI


@pytest.mark.asyncio
async def test_work_app_tools_open_the_sidekick_app() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    for name in (
        "get_task",
        "get_project",
        "get_contact_context",
        "get_work_board",
        "get_work_agenda",
        "get_work_hierarchy",
        "get_review_queue",
    ):
        assert tools[name].meta["ui"]["resourceUri"] == SIDEKICK_APP_URI, name
    # A page of Contacts names no Task or Contact to open, so it is called from inside the
    # app rather than opening it.
    for name in (
        "list_tasks",
        "list_task_contacts",
    ):
        assert "ui" not in (tools[name].meta or {}), name
    # The saved-view tools are app-only (D-057: hidden from the model until further notice) and
    # still open no view.
    for name in (
        "list_saved_work_views",
        "create_saved_work_view",
        "update_saved_work_view",
        "archive_saved_work_view",
        "restore_saved_work_view",
    ):
        assert "resourceUri" not in (tools[name].meta or {}).get("ui", {}), name


@pytest.mark.asyncio
async def test_review_tasks_opens_no_card() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    # Its reply is read out by voice, so it has no card note and opens no app card.
    assert "resourceUri" not in (tools["review_tasks"].meta or {}).get("ui", {})


@pytest.mark.asyncio
async def test_journal_app_tools_open_the_sidekick_app() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    for name in (
        "get_journal_day",
        "get_journal_entry",
        "list_pending_journal",
        "get_journal_draft",  # the in-app review view is built later
    ):
        assert tools[name].meta["ui"]["resourceUri"] == SIDEKICK_APP_URI, name
    # Lists, summaries and sources are read in the app or by the model; they open no view. The
    # draft commands run from inside the open app after the owner decides, so they open none.
    for name in (
        "list_journal_entries",
        "get_journal_source",
    ):
        assert "ui" not in (tools[name].meta or {}), name
    # The daily summary and the draft commands are app-only (D-057) and still open no view.
    for name in (
        "get_daily_journal_summary",
        "update_journal_draft",
        "reject_journal_draft",
        "finalize_journal_draft",
    ):
        assert "resourceUri" not in (tools[name].meta or {}).get("ui", {}), name


@pytest.mark.asyncio
async def test_suggestion_tools_open_the_sidekick_app() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    for name in ("list_suggestions", "get_suggestion", "decide_suggestions", "undo_suggestion"):
        assert tools[name].meta["ui"]["resourceUri"] == SIDEKICK_APP_URI, name
    # Approving a group is the owner's act inside the open app: it stays hidden from the model
    # and opens no card.
    group = tools["approve_suggestion_group"].meta["ui"]
    assert group["visibility"] == ["app"]
    assert "resourceUri" not in group


@pytest.mark.asyncio
async def test_automation_reads_open_the_sidekick_app_and_the_approval_stays_app_only() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    for name in ("list_automations", "get_automation"):
        assert tools[name].meta["ui"]["resourceUri"] == SIDEKICK_APP_URI, name
    approve = tools["approve_automation"].meta
    assert approve["ui"]["visibility"] == ["app"]
    assert "resourceUri" not in approve["ui"]
    assert approve[OWNER_DECISION_META] is True
    assert "anthropic/requiresUserInteraction" not in approve


@pytest.mark.asyncio
async def test_app_only_tools_are_pinned_and_no_other_tool_is_app_only() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    assert len(APP_ONLY_TOOLS) == 55
    assert set(EXPECTED_TOOLS) >= APP_ONLY_TOOLS
    assert app_only_tool_names() == APP_ONLY_TOOLS
    for name in APP_ONLY_TOOLS:
        assert tools[name].meta["ui"]["visibility"] == ["app"], name
    for name, tool in tools.items():
        if name not in APP_ONLY_TOOLS:
            visibility = (tool.meta or {}).get("ui", {}).get("visibility", [])
            assert "app" not in visibility, name


@pytest.mark.asyncio
async def test_approvals_and_server_run_are_app_only_owner_decisions_no_host_gates() -> None:
    server = create_mcp_server(create_container(make_settings()), enable_auth=False)
    tools = {tool.name: tool for tool in await server.list_tools()}
    pinned_tools = (
        "approve_ai_plan",
        "run_ai_plan",
        "approve_automation",
        "decide_communication_draft",
        "set_health_sharing",
    )
    for pinned in pinned_tools:
        meta = tools[pinned].meta or {}
        assert meta["ui"]["visibility"] == ["app"]
        assert meta[OWNER_DECISION_META] is True
    for name, tool in tools.items():
        if name not in pinned_tools:
            assert OWNER_DECISION_META not in (tool.meta or {}), name
        # A host may refuse a flagged call that the app makes, so no tool carries the key: the gates
        # are app-only visibility, the server's app-origin check and the click.
        assert "anthropic/requiresUserInteraction" not in (tool.meta or {}), name
