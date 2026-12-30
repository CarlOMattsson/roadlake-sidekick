"""Small structured MCP result models and compatible text content."""

import copy
import functools
import json
from collections.abc import Mapping, Sequence
from typing import cast
from uuid import uuid4

import pydantic_core
from fastmcp.tools import ToolResult
from mcp.types import TextContent
from pydantic import BaseModel
from pydantic.json_schema import JsonSchemaMode

from sidekick.checkins.domain.instruments import InvalidAnswerError
from sidekick.journal.domain.photo_format import PhotoRefusedError
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.mcp.correlation import request_correlation_id
from sidekick.mcp.text import flat
from sidekick.shared.errors.core import (
    CLIENT_INPUT_ERRORS,
    FieldValidationError,
    SidekickError,
    SidekickErrorReason,
)
from sidekick.triage.domain.errors import RowsStoppedError

# One fixed English sentence per closed SidekickError reason, appended to the error text.
REASON_ADVICE: dict[SidekickErrorReason, str] = {
    "stale_version": "Re-read the record and retry with its current version.",
    "not_before_after_due": (
        "Set the earliest start no later than the due date, or change the due date as well."
    ),
    "not_completed": "Only a completed task can be reopened.",
    "not_an_ambition": (
        "Only an open task that does not repeat can be kept as an ambition; "
        "choose another decision for the others."
    ),
    "repeating_not_reversible": (
        "Done on a repeating task cannot be undone exactly. Complete it with complete_task "
        "if the user wants that."
    ),
    "ai_run_active": (
        "An AI step of this task is still running. Cancel the run or wait for it to report."
    ),
    "changed_since_decision": (
        "The task changed after the decision, so nothing was undone. Read it again."
    ),
    "nul_character": "Remove the NUL (\\u0000) character from the text and retry.",
    "plan_changed": "The plan changed. Read it again with get_ai_plan and use its current digest.",
    "plan_not_approved": (
        "The owner has not approved this plan. Ask them to approve it in the Work room."
    ),
    "step_not_ready": (
        "That step is not ready: an earlier step is open, a run is active or waits for the "
        "owner, or its attempts are used. Check list_ai_steps."
    ),
    "run_not_open": "That run is not in a state this applies to. Read it with get_ai_step_run.",
    "ai_limit_reached": "A daily or per-step limit for AI runs was reached; try again later.",
    "ai_runner_off": (
        "Running AI steps on the server is off, or this step needs something the server "
        "cannot give (a local model, web tools). Ask the owner to run it in Claude Code."
    ),
    "app_only": ("This is done in the Sidekick app by the owner, not through a model call."),
    "automation_changed": (
        "The automation changed after the owner was shown it. Read it again with "
        "get_automation and approve its current digest."
    ),
    "automation_not_active": (
        "The automation is a draft, paused or archived. Only the owner starts it again, in the app."
    ),
    "automation_not_approved": (
        "The owner has not approved this automation. Ask them to approve it in the app."
    ),
    "automation_changed_since_approval": (
        "The automation changed after the owner approved it, so it does not run. Ask the owner "
        "to approve it again in the app."
    ),
    "automation_other_runner": (
        "This automation is meant for another runner than the one that asked. Ask the owner "
        "which runner it should have."
    ),
    "suggestion_same_session": (
        "A suggestion is not decided in the session that ran its automation. Ask the owner to "
        "decide it in the app, or decide it from another conversation."
    ),
    "suggestion_not_pending": (
        "That suggestion no longer waits for a decision (decided, expired or still being "
        "checked). Read it again with get_suggestion."
    ),
    "suggestion_undo_refused": (
        "Only an applied suggestion whose record is unchanged and not in the trash is undone. "
        "Use the trash for the record itself."
    ),
    "suggestion_group_refused": (
        "The group changed or is no longer all high-confidence, so none of it was approved. "
        "Read the groups again with list_suggestions."
    ),
    "context_reference_only": (
        "This source is kept as a reference only. Write your own words in the matter's note and "
        "title instead; the owner can switch on temporary context for Gmail or Outlook."
    ),
    "context_full": (
        "The matter already holds five context rows. Replace one with its context_id, or clear "
        "one, then write again."
    ),
    "approval_invalid": (
        "The owner's approval does not hold: there is none, it is older than 24 hours, or the "
        "draft is not the one that was approved. Send nothing and save no draft at the service; "
        "ask the owner to approve it in the app."
    ),
    "delivery_live": (
        "An earlier attempt at this draft is not known to have failed. Send nothing and save no "
        "draft; check the source and report that attempt with record_communication_delivery."
    ),
    "matter_resolved": (
        "The matter is resolved, so no reply to it is approved, sent or saved as a draft. The "
        "owner reopens it first."
    ),
    "client_update_required": (
        "This app cannot show all of what is being approved: a reply with attachments or one to "
        "be saved as a draft, or an automation that reads the priorities. The owner updates the "
        "app and approves there."
    ),
    "tier_full": (
        "That tier already holds three priorities. Ask the owner which one should give way, then "
        "write again with replaces_id, or move or remove one first."
    ),
    "contact_not_in_not_now": (
        "A person cannot be linked from the Not now tier. Link an area, project or process, or "
        "leave the priority as free text."
    ),
    "link_not_found": (
        "The linked area, project, process or contact was not found. Search for it and use its id."
    ),
    "library_off": (
        "Ask the owner whether to turn it on, then call update_library_settings with enabled true."
    ),
    "library_page_exists": (
        "Another page has that title. Read it with get_library_page and save it with its id and "
        "version, or choose another title."
    ),
    "library_taken": (
        "Another source has the same address, or another page the same title, so this one cannot "
        "come back. Change or trash the other one first."
    ),
    "library_item_processed": ("That source already has a text. Read it with get_library_item."),
    "fact_already_decided": "That fact was already accepted or rejected. List the facts again.",
    "answer_too_old": "An answer is accepted for at most 30 days.",
    "answer_not_changeable": (
        "Only the latest answer on a card can be changed, and only on the day it was given."
    ),
    "not_shared": (
        "The owner has not shared this with Claude. Only the owner can turn it on, on the phone or "
        "with the switch in the app."
    ),
    "consent_changed": "The consent this was made under has ended. Read again before retrying.",
    "held": "Restored health data waits for the owner's answer on the phone. Do not retry.",
    "review_off": (
        "Ask the owner whether to turn it on, then call update_review_settings with enabled true."
    ),
    "ai_budget_reached": (
        "The spending cap of the task or of the month is reached, so the step was not run."
    ),
    "triage_not_open": (
        "The triage run or the row is not waiting for this. Read get_triage_run again."
    ),
    "triage_task_changed": ("The task changed after it was investigated, so nothing was written."),
    "triage_row_changed": "The row changed. Read the chapter again and decide on what it shows.",
    "triage_question": "The row is a question: the owner answers it by choosing what to do.",
    "triage_merge_unavailable": (
        "The task to merge into is closed, gone or itself being merged, so nothing was written."
    ),
    "triage_group_changed": (
        "The group is not as it was offered, so nothing was approved. Read the chapter again."
    ),
    "own_device": (
        "A device does not revoke itself. Revoke it from another device or from Claude, "
        "or unpair it in its own settings."
    ),
    "run_session": (
        "This session has run an automation or an AI step. Start a new conversation or restart "
        "Claude Desktop."
    ),
    "trash_changed": (
        "The trash changed since it was listed, so nothing was emptied. Read the trash again "
        "and confirm the empty with the new list."
    ),
}

