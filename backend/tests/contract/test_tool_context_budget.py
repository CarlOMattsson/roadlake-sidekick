"""The model-visible MCP tool list stays inside a fixed context budget.

Every tool a host shows the model costs its name, description and inputSchema in the model's
context. The cost is estimated from the reviewed snapshot as characters divided by 3.5, the same
rough estimate used when the budget was set. App-only tools (`_meta.ui.visibility == ["app"]`)
are not shown to the model and are not counted. The ceiling is a guard against silent growth,
not a target: raise it only with a reviewed reason in the same change.

The outputSchema is deliberately NOT part of that token budget. The budget counts what every host
is certain to put in the model's context (name, description, inputSchema); a host may or may not
forward an outputSchema, and the model-visible ones are ~228 000 characters (~65 100 tokens by the
same estimate), several times the whole budget. Mixing them would hide growth in the part we
control. So the outputSchema of the model-visible tools has its own ceiling (OUTPUT_SCHEMA_CHAR_CAP,
the measured size, rounded up), which makes growth of what a host that does load it would pay a
reviewed decision too. Revisit by trimming schemas, not by raising the cap, when a host is known to
load them.

On failure the report lists every tool with its character counts for description, inputSchema
and outputSchema.
"""

import json

from tests.contract_counts import MCP_TOOLS_SNAPSHOT, app_only_tool_names

