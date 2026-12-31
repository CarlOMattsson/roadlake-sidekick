"""The reviewed list of MCP tools the browser workspace may call (ADR-019).

The page never names an arbitrary tool: `WEB_TOOLS` is one row per tool and the server registers
one route per row (`POST /tools/<name>`), so any other name is a 404 before anything runs. A row is
here because the Work room or the review of a triage run calls it. Sending a reply, running AI work
or an automation and administering the instance are never rows, and `WEB_SCOPES` holds no scope
that would let one of them run.

A call holds the scopes its tool names (`TOOL_SCOPES`), cut down to the ones of the session.

This module names tools only. It imports no server code.
"""

from __future__ import annotations

from typing import Final

_WORK_READS: Final = (
    "get_work_agenda",
    "get_work_board",
    "get_work_hierarchy",
    "get_review_queue",
    "get_task",
    "list_tasks",
    "list_task_steps",
    "list_step_actions",
    "list_task_external_references",
    "get_project",
    "get_domain",
    "list_domains",
    "get_process",
    "list_tags",
    "list_saved_work_views",
    "get_ai_plan",
    "get_ai_step_run",
    "list_contacts",
    "get_contact_context",
    "list_task_contacts",
    "search",
    "list_recent_changes",
)

_WORK_WRITES: Final = (
    "create_task",
    "update_task",
    "reschedule_tasks",
    "review_tasks",
    "reorder_work_board_column",
    "move_to_trash",
    "restore_from_trash",
    "create_task_step",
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
    "link_external_reference_to_task",
    "unlink_external_reference_from_task",
    # The owner's approval of a plan takes a ticket. Running it on the server spends money and is
    # not a row.
    "set_ai_plan",
    "approve_ai_plan",
    "cancel_ai_step_run",
    "review_ai_step_result",
    "update_project",
    "create_saved_work_view",
    "update_saved_work_view",
    "archive_saved_work_view",
    "restore_saved_work_view",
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

# The review of a triage run. The server counts a browser session as a desktop, so a chapter comes
# with its group and the group may be approved.
_TRIAGE: Final = (
    "get_triage_run",
    "get_triage_chapter",
    "get_triage_item",
    "decide_triage_item",
    "approve_triage_group",
    "undo_triage_decision",
    "finish_triage_run",
    "poll_changes",
)

WEB_TOOLS: Final[frozenset[str]] = frozenset((*_WORK_READS, *_WORK_WRITES, *_TRIAGE))
# In the order the routes are registered.
WEB_TOOL_ORDER: Final = (*_WORK_READS, *_WORK_WRITES, *_TRIAGE)