# A stale version on a named record: the spoken first line names it and says what to do.
_STALE_SUBJECT_TEXT: dict[str, str] = {
    "shopping_item": "{name} changed (bought in the app?). Re-read the list and retry.",
    "task": "{name} changed. Re-read the task and retry.",
}
_SUBJECT_CHARS = 60

_ERROR_MESSAGES = {
    "unauthorized": "Authentication required.",
    "forbidden": "You do not have access to that.",
    "validation_error": "Request validation failed.",
    "photo_refused": "That photo was refused.",
    "library_off": "The reading library is off.",
    "review_off": "Repetition is off.",
    "library_refused": "The library refused that.",
    "markdown_refused": "That text cannot be stored.",
    "not_found": "I could not find that. Check the name or search again.",
    "conflict": "That changed in the meantime.",
    "idempotency_conflict": "That request key was already used with different data.",
    "unavailable": "Service unavailable.",
    "internal_error": "Request failed.",
}

# A domain code that a caller knows by its general name here.
_CODE_ALIASES = {"invalid_answer": "validation_error"}

_SPOKEN_NAME_LIMIT = 3
_SPOKEN_NAME_CHARS = 60


def spoken_names(names: Sequence[str], total: int) -> str:
    """Up to three names for the summary line: "A, B and C", or "A, B and 2 more" when more exist.

    `total` is how many items the names stand for; items beyond the names are counted as more.
    Each name is flattened and cut, so it stays on the one summary line. Returns "" for no names.
    """

    shown = [flat(name, limit=_SPOKEN_NAME_CHARS) for name in names[:_SPOKEN_NAME_LIMIT]]
    if not shown:
        return ""
    more = total - len(shown)
    if more > 0:
        return f"{', '.join(shown)} and {more} more"
    if len(shown) == 1:
        return shown[0]
    return f"{', '.join(shown[:-1])} and {shown[-1]}"


