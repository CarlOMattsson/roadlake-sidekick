"""The scopes each curated MCP tool needs, in one table the tool reference is generated from.

The server enforces scopes in the application use cases (`Actor.require`) and, for the reply of a
write tool, in `sidekick.mcp.reply_scopes`. This module names them per tool so that
`docs/reference/mcp` does not carry a hand-written copy:

- `requires`: every one of these scopes, or the call is refused. The read scope of a write tool's
  reply is not typed here; it comes from `WRITE_REPLY_READ_SCOPES`, which the server enforces.
- `any_of`: at least one of these, because the tool works per kind of record and answers with the
  kinds the session can read (search, memory, trash). The sets come from the mappings the use cases
  use (`search.domain.KIND_SCOPE`, `memory.application.recall.KIND_READ_SCOPE`,
  `lifecycle.application.service.READ_SCOPES`), not from a copy.
- `optional`: extra scopes that widen the answer (a part is left out without them) or that some
  arguments need (linking contacts to a task needs `contacts:write`).

A contract test requires every tool in `contracts/mcp-tools.generated.json` to be in the table, and
`tests/contract/test_mcp_tool_scope_table.py` calls every tool against a real server and checks the
table against what the server refuses.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final

from sidekick.connections.service import CONNECTIONS_SCOPE
from sidekick.lifecycle.application.service import CHANGE_SCOPES, READ_SCOPES, WRITE_SCOPES
from sidekick.mcp.reply_scopes import WRITE_REPLY_READ_SCOPES
from sidekick.memory.application.recall import KIND_READ_SCOPE as MEMORY_READ_SCOPE
from sidekick.memory.application.settings import DOMAIN_WRITE_SCOPE
from sidekick.search.domain import KIND_SCOPE as SEARCH_SCOPE


@dataclass(frozen=True, slots=True)
class ToolScopes:
    requires: tuple[str, ...] = ()
    any_of: tuple[str, ...] = ()
    optional: tuple[str, ...] = ()

    def everything(self) -> frozenset[str]:
        """Every scope the table names for the tool; a session with all of them is never refused."""
        return frozenset((*self.requires, *self.any_of, *self.optional))


def _sorted(scopes: Iterable[str]) -> tuple[str, ...]:
    return tuple(sorted(set(scopes)))


def _tools(scopes: ToolScopes, *names: str) -> dict[str, ToolScopes]:
    return dict.fromkeys(names, scopes)


_JOURNAL_RELATED_READS: Final = ("contacts:read", "projects:read", "tasks:read")
_COMMUNICATION_LINK_READS: Final = _sorted((*_JOURNAL_RELATED_READS, "priorities:read"))
_PRIORITY_LINK_READS: Final = ("contacts:read", "projects:read", "tasks:read")

# What each tool needs for itself. A write tool's reply scope is added by `_with_reply_scope`.
_OWN_SCOPES: Final[Mapping[str, ToolScopes]] = {
    # Work: Tasks. Their reply and listing name the Project, so `projects:read` comes with them.
    "get_task": ToolScopes(("projects:read", "tasks:read")),
    # The Task rows carry the board's tier for a session that may read the board.
    "list_tasks": ToolScopes(("projects:read", "tasks:read"), optional=("priorities:read",)),
    "create_task": ToolScopes(("projects:read", "tasks:write"), optional=("contacts:write",)),
    **_tools(
        ToolScopes(("projects:read", "tasks:write")), "create_tasks", "update_task", "complete_task"
    ),
    **_tools(
        ToolScopes(("tasks:write",)),
        "reschedule_tasks",
        "review_tasks",
        "restore_task",
        "reorder_work_board_column",
    ),
    # The queue names each Task's Project and Domain only for a session that may read them.
    "get_review_queue": ToolScopes(("tasks:read",), optional=("priorities:read", "projects:read")),
    "get_work_agenda": ToolScopes(("tasks:read",), optional=("priorities:read",)),
    # The card reads each record it was given; a task or a step needs `tasks:read` as well.
    "show_work_changes": ToolScopes(("projects:read",), optional=("tasks:read",)),
    # A card that waits on a Contact names it only for a session that may read Contacts.
    "get_work_board": ToolScopes(("tasks:read",), optional=("contacts:read",)),
    **_tools(
        ToolScopes(("tasks:read",)),
        "list_task_steps",
        "list_step_actions",
        "list_task_external_references",
        "list_assistant_activity",
    ),
    **_tools(
        ToolScopes(("tasks:write",)),
        "create_task_step",
        "update_task_step",
        "complete_task_step",
        "archive_task_step",
        "restore_task_step",
        "reorder_task_steps",
        "create_step_action",
        "update_step_action",
        "complete_step_action",
        "archive_step_action",
        "restore_step_action",
        "reorder_step_actions",
        "link_external_reference_to_task",
        "unlink_external_reference_from_task",
    ),
    # AI steps (ADR-011). `ai:run` is opt-in; the plan and the review need `tasks:write`.
    **_tools(ToolScopes(("tasks:read",)), "get_ai_plan", "get_ai_step_run", "get_ai_usage"),
    **_tools(
        ToolScopes(("tasks:write",)),
        "set_ai_plan",
        "approve_ai_plan",
        "review_ai_step_result",
        # ADR-012: the owner runs a step on the server and may stop any run.
        "run_ai_plan",
        "cancel_ai_step_run",
    ),
    "list_ai_steps": ToolScopes(any_of=("ai:run", "tasks:read")),
    "start_ai_step": ToolScopes(("ai:run",), optional=("contacts:read", "projects:read")),
    "report_ai_step_result": ToolScopes(("ai:run",)),
    # Automations (ADR-013). The owner's Claude reads and drafts them; approving needs the write
    # scope of every effect the automation may propose (`tasks:write` for `create_task`,
    # `contacts:write` for `create_contact`), checked against the stored spec.
    **_tools(ToolScopes(("automation:read",)), "list_automations", "get_automation"),
    "save_automation": ToolScopes(("automation:write",)),
    "approve_automation": ToolScopes(
        ("automation:write",), optional=("contacts:write", "priorities:read", "tasks:write")
    ),
    # The report: counts, ids and closed codes of the owner's automations. Marking it as seen moves
    # one cursor and shows nothing.
    **_tools(
        ToolScopes(("automation:read",)), "get_automation_report", "export_automation_report_html"
    ),
    "mark_automation_report_seen": ToolScopes(("automation:write",)),
    # The runner tools need `automation:run` and nothing else, so a routine's token reaches no
    # other part of Sidekick.
    **_tools(ToolScopes(("automation:run",)), "start_automation_run", "record_automation_results"),
    # Suggestions: reading shows a card's payload only with the read scope of its domain; an
    # approval, a group and an undo also need the write scope of the domain the card writes to.
    **_tools(
        ToolScopes(("automation:read",), optional=("contacts:read", "tasks:read")),
        "list_suggestions",
        "get_suggestion",
    ),
    **_tools(
        ToolScopes(("automation:write",), optional=("contacts:write", "tasks:write")),
        "decide_suggestions",
        "approve_suggestion_group",
        "undo_suggestion",
    ),
    # Triage runs: the assistant proposes (`tasks:propose` changes no Task), the owner decides in
    # the app. Names of Projects, Contacts and the priority flag need the read scope of their room.
    **_tools(
        ToolScopes(("tasks:propose", "tasks:read")), "start_triage_run", "submit_triage_verdicts"
    ),
    "get_triage_batch": ToolScopes(
        ("tasks:propose", "tasks:read"), optional=("contacts:read", "projects:read")
    ),
    "get_triage_run": ToolScopes(("tasks:read",), optional=("priorities:read", "tasks:write")),
    **_tools(
        ToolScopes(
            ("tasks:read",),
            optional=("contacts:read", "priorities:read", "projects:read", "tasks:write"),
        ),
        "get_triage_chapter",
        "get_triage_item",
    ),
    **_tools(
        ToolScopes(
            ("tasks:read", "tasks:write"),
            optional=("contacts:read", "priorities:read", "projects:read"),
        ),
        "decide_triage_item",
        "approve_triage_group",
        "undo_triage_decision",
        "finish_triage_run",
    ),
    "poll_changes": ToolScopes(
        optional=(
            "communications:read",
            "contacts:read",
            "journal:read",
            "library:read",
            "priorities:read",
            "projects:read",
            "shopping:read",
            "tasks:read",
        )
    ),
    # The instance's license key (D-081: offline signed license keys) is an administrative change
    # with a scope of its own.
    "set_license_key": ToolScopes(("license:write",)),
    # The owner's connections: seeing and ending the other credentials is administrative too.
    **_tools(ToolScopes((CONNECTIONS_SCOPE,)), "list_connections", "revoke_connection"),
    # Whether a write the app sent without an answer was recorded: the read scope of its room.
    "get_operation_status": ToolScopes(any_of=("communications:read", "journal:read")),
    # Work: Projects, Domains, Processes, tags and saved views. `include_tasks` lists the tasks and
    # steps under the nodes with the read scope of Tasks; a caller without `tasks:read` gets
    # forbidden for that call, not the nodes alone.
    "get_work_hierarchy": ToolScopes(("projects:read",), optional=("tasks:read",)),
    # A Project's detail carries the counts of its Tasks.
    "get_project": ToolScopes(("projects:read", "tasks:read")),
    **_tools(
        ToolScopes(("projects:read",)),
        "list_domains",
        "get_domain",
        "list_processes",
        "get_process",
        "list_projects",
        "list_tags",
        "list_saved_work_views",
    ),
    **_tools(
        ToolScopes(("projects:write",)),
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
    ),
    # Contacts.
    **_tools(ToolScopes(("contacts:read",)), "list_contacts"),
    **_tools(ToolScopes(("contacts:read", "projects:read", "tasks:read")), "get_contact_context"),
    **_tools(ToolScopes(("contacts:read", "tasks:read")), "list_task_contacts"),
    **_tools(
        ToolScopes(("contacts:write",)),
        "create_contact",
        "update_contact",
        "archive_contact",
        "restore_contact",
        "add_contact_alias",
        "remove_contact_alias",
    ),
    **_tools(
        ToolScopes(("contacts:write", "projects:read")),
        "link_contact_to_project",
        "unlink_contact_from_project",
    ),
    **_tools(
        ToolScopes(("contacts:write", "tasks:read")),
        "link_contact_to_task",
        "unlink_contact_from_task",
    ),
    # Journal.
    **_tools(
        ToolScopes(("journal:read",)),
        "list_journal_entries",
        "get_journal_entry",
        "get_daily_journal_summary",
        "get_journal_source",
        "list_pending_journal",
    ),
    # A draft names Projects, Tasks and Contacts in its catalogue, suggestions and proposals, each
    # only for a session that holds the read scope of that room.
    "get_journal_draft": ToolScopes(("journal:read",), optional=_JOURNAL_RELATED_READS),
    # The day also lists the Communications matters touched on it, when the session may read them.
    "get_journal_day": ToolScopes(
        ("journal:read",), optional=("communications:read", "priorities:read")
    ),
    **_tools(
        ToolScopes(("journal:write",), optional=_JOURNAL_RELATED_READS),
        "create_manual_journal_entry",
        "write_journal_entry",
        "update_journal_entry",
    ),
    **_tools(ToolScopes(("journal:write",)), "create_journal_source", "set_daily_journal_summary"),
    **_tools(
        ToolScopes(("journal:write",), optional=_JOURNAL_RELATED_READS),
        "update_journal_draft",
        "reject_journal_draft",
    ),
    # Journal photos (app-only): the reply of a write carries the stored record, like the others.
    "get_journal_photo": ToolScopes(("journal:read",)),
    **_tools(
        ToolScopes(("journal:write",)),
        "add_journal_photo",
        "update_journal_photo",
        "trash_journal_photo",
        "restore_journal_photo",
    ),
    **_tools(
        ToolScopes(("journal:write",), optional=(*_JOURNAL_RELATED_READS, "tasks:write")),
        "finalize_journal_draft",
    ),
    # Shopping. An item may name a gift recipient: naming one needs `contacts:read`, and the name
    # shows in an answer only to a session that holds it.
    "list_shopping_lists": ToolScopes(("shopping:read",)),
    "get_shopping_list": ToolScopes(("shopping:read",), optional=("contacts:read",)),
    **_tools(
        ToolScopes(("shopping:write",)),
        "create_shopping_list",
        "update_shopping_list",
        "set_shopping_item_purchased",
    ),
    **_tools(
        ToolScopes(("shopping:write",), optional=("contacts:read",)),
        "add_shopping_items",
        "update_shopping_item",
        "set_shopping_items_purchased",
    ),
    # Overview, search and memory: each answers with the parts the session can read.
    "get_today_brief": ToolScopes(
        optional=("journal:read", "priorities:read", "projects:read", "shopping:read", "tasks:read")
    ),
    # Start: each part needs the read scope of the room it shows; no part needs a scope of its own
    # yet, so the whole answer is optional parts.
    "get_start": ToolScopes(
        optional=(
            "automation:read",
            "communications:read",
            "contacts:read",
            "priorities:read",
            "projects:read",
            "review:read",
            "start:read",
            "tasks:read",
        )
    ),
    # Ready conversations are Start's own. Starting one reads each ingredient with the scope of
    # the room it comes from and leaves out the ones the session cannot read.
    "list_ready_conversations": ToolScopes(("start:read",)),
    "save_ready_conversation": ToolScopes(("start:write",)),
    "start_ready_conversation": ToolScopes(
        ("start:write",),
        optional=(
            "automation:read",
            "journal:read",
            "priorities:read",
            "shopping:read",
            "tasks:read",
        ),
    ),
    "skip_ready_conversation": ToolScopes(("start:write",)),
    "set_day_pace": ToolScopes(("start:write",)),
    # Communications: the matters and drafts are the room's own. The reads and the item save also
    # name the linked person, task and project, each only with the read scope of its room.
    **_tools(
        ToolScopes(("communications:read",), optional=_COMMUNICATION_LINK_READS),
        "get_communications",
        "poll_communications",
    ),
    # A matter's read also hands the app the proof for deciding on its drafts (`decision_entries`),
    # which only one who may write drafts is given.
    "get_communication_item": ToolScopes(
        ("communications:read",),
        optional=_sorted((*_COMMUNICATION_LINK_READS, "communications:write")),
    ),
    "save_communication_items": ToolScopes(
        ("communications:write",), optional=_COMMUNICATION_LINK_READS
    ),
    **_tools(
        ToolScopes(("communications:write",)),
        "save_communication_draft",
        "set_communication_context",
        "record_communication_review",
        "decide_communication_draft",
    ),
    # The hand-over of an approved reply and its outcome: opt-in, for the owner's own connector.
    **_tools(
        ToolScopes(("communications:deliver",)),
        "begin_communication_delivery",
        "record_communication_delivery",
    ),
    # Priorities: the owner's board. The reads and the write also name the linked area, project,
    # process, contact or task, each only with the read scope of its room.
    "get_priorities": ToolScopes(("priorities:read",), optional=_PRIORITY_LINK_READS),
    "set_priorities": ToolScopes(("priorities:write",), optional=_PRIORITY_LINK_READS),
    # Library: the sources, the wiki and the owner's switch.
    **_tools(
        ToolScopes(("library:read",)),
        "list_library",
        "search_library",
        "get_library_item",
        "get_library_page",
        "list_review_facts",
        "export_library_vault",
    ),
    **_tools(
        ToolScopes(("library:write",)),
        "save_to_library",
        "capture_to_library",
        "process_library_capture",
        "update_library_item",
        "save_library_page",
        "update_library_settings",
        "propose_review_facts",
        "trash_review_fact",
    ),
    # A yes makes a card, so it needs the write scope of both sides.
    "decide_review_facts": ToolScopes(("library:write", "review:write")),
    # Repetition: the counts and the schedule. A card's two sides are library text as well.
    "get_review": ToolScopes(("review:read",), optional=("library:read",)),
    "get_review_card": ToolScopes(("library:read", "review:read")),
    **_tools(
        ToolScopes(("review:write",), optional=("library:read",)),
        "answer_review",
        "update_review_settings",
        "suspend_review_card",
    ),
    # Health data: the scope opens the tool, the owner's consent decides the answer (ADR-018).
    **_tools(ToolScopes(("health:read",)), "get_health", "get_health_sharing"),
    **_tools(ToolScopes(("health:write",)), "record_check_in", "set_health_sharing"),
    "list_recent_changes": ToolScopes(optional=_sorted(CHANGE_SCOPES)),
    # What the browser workspace has open (ADR-019): any read scope of its rooms opens the tool, and
    # each record's title is read with the scope of its own room.
    "get_open_view": ToolScopes(
        any_of=("contacts:read", "projects:read", "tasks:read"),
    ),
    "search": ToolScopes(any_of=_sorted(SEARCH_SCOPE.values())),
    "recall_memory": ToolScopes(any_of=_sorted(MEMORY_READ_SCOPE.values())),
    "get_memory_status": ToolScopes(any_of=_sorted(MEMORY_READ_SCOPE.values())),
    "set_memory_settings": ToolScopes(any_of=_sorted(DOMAIN_WRITE_SCOPE.values())),
    "exclude_from_memory": ToolScopes(any_of=_sorted(DOMAIN_WRITE_SCOPE.values())),
    # The trash works per kind of record.
    "list_trash": ToolScopes(any_of=_sorted(READ_SCOPES)),
    "move_to_trash": ToolScopes(any_of=_sorted(WRITE_SCOPES)),
    "restore_from_trash": ToolScopes(any_of=_sorted(WRITE_SCOPES)),
}


def _with_reply_scope(name: str, own: ToolScopes) -> ToolScopes:
    """Adds the read scope the server demands for the reply of a write tool."""
    reply = WRITE_REPLY_READ_SCOPES.get(name)
    if reply is None or reply in own.requires:
        return own
    return ToolScopes(_sorted((*own.requires, reply)), own.any_of, own.optional)


TOOL_SCOPES: Final[Mapping[str, ToolScopes]] = {
    name: _with_reply_scope(name, own) for name, own in _OWN_SCOPES.items()
}


def describe(scopes: ToolScopes) -> str:
    """The scopes of one tool as a Markdown sentence."""

    def names(items: Iterable[str]) -> str:
        return ", ".join(f"`{item}`" for item in items)

    parts: list[str] = []
    if scopes.requires:
        parts.append(f"requires {names(scopes.requires)}")
    if scopes.any_of:
        parts.append(f"requires at least one of {names(scopes.any_of)}")
    if scopes.optional and (scopes.requires or scopes.any_of):
        parts.append(f"some arguments or parts of the answer also use {names(scopes.optional)}")
    elif scopes.optional:
        parts.append(
            f"requires no single scope; the answer holds only the parts "
            f"whose read scope the session has ({names(scopes.optional)})"
        )
    return "; ".join(parts) if parts else "none"
