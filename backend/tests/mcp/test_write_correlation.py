"""Every MCP write tool hands the request's correlation id to its use case, so the audit event
it commits can be matched with the request log lines (and with the reply's `correlation_id`).

The matrix is derived from the tool registry: every tool annotated `readOnlyHint: false` must
either be exercised by the scenario, with its own correlation id, and leave an audit row carrying
exactly that id, or be named in an explicit exception list with its reason. Both lists may only
shrink: a new write tool fails its test until it is exercised, and a listed tool that starts to be
exercised or audited fails it until it is removed from the list.

The scenario runs once for the module; each write tool then has its own test case, so a failure
names the tool. The cases are the write tools of the reviewed contract snapshot, which a test
below ties to the registry the scenario lists.

The HTTP request is stood in for by a fixed scope: `request_correlation_id` reads
`sidekick.correlation_id` from it, exactly as the correlation middleware sets it.
"""

import asyncio
import base64
import os
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastmcp import Client
from sqlalchemy import text

from sidekick.api.app import create_container
from sidekick.communications.domain import SourceKind
from sidekick.health.domain.categories import Purpose
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.mcp import correlation
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from tests.contract_counts import write_tool_names
from tests.db import _cleanup_factory_for, database_factory
from tests.support import photo_files
from tests.support.app_origin import APP_ORIGIN, origin_for
from tests.support.journal_drafts import seed_entry_draft
from tests.support.settings import make_settings

#: Write tools the scenario exercises that commit no audit row, each with the reason. Only shrinks:
#: a tool that starts to audit fails the test until it is removed here. Every write tool audits,
#: except those below.
NO_AUDIT: dict[str, str] = {
    "answer_review": (
        "an answer is a row of the answer log (card, grade, time, the app's key, channel) and that "
        "log is its record; the use case audits no answer, so as to repeat none of it elsewhere"
    ),
    "set_day_pace": (
        "today's pace is kept in its own row for one day and nowhere else (ADR-018, section 10); "
        "audit rows cannot be deleted, so they would be a history of it"
    ),
    "record_check_in": "an answer has no audit row of its own (ADR-018, section 8)",
}

#: Tools whose audit event is also checked for replay: the same request again records no second
#: event. They were the unaudited ones of n116; the board reorder is checked separately.
REPLAYED: tuple[str, ...] = (
    "update_domain",
    "update_process",
    "create_task_step",
    "update_task_step",
    "complete_task_step",
    "reorder_task_steps",
    "create_step_action",
    "update_step_action",
    "complete_step_action",
    "reorder_step_actions",
    "create_saved_work_view",
    "update_saved_work_view",
    "add_journal_photo",
    "update_journal_photo",
    "trash_journal_photo",
    "restore_journal_photo",
    "archive_saved_work_view",
    "restore_saved_work_view",
    "update_journal_draft",
    "reject_journal_draft",
    "set_daily_journal_summary",
    "set_memory_settings",
    "exclude_from_memory",
    "set_ai_plan",
    "approve_ai_plan",
    "start_ai_step",
    "report_ai_step_result",
    "review_ai_step_result",
    "run_ai_plan",
    "cancel_ai_step_run",
    "mark_automation_report_seen",
    "update_library_settings",
    "update_review_settings",
    "save_to_library",
    "capture_to_library",
    "process_library_capture",
    "update_library_item",
    "save_library_page",
    "propose_review_facts",
    "suspend_review_card",
    "trash_review_fact",
    "begin_communication_delivery",
    "record_communication_delivery",
)

#: Write tools the scenario does not exercise yet. Only shrinks; remove a name when it is covered.
NOT_EXERCISED: frozenset[str] = frozenset()


#: The module's cases share one scenario run, so they stay on one xdist worker.
pytestmark = [pytest.mark.integration, pytest.mark.xdist_group("write-correlation")]

WRITE_TOOLS = sorted(write_tool_names())


@dataclass(frozen=True)
class Scenario:
    """What one run of the write scenario recorded."""

    registry_write_tools: set[str]
    calls: dict[str, str]  # tool name -> correlation id of its (first) call
    call_counts: dict[str, int]
    by_corr: dict[str, list[str]]  # correlation id -> the audit events recorded under it
    written: list[tuple[str, str]]  # (event, correlation id) of every row the scenario wrote
    written_rows: str  # every audit row the scenario wrote, as text


@pytest.fixture(scope="module")
def scenario() -> Scenario:
    with pytest.MonkeyPatch.context() as monkeypatch:
        return asyncio.run(_run_scenario(monkeypatch))


async def _approve_a_group(client: Client[Any], call: Callable[..., Any], key: str) -> None:
    """A second run whose kept rows the owner approves as one group."""

    run = (await call("start_triage_run", {"idempotency_key": key + "grstart"}))["run"]
    batch = await client.call_tool("get_triage_batch", {"run_id": run["id"]})
    verdicts = [
        {
            "item_id": row["item_id"],
            "seen": row["seen"],
            "verdict": "keep",
            "short": "Still wanted",
            "evidence": "Nothing says otherwise.",
            "still_open": False,
            "doubts": [],
            "sources": [{"title": "Note", "url": "https://example.com/note", "kind": "web"}],
        }
        for row in (batch.structured_content or {})["rows"]
    ]
    await call(
        "submit_triage_verdicts",
        {
            "run_id": run["id"],
            "pass_number": 1,
            "verdicts": verdicts,
            "finish": True,
            "idempotency_key": key + "grsubmit",
        },
    )
    shown = await client.call_tool(
        "get_triage_chapter", {"run_id": run["id"], "chapter": "stays", "surface": "desktop"}
    )
    content = shown.structured_content or {}
    group = content["group"]
    digests = {row["item_id"]: row["digest"] for row in content["rows"]}
    await call(
        "approve_triage_group",
        {
            "run_id": run["id"],
            "chapter": "stays",
            "part": 1,
            "group_digest": group["digest"],
            "rows": [{"item_id": item, "item_digest": digests[item]} for item in group["item_ids"]],
            "confirmed_count": len(group["item_ids"]),
            "shown_example_ids": group["example_item_ids"],
            "surface": "desktop",
            "decision_ticket": (shown.meta or {})[DECISION_TICKETS_META][
                f"approve_triage_group.desktop:{group['digest']}"
            ],
            "idempotency_key": key + "grapprove",
        },
    )


