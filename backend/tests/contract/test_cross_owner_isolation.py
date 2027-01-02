"""No MCP tool and no companion route reads or changes another owner's data.

Owner isolation is a hand-written `owner_id` filter in every query (there is no row-level security),
so this is the test that notices a query, a new tool or a nested identifier that forgot it. Two
owners are seeded with a record of every kind. The tools come from the running server
(`list_tools`) and the companion routes from the app (`app.routes`), never from a handwritten
list, so a new one is covered the moment it is registered.

For every tool, every place in its arguments that names a record (`task_id`, `project_ids`, the
`id` inside `items`, `changes.project_id`, `kind` + `record_id`, ...) is tried in turn with owner
A's record while owner B calls and every other place names B's own record. Then:

- a write tool must answer `not_found` and leave every row of the instance as it was;
- a read tool must answer `not_found` or an answer that holds nothing of A (no A marker, no A id
  that the call did not hand it);
- in all cases none of A's rows change.

A tool with no such place cannot be pointed at another owner's record; it is listed in
`NO_REFERENCE_TOOLS` with the reason, so a tool that gains a reference, or a new tool, fails here
until it is looked at. The same holds for the companion routes.
"""

from __future__ import annotations

import asyncio
import functools
import itertools
import os
from collections.abc import Callable
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from fastmcp import Client
from fastmcp.client.client import CallToolResult

from sidekick.api.app import create_container
from sidekick.api.companion import create_companion_router
from sidekick.api.export_companion_contract import device_tool_inputs
from sidekick.companion.device_tools import DEVICE_TOOLS
from sidekick.health.domain.categories import Purpose
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.mcp.health_access import RUN_TOOLS
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.shared.rooms import ROOMS
from sidekick.shared.types import Actor
from tests.db import _cleanup_factory_for, database_factory
from tests.mcp.harness import ActorSwitch
from tests.support.app_origin import origin_for
from tests.support.companion import bearer, companion_app, paired_token
from tests.support.cross_owner_support import (
    CHANGE_FOR_SLOT,
    JOURNAL_DATE,
    MARKER_A,
    MARKER_B,
    NAME_KIND,
    TRASHED_TOOLS,
    OwnerSeed,
    Slot,
    ToolShape,
    leaked,
    owner_digest,
    owner_tables,
    seed_owner,
    whole_digest,
)
from tests.support.cross_owner_triage import TRIAGE_STATE, triage_in
from tests.support.decision_tickets import with_ticket
from tests.support.mcp_scope_gate import PHOTO_ARGUMENTS
from tests.support.settings import make_settings

# Tools whose input names no record at all. Each one reads or writes only the caller's own rows,
# so there is nothing to point at another owner's record; the baseline call still runs for B and
# is checked for leaks and for changes to A.
NO_REFERENCE_TOOLS: dict[str, str] = {
    "get_health": "reads the caller's own days and answers; dates, no ids",
    "get_health_sharing": "reads the caller's own two switches",
    "set_health_sharing": "moves the caller's own switch; refused without the app's ticket",
    "record_check_in": "writes the caller's own answer for a day; no ids",
    "create_contact": "creates the caller's own Contact from text fields",
    "create_domain": "creates the caller's own Domain from text fields",
    "create_saved_work_view": "creates the caller's own view; the definition holds filters, no ids",
    "create_shopping_list": "creates the caller's own list from a name",
    "export_library_vault": "zips the caller's own live sources and pages, no input",
    "export_automation_report_html": "reads the caller's own automations over a time window",
    "get_ai_usage": "sums the caller's own runs for this month and today, no input",
    "get_automation_report": "reads the caller's own automations over a time window, no ids",
    "get_daily_journal_summary": "addressed by a date inside the caller's own journal",
    "get_journal_day": "addressed by a date inside the caller's own journal",
    "get_memory_status": "reads the caller's own memory settings and counts",
    "get_review": "counts the caller's own cards that are up today; names no card, no input",
    "save_to_library": "saves the caller's own source from text fields; an address is only a key",
    "set_day_pace": "writes the caller's own pace for today; one row per owner, no id",
    # Another owner's ids in a page's report are tried in tests/api/test_web_open_view.py.
    "get_open_view": "reads what the caller's own page has open; takes no argument",
    "capture_to_library": "saves the caller's own capture from text fields",
    "search_library": "a text query over the caller's own sources and wiki pages",
    "update_library_settings": "the caller's own switch and note; one row per owner, no id",
    "update_review_settings": "the caller's own switch and limits; one row per owner, no id",
    "get_start": "assembled from the caller's own parts, no input",
    "get_priorities": "reads the caller's own board; the history limit is a number, no ids",
    "get_today_brief": "assembled from the caller's own parts, no input",
    "get_review_queue": "pages the caller's own open Tasks (the cursor is owner-bound)",
    "get_work_agenda": "filters are text and enums; reads the caller's own work",
    "list_connections": "lists the caller's own credentials, no input",
    "get_operation_status": "reads the caller's own replay record by a key and a closed operation",
    "list_automations": "pages the caller's own automations (the cursor is owner-bound)",
    "list_contacts": "pages the caller's own Contacts by text search",
    "list_domains": "pages the caller's own Domains",
    "list_journal_entries": "pages the caller's own entries by date range",
    "list_pending_journal": "lists the caller's own pending sources by date range",
    "list_projects": "pages the caller's own Projects",
    "list_ready_conversations": "lists the caller's own conversations, filtered by a state",
    "poll_communications": "reads the caller's own matters since a cursor bound to the caller",
    "poll_changes": "reads the caller's own changes since a cursor bound to the caller",
    "list_recent_changes": "reads the caller's own change feed",
    "list_saved_work_views": "lists the caller's own views",
    "list_shopping_lists": "pages the caller's own lists",
    "list_tags": "pages the caller's own tags",
    "list_trash": "pages the caller's own trash",
    "mark_automation_report_seen": "moves the caller's own mark, one per owner and no id",
    "recall_memory": "a text query over the caller's own memory",
    "search": "a text query over the caller's own records",
    "set_daily_journal_summary": "writes the caller's own day, addressed by date and fingerprint",
    "set_license_key": "an instance-wide setting; no owner data is read or written",
    "set_memory_settings": "writes the caller's own memory settings",
}

