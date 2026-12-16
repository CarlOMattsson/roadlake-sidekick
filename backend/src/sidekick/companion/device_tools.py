"""The reviewed list of MCP tools a paired device may call, and those it may not (ADR-016).

A device never names an arbitrary tool. `DEVICE_TOOLS` is one row per tool a device may call: the
device capability that opens it, an optional second capability, and what the phone does with the
call when no network answers. The server registers one route per row
(`POST /companion/v1/tools/<name>`, `sidekick.api.companion_tools`), so a name that is not a row
is a 404 before anything runs. Every other tool is in `NOT_ON_DEVICES` with the reason, and a
test fails for a tool that is in neither or in both, so a new tool cannot reach a phone by being
added to the server. The scopes a call holds are the tool's own (`TOOL_SCOPES`) minus
`NEVER_ON_DEVICES`.

Capability names are stored on devices and clipped against `COMPANION_SCOPES` when a credential is
verified: they are only ever added, never renamed. The class of a capability (read, write, decide,
erase, admin) is its last word, and a test requires it to be at least what the tool's annotations
imply.

This module names tools and capabilities only. It imports no server code, so the public surface
allowlist, the Caddy example and the contract can read it.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Final


class Offline(StrEnum):
    """What the phone does with a call that got no answer because of the connection."""

    NONE = "none"
    QUEUE = "queue"
    QUEUE_ENCRYPTED = "queue_encrypted"


# Scopes no device holds, whatever its capabilities: sending a reply, running AI work and running
# an automation are done on the server or in Claude, never from a phone.
NEVER_ON_DEVICES: Final = frozenset({"communications:deliver", "ai:run", "automation:run"})

CAPABILITY_CLASSES: Final = ("read", "write", "decide", "erase", "admin")


@dataclass(frozen=True, slots=True)
class DeviceTool:
    name: str
    capability: str
    # A second capability the device must hold too (a write that answers with the record it wrote).
    also: str | None = None
    offline: Offline = Offline.NONE

    @property
    def capability_class(self) -> str:
        return self.capability.rsplit(":", 1)[-1]


DEVICE_TOOLS: Final[Mapping[str, DeviceTool]] = {
    tool.name: tool
    for tool in (
        DeviceTool("get_priorities", "companion:priorities:read"),
        DeviceTool(
            "set_priorities", "companion:priorities:write", also="companion:priorities:read"
        ),
    )
}

# The reasons a tool is not on a device. The unreviewed rooms are taken one room at a time: a tool
# moves into `DEVICE_TOOLS` with its row, its grant test and its entry in the contract baseline.
DENIED_SCOPE: Final = (
    "Needs a scope no device holds (communications:deliver, ai:run, automation:run)."
)
PHOTO_BYTES: Final = "Photos go through the multipart photo routes, never through the gateway."
UNREVIEWED: Final = "Not reviewed for devices yet; reviewed with its room, one room at a time."

_DENIED_SCOPE_TOOLS: Final = (
    "begin_communication_delivery",
    "record_communication_delivery",
    "list_ai_steps",
    "start_ai_step",
    "report_ai_step_result",
    "start_automation_run",
    "record_automation_results",
)

_PHOTO_TOOLS: Final = (
    "add_journal_photo",
    "get_journal_photo",
    "update_journal_photo",
    "trash_journal_photo",
    "restore_journal_photo",
)

_UNREVIEWED_CONTACTS: Final = (
    "list_contacts",
    "get_contact_context",
    "list_task_contacts",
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
)

_UNREVIEWED_JOURNAL: Final = (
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
)

_UNREVIEWED_CONTROL: Final = (
    "list_assistant_activity",
    "list_connections",
    "revoke_connection",
    "get_memory_status",
    "set_memory_settings",
    "exclude_from_memory",
    "list_recent_changes",
    "get_ai_usage",
)

_UNREVIEWED_SHOPPING: Final = (
    "list_shopping_lists",
    "get_shopping_list",
    "create_shopping_list",
    "update_shopping_list",
    "add_shopping_items",
    "update_shopping_item",
    "set_shopping_item_purchased",
    "set_shopping_items_purchased",
)

_UNREVIEWED_WORK: Final = (
    "list_trash",
    "move_to_trash",
    "restore_from_trash",
    "link_external_reference_to_task",
    "unlink_external_reference_from_task",
    "list_task_external_references",
    "search",
    "recall_memory",
    "set_license_key",
    "show_work_changes",
    "get_today_brief",
    "reschedule_tasks",
    "get_review_queue",
    "review_tasks",
    "create_tasks",
    "reorder_work_board_column",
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
    "list_tasks",
    "get_work_board",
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
    "set_ai_plan",
    "get_ai_plan",
    "approve_ai_plan",
    "run_ai_plan",
    "cancel_ai_step_run",
    "review_ai_step_result",
    "get_ai_step_run",
    "list_automations",
    "get_automation",
    "save_automation",
    "approve_automation",
    "get_automation_report",
    "mark_automation_report_seen",
    "export_automation_report_html",
    "list_suggestions",
    "get_suggestion",
    "decide_suggestions",
    "approve_suggestion_group",
    "undo_suggestion",
)

_UNREVIEWED_START: Final = (
    "get_start",
    "list_ready_conversations",
    "save_ready_conversation",
    "start_ready_conversation",
    "skip_ready_conversation",
    "get_review",
    "get_review_card",
    "answer_review",
    "update_review_settings",
    "suspend_review_card",
)

_UNREVIEWED_COMMUNICATIONS: Final = (
    "get_communications",
    "get_communication_item",
    "save_communication_items",
    "save_communication_draft",
    "set_communication_context",
    "record_communication_review",
    "poll_communications",
    "decide_communication_draft",
)

_UNREVIEWED_LIBRARY: Final = (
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
)


NOT_ON_DEVICES: Final[Mapping[str, str]] = {
    **dict.fromkeys(_DENIED_SCOPE_TOOLS, DENIED_SCOPE),
    **dict.fromkeys(_PHOTO_TOOLS, PHOTO_BYTES),
    **dict.fromkeys(
        (
            *_UNREVIEWED_CONTACTS,
            *_UNREVIEWED_JOURNAL,
            *_UNREVIEWED_CONTROL,
            *_UNREVIEWED_SHOPPING,
            *_UNREVIEWED_WORK,
            *_UNREVIEWED_START,
            *_UNREVIEWED_COMMUNICATIONS,
            *_UNREVIEWED_LIBRARY,
        ),
        UNREVIEWED,
    ),
}