# Block 2 (the compact JSON) is left out above this size, so a very large result does not
# double the text the model is given. structuredContent is unchanged either way.
_TEXT_JSON_LIMIT = 30_000
_LARGE_RESULT_NOTE = (
    "Full data is in structuredContent; narrow the request (filters, limit) to get it as text."
)


@functools.cache
def _cached_output_schema(model: type[BaseModel], mode: JsonSchemaMode) -> dict[str, object]:
    return model.model_json_schema(mode=mode)


def output_schema(
    model: type[BaseModel], *, mode: JsonSchemaMode = "validation"
) -> dict[str, object]:
    """Return a private copy of the memoised JSON Schema for a tool's output model.

    The copy keeps callers from mutating the cached schema shared by later tool builds.
    """

    return copy.deepcopy(_cached_output_schema(model, mode))


def _without_empty(value: object) -> object:
    """Return a copy of a JSON-compatible value without keys whose value is None or ``[]``.

    The rule applies recursively to dicts and to dicts inside lists. Other values, including
    ``0``, ``""``, ``False`` and ``{}``, are kept, so id, version and status stay when they have
    values.
    """

    if isinstance(value, dict):
        mapping = cast(dict[str, object], value)
        return {
            key: _without_empty(item)
            for key, item in mapping.items()
            if item is not None and item != []
        }
    if isinstance(value, list):
        return [_without_empty(item) for item in cast(list[object], value)]
    return value


def result(
    structured_content: Mapping[str, object],
    text: str,
    *,
    text_json: Mapping[str, object] | None = None,
) -> ToolResult:
    """Return structured content plus two text blocks for model clients.

    Model clients such as claude.ai only see text blocks. Block 1 is the summary line and
    block 2 is the compact JSON of the result, so the model sees the ids. ``text_json`` replaces
    ``structured_content`` in block 2 for tools whose content must stay out of the text (for
    example Journal text); ``structured_content`` itself is unchanged. The JSON is serialized the
    way FastMCP serializes structured content (pydantic ``to_jsonable_python``), then keys whose
    value is None or an empty list are left out of block 2 (see ``_without_empty``), before
    compact encoding.
    """

    payload = structured_content if text_json is None else text_json
    serialized = json.dumps(
        _without_empty(pydantic_core.to_jsonable_python(payload)),
        ensure_ascii=False,
        separators=(",", ":"),
        default=str,
        sort_keys=False,
    )
    if len(serialized) > _TEXT_JSON_LIMIT:
        return ToolResult(
            structured_content=structured_content,
            content=[TextContent(type="text", text=f"{text}\n{_LARGE_RESULT_NOTE}")],
        )
    return ToolResult(
        structured_content=structured_content,
        content=[
            TextContent(type="text", text=text),
            TextContent(type="text", text=serialized),
        ],
    )


