"""Which room each MCP tool belongs to, and what a room that is switched off takes away.

`SIDEKICK_ENABLED_ROOMS` (sidekick.shared.rooms) lets an instance show some rooms only. For the MCP
surface a switched-off room means two things, both applied by `create_mcp_server`:

- its tools are not registered, so the model cannot read or write what the owner cannot see;
- its scopes are taken off the actor, so the tools that look across rooms (`search`,
  `get_today_brief`, `recall_memory`, the trash and the change list) leave that room's records out
  the way they do for a session that never held the scope.

`ROOM_TOOLS` is the one place that says where a tool belongs. A test requires every tool in the
curated contract to be listed here, so a new tool cannot be added without choosing its room.

Tools that read across rooms stay with `work` (`search`, `get_today_brief`, `recall_memory`) and
narrow themselves by scope. The Start view (`get_start`) is the room `start`, which is always on.
The trash tools stay with `work` so that an instance with Work only can delete and undo; the Trash
view itself is Control's. The change list, the memory settings and the assistant activity are what
Control shows, so they belong to `control`.
"""

from collections.abc import Callable, Collection, Mapping
from typing import Final

from fastmcp import FastMCP

from sidekick.shared.rooms import ALWAYS_ON, Room, disabled_scopes
from sidekick.shared.types import Actor

ROOM_TOOLS: Final[Mapping[Room, tuple[str, ...]]] = {
    "work": (
        "list_projects",
        "get_project",
        "create_project",
        "update_project",
        "list_domains",
        "get_domain",
        "create_domain",
        "update_domain",
        "list_processes",
        "get_process",
        "create_process",
        "update_process",
        "list_tasks",
        "get_task",
        "create_task",
        "create_tasks",
        "update_task",
        "complete_task",
        "restore_task",
        "reschedule_tasks",
        "get_review_queue",
        "review_tasks",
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
        "get_open_view",
        "list_task_steps",
        "create_task_step",
        "update_task_step",
        "complete_task_step",
        "archive_task_step",
        "restore_task_step",
        "reorder_task_steps",
        "list_step_actions",
        "create_step_action",
        "update_step_action",
        "complete_step_action",
        "archive_step_action",
        "restore_step_action",
        "reorder_step_actions",
        "list_tags",
        "get_work_agenda",
        "get_work_board",
        "get_work_hierarchy",
        "reorder_work_board_column",
        "show_work_changes",
        "list_saved_work_views",
        "create_saved_work_view",
        "update_saved_work_view",
        "archive_saved_work_view",
        "restore_saved_work_view",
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
        # Automations (ADR-013): the owner's registry, drafted by Claude and approved in the app.
        "list_automations",
        "get_automation",
        "save_automation",
        "approve_automation",
        "get_automation_report",
        "mark_automation_report_seen",
        "export_automation_report_html",
        "start_automation_run",
        "record_automation_results",
        "list_suggestions",
        "get_suggestion",
        "decide_suggestions",
        "approve_suggestion_group",
        "undo_suggestion",
        "list_task_external_references",
        "link_external_reference_to_task",
        "unlink_external_reference_from_task",
        # Across rooms; each narrows itself to the rooms that are on.
        "get_today_brief",
        "search",
        "recall_memory",
        # The instance's license key (D-081: offline signed license keys): the owner's own, and not
        # tied to a room's data.
        "set_license_key",
        # The trash: a Work-only instance still lets Claude delete and undo. Records of an off room
        # are skipped through the narrowed scopes.
        "list_trash",
        "move_to_trash",
        "restore_from_trash",
    ),
    # Start reads across the other rooms and always stays on; a part of a room that is off is left
    # out through the narrowed scopes. The ready conversations are Start's own.
    "start": (
        "get_start",
        # The open app asks whether a write it sent without an answer was recorded.
        "get_operation_status",
        "list_ready_conversations",
        "save_ready_conversation",
        "start_ready_conversation",
        "skip_ready_conversation",
        "set_day_pace",
        # Health data (ADR-018): no room switches it off, its own setting does.
        "get_health",
        "record_check_in",
        "get_health_sharing",
        "set_health_sharing",
        "get_priorities",
        "set_priorities",
        # Repetition is done on Start. Its cards come from the rooms that are on.
        "get_review",
        "get_review_card",
        "answer_review",
        "update_review_settings",
        "suspend_review_card",
    ),
    "journal": (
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
    ),
    "shopping": (
        "list_shopping_lists",
        "get_shopping_list",
        "create_shopping_list",
        "update_shopping_list",
        "add_shopping_items",
        "update_shopping_item",
        "set_shopping_item_purchased",
        "set_shopping_items_purchased",
    ),
    "contacts": (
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
    ),
    # Communications (opt-in room): the owner's matters in other services and their reply drafts.
    "communications": (
        "get_communications",
        "get_communication_item",
        "save_communication_items",
        "save_communication_draft",
        "set_communication_context",
        "record_communication_review",
        "poll_communications",
        "decide_communication_draft",
        "begin_communication_delivery",
        "record_communication_delivery",
    ),
    # Library (opt-in room): the saved sources, the wiki Claude keeps, and the chosen facts.
    "library": (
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
        "export_library_vault",
        "propose_review_facts",
        "decide_review_facts",
        "list_review_facts",
        "trash_review_fact",
    ),
    "control": (
        "list_recent_changes",
        "list_assistant_activity",
        "list_connections",
        "revoke_connection",
        "get_memory_status",
        "get_ai_usage",
        "set_memory_settings",
        "exclude_from_memory",
    ),
}

TOOL_ROOM: Final[Mapping[str, Room]] = {
    tool: room for room, tools in ROOM_TOOLS.items() for tool in tools
}
if len(TOOL_ROOM) != sum(len(tools) for tools in ROOM_TOOLS.values()):
    raise RuntimeError("a tool is listed under two rooms in ROOM_TOOLS")


def remove_disabled_room_tools(mcp: FastMCP, enabled: Collection[str]) -> None:
    """Unregister the tools of every room that is switched off. Nothing to do with all rooms on."""

    for room, tools in ROOM_TOOLS.items():
        if room not in enabled and room not in ALWAYS_ON:
            for tool in tools:
                mcp.local_provider.remove_tool(tool)


def room_actor_provider(
    actor_provider: Callable[[], Actor], enabled: Collection[str]
) -> Callable[[], Actor]:
    """The provider itself with all rooms on; else its actor minus the scopes of the off rooms."""

    off = disabled_scopes(enabled)
    if not off:
        return actor_provider

    def narrowed() -> Actor:
        actor = actor_provider()
        return Actor(actor.user_id, actor.scopes - off)

    return narrowed