async def _run_scenario(monkeypatch: pytest.MonkeyPatch) -> Scenario:
    container = create_container(
        make_settings().model_copy(update={"ai_runner_enabled": True}), database_factory()
    )
    owner = container.auth.provision_user("corr_owner", "Corr Owner")
    # The phone's consents, without which no check-in is recorded. The phone speaks to the API,
    # which keeps the health guard.
    container.health.guard.claim()
    phone = Actor(owner, frozenset({"health:read", "health:consent"}))
    for purpose in (Purpose.CHECK_INS, Purpose.CLAUDE_OWN_ANSWERS):
        container.health.consents.grant(phone, uuid4(), purpose, CONSENT_VERSION)
    # Made before the audit rows are counted: creating a token is not a tool call of this scenario.
    hook = container.webhook_tokens.create(owner, "Doorbell hook", ["webhook:tasks:create"])
    admin = _cleanup_factory_for(os.environ["SIDEKICK_TEST_ADMIN_DATABASE_URL"])
    with admin() as session:
        known = set(session.execute(text("SELECT id FROM sidekick.audit_events")).scalars())

    current = {"id": "corr-unset"}
    monkeypatch.setattr(
        correlation,
        "get_http_request",
        lambda: SimpleNamespace(scope={"sidekick.correlation_id": current["id"]}),
    )
    server = create_mcp_server(
        container,
        actor_provider=lambda: Actor(owner, frozenset(MCP_SCOPES)),
        enable_auth=False,
        # An actor with every scope is the owner's own local process (health tools).
        channel=Channel(owner_process=True),
    )
    registry_write_tools = {
        tool.name
        for tool in await server.list_tools()
        if tool.annotations is not None and tool.annotations.readOnlyHint is False
    }
    calls: dict[str, str] = {}
    first_args: dict[str, dict[str, Any]] = {}
    call_counts: dict[str, int] = {}

    async with Client(server) as client:

        async def call(
            name: str, arguments: dict[str, Any], meta: dict[str, str] | None = None
        ) -> dict[str, Any]:
            current["id"] = f"corr-{name}-0123456789"
            calls.setdefault(name, current["id"])
            first_args.setdefault(name, arguments)
            call_counts[name] = call_counts.get(name, 0) + 1
            result = await client.call_tool(name, arguments, meta=meta or origin_for(name))
            return result.structured_content or {}

        key = "corr-key-"
        domain = (await call("create_domain", {"name": "Home", "idempotency_key": key + "dom"}))[
            "domain"
        ]
        await call(
            "update_domain",
            {
                "domain_id": domain["id"],
                "version": domain["version"],
                "idempotency_key": key + "udom",
                "changes": {"name": "House"},
            },
        )
        project = (
            await call(
                "create_project",
                {"domain_id": domain["id"], "title": "Garden", "idempotency_key": key + "prj"},
            )
        )["project"]
        await call(
            "update_project",
            {
                "project_id": project["id"],
                "version": project["version"],
                "idempotency_key": key + "uprj",
                "changes": {"title": "Allotment"},
            },
        )
        task = (await call("create_task", {"title": "Rake", "idempotency_key": key + "tsk"}))[
            "task"
        ]
        await call("create_task", {"title": "Weed", "idempotency_key": key + "tsk2"})
        await call("create_tasks", {"tasks": [{"title": "Mow"}], "idempotency_key": key + "tsks"})
        updated = (
            await call(
                "update_task",
                {
                    "task_id": task["id"],
                    "version": task["version"],
                    "idempotency_key": key + "utsk",
                    "changes": {"title": "Rake leaves"},
                },
            )
        )["task"]
        rescheduled = await call(
            "reschedule_tasks",
            {
                "items": [
                    {
                        "task_id": task["id"],
                        "expected_version": updated["version"],
                        "when": "tomorrow",
                    }
                ],
                "idempotency_key": key + "resched",
            },
        )
        await call(
            "complete_task",
            {
                "task_id": task["id"],
                "version": rescheduled["tasks"][0]["version"],
                "idempotency_key": key + "ctsk",
            },
        )
        contact = (
            await call("create_contact", {"display_name": "Sam", "idempotency_key": key + "con"})
        )["contact"]
        await call(
            "link_contact_to_project",
            {
                "contact_id": contact["id"],
                "project_id": project["id"],
                "idempotency_key": key + "link",
            },
        )
        await call(
            "archive_contact",
            {
                "contact_id": contact["id"],
                "expected_version": contact["version"],
                "idempotency_key": key + "acon",
            },
        )
        shopping = (
            await call("create_shopping_list", {"name": "Weekly", "idempotency_key": key + "list"})
        )["shopping_list"]

        # The board reorder: the complete todo column, replayed with the same key.
        column = (await client.call_tool("get_work_board", {"limit": 50})).structured_content
        assert column is not None
        todo = column["columns"]["todo"]
        assert len(todo) >= 2
        reorder_args = {
            "status": "todo",
            "items": [
                {"task_id": item["id"], "version": item["version"]} for item in reversed(todo)
            ],
            "idempotency_key": key + "reorder",
        }
        await call("reorder_work_board_column", reorder_args)
        await call("reorder_work_board_column", reorder_args)

        # Steps and actions under a task, then their reorder, archive and restore.
        live = (await call("create_task", {"title": "Steps", "idempotency_key": key + "tsk3"}))[
            "task"
        ]
        step = (
            await call(
                "create_task_step",
                {"task_id": live["id"], "title": "One", "idempotency_key": key + "step1"},
            )
        )["step"]
        step2 = (
            await call(
                "create_task_step",
                {"task_id": live["id"], "title": "Two", "idempotency_key": key + "step2"},
            )
        )["step"]
        await call(
            "reorder_task_steps",
            {
                "task_id": live["id"],
                "items": [
                    {"id": step2["id"], "version": step2["version"]},
                    {"id": step["id"], "version": step["version"]},
                ],
                "idempotency_key": key + "rsteps",
            },
        )
        step = (
            await call(
                "update_task_step",
                {
                    "step_id": step["id"],
                    "version": step["version"] + 1,
                    "changes": {"title": "One again"},
                    "idempotency_key": key + "ustep",
                },
            )
        )["step"]
        action = (
            await call(
                "create_step_action",
                {"step_id": step["id"], "title": "Act", "idempotency_key": key + "act1"},
            )
        )["action"]
        action2 = (
            await call(
                "create_step_action",
                {"step_id": step["id"], "title": "Act two", "idempotency_key": key + "act2"},
            )
        )["action"]
        await call(
            "reorder_step_actions",
            {
                "step_id": step["id"],
                "items": [
                    {"id": action2["id"], "version": action2["version"]},
                    {"id": action["id"], "version": action["version"]},
                ],
                "idempotency_key": key + "ract",
            },
        )
        await call(
            "update_step_action",
            {
                "action_id": action["id"],
                "version": action["version"] + 1,
                "changes": {"title": "Act again"},
                "idempotency_key": key + "uact",
            },
        )
        await call(
            "complete_step_action",
            {
                "action_id": action2["id"],
                "version": action2["version"] + 1,
                "idempotency_key": key + "cact",
            },
        )
        await call(
            "complete_task_step",
            {
                "step_id": step2["id"],
                "version": step2["version"] + 1,
                "idempotency_key": key + "cstep",
            },
        )
        await call(
            "archive_step_action",
            {
                "action_id": action["id"],
                "version": action["version"] + 2,
                "idempotency_key": key + "aact",
            },
        )
        await call(
            "restore_step_action",
            {
                "action_id": action["id"],
                "version": action["version"] + 3,
                "idempotency_key": key + "ract2",
            },
        )

        # Contacts: fields, aliases, links to a task, and archive then restore.
        sam = (await call("create_contact", {"display_name": "Kim", "idempotency_key": key + "k"}))[
            "contact"
        ]
        sam = (
            await call(
                "update_contact",
                {
                    "contact_id": sam["id"],
                    "expected_version": sam["version"],
                    "changes": {"display_name": "Kim L"},
                    "idempotency_key": key + "ucon",
                },
            )
        )["contact"]
        sam = (
            await call(
                "add_contact_alias",
                {
                    "contact_id": sam["id"],
                    "value": "K",
                    "expected_version": sam["version"],
                    "idempotency_key": key + "alias",
                },
            )
        )["contact"]
        await call(
            "remove_contact_alias",
            {
                "contact_id": sam["id"],
                "alias_id": sam["aliases"][0]["id"],
                "expected_version": sam["version"],
                "idempotency_key": key + "ralias",
            },
        )
        link_args = {
            "contact_id": sam["id"],
            "task_id": live["id"],
            "idempotency_key": key + "ltask",
        }
        await call("link_contact_to_task", link_args)
        await call("unlink_contact_from_task", {**link_args, "idempotency_key": key + "utask"})
        project_link = {"contact_id": sam["id"], "project_id": project["id"]}
        await call("link_contact_to_project", {**project_link, "idempotency_key": key + "lprj2"})
        await call(
            "unlink_contact_from_project", {**project_link, "idempotency_key": key + "uprj2"}
        )

        await call(
            "restore_contact",
            {
                "contact_id": contact["id"],
                "expected_version": contact["version"] + 1,
                "idempotency_key": key + "rcon",
            },
        )

        # Processes, saved views, step archive and the trash.
        process = (
            await call(
                "create_process",
                {"domain_id": domain["id"], "name": "Weekly", "idempotency_key": key + "proc"},
            )
        )["process"]
        await call(
            "update_process",
            {
                "process_id": process["id"],
                "version": process["version"],
                "changes": {"name": "Fortnightly"},
                "idempotency_key": key + "uproc",
            },
        )
        view_def = {"view": "agenda", "context": "all", "sort": "due_asc", "tags": ["home"]}
        view = (
            await call(
                "create_saved_work_view",
                {"name": "Mine", "definition": view_def, "idempotency_key": key + "view"},
            )
        )["saved_view"]
        view = (
            await call(
                "update_saved_work_view",
                {
                    "view_id": view["id"],
                    "version": view["version"],
                    "name": "Mine too",
                    "idempotency_key": key + "uview",
                },
            )
        )["saved_view"]
        archived_view = (
            await call(
                "archive_saved_work_view",
                {
                    "view_id": view["id"],
                    "version": view["version"],
                    "idempotency_key": key + "aview",
                },
            )
        )["saved_view"]
        await call(
            "restore_saved_work_view",
            {
                "view_id": view["id"],
                "version": archived_view["version"],
                "idempotency_key": key + "rview",
            },
        )
        step3 = (
            await call(
                "create_task_step",
                {"task_id": live["id"], "title": "Three", "idempotency_key": key + "step3"},
            )
        )["step"]
        archived_step = (
            await call(
                "archive_task_step",
                {
                    "step_id": step3["id"],
                    "version": step3["version"],
                    "idempotency_key": key + "astep",
                },
            )
        )["step"]
        await call(
            "restore_task_step",
            {
                "step_id": step3["id"],
                "version": archived_step["version"],
                "idempotency_key": key + "rstep",
            },
        )
        trashed = (await call("create_task", {"title": "Bin", "idempotency_key": key + "tsk4"}))[
            "task"
        ]
        moved = await call(
            "move_to_trash",
            {
                "kind": "task",
                "record_id": trashed["id"],
                "version": trashed["version"],
                "idempotency_key": key + "trash",
            },
        )
        await call(
            "restore_from_trash",
            {
                "kind": "task",
                "record_id": trashed["id"],
                "version": moved["version"],
                "idempotency_key": key + "untrash",
            },
        )

        # A review that archives a Task, and the restore that undoes it.
        reviewed = (await call("create_task", {"title": "Sweep", "idempotency_key": key + "tsk5"}))[
            "task"
        ]
        task_review = await call(
            "review_tasks",
            {
                "items": [
                    {
                        "task_id": reviewed["id"],
                        "expected_version": reviewed["version"],
                        "decision": "archive",
                    }
                ],
                "idempotency_key": key + "review",
            },
        )
        await call(
            "restore_task",
            {
                "task_id": reviewed["id"],
                "version": task_review["tasks"][0]["version"],
                "idempotency_key": key + "rtsk",
            },
        )

        # Shopping: items, patch, purchase one and a batch, rename the list.
        added = await call(
            "add_shopping_items",
            {
                "list_id": shopping["id"],
                "items": [{"client_ref": "a", "name": "Milk"}, {"client_ref": "b", "name": "Eggs"}],
                "idempotency_key": key + "shop",
            },
        )
        first, second = (entry["item"] for entry in added["items"])
        await call(
            "update_shopping_item",
            {
                "item_id": first["id"],
                "item": {"name": "Oat milk"},
                "version": first["version"],
                "idempotency_key": key + "ushop",
            },
        )
        await call(
            "set_shopping_item_purchased",
            {
                "item_id": first["id"],
                "purchased": True,
                "version": first["version"] + 1,
                "idempotency_key": key + "bought",
            },
        )
        await call(
            "set_shopping_items_purchased",
            {
                "items": [{"item_id": second["id"], "version": second["version"]}],
                "purchased": True,
                "idempotency_key": key + "bought2",
            },
        )
        await call(
            "update_shopping_list",
            {
                "list_id": shopping["id"],
                "name": "Weekly shop",
                "archived": False,
                "version": shopping["version"],
                "idempotency_key": key + "ulist",
            },
        )

        # An external reference on a task, then removed; and a journal entry.
        reference = (
            await call(
                "link_external_reference_to_task",
                {
                    "task_id": live["id"],
                    "kind": "mail",
                    "provider": "google_gmail",
                    "account_ref": "corr@example.com",
                    "external_id": "corr-external-1",
                    "title": "Thread",
                    "idempotency_key": key + "xref",
                },
            )
        )["reference"]
        await call(
            "unlink_external_reference_from_task",
            {
                "task_id": live["id"],
                "reference_id": reference["id"],
                "idempotency_key": key + "uxref",
            },
        )
        await call(
            "write_journal_entry",
            {
                "journal_date": "2026-07-25",
                "title": "A day",
                "source_text": "Raked the leaves.",
                "idempotency_key": key + "jrnl",
            },
        )

        # Journal: a source and a manual entry, an edit, the day summary, and two reviewed drafts.
        day = "2026-07-21"
        source = (
            await call(
                "create_journal_source",
                {
                    "source_type": "manual_text",
                    "journal_date": day,
                    "raw_text": "Cleared the shed.",
                    "idempotency_key": key + "jsrc",
                },
            )
        )["source"]
        manual = (
            await call(
                "create_manual_journal_entry",
                {
                    "source_id": source["id"],
                    "title": "Shed",
                    "summary": None,
                    "key_points": [],
                    "project_ids": [],
                    "task_ids": [],
                    "contact_ids": [],
                    "idempotency_key": key + "jman",
                },
            )
        )["entry"]
        await call(
            "update_journal_entry",
            {
                "entry_id": manual["id"],
                "expected_version": manual["version"],
                "title": "Shed cleared",
                "summary": "Tidier.",
                "key_points": [{"kind": "decision", "text": "Keep it tidy."}],
                "idempotency_key": key + "ujrnl",
            },
        )

        # A photo on that entry: added, edited, moved to the trash and taken back.
        photo = (
            await call(
                "add_journal_photo",
                {
                    "entry_id": manual["id"],
                    "photo": base64.b64encode(photo_files.jpeg()).decode(),
                    "thumbnail": base64.b64encode(photo_files.jpeg(320, 240)).decode(),
                    "idempotency_key": key + "jpho",
                },
            )
        )["photo"]
        edited_photo = (
            await call(
                "update_journal_photo",
                {
                    "photo_id": photo["id"],
                    "expected_version": photo["version"],
                    "changes": {"camera": "Pixel 9"},
                    "idempotency_key": key + "ujpho",
                },
            )
        )["photo"]
        trashed_photo = await call(
            "trash_journal_photo",
            {
                "photo_id": photo["id"],
                "expected_version": edited_photo["version"],
                "idempotency_key": key + "tjpho",
            },
        )
        await call(
            "restore_journal_photo",
            {
                "photo_id": photo["id"],
                "expected_version": trashed_photo["version"],
                "idempotency_key": key + "rjpho",
            },
        )
        fingerprint = (
            await client.call_tool("get_journal_day", {"journal_date": day})
        ).structured_content
        assert fingerprint is not None
        await call(
            "set_daily_journal_summary",
            {
                "journal_date": day,
                "summary_text": "A tidy day.",
                "expected_entry_fingerprint": fingerprint["entry_fingerprint"],
                "idempotency_key": key + "jsum",
            },
        )
        owner_actor = Actor(owner, frozenset(MCP_SCOPES))
        drafts: list[dict[str, Any]] = []
        for suffix in ("a", "b"):
            draft_source = (
                await call(
                    "create_journal_source",
                    {
                        "source_type": "manual_text",
                        "journal_date": day,
                        "raw_text": f"Draft source {suffix}.",
                        "idempotency_key": key + f"jdsrc{suffix}",
                    },
                )
            )["source"]
            draft_id = seed_entry_draft(
                container, owner_actor, UUID(draft_source["id"]), date.fromisoformat(day)
            )
            read = await client.call_tool("get_journal_draft", {"draft_id": str(draft_id)})
            assert read.structured_content is not None
            drafts.append(read.structured_content["draft"])
        keep, drop = drafts
        review = {
            "title": "Reviewed",
            "summary": None,
            "key_points": [],
            "task_proposals": keep["task_proposals"],
        }
        kept = (
            await call(
                "update_journal_draft",
                {
                    "draft_id": keep["id"],
                    "expected_version": keep["version"],
                    **review,
                    "idempotency_key": key + "udraft",
                },
            )
        )["draft"]
        await call(
            "finalize_journal_draft",
            {
                "draft_id": kept["id"],
                "expected_version": kept["version"],
                **review,
                "relation_selection": {"project_ids": [], "task_ids": [], "contact_ids": []},
                "idempotency_key": key + "fdraft",
            },
        )
        await call(
            "reject_journal_draft",
            {
                "draft_id": drop["id"],
                "expected_version": drop["version"],
                "idempotency_key": key + "rdraft",
            },
        )

        # AI steps: a plan, its approval, one started and reported run, and the owner's decision.
        ai_task = (
            await call("create_task", {"title": "Letter task", "idempotency_key": key + "aitsk"})
        )["task"]
        plan = (
            await call(
                "set_ai_plan",
                {
                    "task_id": ai_task["id"],
                    "task_version": ai_task["version"],
                    "idempotency_key": key + "aiplan",
                    "steps": [
                        {
                            "title": "Draft the letter",
                            "performer": "ai",
                            "ai_spec": {"goal": "Draft the letter to the landlord"},
                        }
                    ],
                },
            )
        )["plan"]
        await call(
            "approve_ai_plan",
            {
                "task_id": ai_task["id"],
                "digest": plan["digest"],
                "idempotency_key": key + "aiappr",
            },
        )
        # Before anything runs: a session that has run an automation or an AI step is refused.
        await call(
            "record_check_in",
            {
                "idempotency_key": key + "checkin",
                "instrument": "morning",
                "answers": {"energy": 3},
            },
        )
        # Claude's access is switched off with the ticket the app got with the switches.
        switches = await client.call_tool("get_health_sharing", {})
        sharing = (switches.meta or {})[DECISION_TICKETS_META]
        await call(
            "set_health_sharing",
            {
                "idempotency_key": key + "healthsharing",
                "part": "claude_own_answers",
                "on": False,
                "version": CONSENT_VERSION,
                "decision_ticket": sharing["set_health_sharing.false:claude_own_answers"],
            },
        )

        started = await call(
            "start_ai_step",
            {"step_id": plan["steps"][0]["step"]["id"], "idempotency_key": key + "aistart"},
        )
        reported = (
            await call(
                "report_ai_step_result",
                {
                    "run_id": started["run"]["id"],
                    "run_version": started["run"]["version"],
                    "outcome": "result",
                    "result": {"format": "text", "text": "Dear landlord", "summary": "A draft"},
                    "idempotency_key": key + "aireport",
                },
            )
        )["run"]
        await call(
            "review_ai_step_result",
            {
                "run_id": reported["id"],
                "run_version": reported["version"],
                "decision": "accept",
                "idempotency_key": key + "aireview",
            },
        )

        # The server runner: a second plan is queued for the server, then cancelled before a worker
        # takes it.
        server_task = (
            await call("create_task", {"title": "Server task", "idempotency_key": key + "svtsk"})
        )["task"]
        server_plan = (
            await call(
                "set_ai_plan",
                {
                    "task_id": server_task["id"],
                    "task_version": server_task["version"],
                    "idempotency_key": key + "svplan",
                    "steps": [
                        {
                            "title": "Summarise the letter",
                            "performer": "ai",
                            "ai_spec": {"goal": "Summarise the letter to the landlord"},
                        }
                    ],
                },
            )
        )["plan"]
        await call(
            "approve_ai_plan",
            {
                "task_id": server_task["id"],
                "digest": server_plan["digest"],
                "idempotency_key": key + "svappr",
            },
        )
        queued = await call(
            "run_ai_plan",
            {
                "task_id": server_task["id"],
                "digest": server_plan["digest"],
                "idempotency_key": key + "svrun",
            },
        )
        await call(
            "cancel_ai_step_run",
            {
                "run_id": queued["plan"]["steps"][0]["latest_run"]["id"],
                "run_version": queued["plan"]["steps"][0]["latest_run"]["version"],
                "idempotency_key": key + "svcancel",
            },
        )

        # Automations: a draft, the owner's approval of it, and a change that withdraws it.
        automation = (
            await call(
                "save_automation",
                {
                    "idempotency_key": key + "autosave",
                    "changes": {
                        "title": "Morning mail",
                        "purpose": "Collect what the morning mail asks of me",
                        "instruction": "Read yesterday's mail and propose tasks for requests.",
                        "sources": ["mail"],
                        "allowed_effects": ["create_task"],
                    },
                },
            )
        )["automation"]
        approved = (
            await call(
                "approve_automation",
                {
                    "automation_id": automation["id"],
                    "spec_digest": automation["spec_digest"],
                    "idempotency_key": key + "autoappr",
                },
            )
        )["automation"]
        run = (
            await call(
                "start_automation_run",
                {
                    "automation_id": approved["id"],
                    "runner": "claude",
                    "occurrence": "manual",
                    "idempotency_key": key + "autorun",
                },
            )
        )["run"]
        await call(
            "record_automation_results",
            {
                "run_id": run["id"],
                "datapoints": [
                    {
                        "kind": "person",
                        "fields": {"name": "Anna Svensson", "email": "anna@example.se"},
                        "source_kind": "mail",
                        "source_ref": "<corr-1@example.se>",
                        "key": "anna",
                    }
                ],
                "suggestions": [
                    {
                        "effect": "create_task.v1",
                        "payload": {"title": f"Suggested task {number}"},
                        "rationale": "The mail asks for it.",
                        "datapoint_refs": ["anna"],
                    }
                    for number in range(3)
                ],
                "final": True,
                "outcome": "ok",
                "idempotency_key": key + "autorec",
            },
        )
        # Suggestions: the owner approves one in the app, approves the checked group of the other
        # two, and undoes the first.
        listed = (await client.call_tool("list_suggestions", {})).structured_content or {}
        first, *rest = listed["items"]
        decided = await call(
            "decide_suggestions",
            {
                "items": [
                    {
                        "suggestion_id": first["id"],
                        "expected_version": first["version"],
                        "decision": "approve",
                    }
                ],
                "idempotency_key": key + "sugdec",
            },
            meta=APP_ORIGIN,
        )
        with admin() as session:
            session.execute(
                text(
                    "UPDATE sidekick.automation_suggestions SET check_state = 'checked', "
                    "verdict = 'ok', confidence = 99, bulk_eligible = true WHERE id = ANY(:ids)"
                ),
                {"ids": [UUID(card["id"]) for card in rest]},
            )
            session.commit()
        grouped = (await client.call_tool("list_suggestions", {})).structured_content or {}
        group = grouped["groups"][0]
        await call(
            "approve_suggestion_group",
            {
                "group_digest": group["group_digest"],
                "suggestion_ids": group["suggestion_ids"],
                "idempotency_key": key + "sugroup",
            },
        )
        await call(
            "undo_suggestion",
            {
                "suggestion_id": first["id"],
                "expected_version": decided["items"][0]["version"],
                "idempotency_key": key + "sugundo",
            },
        )
        await call(
            "mark_automation_report_seen",
            {
                "seen_until": "2026-01-01T00:00:00Z",
                "expected_version": 0,
                "idempotency_key": key + "autoseen",
            },
        )
        await call(
            "save_automation",
            {
                "automation_id": approved["id"],
                "expected_version": approved["version"],
                "idempotency_key": key + "autochange",
                "changes": {"model_tier": "strong"},
            },
        )

        # Ready conversations: a draft, a skipped day, and a start on another day.
        conversation = (
            await call(
                "save_ready_conversation",
                {
                    "idempotency_key": key + "readysave",
                    "changes": {
                        "title": "Evening review",
                        "cadence": {"frequency": "daily", "local_time": "18:00"},
                    },
                },
            )
        )["conversation"]
        await call(
            "skip_ready_conversation",
            {
                "conversation_id": conversation["id"],
                "day": (
                    datetime.now(container.settings.owner_zone).date() + timedelta(days=2)
                ).isoformat(),
                "idempotency_key": key + "readyskip",
            },
        )
        await call(
            "start_ready_conversation",
            {
                "conversation_id": conversation["id"],
                "idempotency_key": key + "readystart",
            },
        )

        # Communications: a Gmail matter (context is kept only where the instance allows it), its
        # reply draft, one context row and a review of the source.
        container.communications.sources.temporary_sources = frozenset({SourceKind.GMAIL})
        matter = (
            await call(
                "save_communication_items",
                {
                    "idempotency_key": key + "commitems",
                    "items": [
                        {
                            "changes": {
                                "title": "Reply to the supplier",
                                "source_kind": "gmail",
                                "account_label": "Gmail private",
                                "source_reference": {
                                    "provider": "google_gmail",
                                    "kind": "mail",
                                    "account_ref": "owner@example.test",
                                    "external_id": "thread-1",
                                    "title": "Supplier thread",
                                },
                            }
                        }
                    ],
                },
            )
        )["items"][0]["item"]
        await call(
            "set_communication_context",
            {
                "idempotency_key": key + "commcontext",
                "item_id": matter["id"],
                "text": "The supplier asks for an answer before Friday.",
            },
        )
        await call(
            "record_communication_review",
            {
                "idempotency_key": key + "commreview",
                "source_kind": "gmail",
                "account_label": "Gmail private",
                "window_from": "2026-12-01T08:00:00+01:00",
                "window_to": "2026-12-01T12:00:00+01:00",
                "scope_note": "Looked at the inbox",
                "item_ids": [matter["id"]],
            },
        )
        await call(
            "save_communication_draft",
            {
                "idempotency_key": key + "commdraft",
                "item_id": matter["id"],
                "body": "Thank you, we accept.",
                "destination": {"provider": "gmail", "recipients": ["supplier@example.test"]},
                "state": "ready_for_review",
            },
        )
        # The owner approves it in the app, with the ticket the app got when it read the matter;
        # Claude takes the one attempt and records what became of it.
        shown = await client.call_tool("get_communication_item", {"item_id": matter["id"]})
        reply = (shown.structured_content or {})["drafts"][0]
        tickets = (shown.meta or {})[DECISION_TICKETS_META]
        await call(
            "decide_communication_draft",
            {
                "idempotency_key": key + "commdecide",
                "draft_id": reply["id"],
                "digest": reply["digest"],
                "decision": "approve",
                "decision_ticket": tickets[f"decide_communication_draft.approve:{reply['id']}"],
            },
        )
        begun = await call(
            "begin_communication_delivery",
            {
                "idempotency_key": key + "commbegin",
                "draft_id": reply["id"],
                "digest": reply["digest"],
                "source_checked": True,
            },
        )
        await call(
            "record_communication_delivery",
            {
                "idempotency_key": key + "commrecord",
                "delivery_id": begun["delivery"]["id"],
                "outcome": "sent",
                "evidence": "agent_reported",
            },
        )

        # Priorities: the board is read for its version, then one priority is added.
        board = (await client.call_tool("get_priorities", {})).structured_content or {}
        await call(
            "set_priorities",
            {
                "idempotency_key": key + "prioset",
                "expected_version": board["version"],
                "changes": [{"op": "add", "tier": "top", "title": "Health first"}],
            },
        )

        # Licence and memory settings. The test instance has no licence public key, so the key is
        # refused and the refusal is audited (closed reason, no key text) under the request's id.
        await call("set_license_key", {"key": "not-a-real-licence-key"})
        await call("set_memory_settings", {"expected_version": 1, "paused": True})
        await call("exclude_from_memory", {"kind": "task", "id": live["id"], "excluded": True})

        # The Library and Repetition: both are switched on, a source is saved, a capture is saved
        # and processed, a wiki page names the source, two facts are proposed and the owner decides
        # (one card), then the card is answered and suspended and its fact goes to the trash.
        await call("update_library_settings", {"idempotency_key": key + "libon", "enabled": True})
        await call("update_review_settings", {"idempotency_key": key + "reviewon", "enabled": True})
        source = (
            await call(
                "save_to_library",
                {
                    "idempotency_key": key + "libsave",
                    "title": "Hedgehog winter",
                    "body_markdown": "Hedgehogs sleep from November.",
                },
            )
        )["item"]
        capture = (
            await call(
                "capture_to_library",
                {"idempotency_key": key + "libcapture", "text": "Moles dig tunnels at night."},
            )
        )["item"]
        await call(
            "process_library_capture",
            {
                "idempotency_key": key + "libprocess",
                "item_id": capture["id"],
                "expected_version": capture["version"],
                "body_markdown": "Moles dig tunnels at night.",
            },
        )
        await call(
            "update_library_item",
            {
                "idempotency_key": key + "libupdate",
                "item_id": source["id"],
                "expected_version": source["version"],
                "changes": {"read_next": True},
            },
        )
        await call(
            "save_library_page",
            {
                "idempotency_key": key + "libpage",
                "title": "Garden animals",
                "body_markdown": "See [[Hedgehog winter]].",
                "item_ids": [source["id"]],
            },
        )
        proposal = await call(
            "propose_review_facts",
            {
                "idempotency_key": key + "libpropose",
                "item_id": source["id"],
                "facts": [
                    {"prompt": "When do hedgehogs sleep?", "answer": "From November."},
                    {"prompt": "Where do moles dig?", "answer": "Under the lawn."},
                ],
            },
        )
        kept, dropped = (fact["id"] for fact in proposal["facts"])
        decided = await call(
            "decide_review_facts",
            {
                "idempotency_key": key + "libdecide",
                "proposal_id": proposal["proposal_id"],
                "accepted_ids": [kept],
                "rejected_ids": [dropped],
            },
        )
        card = decided["facts"][0]["card_id"]
        await call(
            "answer_review",
            {
                "idempotency_key": key + "reviewanswer",
                "card_id": card,
                "grade": "good",
                "reviewed_at": datetime.now(UTC).isoformat(),
            },
        )
        await call(
            "suspend_review_card", {"idempotency_key": key + "reviewsuspend", "card_id": card}
        )
        await call("trash_review_fact", {"idempotency_key": key + "libtrash", "fact_id": kept})

        await call("set_day_pace", {"idempotency_key": key + "daypace", "pace": "calmer"})
        # A triage run: started, one verdict, ended early by the owner, an approval and its undo,
        # then closed.
        triage = (await call("start_triage_run", {"idempotency_key": key + "trstart"}))["run"]
        batch = await client.call_tool("get_triage_batch", {"run_id": triage["id"]})
        row = (batch.structured_content or {})["rows"][0]
        await call(
            "submit_triage_verdicts",
            {
                "run_id": triage["id"],
                "pass_number": 1,
                "verdicts": [
                    {
                        "item_id": row["item_id"],
                        "seen": row["seen"],
                        "verdict": "keep",
                        "short": "Still wanted",
                        "evidence": "Nothing says otherwise.",
                        "still_open": True,
                        "doubts": [],
                    }
                ],
                "idempotency_key": key + "trsubmit",
            },
        )

        async def finish_triage(to: str, key_suffix: str) -> None:
            overview = await client.call_tool("get_triage_run", {"run_id": triage["id"]})
            await call(
                "finish_triage_run",
                {
                    "run_id": triage["id"],
                    "to": to,
                    "expected_version": (overview.structured_content or {})["run"]["version"],
                    "decision_ticket": (overview.meta or {})[DECISION_TICKETS_META][
                        f"finish_triage_run.{to}:{triage['id']}"
                    ],
                    "idempotency_key": key + key_suffix,
                },
            )

        await finish_triage("ready", "trready")

        async def shown_row() -> tuple[dict[str, Any], dict[str, str]]:
            shown = await client.call_tool("get_triage_item", {"item_id": row["item_id"]})
            return (shown.structured_content or {})["row"], (shown.meta or {})[
                DECISION_TICKETS_META
            ]

        proposed, tickets = await shown_row()
        decision = (
            await call(
                "decide_triage_item",
                {
                    "item_id": row["item_id"],
                    "item_digest": proposed["digest"],
                    "decision": "approve",
                    "decision_ticket": tickets[f"decide_triage_item:{row['item_id']}"],
                    "idempotency_key": key + "trdecide",
                },
            )
        )["decision"]
        _, tickets = await shown_row()
        await call(
            "undo_triage_decision",
            {
                "decision_id": decision["id"],
                "expected_version": decision["version"],
                "decision_ticket": tickets[f"undo_triage_decision:{decision['id']}"],
                "idempotency_key": key + "trundo",
            },
        )
        await finish_triage("closed", "trclose")
        await _approve_a_group(client, call, key)

        # The webhook token made before the scenario started is revoked once the owner confirms.
        await call(
            "revoke_connection",
            {"kind": "webhook_token", "connection_id": str(hook.record.id)},
        )

    async with Client(server) as client:
        for name in REPLAYED:
            current["id"] = calls[name]
            await client.call_tool(name, first_args[name], meta=origin_for(name))

    with admin() as session:
        rows = session.execute(
            text("SELECT id, event, correlation_id FROM sidekick.audit_events")
        ).all()
    written = [(event, corr) for row_id, event, corr in rows if row_id not in known]
    by_corr: dict[str, list[str]] = {}
    for event, corr in written:
        by_corr.setdefault(corr, []).append(event)
    with admin() as session:
        dumps = session.execute(
            text("SELECT id, to_jsonb(a)::text FROM sidekick.audit_events a")
        ).all()
    return Scenario(
        registry_write_tools=registry_write_tools,
        calls=calls,
        call_counts=call_counts,
        by_corr=by_corr,
        written=written,
        written_rows=" ".join(dump for row_id, dump in dumps if row_id not in known),
    )