CHARS_PER_TOKEN = 3.5
# The budget covers the model-visible tools only, including the memory controls the owner must
# be able to reach by voice. A change to it is a reviewed decision, as the module docstring says.
# 2026-11-11: raised from 18 600 for `update_task`'s `recurrence` rule (the rule's own schema, about
# 130 tokens, so the owner can ask for "every week" on a Task) and the Process filter of
# `get_work_hierarchy`; measured 18 723, rounded up.
# 2026-11-11: raised to 18 850 for the 8-to-128-character bound on the `idempotency_key` of the five
# model-visible Contact write tools (about 54 tokens in all), the bound every other write tool has;
# measured 18 804, rounded up.
# 2026-11-13: raised to 19 350 for the owner's tags on Contacts and Journal entries: a `tags` input
# on `create_contact`, `update_contact`, `write_journal_entry` and `update_journal_entry`, and a
# `tags` and `tag_match` filter on `list_contacts` and `list_journal_entries` (about 450 tokens in
# all); measured 19 305, rounded up.
# 2026-11-13: raised to 19 450 for project progress (`tasks_total`, `tasks_done`) in
# `get_contact_context`, `changes.status` on `update_step_action` to reopen an Action, and the
# `order` of `list_journal_entries` (about 90 tokens in all); measured 19 392, rounded up.
# 2026-11-15: raised to 19 900 for going through many Tasks by voice: `get_review_queue` and
# `review_tasks` (about 445 tokens together, descriptions already shortened); measured 19 870,
# rounded up.
# 2026-11-15: raised to 20 050 for `restore_task`, the undo of archive (also of a review's
# archive), about 145 tokens; measured 20 015, rounded up. The owner allows up to 25 000 for this
# work; only what is measured is taken.
# 2026-11-15: raised to 20 150 for Ambitions (`changes.ambition` on `update_task`, the `ambitions`
# filter on `list_tasks`, the `ambition` review decision), about 90 tokens; measured 20 106,
# rounded up. No new tool and no new output field.
# 2026-11-16: raised to 22 600 for the seven model-visible AI Step tools (`set_ai_plan`,
# `get_ai_plan`, `list_ai_steps`, `start_ai_step`, `report_ai_step_result`,
# `review_ai_step_result`, `get_ai_step_run`) and `ai_possible` on `update_task`, about 2 400
# tokens, of which the plan's spec schema is about 700; measured 22 536, rounded up.
# `approve_ai_plan` is app-only and costs nothing here.
# 2026-11-16: raised to 23 350 for the `clear` parameter of the eight update tools (task, project,
# domain, process, step, action, contact, shopping item): a closed list of the fields that can be
# emptied, replacing null as the way to clear them, about 710 tokens in all; measured 23 313,
# rounded up.
# 2026-11-18: raised to 23 400 for `list_id` in the item of `update_shopping_item`
# (moving an item to another list), about 80 tokens; measured 23 394, rounded up.
# 2026-11-22: raised to 23 600 for the walk-through guide in the description of `get_review_queue`
# (638 characters, about 180 tokens, written once and reused by the `review_tasks_walkthrough`
# prompt); measured 23 574, rounded up.
# 2026-11-22: raised to 25 000 for the three model-visible automation tools (`list_automations`,
# `get_automation`, `save_automation`), about 1 400 tokens, of which `save_automation`'s `changes`
# (the spec, with its cadence) is about 1 000; measured 24 991 for the 84 model-visible tools,
# rounded up to 25 000, so the next addition asks for its own reviewed raise. `approve_automation`
# is app-only and costs nothing here.
# 2026-11-22: raised to 26 400 for the two runner tools (`start_automation_run`,
# `record_automation_results`), about 1 400 tokens, of which the `datapoints` and `suggestions`
# inputs of `record_automation_results` are about 1 000: closed kinds, sources and fields are what
# keeps a routine's input narrow; measured 26 382 for the 86 model-visible tools, rounded up.
# 2026-11-23: raised to 27 200 for the four model-visible suggestion tools (`list_suggestions`,
# `get_suggestion`, `decide_suggestions`, `undo_suggestion`), about 800 tokens, of which the
# decision items of `decide_suggestions` (id, version, decision, the owner's edits) are about 270;
# descriptions trimmed first; measured 27 185 for the 90 model-visible tools, rounded up.
# `approve_suggestion_group` is app-only and costs nothing here.
# 2026-11-23: raised to 27 400 when the suggestion tools and `get_start` met in one tree: the two
# sides were measured apart at 27 185 and 26 552; measured 27 357 for the 91 model-visible tools,
# rounded up.
# 2026-11-23: raised to 27 600 when `get_automation_report` (about 150 tokens; its two siblings are
# app-only) met the suggestion tools and `get_start` in one tree: the sides were measured apart at
# 26 699 and 27 357; measured 27 503 for the 92 model-visible tools, rounded up.
# 2026-11-23: raised to 28 850 when the four model-visible ready conversation tools
# (`list_ready_conversations`, `save_ready_conversation`, `start_ready_conversation`,
# `skip_ready_conversation`), about 1 330 tokens of which `save_ready_conversation`'s `changes`
# (title, kind, instruction, ingredients, cadence) is about 700, met the suggestion tools, the
# automation report and `get_start` in one tree: the sides were measured apart at 27 883 and
# 27 503; measured 28 834 for the 96 model-visible tools, rounded up.
# 2026-11-23: raised to 28 900 for the app link that `list_automations` and `get_automation` now
# carry (the app opens on them) and `get_automation`'s description of the auto-apply confirmation
# and caps; measured 28 856 for the 96 model-visible tools, rounded up.
# 2026-11-28: raised to 29 200 for the two connection tools (`list_connections`,
# `revoke_connection`: the owner's list of credentials and revoking one, 270 and 360 characters of
# description, `kind`, `connection_id` and `confirm`); measured 29 193 for the 98 model-visible
# tools, rounded up.
# 2026-11-28: raised to 29 300 for the two optional arguments of `list_assistant_activity`
# (`aggregate_type`, `aggregate_id`: what happened to one record); measured 29 283, rounded up.
# 2026-11-28: raised to 29 500 when the connection tools, the recurrence mode and the put-back
# description of `add_shopping_items` landed together; measured ~29 417, rounded up.
# 2026-12-01: raised to 31 100 for the four model-visible Communications tools
# (`get_communications`, `get_communication_item`, `save_communication_items`,
# `save_communication_draft`; the poll is app-only); measured ~31 050, rounded up.
# 2026-12-01: raised to 32 700 for Communications phase 2a (source fields on every matter row, the
# source pointer and context in the detail, reviews in the queue, and the two new tools
# `set_communication_context` and `record_communication_review`); measured ~32 570, rounded up.
# 2026-12-01: raised to 33 600 for the Priorities tools (`get_priorities`, `set_priorities`: the
# ranked board, its links, and up to three changes per call, about 800 tokens together) and the
# `priorities` part of `get_start`; measured ~33 548, rounded up.
# 2026-12-11: raised to 37 600 for the 15 model-visible tools of the Library and the repetition
# (about 260 tokens each: 4 833 characters of descriptions and 8 996 of inputs) and the line about
# cards to repeat in `get_start`; measured 37 531, rounded up. The Library room is opt-in, so a
# host of an instance without it pays for the three repetition tools only.
# 2026-12-11: raised to 39 000 for the approval and delivery of a reply (#61, phase 2b): the two
# model-visible tools `begin_communication_delivery` and `record_communication_delivery` and the
# destination of `save_communication_draft` (service, account, recipients, subject and the message
# answered); measured 38 993, rounded up. `decide_communication_draft` is app-only, and the
# Communications room is opt-in.
# 2026-12-17: raised to 39 100 for the undo of Read in the Library (`restore_skimmed_at` and
# `restore_read_next_at` on `update_library_item`: the earlier times the app sends back so an undone
# source keeps its place in Read next, about 70 tokens with the line that says they are the app's);
# measured 39 068, rounded up. The Library room is opt-in.
# 2026-12-17: raised to 39 200 for `memory_excluded` on `write_journal_entry` (an entry saved
# already kept out of memory), the digest comparison the hand-over of a reply asks of the client,
# and the line in `get_memory_status` about how long the oldest waiting record has waited;
# measured 39 144, rounded up.
# 2026-12-23: raised to 39 500 for the attachments and delivery mode a reply draft takes
# (`save_communication_draft`) and the app's statement of what it can show
# (`get_communication_item`); measured 39 431.
# 2026-12-28: raised to 39 700 for `set_day_pace` (today's pace: calmer, usual or extra and an
# idempotency key, about 110 tokens with the rule that only the user chooses it) and `pace` in
# `get_start`'s description; measured 39 625, rounded up.
# 2026-12-30: raised to 40 200 for the health tools (`get_health` and `record_check_in`, about
# 510 tokens with the rules on describing without judging); measured 40 180.
# 2026-12-30: raised to 41 350 for the four model tools of a triage run (`start_triage_run`,
# `get_triage_batch`, `submit_triage_verdicts`, `get_triage_run`), mostly the verdict rows of the
# submit schema; the guide is in the start result and costs nothing here. Measured 41 347.
# 2026-12-30: raised to 41 400 for `seen` on a submitted verdict and the two sentences that say to
# send it back and when finish applies; measured 41 379.
# 2026-12-30: raised to 41 450 for `flexible` on `create_task` and on the changes and the clear list
# of `update_task`; `get_start`'s description was shortened to hold its new sentence about moving.
# Measured 41 449 together with the web workspace's server.
# 2026-12-31: raised to 41 464 for the sentence on `save_communication_items` that says what
# opening a resolved matter does to a sent reply's wait; measured 41 464.
# 2027-01-02: raised for `get_open_view` (what the browser workspace has open; no input, a 283
# character description, about 105 tokens). Listed only where the workspace is enabled; measured
# 41 568.
TOKEN_BUDGET = 41_568
# 2026-11-23: raised to 26 600 for `get_start`, the Start view (a 522-character description and no
# input, about 150 tokens); measured 26 552 for the 87 model-visible tools, rounded up.
LARGEST_LISTED = 5
# Measured 2026-10-25: the longest model-visible description is 527 chars, rounded up to 50.
DESCRIPTION_CHAR_CAP = 550
# The walk-through guide lives in this one description, so it has its own cap (measured 982 on
# 2026-11-22, 994 on 2026-12-02 after the sentence on priorities).
GUIDE_TOOL = "get_review_queue"
GUIDE_TOOL_DESCRIPTION_CHAR_CAP = 1000
# Measured 2026-11-11: the 70 model-visible tools carry 170 527 characters of outputSchema; the cap
# is that plus 5 % (rounded up). App-only tools are not counted, as for the token budget.
# 2026-11-16: raised to 221 100 for the outputs of the AI Step tools (the plan, a step page, a
# started step and a run, 30 000 characters together); measured 210 488, plus 5 %.
# 2026-11-22: raised to 228 000 for the outputs of the three model-visible automation tools (a
# page of summaries and the full record, 6 800 characters together); measured 227 908 for the 84
# model-visible tools, rounded up to 228 000. That is no longer the measured size plus 5 %: the
# headroom is under 0.1 %, so the next new output asks for its own reviewed raise.
# 2026-11-22: raised to 233 900 for the outputs of the two runner tools (a started run with its
# limits, and the answer to each datapoint and suggestion, 6 000 characters together); measured
# 233 890 for the 86 model-visible tools, rounded up. The headroom is again under 0.1 %.
# 2026-11-22: raised to 234 000 for the review queue's scope and card fields, 76 characters
# together; measured 233 976 for the 86 model-visible tools, rounded up. The token budget is
# unchanged (measured 26 381 of 26 400).
# 2026-11-22: raised to 230 000 for the photo summary (`attachments`: a count and the ids) that
# every model-visible Journal entry record and `get_journal_day` now carry, 1 972 characters
# together (kept to a bare count and id list); measured 229 880 for the 84 model-visible tools.
# The five photo tools are app-only and cost nothing here.
# 2026-11-22: raised to 236 000 when the review queue fields and the photo summary met; measured
# 235 948 for the model-visible tools, rounded up.
# 2026-11-23: raised to 247 700 for the outputs of the four model-visible suggestion tools (a page
# of summaries, the full card with its facts and checks, and the answer to a decision or an undo,
# 11 700 characters together); measured 247 662, rounded up. The headroom is under 0.1 %.
# 2026-11-23: raised to 252 600 when the suggestion tools and `get_start` met in one tree: the two
# sides were measured apart at 247 662 and 240 788; measured 252 502, rounded up.
# 2026-11-23: raised to 257 900 when the output of `get_automation_report` (5 340 characters) met
# the suggestion tools and `get_start` in one tree: the sides were measured apart at 246 128 and
# 252 502; measured 257 842, rounded up.
# 2026-11-23: raised to 274 600 for the output of the four model-visible ready conversation tools
# (the conversation with who wrote its instruction, its day state and the composed blocks of a
# start) and the `ready` part of `get_start`, which met the suggestion tools, the automation report
# and `get_start` in one tree: the sides were measured apart at 254 446 (before the instruction's
# provenance fields) and 257 842; measured 274 575 for the 96 model-visible tools, rounded up.
# 2026-11-23: raised to 276 200 for the auto-apply flag in every automation record and the caps in
# the full one (`auto_apply_limits`); measured 276 147 for the 96 model-visible tools, rounded up.
# 2026-11-28: raised to 276 500 for `weekday` and `timezone` in the output of `get_today_brief` and
# `get_start` (about 50 characters each, four properties); measured 276 401, rounded up.
# 2026-11-28: raised to 279 100 for the output of the two connection tools (one record per
# connection with its kind, capabilities, status and dates); measured 279 004 for the 98
# model-visible tools, rounded up.
# All of the 2026-11-28 changes together, with the recurrence mode and the put-back fields of
# `add_shopping_items`: measured 281 008 for the 98 model-visible tools, rounded up.
# 2026-12-01: raised to 299 100 for the output of the four model-visible Communications tools (the
# matter and draft records, the counts and the paging); measured 299 007 for the 102 model-visible
# tools, rounded up.
# 2026-12-01: raised to 300 000 for the Communications part of `get_start` (two counts, 855
# characters); measured 299 945 for the 102 model-visible tools, rounded up.
# 2026-12-01: raised to 302 000 for the Communications links, the Dagbok Kommunikation fold and
# `current_version` on the conflict answers of the Communications tools (the observed version a
# retry needs); measured 301 642 for the 102 model-visible tools, rounded up.
# 2026-12-01: raised to 308 500 for the source fields on every matter row, the source pointer,
# context and reviews in the detail and the queue, and the output of the two new Communications
# tools, on top of the links above; measured 308 369 for the 104 model-visible tools, rounded up.
# 2026-12-01: raised to 328 100 for the outputs of the Priorities tools (the board with its three
# tiers of linked entries and its history, 8 100 and 8 900 characters) and the `priorities` part
# of `get_start`, together 19 600 characters; measured 328 070, rounded up.
# 2026-12-02: raised to 328 200 for the `task` link kind (a seven-character word in each of the
# link schemas); measured 328 158, rounded up.
# 2026-12-02: raised to 328 800 for `priority_tier` (the board's tier of a Task: top, important or
# not_now, null without `priorities:read`) on the rows of `list_tasks`, `get_work_agenda` and
# `get_work_board` and on the review queue's rows, 608 characters together; measured 328 766,
# rounded up. The token budget is unchanged (no description or input changed).
# 2026-12-02: raised to 331 300 for issue #62 phase 2: the board's compact block (`priorities`) on
# the review queue, `get_today_brief`, `start_ready_conversation` and `get_communications`, the line
# that ranked on a past day in `get_journal_day` (`priorities_then`), `priority_tier` on every
# Communications matter row and the two insight codes `priorities_stale` and `top_priority_quiet`
# and `priority_tier` on Start's today rows (all null without `priorities:read`), and `ambition` on
# the task record; measured 331 293, rounded up. The token
# budget is unchanged: the review guide gained one sentence and gave up the same room elsewhere.
# 2026-12-11: raised to 331 500 for `server_now` on `get_communication_item` (the server clock of
# the read, so the room measures a context row's expiry against it); measured 331 459, rounded up.
# 2026-12-11: raised to 369 900 for the outputs of the 15 Library and repetition tools (the source
# record with its topics, reading state and facts is about 1 900 characters and is in seven of
# them) and the `review` part of `get_start`; measured 369 861 with `server_now`, rounded up.
# 2026-12-11: raised to 371 200 for the review fixes: `untrusted` on the save, update and fact
# replies, `skipped` on a proposal and `untrusted_label` on a trash row; measured 371 188.
# 2026-12-11: raised to 387 100 for phase 2b of Communications: the eight states of a draft, when an
# approval ends, the destination, recipients and attempts in the detail, and the outputs of the two
# delivery tools; measured 387 038, rounded up.
# 2026-12-16: raised to 389 700 for the `next_step` part of `get_start` (a status, at most three
# cards each with a reason code, the ids of the surfaces to open and the draft's revision, and the
# sources that could not be read; 2 613 characters, class docstrings left out of the schema);
# measured 389 695, rounded up. Only `get_start` carries it, and the tool's description stays within
# its cap.
# 2026-12-17: raised to 391 000 for `current` on a connection record (which one the call is made
# with; 2 tools), `status_before_completion` on a step record (what an undo of a completion gives
# back, in every output that carries a step) and `open_steps` on a Work item (the open Steps of a
# Task on the agenda); measured 390 696, rounded up. Each is one short nullable or numeric field.
# 2026-12-17: raised to 394 300 for `approval_withdrawn_at` and `approval_withdrawn_fields` on a
# draft record (when an edit took the owner's approval away and which parts it changed, in every
# output that carries a draft); measured 394 287, rounded up. One timestamp and one short list.
# 2026-12-17: raised to 395 000 for `day_counts` on a journal entry page (how many entries each day
# of the requested range holds, for the calendar); measured 394 737, rounded up. One short list.
# 2026-12-17: raised to 397 600 for `evidence` (what the newest attempt to send rests on) on a draft
# record, in every output that carries a draft, and `approval_withdrawn_recipients` (who an edit
# added to and removed from the recipients since the approval) on the full draft record of
# `get_communication_item` only; measured 397 562, rounded up. Short one-line descriptions.
# 2026-12-17: raised to 398 700 for `read_next_at` on a library source record (its place in Read
# next, which an undo of Read sends back so the source keeps that place; in every output that
# carries a source), on top of the draft fields above; measured 398 618, rounded up. One nullable
# timestamp.
# 2026-12-17: raised to 399 900 for `erasable` and `kept_reason` on each trashed record of
# `list_trash` (whether permanent removal would take it, and why not), `oldest_pending_at` on each
# kind of `get_memory_status` and `paused_at` on its settings (also in the answer of
# `set_memory_settings`); measured 399 794, rounded up. Two short fields on the trash list and two
# nullable timestamps.
# 2026-12-23: raised to 402 700 for the attachments and delivery mode of a reply: the list in the
# matter's detail and in the approved reply that is handed out, the mode in every destination and
# the names a change added and removed; measured 402 600, rounded up.
# 2026-12-23: raised to 403 200 for the reply saved as a draft at the service: `drafted_at` on an
# attempt and the new state, outcome and code in the Communications outputs; measured 403 200.
# 2026-12-23: raised to 403 250 so that the hand-over schema says the approved reply is used as its
# delivery mode says; measured 403 225.
# 2026-12-25: raised to 403 700 for the `unsent_at_service` field of Start's next step (a reply
# still unsent at its service: the service and when it was saved); measured 403 666.
# 2026-12-28: raised to 404 000 for the output of `set_day_pace` (day and pace) and `pace` in
# `get_start`'s output; measured 403 956.
# 2026-12-30: raised to 406 900 for whose turn a Communications matter is (`turn`, `turn_reason`,
# `waiting_since` on every matter row, `waiting_on_me` and `waiting_on_them` in the counts and
# `approval_lapsed_at` on a draft summary), with no new field descriptions but one; measured
# 406 894, with the reason `approved_not_sent`. The token budget did not move: the descriptions
# were shortened to fit.
# 2026-12-30: raised to 414 300 for the closed outputs of the health tools (`get_health`: daily
# values, the latest against the owner's average, check-ins, their questions and whether a new one
# would be recorded; the receipt of `record_check_in`) and `health` in `get_start`; measured
# 414 295.
# 2026-12-30: raised to 424 450 for the outputs of the four model tools of a triage run (the run,
# its chapter counts, the rows to investigate and the answer per submitted row); measured 424 431.
# 2026-12-30: raised to 424 700 for `seen` on a batch row, `more_open_tasks` on a start and why a
# finish was refused on a submit; measured 424 689.
# 2026-12-30: raised to 427 000 for a lighter day: `flexible` on a Task record (every output that
# carries a Task) and `workload` in `get_start`'s output (the day's load and up to five offered
# moves); measured 426 992 together with the web workspace's server.
# `get_open_view` (the room, the view and the open and marked records, about 1 900 characters);
# measured 428 913.
OUTPUT_SCHEMA_CHAR_CAP = 428_913
# 2026-11-23: raised to 240 800 for the output of `get_start` (the insight, the suggestion, task,
# waiting and since-last parts and the menu counts, 4 840 characters); measured 240 788 for the 87
# model-visible tools, rounded up.