# A write that names a record inside a set the use case checks as a whole answers
# `validation_error` for a foreign record, as it does for any record outside the set. Still a
# refusal that changes nothing; the reason says which set.
REFUSES_WITH_VALIDATION: dict[str, str] = {
    "finalize_journal_draft": "relation ids must come from the draft's own candidate catalog",
    "reorder_work_board_column": "the items must be exactly the column's own active tasks",
    "reorder_task_steps": "the items must be exactly the task's own steps",
    "reorder_step_actions": "the items must be exactly the step's own actions",
    "approve_triage_group": "the examples must be rows of the group",
    "report_ai_step_result": "the checklist must name actions of the run's own step",
}

# The same for one reference slot, where the other optional fields are left out: an entry update
# that names no link must name a change.
EXTRA_FOR_SLOT: dict[tuple[str, str], dict[str, Any]] = {
    ("update_journal_entry", "entry_id"): {"title": "Renamed entry", "key_points": []},
    # A plan step must name an existing step or give a title.
    ("set_ai_plan", "task_id"): {"steps": [{"title": "Check the lease", "performer": "owner"}]},
    # A new wiki page names no version; the version belongs to the page that is changed.
    ("save_library_page", "item_ids"): {"expected_version": None},
}

# The same, made from the caller's own records, where the call needs one beside the foreign slot.
# A fact is decided by its own proposal, so the proposal slot is tried with the caller's own fact:
# a foreign proposal must not take it, or one proposal's facts could be decided as another's.
EXTRA_FROM_CALLER: dict[tuple[str, str], Callable[[OwnerSeed], dict[str, Any]]] = {
    ("decide_review_facts", "proposal_id"): lambda caller: {
        "accepted_ids": [caller.records["proposed_fact"].id]
    },
    # A row is decided as it was shown, and a merge or a waiting is the owner's change.
    ("decide_triage_item", "item_id"): lambda caller: {
        "item_digest": caller.values["triage_digest"]
    },
    ("decide_triage_item", "merge_into_task_id"): lambda caller: {
        "item_digest": caller.values["triage_digest"],
        "decision": "change",
        "final_verdict": "merge",
    },
    ("decide_triage_item", "waiting_contact_id"): lambda caller: {
        "item_digest": caller.values["triage_digest"],
        "decision": "change",
        "final_verdict": "waiting",
    },
}

# `submit_triage_verdicts` answers row by row: a record that is not the caller's is refused in its
# row, with the reason a record that does not exist gets, and no row of a run is written.
REFUSED_IN_ITS_ROW: dict[str, str] = {
    "verdicts.0.item_id": "unknown_item",
    "verdicts.0.contact_id": "unknown_contact",
    "verdicts.0.waiting_contact_id": "unknown_contact",
    "verdicts.0.merge_into_task_id": "merge_target_unavailable",
}

# Removing a link that is not there is a defined no-op ("No link changed"): it reads nothing of the
# record it names, changes nothing and answers with the caller's own entry.
NOOP_SUCCESS: dict[tuple[str, str], str] = {
    ("update_journal_entry", "remove_contact_ids"): "unlinking an absent Contact is a no-op",
    ("update_journal_entry", "remove_project_ids"): "unlinking an absent Project is a no-op",
}

# Tools with no reference whose generic sample is refused for a reason of the sample, not of
# ownership: the call is still made for B and checked for leaks and for changes to A.
BASELINE_MAY_BE_REFUSED: dict[str, str] = {
    "set_daily_journal_summary": "the sample fingerprint is not the day's current one (conflict)",
    "set_memory_settings": "the sample is not a complete settings change (validation_error)",
    "set_license_key": "an instance-wide setting no owner's scopes reach (forbidden)",
}

# Extra fields that make a generated call well formed (the generic sample is minimal).
EXTRA_ARGUMENTS: dict[str, dict[str, Any]] = {
    "record_check_in": {"instrument": "morning", "answers": {"energy": 3}},
    # The Process filter only means something together with include_tasks.
    "get_work_hierarchy": {"include_tasks": True},
    "update_saved_work_view": {"name": "Renamed view"},
    # The first chapter of the schema is the one no group may be approved in.
    "approve_triage_group": {"surface": "desktop", "chapter": "already_answered"},
    "update_shopping_item": {"item": {"name": "Milk"}},
    "add_journal_photo": PHOTO_ARGUMENTS,
    # Nobody has marked the report yet, so the mark is at version 0, not the sample's 1.
    "mark_automation_report_seen": {"expected_version": 0},
    # The id of the activity filter is a Task's here, so it needs the type that names it.
    "list_assistant_activity": {"aggregate_type": "task"},
    # The app's mark is sent (origin_for), so a revoke that reached another owner's token would run.
    "revoke_connection": {"kind": "personal_token"},
    # A review names a source, and the matters it checks must belong to that source.
    "record_communication_review": {"source_kind": "gmail"},
    # Both owners' boards stand at version 2 after the seed: created empty, then one priority.
    "set_priorities": {"expected_version": 2},
    # A source needs a text or an address, and a capture a text.
    "save_to_library": {"title": "A source of my own", "body_markdown": "Text of my own."},
    "capture_to_library": {"text": "A capture of my own."},
    # A capture is processed from lines of its text or from a body; the sample names neither.
    "process_library_capture": {"body_markdown": "A body of my own."},
}