@pytest.mark.parametrize("tool", WRITE_TOOLS)
def test_write_tool_audits_its_requests_correlation_id(tool: str, scenario: Scenario) -> None:
    if tool in NOT_EXERCISED:
        assert tool not in scenario.calls, f"{tool} is exercised; remove it from NOT_EXERCISED"
        return
    assert tool in scenario.calls, f"{tool} is not exercised by the scenario"
    corr = scenario.calls[tool]
    if tool in NO_AUDIT:
        assert corr not in scenario.by_corr, f"{tool} is listed as unaudited but audits"
    else:
        assert corr in scenario.by_corr, f"{tool} wrote no audit row with its correlation id"


@pytest.mark.parametrize("tool", REPLAYED)
def test_a_replayed_request_adds_no_second_audit_event(tool: str, scenario: Scenario) -> None:
    # Each tool left one event per distinct call it made; the replay added none.
    events = scenario.by_corr[scenario.calls[tool]]
    assert len(events) == scenario.call_counts[tool], f"{tool} audited a replay"


def test_the_matrix_covers_every_registry_write_tool(scenario: Scenario) -> None:
    exercised = set(scenario.calls)
    assert set(WRITE_TOOLS) == scenario.registry_write_tools, (
        "contracts/mcp-tools.generated.json and the registry disagree on the write tools"
    )
    assert exercised <= scenario.registry_write_tools
    assert scenario.registry_write_tools - exercised == NOT_EXERCISED
    assert set(NO_AUDIT) <= exercised
    assert set(REPLAYED) <= exercised