def _estimated_tokens(tool: dict[str, object]) -> float:
    text = (
        str(tool["name"]) + str(tool.get("description") or "") + json.dumps(tool.get("inputSchema"))
    )
    return len(text) / CHARS_PER_TOKEN


def _description_chars(tool: dict[str, object]) -> int:
    return len(str(tool.get("description") or ""))


def _schema_chars(schema: object) -> int:
    return 0 if schema is None else len(json.dumps(schema))


def _per_tool_report(tools: list[dict[str, object]], app_only: frozenset[str]) -> str:
    lines = []
    for tool in tools:
        name = str(tool["name"])
        marker = " [app-only]" if name in app_only else ""
        lines.append(
            f"  {name}{marker}: description={_description_chars(tool)}, "
            f"inputSchema={_schema_chars(tool.get('inputSchema'))}, "
            f"outputSchema={_schema_chars(tool.get('outputSchema'))}"
        )
    return "\n".join(lines)


def test_model_visible_tool_context_stays_within_budget() -> None:
    tools = json.loads(MCP_TOOLS_SNAPSHOT.read_text(encoding="utf-8"))
    app_only = app_only_tool_names()
    visible = [tool for tool in tools if tool["name"] not in app_only]
    costs = {str(tool["name"]): _estimated_tokens(tool) for tool in visible}
    total = sum(costs.values())
    largest = sorted(costs.items(), key=lambda item: item[1], reverse=True)[:LARGEST_LISTED]
    largest_text = ", ".join(f"{name} (~{round(cost)})" for name, cost in largest)
    guide_tool = next(tool for tool in visible if tool["name"] == GUIDE_TOOL)
    assert _description_chars(guide_tool) <= GUIDE_TOOL_DESCRIPTION_CHAR_CAP
    longest_description = max(
        _description_chars(tool) for tool in visible if tool["name"] != GUIDE_TOOL
    )
    output_schema_total = sum(_schema_chars(tool.get("outputSchema")) for tool in visible)
    report = (
        "per-tool characters (all tools):\n"
        f"{_per_tool_report(tools, app_only)}\n"
        f"longest model-visible description: {longest_description} chars "
        f"(cap {DESCRIPTION_CHAR_CAP})\n"
        f"outputSchema total, model-visible tools: {output_schema_total} chars "
        f"(cap {OUTPUT_SCHEMA_CHAR_CAP})"
    )
    print(report)
    assert total <= TOKEN_BUDGET, (
        f"model-visible MCP tools cost ~{round(total)} tokens, over the {TOKEN_BUDGET} budget. "
        f"Largest: {largest_text}. Shorten descriptions or schemas, or make a tool app-only "
        f"if the model does not need it.\n{report}"
    )
    assert longest_description <= DESCRIPTION_CHAR_CAP, (
        f"longest model-visible tool description is {longest_description} chars, over the "
        f"{DESCRIPTION_CHAR_CAP} cap. Shorten it or raise the cap with a reviewed reason.\n{report}"
    )
    assert output_schema_total <= OUTPUT_SCHEMA_CHAR_CAP, (
        f"outputSchema of the model-visible tools is {output_schema_total} chars, over the "
        f"{OUTPUT_SCHEMA_CHAR_CAP} cap. Trim the schemas or raise the cap with a reviewed reason."
        f"\n{report}"
    )
