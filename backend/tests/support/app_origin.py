"""The request mark the Sidekick app puts on its calls, for tests that act as the app.

An owner's decision, such as approving a plan or an automation, is refused unless the request
carries this mark, so a test that makes such a call by name sends it the way the app does.
"""

from sidekick.mcp.change_source import APP_ORIGIN_META
from sidekick.mcp.journal_photo_tools import JOURNAL_PHOTO_TOOL_NAMES

APP_ORIGIN: dict[str, str] = {APP_ORIGIN_META: "app"}

OWNER_DECISIONS = frozenset(
    {
        "approve_ai_plan",
        "run_ai_plan",
        "approve_automation",
        "decide_communication_draft",
        "set_health_sharing",
    }
)

AUTOMATION_REPORT_APP_TOOLS = frozenset(
    {"mark_automation_report_seen", "export_automation_report_html"}
)

LIBRARY_AND_REVIEW_APP_TOOLS = frozenset(
    {
        "capture_to_library",
        "decide_review_facts",
        "get_review_card",
        "answer_review",
        "export_library_vault",
    }
)

# The owner's side of a triage run: each writes, and takes a ticket beside the app's mark.
TRIAGE_APP_TOOLS = frozenset(
    {"approve_triage_group", "decide_triage_item", "undo_triage_decision", "finish_triage_run"}
)

# Every tool the server refuses unless the request comes from the app: the decisions above, the
# Journal photo tools, which take or return the bytes of a photo, and the two report tools that move
# the owner's mark or hand a page to the app's download, and the owner's approval of a whole group
# of suggestions, the owner's revoking of a connection, and the open Communications room's poll,
# and the Library and Repetition calls that the app makes for the owner: the capture of a file's
# bytes, the owner's accepting of proposed facts, the review card and its answer, and the vault
# export, whose zip is handed to the app's download. And the owner's side of a triage run.
APP_ONLY_CALLS = (
    OWNER_DECISIONS
    | frozenset(JOURNAL_PHOTO_TOOL_NAMES)
    | AUTOMATION_REPORT_APP_TOOLS
    | frozenset(
        {
            "approve_suggestion_group",
            "revoke_connection",
            "poll_communications",
            "get_operation_status",
        }
    )
    | LIBRARY_AND_REVIEW_APP_TOOLS
    | TRIAGE_APP_TOOLS
)


def origin_for(tool: str) -> dict[str, str] | None:
    """The app's mark for a tool only the app may call, nothing for any other tool."""

    return APP_ORIGIN if tool in APP_ONLY_CALLS else None
