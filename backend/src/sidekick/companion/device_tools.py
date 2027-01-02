"""The reviewed list of MCP tools a paired device may call, and those it may not (ADR-016).

A device never names an arbitrary tool. `DEVICE_TOOLS` is one row per tool a device may call: the
device capability that opens it, an optional second capability, and what the phone does with the
call when no network answers. The server registers one route per row
(`POST /companion/v1/tools/<name>`, `sidekick.api.companion_tools`), so a name that is not a row
is a 404 before anything runs. Every other tool is in `NOT_ON_DEVICES` with the reason, and a
test fails for a tool that is in neither or in both, so a new tool cannot reach a phone by being
added to the server. The scopes a call holds are the tool's required ones (`TOOL_SCOPES`) and, of
the ones it only may use, those whose room the device holds a capability for
(`OPTIONAL_SCOPE_CAPABILITY`), minus `NEVER_ON_DEVICES`.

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
        DeviceTool("list_ready_conversations", "companion:ready:read"),
        DeviceTool("save_ready_conversation", "companion:ready:write", also="companion:ready:read"),
        DeviceTool("skip_ready_conversation", "companion:ready:write", also="companion:ready:read"),
        DeviceTool(
            "start_ready_conversation", "companion:ready:write", also="companion:ready:read"
        ),
        # Today's pace is Start's own state: the write right on Start the phone already holds
        # (`start:write`), and the answer is what the Start view shows.
        DeviceTool("set_day_pace", "companion:ready:write", also="companion:start:read"),
        # Contacts. A read that names a Contact's projects or tasks also needs the capability that
        # reads them, and a link names the capability that reads the record it links to: the
        # scopes the tool holds come from its own table, the device's rights are named here.
        DeviceTool("list_contacts", "companion:contacts:read"),
        DeviceTool("get_contact_context", "companion:contacts:read", also="companion:tasks:read"),
        DeviceTool("list_task_contacts", "companion:contacts:read", also="companion:tasks:read"),
        DeviceTool("create_contact", "companion:contacts:write", also="companion:contacts:read"),
        DeviceTool("update_contact", "companion:contacts:write", also="companion:contacts:read"),
        DeviceTool("archive_contact", "companion:contacts:write", also="companion:contacts:read"),
        DeviceTool("restore_contact", "companion:contacts:write", also="companion:contacts:read"),
        DeviceTool("add_contact_alias", "companion:contacts:write", also="companion:contacts:read"),
        DeviceTool(
            "remove_contact_alias", "companion:contacts:erase", also="companion:contacts:read"
        ),
        DeviceTool(
            "link_contact_to_project", "companion:contacts:write", also="companion:tasks:read"
        ),
        DeviceTool(
            "unlink_contact_from_project", "companion:contacts:erase", also="companion:tasks:read"
        ),
        DeviceTool("link_contact_to_task", "companion:contacts:write", also="companion:tasks:read"),
        DeviceTool(
            "unlink_contact_from_task", "companion:contacts:erase", also="companion:tasks:read"
        ),
        # Control: what changed, the assistant's activity, memory and the AI budget. Turning a
        # memory domain off deletes its documents (erase); a connection can only be revoked, never
        # created or widened, and listing and revoking share one admin capability.
        DeviceTool("list_recent_changes", "companion:control:read"),
        DeviceTool("show_work_changes", "companion:control:read", also="companion:tasks:read"),
        DeviceTool(
            "list_assistant_activity", "companion:control:read", also="companion:tasks:read"
        ),
        DeviceTool("get_memory_status", "companion:control:read"),
        DeviceTool("get_ai_usage", "companion:control:read"),
        # Whether a write this device sent without an answer was recorded. The key it asks about is
        # the `Idempotency-Key` header, as for a write. It is a change report, so it sits with the
        # Control reads and adds no capability. The row opens no record: the call holds the read
        # scope of the write's room only when the device holds that room's capability, so a phone
        # without the Journal capability gets no answer about a journal write, and the owner's id
        # bounds the lookup, so another owner's key is `unknown`.
        DeviceTool("get_operation_status", "companion:control:read"),
        DeviceTool("exclude_from_memory", "companion:memory:write"),
        DeviceTool("set_memory_settings", "companion:memory:erase", also="companion:control:read"),
        DeviceTool("list_connections", "companion:connections:admin"),
        DeviceTool("revoke_connection", "companion:connections:admin"),
        # Automations. Approving is the owner's decision (a decide capability of its own) and
        # needs the read capability to show the spec it approves; it holds the write scope of an
        # effect the automation may propose only when the device holds that room's capability.
        # Running one is never a row: `automation:run` is in `NEVER_ON_DEVICES`.
        DeviceTool("list_automations", "companion:automations:read"),
        DeviceTool("get_automation", "companion:automations:read"),
        DeviceTool(
            "save_automation", "companion:automations:write", also="companion:automations:read"
        ),
        DeviceTool(
            "approve_automation",
            "companion:automations:decide",
            also="companion:automations:read",
        ),
        DeviceTool("get_automation_report", "companion:automations:read"),
        # Marking the report seen takes no ticket. The gateway tells the server its caller is the
        # owner's own app, which is what that tool asks for (`OwnerDecisionsFromTheApp`).
        DeviceTool(
            "mark_automation_report_seen",
            "companion:automations:write",
            also="companion:automations:read",
        ),
        # Work structure: Domains, Processes, Projects, tags and saved views. They reuse the
        # capabilities the phone's own Work routes already hold: reading is `companion:tasks:read`
        # (the hierarchy with its tasks and steps reads the tasks too), writing is
        # `companion:work:write` with the read capability, because each write answers with the
        # record it wrote. Archiving is a change of status or a saved view's own archive, never a
        # deletion.
        DeviceTool("get_work_hierarchy", "companion:tasks:read"),
        DeviceTool("list_domains", "companion:tasks:read"),
        DeviceTool("get_domain", "companion:tasks:read"),
        DeviceTool("list_processes", "companion:tasks:read"),
        DeviceTool("get_process", "companion:tasks:read"),
        DeviceTool("list_projects", "companion:tasks:read"),
        DeviceTool("get_project", "companion:tasks:read"),
        DeviceTool("list_tags", "companion:tasks:read"),
        DeviceTool("list_saved_work_views", "companion:tasks:read"),
        DeviceTool("create_domain", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_domain", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("create_process", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_process", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("create_project", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_project", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("create_saved_work_view", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_saved_work_view", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("archive_saved_work_view", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("restore_saved_work_view", "companion:work:write", also="companion:tasks:read"),
        # Work: the Status board, the actions of a Step, and the batches of Tasks. They work on
        # Tasks, so the capability that reads Tasks is the row's second one, and the writes are the
        # Work write capability the phone already has for creating and editing a Task. No row
        # changes a Project, a Domain or a Process, or runs an AI step.
        DeviceTool("get_work_board", "companion:tasks:read"),
        DeviceTool("list_step_actions", "companion:tasks:read"),
        DeviceTool("list_task_external_references", "companion:tasks:read"),
        DeviceTool("create_step_action", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_step_action", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("complete_step_action", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("reorder_step_actions", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("reorder_task_steps", "companion:work:write", also="companion:tasks:read"),
        DeviceTool(
            "reorder_work_board_column", "companion:work:write", also="companion:tasks:read"
        ),
        DeviceTool("create_tasks", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("review_tasks", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("reschedule_tasks", "companion:work:write", also="companion:tasks:read"),
        DeviceTool(
            "link_external_reference_to_task", "companion:work:write", also="companion:tasks:read"
        ),
        # The Steps of a Task, written one at a time. Taking an external reference off a Task is
        # the one destructive row and therefore an erase.
        DeviceTool("list_task_steps", "companion:tasks:read"),
        DeviceTool("create_task_step", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("update_task_step", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("complete_task_step", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("archive_task_step", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("restore_task_step", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("archive_step_action", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("restore_step_action", "companion:work:write", also="companion:tasks:read"),
        DeviceTool(
            "unlink_external_reference_from_task",
            "companion:work:erase",
            also="companion:tasks:read",
        ),
        # AI steps on a Task: the plan, the owner's approval of it and the review of a result.
        # Reading is `companion:tasks:read`, writing is `companion:work:write` and approving is the
        # owner's decision (`companion:work:decide`, with a ticket bound to the plan's digest). The
        # server's cost caps and the plan's digest check are the use cases' own. Starting a step
        # and reporting its result need `ai:run`, which is in `NEVER_ON_DEVICES`. Running the plan
        # on the server spends the owner's budget, so it is the owner's decision as well: it takes
        # a ticket bound to the plan's digest, the server's price, caps and daily starts apply, and
        # no `ai:run` is given to the device.
        DeviceTool("get_ai_plan", "companion:tasks:read"),
        DeviceTool("list_ai_steps", "companion:tasks:read"),
        DeviceTool("get_ai_step_run", "companion:tasks:read"),
        DeviceTool("set_ai_plan", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("approve_ai_plan", "companion:work:decide", also="companion:tasks:read"),
        DeviceTool("run_ai_plan", "companion:work:decide", also="companion:tasks:read"),
        DeviceTool("cancel_ai_step_run", "companion:work:write", also="companion:tasks:read"),
        DeviceTool("review_ai_step_result", "companion:work:write", also="companion:tasks:read"),
        # Journal: reading days, entries, sources, summaries and drafts, and the owner's own writing
        # (D-076: by hand, no AI). A write answers with the text it wrote, so it needs the read
        # capability as well, and a text that cannot be sent is kept encrypted on the phone. Putting
        # a draft aside or finishing it is a one-way change (destructive), so it is an erase.
        # Adding and reading a photo stay off the gateway: they carry the files, over the multipart
        # photo routes. Changing a caption and moving a photo to the trash or back carry none, so
        # they are rows, under the Journal's write capability like trashing an entry.
        DeviceTool("list_journal_entries", "companion:journal:read"),
        DeviceTool("get_journal_entry", "companion:journal:read"),
        DeviceTool("get_journal_day", "companion:journal:read"),
        DeviceTool("get_daily_journal_summary", "companion:journal:read"),
        DeviceTool("get_journal_source", "companion:journal:read"),
        DeviceTool("list_pending_journal", "companion:journal:read"),
        DeviceTool("get_journal_draft", "companion:journal:read"),
        DeviceTool(
            "create_journal_source",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "create_manual_journal_entry",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "write_journal_entry",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "update_journal_entry",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "set_daily_journal_summary",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "update_journal_draft",
            "companion:journal:write",
            also="companion:journal:read",
            offline=Offline.QUEUE_ENCRYPTED,
        ),
        DeviceTool(
            "reject_journal_draft", "companion:journal:erase", also="companion:journal:read"
        ),
        DeviceTool(
            "finalize_journal_draft", "companion:journal:erase", also="companion:journal:read"
        ),
        DeviceTool(
            "update_journal_photo", "companion:journal:write", also="companion:journal:read"
        ),
        DeviceTool("trash_journal_photo", "companion:journal:write", also="companion:journal:read"),
        DeviceTool(
            "restore_journal_photo", "companion:journal:write", also="companion:journal:read"
        ),
        # Shopping: the lists and their items. The watch holds `companion:shopping:read|write` for
        # the few routes it uses, so the gateway has capabilities of its own that it does not hold.
        # A write answers with the list, so it needs the read capability as well; adding items and
        # ticking one off wait in the phone's outbox.
        DeviceTool("list_shopping_lists", "companion:shoppinglist:read"),
        DeviceTool("get_shopping_list", "companion:shoppinglist:read"),
        DeviceTool(
            "create_shopping_list",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
        ),
        DeviceTool(
            "update_shopping_list",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
        ),
        DeviceTool(
            "add_shopping_items",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
            offline=Offline.QUEUE,
        ),
        DeviceTool(
            "update_shopping_item",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
        ),
        DeviceTool(
            "set_shopping_item_purchased",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
            offline=Offline.QUEUE,
        ),
        DeviceTool(
            "set_shopping_items_purchased",
            "companion:shoppinglist:write",
            also="companion:shoppinglist:read",
        ),
        # Repetition: the day's cards, the schedule and the settings. A card's two sides are library
        # text, so reading one also needs `companion:library:read`. A card is app-only (it is hidden
        # from the model), which a read capability does not name: opening one is the first half of
        # answering it, so it needs the capability that answers.
        DeviceTool("get_review", "companion:review:read"),
        DeviceTool("get_review_card", "companion:review:write", also="companion:library:read"),
        DeviceTool("answer_review", "companion:review:write", also="companion:review:read"),
        DeviceTool(
            "update_review_settings", "companion:review:write", also="companion:review:read"
        ),
        DeviceTool("suspend_review_card", "companion:review:write", also="companion:review:read"),
        # Search, memory and the overview read across rooms. Each answers only with the kinds of
        # record whose room the device holds a capability for (`OPTIONAL_SCOPE_CAPABILITY`), so a
        # phone paired for the journal alone finds nothing in Work. The row's own capability
        # (`companion:search:read`) opens the tool; it opens no room's records.
        DeviceTool("search", "companion:search:read"),
        DeviceTool("recall_memory", "companion:search:read"),
        DeviceTool("get_today_brief", "companion:search:read"),
        # Communications: reading the queue and a matter, saving matters and reply drafts. A draft
        # is saved as editing, ready for review or cancelled, never approved: approving is the
        # decision of the owner (`decide_communication_draft`, below), and sending is
        # `communications:deliver`, which no device holds. The reads also name the linked person,
        # task and project, each only when the device holds that room's capability.
        DeviceTool("get_communications", "companion:communications:read"),
        DeviceTool("get_communication_item", "companion:communications:read"),
        DeviceTool(
            "save_communication_items",
            "companion:communications:write",
            also="companion:communications:read",
        ),
        DeviceTool(
            "save_communication_draft",
            "companion:communications:write",
            also="companion:communications:read",
        ),
        # Library: the sources, the wiki pages, the library's settings and the facts kept from a
        # source. It uses the reading library's own capabilities (`companion:library:read|write`).
        # A write answers with the record, so it needs the read capability as well. Cleaning a
        # capture (`process_library_capture`) throws away the raw text for good, so it is an erase.
        # Deciding on the facts a source proposes is the owner's decision (a ticket bound to the
        # proposal); a yes makes a Repetition card, which is what that capability grants, so the
        # row's scopes include the Repetition write scope and no Repetition record is read or
        # changed beyond it. `capture_to_library` keeps its own route (the share sheet and its
        # encrypted outbox) and the vault export is a download, so neither is a row.
        DeviceTool("list_library", "companion:library:read"),
        DeviceTool("search_library", "companion:library:read"),
        DeviceTool("get_library_item", "companion:library:read"),
        DeviceTool("get_library_page", "companion:library:read"),
        DeviceTool("list_review_facts", "companion:library:read"),
        DeviceTool("save_to_library", "companion:library:write", also="companion:library:read"),
        DeviceTool("update_library_item", "companion:library:write", also="companion:library:read"),
        DeviceTool("save_library_page", "companion:library:write", also="companion:library:read"),
        DeviceTool(
            "update_library_settings", "companion:library:write", also="companion:library:read"
        ),
        DeviceTool(
            "propose_review_facts", "companion:library:write", also="companion:library:read"
        ),
        DeviceTool("trash_review_fact", "companion:library:write", also="companion:library:read"),
        DeviceTool(
            "process_library_capture", "companion:library:erase", also="companion:library:read"
        ),
        DeviceTool(
            "decide_review_facts", "companion:library:decide", also="companion:library:read"
        ),
        # Approving, withdrawing or reopening a reply draft is the owner's decision, a capability
        # of its own. The call takes the ticket the read of that matter hands the device, bound to
        # the device, the draft, the decision and the text the owner was shown. It hands the reply
        # over to nobody: the owner's connector sends it afterwards, with `communications:deliver`.
        DeviceTool(
            "decide_communication_draft",
            "companion:communications:decide",
            also="companion:communications:read",
        ),
    )
}

# The device capability that opens each application scope a tool only *may* use: the scopes in the
# `any_of` and `optional` columns of `TOOL_SCOPES` (the parts of an answer that need the read scope
# of another room, an argument that needs a write scope). The actor of a call holds such a scope
# only when the device holds the capability named here, so a phone paired for one room never reads
# another room's records through a tool of the first. A scope that is not listed is never granted
# this way: a room with no device capability yet has none. The scopes a
# tool requires are the row's own capabilities (`capability`, `also`) and need no entry. A room
# that is switched off takes its scopes away on top of this (`create_mcp_server`).
OPTIONAL_SCOPE_CAPABILITY: Final[Mapping[str, str]] = {
    "automation:read": "companion:automations:read",
    "communications:read": "companion:communications:read",
    "communications:write": "companion:communications:write",
    "contacts:read": "companion:contacts:read",
    "contacts:write": "companion:contacts:write",
    "journal:read": "companion:journal:read",
    "journal:write": "companion:journal:write",
    "library:read": "companion:library:read",
    "library:write": "companion:library:write",
    "priorities:read": "companion:priorities:read",
    "priorities:write": "companion:priorities:write",
    "projects:read": "companion:tasks:read",
    "projects:write": "companion:work:write",
    "review:read": "companion:review:read",
    "review:write": "companion:review:write",
    "shopping:read": "companion:shopping:read",
    "shopping:write": "companion:shopping:write",
    "tasks:read": "companion:tasks:read",
    "tasks:write": "companion:work:write",
}

# The reasons a tool is not on a device. The unreviewed rooms are taken one room at a time: a tool
# moves into `DEVICE_TOOLS` with its row, its grant test and its entry in the contract baseline.
DENIED_SCOPE: Final = (
    "Needs a scope no device holds (communications:deliver, ai:run, automation:run)."
)
HEALTH_ROUTES: Final = "Health data goes through the health routes, bound to the phone's consent."
PHOTO_BYTES: Final = "Photo files go through the multipart photo routes, never through the gateway."
WEB_ONLY: Final = "What is open in the owner's browser is asked by Claude, beside that browser."
FILE_EXPORT: Final = "A file for download in Claude's app; a phone has no download to give it to."
OWN_ROUTE: Final = (
    "The share sheet saves through its own route, which keeps the capture in the phone's "
    "encrypted outbox; the gateway would be a second way in."
)
UNREVIEWED: Final = "Not reviewed for devices yet; reviewed with its room, one room at a time."

_DENIED_SCOPE_TOOLS: Final = (
    "begin_communication_delivery",
    "record_communication_delivery",
    "start_ai_step",
    "report_ai_step_result",
    "start_automation_run",
    "record_automation_results",
)

_PHOTO_FILE_TOOLS: Final = (
    "add_journal_photo",
    "get_journal_photo",
)

_UNREVIEWED_WORK: Final = (
    "list_trash",
    "move_to_trash",
    "restore_from_trash",
    "set_license_key",
    "get_review_queue",
    "list_tasks",
    "get_work_agenda",
    "get_task",
    "create_task",
    "update_task",
    "complete_task",
    "restore_task",
    "list_suggestions",
    "get_suggestion",
    "decide_suggestions",
    "approve_suggestion_group",
    "undo_suggestion",
)

_UNREVIEWED_START: Final = ("get_start",)

_UNREVIEWED_COMMUNICATIONS: Final = (
    "set_communication_context",
    "record_communication_review",
    "poll_communications",
)

_UNREVIEWED_TRIAGE: Final = (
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
)

NOT_ON_DEVICES: Final[Mapping[str, str]] = {
    **dict.fromkeys(_DENIED_SCOPE_TOOLS, DENIED_SCOPE),
    **dict.fromkeys(_PHOTO_FILE_TOOLS, PHOTO_BYTES),
    "export_automation_report_html": FILE_EXPORT,
    "export_library_vault": FILE_EXPORT,
    "capture_to_library": OWN_ROUTE,
    "get_open_view": WEB_ONLY,
    # The phone writes and reads its health data on routes bound to its own consent (ADR-018).
    **dict.fromkeys(
        ("get_health", "record_check_in", "get_health_sharing", "set_health_sharing"),
        HEALTH_ROUTES,
    ),
    **dict.fromkeys(
        (
            *_UNREVIEWED_WORK,
            *_UNREVIEWED_START,
            *_UNREVIEWED_COMMUNICATIONS,
            *_UNREVIEWED_TRIAGE,
        ),
        UNREVIEWED,
    ),
}