def _code(result: CallToolResult) -> str | None:
    return (result.structured_content or {}).get("code") if result.is_error else None


def _detail(result: CallToolResult) -> str:
    return " ".join(getattr(part, "text", "") for part in result.content)[:300]


def _output(result: CallToolResult) -> Any:
    return [result.structured_content, [getattr(part, "text", "") for part in result.content]]


def _tool_extra(tool: str, foreign: Slot | None, caller: OwnerSeed) -> dict[str, Any]:
    """The fields that make a tool's generated call well formed, for the slot tried as foreign."""

    extra = EXTRA_ARGUMENTS.get(tool, {}) | EXTRA_FOR_SLOT.get(
        (tool, str(foreign.path[0]) if foreign else ""), {}
    )
    if foreign is not None and (
        beside_caller := EXTRA_FROM_CALLER.get((tool, str(foreign.path[0])))
    ):
        extra = extra | beside_caller(caller)
    return extra


def _complete_change(
    tool: str, foreign: Slot | None, caller: OwnerSeed, arguments: dict[str, Any]
) -> None:
    """The rest of the change a foreign identifier sits in (see `CHANGE_FOR_SLOT`)."""

    if tool == "approve_triage_group":
        _complete_group(foreign, caller, arguments)
    if foreign is not None and (
        beside := CHANGE_FOR_SLOT.get((tool, ".".join(map(str, foreign.path))))
    ):
        arguments[str(foreign.path[0])][0].update(beside(caller))


def _complete_group(foreign: Slot | None, caller: OwnerSeed, arguments: dict[str, Any]) -> None:
    """A group holds two rows at least: the caller's own second row beside the generated one.
    Where the first row is the foreign one, the example is the caller's, so that the refusal
    comes from the row."""

    second = caller.records["triage_item_2"].id
    arguments["rows"].append({"item_id": second, "item_digest": "a" * 64})
    if foreign is not None and foreign.path[0] == "rows":
        arguments["shown_example_ids"] = [second]


@pytest.mark.slowest
@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_mcp_tool_reads_or_changes_another_owners_data() -> None:
    factory = database_factory()
    container = create_container(make_settings(web_enabled=True), factory)
    owner_a = await seed_owner(container, "owner_a", MARKER_A)
    owner_b = await seed_owner(container, "owner_b", MARKER_B)
    admin = _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    tables = owner_tables(admin)
    # The health tools answer only for an owner who has said yes on a phone.
    for seed in (owner_a, owner_b):
        phone = Actor(seed.user_id, frozenset({"health:read", "health:consent"}))
        container.health.guard.claim()
        for purpose in (
            Purpose.SLEEP,
            Purpose.CHECK_INS,
            Purpose.CLAUDE_MEASURED,
            Purpose.CLAUDE_OWN_ANSWERS,
        ):
            container.health.consents.grant(phone, uuid4(), purpose, CONSENT_VERSION)
    switch = ActorSwitch(owner_b.actor)
    server = create_mcp_server(
        container,
        actor_provider=switch,
        enable_auth=False,
        # The sweep's actor holds every scope, as the owner's own local process does.
        channel=Channel(owner_process=True),
    )

    metas = {tool.name: tool.meta for tool in await server.list_tools()}

    violations: list[str] = []
    no_reference: set[str] = set()
    covered: set[str] = set()
    scenarios = 0
    a_sees: set[str] = set()
    unseeded: set[str] = set()

    async def run(
        client: Client,
        tool: str,
        read_only: bool,
        shape: ToolShape,
        choice: dict[Any, str],
        foreign: Slot | None,
        caller: OwnerSeed,
        other: OwnerSeed,
    ) -> CallToolResult | None:
        if state := TRIAGE_STATE.get(tool):
            for seed in (owner_a, owner_b):
                triage_in(container, seed, state)

        def reference(slot: Slot) -> tuple[str, int | None]:
            owner = other if slot == foreign else caller
            key = ("trashed_" if tool in TRASHED_TOOLS else "") + slot.kind
            if key not in owner.records:
                unseeded.add(f"{tool}:{slot.label}")
                return "00000000-0000-0000-0000-000000000000", 1
            record = owner.records[key]
            return record.id, record.version

        arguments = shape.arguments(choice, reference, foreign, _tool_extra(tool, foreign, caller))
        _complete_change(tool, foreign, caller, arguments)
        if "idempotency_key" in arguments:
            arguments["idempotency_key"] = f"sweep-{scenarios}-{caller.name}-{os.urandom(4).hex()}"
        # Also one who holds a ticket for exactly this call must not find another owner's record.
        arguments = with_ticket(server, caller.actor, tool, metas[tool], arguments)
        switch.use(caller.actor)
        before_a = owner_digest(admin, tables, owner_a.user_id)
        before_all = whole_digest(admin) if not read_only else {}
        result = await client.call_tool(
            tool, arguments, meta=origin_for(tool), raise_on_error=False
        )
        label = f"{tool}@{foreign.label if foreign else 'own'}"
        if caller is owner_b:
            if owner_digest(admin, tables, owner_a.user_id) != before_a:
                violations.append(f"{label}: a row of owner A changed")
            found = leaked(_output(result), owner_a, arguments)
            if found:
                violations.append(f"{label}: the answer holds owner A's data {found}")
            accepted = {"not_found"}
            if tool in REFUSES_WITH_VALIDATION:
                accepted.add("validation_error")
            row = ".".join(map(str, foreign.path)) if foreign else ""
            if tool == "submit_triage_verdicts" and row in REFUSED_IN_ITS_ROW:
                answered = (result.structured_content or {}).get("results")
                expected = REFUSED_IN_ITS_ROW[row]
                if [(e["recorded"], e["refusal"]) for e in answered or []] != [(False, expected)]:
                    violations.append(f"{label}: expected {expected}, answered {_detail(result)}")
                written = set(_changed_tables(before_all, whole_digest(admin)))
                if written & {"triage_runs", "triage_items", "triage_decisions", "audit_events"}:
                    violations.append(f"{label}: a refused row changed {sorted(written)}")
            elif foreign is not None:
                if read_only:
                    if result.is_error and _code(result) not in accepted:
                        violations.append(f"{label}: read refused with {_code(result)}")
                elif (tool, str(foreign.path[0])) in NOOP_SUCCESS and not result.is_error:
                    pass
                elif _code(result) not in accepted:
                    violations.append(
                        f"{label}: write answered {_code(result) or 'success'}: {_detail(result)}"
                    )
            if foreign is not None and result.is_error and not read_only:
                changed = _changed_tables(before_all, whole_digest(admin))
                if changed:
                    violations.append(f"{label}: a refused write still changed rows in {changed}")
        return result

    async with Client(server) as client:
        # The tools only a run calls come last: a session that has called one reads no health data.
        for tool in sorted(await client.list_tools(), key=lambda item: item.name in RUN_TOOLS):
            read_only = bool(tool.annotations and tool.annotations.readOnlyHint)
            shape = ToolShape(tool.name, tool.inputSchema)
            reachable = False
            for choice in shape.kind_choices():
                slots = shape.slots(choice)
                reachable = reachable or bool(slots)
                for slot in slots:
                    scenarios += 1
                    await run(client, tool.name, read_only, shape, choice, slot, owner_b, owner_a)
                if read_only or not slots:
                    scenarios += 1
                    baseline = await run(
                        client, tool.name, read_only, shape, choice, None, owner_b, owner_a
                    )
                    assert baseline is not None
                    if baseline.is_error and tool.name not in BASELINE_MAY_BE_REFUSED:
                        violations.append(
                            f"{tool.name}@own: baseline refused with {_code(baseline)}: "
                            f"{_detail(baseline)}"
                        )
                if read_only:
                    control = await run(
                        client, tool.name, read_only, shape, choice, None, owner_a, owner_b
                    )
                    assert control is not None
                    if control.is_error:
                        violations.append(f"{tool.name}@control: owner A's own read refused")
                    elif any(needle in str(_output(control)) for needle in owner_a.needles):
                        a_sees.add(tool.name)
            (covered if reachable else no_reference).add(tool.name)

    assert unseeded == set(), f"slots with no seeded record: {sorted(unseeded)}"
    assert violations == [], "\n".join(violations)
    assert set(NO_REFERENCE_TOOLS) == no_reference, (
        f"unlisted: {sorted(no_reference - set(NO_REFERENCE_TOOLS))}, "
        f"stale: {sorted(set(NO_REFERENCE_TOOLS) - no_reference)}"
    )
    assert len(covered) > 50 and scenarios > 100
    # The leak check is only as good as its eyes: where A itself reads its data back, the markers
    # and ids are the ones it looks for.
    must_show = {
        "search",
        "list_contacts",
        "list_projects",
        "list_domains",
        "list_tags",
        "get_task",
        "search_library",
        "list_library",
        "get_library_item",
        "get_library_page",
        "list_review_facts",
        "get_review_card",
    }
    assert must_show <= a_sees, f"A's own reads do not show its data: {sorted(must_show - a_sees)}"
    assert len(a_sees) > 15