def test_every_audit_row_carries_the_correlation_id_of_one_of_the_scenarios_calls(
    scenario: Scenario,
) -> None:
    known_ids = set(scenario.calls.values())
    assert [(event, corr) for event, corr in scenario.written if corr not in known_ids] == []


def test_the_board_reorder_replayed_with_the_same_key_records_the_event_once(
    scenario: Scenario,
) -> None:
    assert scenario.by_corr[scenario.calls["reorder_work_board_column"]] == ["task.board_reordered"]


@pytest.mark.parametrize(
    "content",
    [
        "Garden",
        "Allotment",
        "Fortnightly",
        "Mine too",
        "One again",
        "Act again",
        "Reviewed",
        "Shed",
        "A tidy day",
        "Steps",
        "Sweep",
        "Letter task",
        "Draft the letter",
        "Dear landlord",
        "not-a-real-licence-key",
        "Doorbell hook",
        "Hedgehog winter",
        "Hedgehogs sleep from November.",
        "Moles dig tunnels at night.",
        "Garden animals",
        "When do hedgehogs sleep?",
        "Under the lawn.",
        "Still wanted",
        "Nothing says otherwise.",
    ],
)
def test_audit_events_are_content_free(content: str, scenario: Scenario) -> None:
    """No title, name or text the scenario wrote is in any row."""
    assert content not in scenario.written_rows, f"audit rows carry {content!r}"