def card_result(structured_content: Mapping[str, object], text: str) -> ToolResult:
    """Return structured content for an app card with one short text block for the model.

    The card renders `structured_content`, which is unchanged. The model gets only `text`, a
    one-line summary built with `card_text`, so it does not copy the list back into the chat.
    No JSON block is added, because that block would repeat the whole result.
    """

    return ToolResult(
        structured_content=structured_content,
        content=[TextContent(type="text", text=text)],
    )


def error_result(error: Exception) -> ToolResult:
    """Return a bounded MCP error without exposing exception details."""

    if isinstance(error, CLIENT_INPUT_ERRORS):
        code = "validation_error"
    else:
        code = getattr(error, "code", "internal_error")
        code = _CODE_ALIASES.get(code, code)
        if code not in _ERROR_MESSAGES:
            code = "internal_error"
    message = _ERROR_MESSAGES[code]
    # A SidekickError reason is a closed value with fixed advice, never the exception's text.
    reason: SidekickErrorReason | None = error.reason if isinstance(error, SidekickError) else None
    if reason is not None:
        # "Not shared" is not about a change in the meantime, whatever its status code.
        headline = "Not shared." if reason == "not_shared" else message
        message = f"{headline} {REASON_ADVICE[reason]}"
        if (
            isinstance(error, SidekickError)
            and reason == "stale_version"
            and error.subject
            and error.subject_kind in _STALE_SUBJECT_TEXT
        ):
            name = flat(error.subject, limit=_SUBJECT_CHARS)
            message = _STALE_SUBJECT_TEXT[error.subject_kind].format(name=name)
    if isinstance(error, PhotoRefusedError):
        # A closed word that names the rule (for example `carries_metadata`), never a value.
        message = f"{message} Reason: {error.refusal.value}"
    if isinstance(error, LibraryRefusedError):
        # As above: a closed word such as `url_invalid`, never the text that was refused.
        message = f"{message} Reason: {error.refusal}"
    if isinstance(error, InvalidAnswerError):
        # The instrument's own questions and scales, never a key or a value that was sent.
        message = (
            f"{message} Fields: answers takes one or more of {', '.join(error.allowed)} "
            "(whole numbers)."
        )
    if isinstance(error, FieldValidationError):
        # The rows hold field names and fixed words, never a value, so the caller can correct them.
        message = f"{message} Fields: {'; '.join(error.rows)}"
    current_version = error.current_version if isinstance(error, SidekickError) else None
    if current_version is not None:
        message = f"{message} It is at version {current_version} now."
    structured_content: dict[str, object] = {
        "code": code,
        "message": message,
        # The id of the request being answered, so the reply matches its log lines. Outside a
        # request (a unit test, a worker) there is none and a fresh one is issued.
        "correlation_id": request_correlation_id() or uuid4().hex,
    }
    if reason is not None:
        structured_content["reason"] = reason
    if isinstance(error, RowsStoppedError) and error.stopped:
        # Row ids and fixed codes, never any text of a row.
        structured_content["stopped_rows"] = [
            {"item_id": str(item_id), "why": why} for item_id, why in error.stopped
        ]
    if current_version is not None:
        # A bare number, so the caller can read once and retry at it; never any text of the record.
        structured_content["current_version"] = current_version
    return ToolResult(
        structured_content=structured_content,
        content=[TextContent(type="text", text=message)],
        is_error=True,
    )