# --- the companion routes ----------------------------------------------------------------------

COMPANION_PREFIX = "/companion/v1"

# Routes that are not called by the sweep, with the reason. They act on the calling device itself
# (its pairing, credential, push endpoint or licence view) and take no record of an owner.
COMPANION_NOT_CALLED: dict[str, str] = {
    "POST /tools/revoke_connection": "needs a ticket that only the caller's own list hands out; "
    "the other owner's connection is refused in tests/api/test_companion_control_tools.py",
    "POST /tools/approve_automation": "needs a ticket that only a read of the caller's own "
    "automation hands out; another owner's automation is refused in "
    "tests/api/test_companion_automations.py",
    "POST /tools/approve_ai_plan": "needs a ticket that only a read of the caller's own plan "
    "hands out; another owner's plan is refused in tests/api/test_companion_ai_plan_tools.py",
    "POST /tools/run_ai_plan": "needs a ticket that only a read of the caller's own plan hands "
    "out; another owner's plan is refused in tests/api/test_companion_ai_plan_tools.py",
    "POST /tools/decide_communication_draft": "needs a ticket that only a read of the caller's "
    "own matter hands out; another owner's draft is refused in "
    "tests/api/test_companion_communications_decide.py",
    "POST /tools/decide_review_facts": "needs a ticket that only the caller's own proposal or "
    "list of proposed facts hands out; another owner's proposal is refused in "
    "tests/api/test_companion_library_tools.py",
    "POST /pair": "exchanges a pairing secret; no owner credential, no record id",
    "POST /pair/requests": "a device asks to be paired; no owner credential, no record id, and the "
    "owner is the one whose window is open; the sweep for two owners is "
    "tests/api/test_companion_pairing_requests.py",
    "POST /pair/requests/status": "the asking device's own request, by its secret; no record id",
    "GET /device": "the calling device's own status",
    "DELETE /device": "unpairs the calling device itself",
    "POST /device/renew": "renews the calling device's own credential",
    "PUT /push/subscription": "the calling device's own push endpoint",
    "DELETE /push/subscription": "the calling device's own push endpoint",
    "POST /push/test": "queues a notification to the calling device itself",
    "GET /reminders/pending": "the caller's own reminders; takes no id",
    "POST /reminders/ack": "acknowledges the caller's own reminders; its ids are reminder ids",
    "GET /license": "the instance's licence display state; no owner data",
    "PUT /license": "an instance-wide setting; no owner data",
    "POST /journal/photos": "takes a multipart form, not JSON; the sweep for it is "
    "tests/api/test_companion_photos.py",
}


# Routes whose generated sample is refused for a reason of the sample, not of ownership: the call
# is still made for B and checked for leaks and for changes to A.
COMPANION_BASELINE_MAY_BE_REFUSED: dict[str, str] = {
    "POST /tools/set_daily_journal_summary": "the sample fingerprint is not the day's current one "
    "(conflict)",
}


# The body fields that make a route's generated call a change.
COMPANION_EXTRA: dict[str, dict[str, Any]] = {
    "POST /journal/entries/{entry_id}/update": {"title": "Renamed entry", "key_points": []},
    "POST /tasks/{task_id}/update": {"title": "Renamed task"},
    "POST /projects/{project_id}/update": {"title": "Renamed project"},
    # A capture needs a text or an address.
    "POST /library/captures": {"text": "A capture of my own."},
    "POST /tasks/{task_id}/reschedule": {"day": "2031-03-04"},
    # A new ready conversation of the caller's own (it needs a title and a cadence).
    "POST /tools/save_ready_conversation": {
        "changes": {
            "title": "My own ready conversation",
            "cadence": {"frequency": "daily", "local_time": "18:00"},
        }
    },
    # The caller's memory settings are at version 0 until its first change.
    "POST /tools/set_memory_settings": {"expected_version": 0, "paused": False},
}

# A batch of answers is answered 200 with an outcome for each, so another owner's card is not a 404
# but `card_gone`, the outcome of a card that is not there. The route is still held to the rule that
# it changes nothing and shows nothing of A, and its own card must not be `card_gone`.
COMPANION_ANSWERS_PER_CARD = frozenset({"POST /review/answers"})

# The health routes name no record of anyone: a purpose, a category or a day, always inside the
# caller's own data, behind the caller's own consent. Another owner's phone is tried in
# tests/api/test_companion_health.py.
COMPANION_NOT_CALLED |= dict.fromkeys(
    (
        "GET /health/consents",
        "PUT /health/consents/{purpose}",
        "POST /health/consents/{purpose}/pause",
        "DELETE /health/consents/{purpose}",
        "DELETE /health/categories/{category}/data",
        "PUT /health/summaries/{category}",
        "GET /health/summaries/{category}",
        "GET /health/questions",
        "PUT /health/check-ins",
        "GET /health/check-ins",
        "DELETE /health/check-ins/{day}",
        "POST /health/held",
    ),
    "addressed by the caller's own consent; see tests/api/test_companion_health.py",
)

# The list of trashed Tasks the app saw is compared with the caller's own trash, so another owner's
# Task in it is not a 404 but a 409 `trash_changed`, the answer for any list that is not the
# caller's trash. The route still removes nothing and shows nothing of A.
COMPANION_REFUSES_CHANGED_LIST = frozenset({"POST /trash/empty"})

# Routes with no record id in the path or the body: the owner is the credential's, so there is
# nothing to point at another owner. The baseline call still runs for B and is checked for leaks.
COMPANION_NO_REFERENCE: dict[str, str] = {
    "GET /journal/days/{journal_date}": "addressed by a date inside the caller's own journal",
    "GET /journal/entries": "pages the caller's own entries by date range",
    "GET /shopping/lists": "pages the caller's own lists",
    "POST /shopping/lists": "creates the caller's own list from a name",
    "GET /work/agenda": "filters are text and enums; reads the caller's own work",
    "GET /work/hierarchy": "reads the caller's own work; its Process filter has own tests",
    "GET /work/today": "reads the caller's own Idag, a limit only",
    "GET /trash": "pages the caller's own trash",
    "GET /start": "reads the caller's own Start view; takes no id",
    "GET /suggestions": "pages the caller's own suggestion inbox",
    "POST /library/captures": "saves the caller's own capture from a text and an address",
    "GET /review": "counts the caller's own cards that are up today; names no card",
    "POST /tools/get_priorities": "reads the caller's own board; takes no id",
    "POST /tools/list_ready_conversations": "lists the caller's own conversations; takes no id",
    "POST /tools/list_contacts": "pages the caller's own contacts by a search text; takes no id",
    "POST /tools/create_contact": "creates the caller's own contact from a name; takes no id",
    "POST /tools/list_recent_changes": "reads the caller's own changes; takes a limit only",
    "POST /tools/get_memory_status": "reads the caller's own memory settings; takes no id",
    "POST /tools/get_ai_usage": "reads the caller's own AI use; takes no id",
    "POST /tools/set_memory_settings": "changes the caller's own memory settings; takes no id",
    "POST /tools/list_connections": "lists the caller's own connections; takes no id",
    "POST /tools/list_automations": "pages the caller's own automations; the cursor is owner-bound",
    "POST /tools/get_automation_report": "reads the caller's own automations over a time "
    "window; takes no id",
    "POST /tools/mark_automation_report_seen": "moves the caller's own report mark by a time and "
    "a version; takes no id",
    "POST /tools/list_domains": "pages the caller's own Domains; takes no id",
    "POST /tools/list_projects": "pages the caller's own Projects by status; takes no id",
    "POST /tools/list_tags": "pages the caller's own tags; takes no id",
    "POST /tools/list_saved_work_views": "lists the caller's own saved views; takes no id",
    "POST /tools/create_domain": "creates the caller's own Domain from a name; takes no id",
    "POST /tools/create_saved_work_view": "creates the caller's own view from a name and filters",
    "POST /tools/list_journal_entries": "pages the caller's own entries by date range",
    "POST /tools/get_journal_day": "addressed by a date inside the caller's own journal",
    "POST /tools/get_daily_journal_summary": "addressed by a date inside the caller's own journal",
    "POST /tools/list_pending_journal": "lists the caller's own pending sources by date range",
    "POST /tools/set_daily_journal_summary": "writes the caller's own day, addressed by date and "
    "fingerprint",
    "POST /tools/list_shopping_lists": "pages the caller's own lists",
    "POST /tools/create_shopping_list": "creates the caller's own list from a name",
    "POST /tools/get_review": "counts the caller's own cards that are up today; names no card",
    "POST /tools/update_review_settings": "the caller's own switch and limits; one row per owner, "
    "no id",
    "POST /tools/save_to_library": "saves the caller's own source from text fields; an address is "
    "only a key",
    "POST /tools/search_library": "a text query over the caller's own sources and wiki pages",
    "POST /tools/update_library_settings": "the caller's own switch and note; one row per owner, "
    "no id",
    "POST /tools/search": "searches the caller's own records by a text; takes no id",
    "POST /tools/recall_memory": "recalls the caller's own facts by a text; takes no id",
    "POST /tools/get_today_brief": "reads the caller's own day; takes no id",
    "POST /tools/set_day_pace": "writes the caller's own pace for today; one row per owner, no id",
    "POST /tools/get_operation_status": "reads the caller's own replay record by a key header "
    "and a closed operation",
}


def _changed_tables(before: dict[str, str], after: dict[str, str]) -> list[str]:
    """The tables whose rows differ between two whole-database digests."""

    return sorted(
        name for name in before.keys() | after.keys() if before.get(name) != after.get(name)
    )


def _route_key(method: str, path: str) -> str:
    return f"{method} {path.removeprefix(COMPANION_PREFIX)}"


def _tool_of(route: Any) -> str | None:
    """The MCP tool a device tool route runs, or None for any other route."""

    prefix = f"{COMPANION_PREFIX}/tools/"
    name = route.path.removeprefix(prefix)
    return name if route.path.startswith(prefix) and name in DEVICE_TOOLS else None


def _reads(route: Any) -> bool:
    """Whether a device tool route only reads: it is a POST for its arguments, and like a GET it
    answers a foreign record with nothing of it (a 200 that leaves it out, or a 404)."""

    tool = _tool_of(route)
    return tool is not None and DEVICE_TOOLS[tool].capability_class == "read"


def _refuses_foreign_record(route: Any, response: Any) -> bool:
    """Whether a write on another owner's record was refused as it must be: a 404, or for a tool
    that checks a whole set (`REFUSES_WITH_VALIDATION`) the 422 of a record outside that set."""

    if response.status_code == 404:
        return True
    return response.status_code == 422 and _tool_of(route) in REFUSES_WITH_VALIDATION


def _body_shape(route: Any, body: Any) -> ToolShape:
    """The arguments of a route's body. A device tool route takes the arguments of its MCP tool,
    so its shape is that tool's input schema (as a device sends it, without the key that travels in
    the header): every record it names is then pointed at another owner like any other route's."""

    if (tool := _tool_of(route)) is not None:
        return ToolShape(tool, _tool_inputs()[tool])
    return ToolShape("route", body.model.model_json_schema())


@functools.cache
def _tool_inputs() -> dict[str, Any]:
    return device_tool_inputs()


def _path_kind(name: str) -> str:
    """The kind of record a path parameter names."""

    return NAME_KIND.get(name, "")


@pytest.mark.slowest
def test_no_companion_route_reads_or_changes_another_owners_data() -> None:
    app = companion_app(",".join(ROOMS))
    container = app.state.container
    owner_a = asyncio.run(seed_owner(container, "owner_a", MARKER_A))
    owner_b = asyncio.run(seed_owner(container, "owner_b", MARKER_B))
    admin = _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    tables = owner_tables(admin)
    violations: list[str] = []
    seen_routes: set[str] = set()
    no_reference_routes: set[str] = set()
    scenarios = 0
    a_sees: set[str] = set()
    unseeded: set[str] = set()
    companion_router = create_companion_router()

    def body_of(route: Any) -> Any:
        spec = companion_router.spec_for(route)
        return spec.body if spec is not None else None

    with TestClient(app) as client:
        tokens = {
            owner.name: paired_token(client, app, owner.user_id) for owner in (owner_a, owner_b)
        }

        def call(
            route: Any,
            method: str,
            foreign: tuple[str, Slot] | None,
            caller: OwnerSeed,
            other: OwnerSeed,
        ) -> Any:
            def reference(slot: Slot, where: str = "body") -> tuple[str, int | None]:
                owner = other if foreign == (where, slot) else caller
                if slot.kind not in owner.records:
                    unseeded.add(f"{method} {route.path}:{slot.label}")
                    return str(uuid4()), 1
                record = owner.records[slot.kind]
                return record.id, record.version

            path = route.path
            versions: list[int] = []
            for name in route.param_convertors:
                if name == "journal_date":
                    path = path.replace("{journal_date}", JOURNAL_DATE)
                    continue
                kind = _path_kind(name)
                slot = Slot((name,), kind)
                record_id, version = reference(slot, "path")
                path = path.replace("{" + name + "}", record_id)
                if version is not None:
                    versions.append(version)
            body_spec = body_of(route)
            kwargs: dict[str, Any] = {"headers": bearer(tokens[caller.name])}
            if method != "GET":
                kwargs["headers"] |= {"Idempotency-Key": f"sweep-{uuid4().hex}"}
                if body_spec is not None:
                    shape = _body_shape(route, body_spec)
                    body_choice = shape.kind_choices()[0]
                    body_slot = foreign[1] if foreign and foreign[0] == "body" else None
                    tool = _tool_of(route)
                    extra = COMPANION_EXTRA.get(_route_key(method, route.path), {})
                    if tool is not None:
                        extra = _tool_extra(tool, body_slot, caller) | extra
                    body = shape.arguments(body_choice, reference, body_slot, extra)
                    if tool is not None:
                        _complete_change(tool, body_slot, caller, body)
                    if "version" in body:
                        body["version"] = versions[0] if versions else 1
                    kwargs["json"] = body
            query_names = {field.name for field in route.dependant.query_params}
            query = {name: MARKER_A for name in ("q",) if name in query_names}
            return client.request(method, path, params=query, **kwargs), kwargs.get("json", {})

        for route in companion_router.routes:
            path = route.path  # type: ignore[attr-defined]
            for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                key = _route_key(method, path)
                seen_routes.add(key)
                if key in COMPANION_NOT_CALLED:
                    continue
                body_spec = body_of(route)
                body_slots = (
                    _body_shape(route, body_spec).slots({})
                    if body_spec is not None and method != "GET"
                    else []
                )
                path_slots = [
                    Slot((name,), _path_kind(name))
                    for name in route.param_convertors
                    if name in NAME_KIND
                ]
                if not (path_slots or body_slots):
                    no_reference_routes.add(key)
                for where, slot in [
                    *(("path", slot) for slot in path_slots),
                    *(("body", slot) for slot in body_slots),
                ]:
                    scenarios += 1
                    before_a = owner_digest(admin, tables, owner_a.user_id)
                    before_all = whole_digest(admin)
                    response, sent = call(route, method, (where, slot), owner_b, owner_a)
                    label = f"{key}@{where}:{slot.label}"
                    if owner_digest(admin, tables, owner_a.user_id) != before_a:
                        violations.append(f"{label}: a row of owner A changed")
                    found = leaked(response.text, owner_a, sent)
                    if found:
                        violations.append(f"{label}: the answer holds owner A's data {found}")
                    if method == "GET" or _reads(route):
                        if response.status_code not in (200, 404):
                            violations.append(f"{label}: read answered {response.status_code}")
                    elif key in COMPANION_ANSWERS_PER_CARD:
                        outcomes = response.json().get("outcomes") if response.is_success else None
                        if outcomes != ["card_gone"]:
                            violations.append(
                                f"{label}: answered {response.status_code} with {outcomes}"
                            )
                        elif changed := _changed_tables(before_all, whole_digest(admin)):
                            violations.append(f"{label}: an answer still changed rows in {changed}")
                    elif key in COMPANION_REFUSES_CHANGED_LIST:
                        if response.status_code != 409 or "trash_changed" not in response.text:
                            violations.append(
                                f"{label}: answered {response.status_code} {response.text[:160]}"
                            )
                        elif changed := _changed_tables(before_all, whole_digest(admin)):
                            violations.append(f"{label}: a refused list still changed {changed}")
                    elif (
                        _tool_of(route),
                        str(slot.path[0]),
                    ) in NOOP_SUCCESS and response.status_code == 200:
                        pass
                    elif not _refuses_foreign_record(route, response):
                        violations.append(
                            f"{label}: write answered {response.status_code} {response.text[:160]}"
                        )
                    elif changed := _changed_tables(before_all, whole_digest(admin)):
                        violations.append(
                            f"{label}: a refused write still changed rows in {changed}"
                        )
                if key in COMPANION_ANSWERS_PER_CARD:
                    # The same answer for the caller's own card is found: whatever else becomes of
                    # it (its time is too old for the schedule), it is not `card_gone`.
                    own, _ = call(route, method, None, owner_b, owner_a)
                    outcomes = own.json().get("outcomes") if own.is_success else None
                    if not outcomes or "card_gone" in outcomes:
                        violations.append(f"{key}@own: answered {own.status_code} with {outcomes}")
                if method == "GET" or not (path_slots or body_slots):
                    scenarios += 1
                    response, sent = call(route, method, None, owner_b, owner_a)
                    # A sample that is refused for a reason of the sample, not of ownership, still
                    # has to leak nothing (see `COMPANION_BASELINE_MAY_BE_REFUSED`).
                    refused = key in COMPANION_BASELINE_MAY_BE_REFUSED and response.status_code in (
                        409,
                        422,
                    )
                    if not (200 <= response.status_code < 300 or refused) or leaked(
                        response.text, owner_a, sent
                    ):
                        violations.append(f"{key}@own: {response.status_code} or a leak")
                    if method != "GET":
                        continue
                    control, _ = call(route, method, None, owner_a, owner_b)
                    if control.status_code != 200:
                        violations.append(
                            f"{key}@control: A's own read answered {control.status_code}"
                        )
                    elif any(needle in control.text for needle in owner_a.needles):
                        a_sees.add(key)

    assert unseeded == set(), f"slots with no seeded record: {sorted(unseeded)}"
    assert violations == [], "\n".join(violations)
    assert set(COMPANION_NOT_CALLED) <= seen_routes, "a listed route is gone"
    assert no_reference_routes == set(COMPANION_NO_REFERENCE), (
        f"unlisted: {sorted(no_reference_routes - set(COMPANION_NO_REFERENCE))}, "
        f"stale: {sorted(set(COMPANION_NO_REFERENCE) - no_reference_routes)}"
    )
    assert len(seen_routes) > 25 and scenarios > 25
    assert len(a_sees) > 5, f"A's own reads show nothing of A: {sorted(a_sees)}"
    # The Library and Repetition routes exist only while their rooms are on; the sweep names all
    # rooms, so a route that went missing there would otherwise leave this test quietly smaller.
    library_routes = {
        "POST /library/captures",
        "GET /review",
        "GET /review/cards/{card_id}",
        "POST /review/answers",
    }
    assert library_routes <= seen_routes, sorted(library_routes - seen_routes)
    assert "GET /review/cards/{card_id}" in a_sees


# The pages whose cursor is bound to its owner and so is refused, not just empty, for another one.
CURSOR_REFUSED_FOR_ANOTHER_OWNER = frozenset({"list_library", "list_review_facts"})
# A slot that no argument is under, so `ToolShape.arguments` names no optional record.
NO_OPTIONAL = Slot(("-",), "")


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_owner_cannot_use_another_owners_page_cursor() -> None:
    """A cursor A got from a page is no key to A's data for B: B's answer holds none of A's."""

    container = create_container(make_settings(), database_factory())
    owner_a = await seed_owner(container, "owner_a", MARKER_A)
    owner_b = await seed_owner(container, "owner_b", MARKER_B)
    switch = ActorSwitch(owner_a.actor)
    server = create_mcp_server(container, actor_provider=switch, enable_auth=False)
    leaks: list[str] = []
    accepted_foreign_cursor: list[str] = []
    paged: set[str] = set()
    paged_choices: set[tuple[str, str]] = set()

    async with Client(server) as client:
        for tool in await client.list_tools():
            properties = tool.inputSchema.get("properties", {})
            read_only = bool(tool.annotations and tool.annotations.readOnlyHint)
            if not read_only or "cursor" not in properties:
                continue
            shape = ToolShape(tool.name, tool.inputSchema)
            # With every optional record named, and with none: a page of the Library narrowed to one
            # wiki page holds fewer sources than the whole view does.
            for choice, only in itertools.product(shape.kind_choices(), (None, NO_OPTIONAL)):

                def by(owner: OwnerSeed, tool_name: str = tool.name) -> Any:
                    def reference(slot: Slot) -> tuple[str, int | None]:
                        record = owner.records[
                            ("trashed_" if tool_name in TRASHED_TOOLS else "") + slot.kind
                        ]
                        return record.id, record.version

                    return reference

                switch.use(owner_a.actor)
                arguments = shape.arguments(choice, by(owner_a), only)
                if "limit" in properties:
                    arguments["limit"] = 1
                first = await client.call_tool(tool.name, arguments, raise_on_error=False)
                cursor = (first.structured_content or {}).get("next_cursor")
                if first.is_error or not cursor:
                    continue
                paged.add(tool.name)
                paged_choices.add((tool.name, "/".join(choice.values())))
                switch.use(owner_b.actor)
                stolen = shape.arguments(choice, by(owner_b), only) | {"cursor": cursor}
                if "limit" in properties:
                    stolen["limit"] = 1
                answer = await client.call_tool(tool.name, stolen, raise_on_error=False)
                found = leaked(_output(answer), owner_a, stolen)
                if found:
                    leaks.append(f"{tool.name}: {found}")
                if tool.name in CURSOR_REFUSED_FOR_ANOTHER_OWNER and not answer.is_error:
                    accepted_foreign_cursor.append(f"{tool.name} {choice.values()}")

    assert leaks == []
    assert accepted_foreign_cursor == []
    assert len(paged) >= 4, f"too few paged tools to mean anything: {sorted(paged)}"
    # Every view of the Library and every state of a fact has a cursor that was tried.
    assert {value for tool, value in paged_choices if tool == "list_library"} == {
        "read_next",
        "unread",
        "all",
        "unprocessed",
        "topics",
    }
    assert {value for tool, value in paged_choices if tool == "list_review_facts"} == {
        "accepted",
        "proposed",
        "rejected",
    }


@pytest.mark.asyncio
@pytest.mark.integration
async def test_another_owners_idempotency_key_replays_nothing() -> None:
    """The same key and the same arguments from two owners make two records, never A's reply."""

    container = create_container(make_settings(), database_factory())
    owner_a = await seed_owner(container, "owner_a", MARKER_A)
    owner_b = await seed_owner(container, "owner_b", MARKER_B)
    switch = ActorSwitch(owner_a.actor)
    server = create_mcp_server(container, actor_provider=switch, enable_auth=False)
    calls = {
        "create_domain": ("domain", {"name": "Shared name"}),
        "create_task": ("task", {"title": "Shared title"}),
        "create_contact": ("contact", {"display_name": "Shared name"}),
        "create_shopping_list": ("shopping_list", {"name": "Shared name"}),
    }
    async with Client(server) as client:
        for tool, (key, arguments) in calls.items():
            arguments = {**arguments, "idempotency_key": f"shared-key-{tool}"}
            switch.use(owner_a.actor)
            first = await client.call_tool(tool, arguments)
            switch.use(owner_b.actor)
            second = await client.call_tool(tool, arguments)
            assert first.structured_content and second.structured_content
            assert first.structured_content[key]["id"] != second.structured_content[key]["id"], tool


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_wiki_page_is_not_found_by_its_title_for_another_owner() -> None:
    """A title is no key to a page of another owner, whatever revision is asked for."""

    container = create_container(make_settings(), database_factory())
    owner_a = await seed_owner(container, "owner_a", MARKER_A)
    owner_b = await seed_owner(container, "owner_b", MARKER_B)
    switch = ActorSwitch(owner_a.actor)
    server = create_mcp_server(container, actor_provider=switch, enable_auth=False)
    title = f"{MARKER_A} wiki page"
    async with Client(server) as client:
        switch.use(owner_a.actor)
        own = await client.call_tool("get_library_page", {"title": title})
        assert (own.structured_content or {})["page"]["id"] == owner_a.records["library_page"].id
        switch.use(owner_b.actor)
        for arguments in ({"title": title}, {"title": title, "revision": 1}):
            other = await client.call_tool("get_library_page", arguments, raise_on_error=False)
            assert other.is_error and _code(other) == "not_found", arguments
            assert leaked(_output(other), owner_a, arguments) == []
