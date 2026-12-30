"""Support for the cross-owner isolation tests: two seeded owners, the schema walk that finds every
identifier a tool accepts, and the digest of one owner's rows.

Nothing here asserts. `tests/contract/test_cross_owner_isolation.py` does.
"""

from __future__ import annotations

import base64
import itertools
import json
from collections.abc import Awaitable, Callable, Iterator
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastmcp import Client
from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container
from sidekick.communications.delivery_service import Decision
from sidekick.communications.domain import SourceKind
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.change_source import change_source
from sidekick.shared.persistence.models import PushReminderRow
from sidekick.shared.types import Actor, utc_now
from tests.support import photo_files
from tests.support.app_origin import origin_for
from tests.support.cross_owner_triage import seed_triage
from tests.support.journal_drafts import seed_entry_draft

JOURNAL_DATE = "2026-07-21"
ALL_SCOPES = frozenset(MCP_SCOPES)

# Every title, name and text of an owner starts with its marker, so a response that holds the
# other owner's marker holds the other owner's data. Queries use the marker word as well.
MARKER_A = "alphasecret"
MARKER_B = "bravoown"

# The identifier parameter names, and the kind of seeded record each one points at.
NAME_KIND: dict[str, str] = {
    # The listed trashed Tasks of `POST /companion/v1/trash/empty`.
    "expected": "task",
    "task_id": "task",
    "task_ids": "task",
    "project_id": "project",
    "project_ids": "project",
    "add_project_ids": "project",
    "remove_project_ids": "project",
    "domain_id": "domain",
    "process_id": "process",
    "contact_id": "contact",
    "contact_ids": "contact",
    "add_contact_ids": "contact",
    "remove_contact_ids": "contact",
    "waiting_on_contact_id": "contact",
    "waiting_contact_id": "contact",
    "merge_into_task_id": "task",
    # A triage run's decision; the run and its rows share their argument names with other records.
    "decision_id": "triage_decision",
    "recipient_contact_id": "contact",
    "entry_id": "entry",
    "photo_id": "photo",
    "source_id": "source",
    "replaces_source_id": "source",
    "draft_id": "draft",
    "run_id": "run",
    "automation_id": "automation",
    "conversation_id": "conversation",
    "suggestion_id": "suggestion",
    "suggestion_ids": "suggestion",
    "list_id": "list",
    "item_id": "item",
    "step_id": "step",
    "action_id": "action",
    "alias_id": "alias",
    "view_id": "view",
    "replaces_id": "priority",
    "reference_id": "reference",
    "connection_id": "connection",
    "reminder_id": "reminder",
    # The activity filter names a record of the type given next to it; the sweep uses `task`.
    "aggregate_id": "task",
    # The Library: a wiki page (a topic is one), a fact, the proposal a fact came in, and the card a
    # fact became. `accepted_ids` and `rejected_ids` name facts that still wait for the owner's yes.
    "topic_id": "library_page",
    "page_id": "library_page",
    "fact_id": "library_fact",
    "proposal_id": "library_proposal",
    "accepted_ids": "proposed_fact",
    "rejected_ids": "proposed_fact",
    "card_id": "review_card",
}
# `kind` enum values (trash, memory exclusion, change refs) to the seeded kind they address.
ENUM_KIND: dict[str, str] = {
    "journal_entry": "entry",
    "shopping_item": "item",
    "communication_item": "matter",
}
# Parameters whose name a shopping item or a journal draft also uses, but which a Communications
# tool means as its own record.
TOOL_PARAM_KIND: dict[tuple[str, str], str] = {
    ("get_communication_item", "item_id"): "matter",
    ("save_communication_items", "item_id"): "matter",
    ("save_communication_draft", "item_id"): "matter",
    ("save_communication_draft", "draft_id"): "reply_draft",
    ("decide_communication_draft", "draft_id"): "reply_draft",
    ("begin_communication_delivery", "draft_id"): "reply_draft",
    ("record_communication_delivery", "delivery_id"): "delivery",
    ("set_communication_context", "item_id"): "matter",
    ("set_communication_context", "context_id"): "context",
    ("record_communication_review", "item_ids"): "gmail_matter",
    # A triage run and its rows are not an AI run or a shopping item.
    ("get_triage_run", "run_id"): "triage_run",
    ("get_triage_batch", "run_id"): "triage_run",
    ("get_triage_chapter", "run_id"): "triage_run",
    ("submit_triage_verdicts", "run_id"): "triage_run",
    ("finish_triage_run", "run_id"): "triage_run",
    ("submit_triage_verdicts", "item_id"): "triage_item",
    ("get_triage_item", "item_id"): "triage_item",
    ("decide_triage_item", "item_id"): "triage_item",
    # The Library's sources are not shopping items.
    ("approve_triage_group", "run_id"): "triage_run",
    ("approve_triage_group", "item_id"): "triage_item",
    ("approve_triage_group", "shown_example_ids"): "triage_item",
    ("get_library_item", "item_id"): "library_item",
    ("process_library_capture", "item_id"): "library_item",
    ("update_library_item", "item_id"): "library_item",
    ("propose_review_facts", "item_id"): "library_item",
    ("list_review_facts", "item_id"): "library_item",
    ("save_library_page", "item_ids"): "library_item",
}
# The values of an enum parameter that change which rows a tool reads, so each one is tried. The
# first value is the schema's default, which `kind_choices` would use alone.
ENUM_CHOICES: dict[tuple[str, str], tuple[str, ...]] = {
    ("list_library", "view"): ("read_next", "unread", "all", "unprocessed", "topics"),
    ("list_review_facts", "state"): ("accepted", "proposed", "rejected"),
}
# A bare `id` or `record_id` takes its kind from a sibling `kind`, else from the nearest
# `*_ids` ancestor, else from the tool.
TOOL_ID_KIND: dict[str, str] = {
    "reorder_task_steps": "step",
    "reorder_step_actions": "action",
    "set_priorities": "priority",
}
# The rest of the change a priority identifier sits in, so the call is well formed and a refusal
# cannot come from the sample: an `add` takes no `id` of its own and needs a tier and a title, a
# `verify_link` needs the priority it verifies. Merged into `changes[0]`; the value is built from
# the caller.
CHANGE_FOR_SLOT: dict[tuple[str, str], Callable[[OwnerSeed], dict[str, Any]]] = {
    ("set_priorities", "changes.0.id"): lambda caller: {"op": "remove"},
    ("set_priorities", "changes.0.replaces_id"): lambda caller: {"tier": "top", "title": "Other"},
    ("set_priorities", "changes.0.links.0.id"): lambda caller: {"tier": "top", "title": "Other"},
    ("set_priorities", "changes.0.link.id"): lambda caller: {
        "op": "verify_link",
        "id": caller.records["priority"].id,
    },
    # A verdict is well formed and formed on the caller's own row, so that only the slot tried can
    # be why it is refused.
    ("submit_triage_verdicts", "verdicts.0.item_id"): lambda caller: _verdict_on(caller),
    ("submit_triage_verdicts", "verdicts.0.contact_id"): lambda caller: _verdict_on(caller),
    ("submit_triage_verdicts", "verdicts.0.merge_into_task_id"): lambda caller: _verdict_on(
        caller, verdict="merge", reason="replaced"
    ),
    ("submit_triage_verdicts", "verdicts.0.waiting_contact_id"): lambda caller: _verdict_on(
        caller, verdict="waiting", reason=None
    ),
}


def _verdict_on(
    caller: OwnerSeed, *, verdict: str = "done", reason: str | None = "already_answered"
) -> dict[str, Any]:
    fields = {"seen": caller.values["triage_seen"], "verdict": verdict, "reason": reason}
    return {name: value for name, value in fields.items() if value is not None}


# Not references: free text or opaque keys that merely end in `_id`.
NOT_A_REFERENCE = frozenset(
    {
        "external_id",
        "idempotency_key",
        "client_ref",
        "account_ref",
        # The key a phone gives an answer so that sending it again writes nothing twice.
        "client_review_id",
    }
)
# Tools that act on a record only once it is in the trash.
TRASHED_TOOLS = frozenset({"restore_from_trash", "restore_journal_photo"})

VERSIONED = frozenset(
    {
        "domain",
        "process",
        "project",
        "task",
        "contact",
        "entry",
        "photo",
        "draft",
        "run",
        "automation",
        "conversation",
        "suggestion",
        "list",
        "item",
        "step",
        "action",
        "view",
        "reference",
        "matter",
        "gmail_matter",
        "reply_draft",
        "priority",
        "library_item",
        "library_page",
        "library_fact",
        "triage_run",
        "triage_decision",
    }
)
# The parameters that carry the version of the record the call changes.
VERSION_NAMES = ("version", "expected_version", "run_version", "task_version")
TRASHABLE = (
    "domain",
    "process",
    "project",
    "task",
    "step",
    "action",
    "contact",
    "entry",
    "item",
    "matter",
    "library_item",
    "library_page",
)


@dataclass(frozen=True, slots=True)
class Record:
    id: str
    version: int | None


@dataclass
class OwnerSeed:
    name: str
    marker: str
    user_id: UUID
    records: dict[str, Record] = field(default_factory=dict)
    values: dict[str, str] = field(default_factory=dict)
    """What goes beside a record in a call, such as the digest of the row as it was shown."""

    def name_record(self, kind: str, record_id: UUID, version: int | None = None) -> None:
        self.records[kind] = Record(str(record_id), version)

    @property
    def actor(self) -> Actor:
        return Actor(self.user_id, ALL_SCOPES)

    @property
    def needles(self) -> list[str]:
        """What marks a text as this owner's: labels are `<marker> <kind>`, tags `<marker>tag`."""

        return [f"{self.marker} ", f"{self.marker}tag"]

    def ids(self) -> set[str]:
        return {record.id for record in self.records.values()}


def enum_for(kind: str) -> str:
    """The `kind` enum value that addresses a seeded kind (the reverse of `ENUM_KIND`)."""

    return {value: key for key, value in ENUM_KIND.items()}.get(kind, kind)


async def seed_owner(container: Container, name: str, marker: str) -> OwnerSeed:
    """One record of every kind, made through the tools with every scope, plus one trashed
    record of each trashable kind (key `trashed_<kind>`)."""

    user_id = container.auth.provision_user(name, name.title())
    seed = OwnerSeed(name, marker, user_id)
    seed_actor = seed.actor
    counter = itertools.count()
    server = create_mcp_server(container, actor_provider=lambda: seed_actor, enable_auth=False)

    async with Client(server) as client:

        async def call(tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
            arguments = {**arguments, "idempotency_key": f"{name}-{next(counter)}-{uuid4().hex}"}
            result = await client.call_tool(tool, arguments, meta=origin_for(tool))
            return result.structured_content or {}

        def label(kind: str) -> str:
            return f"{marker} {kind}"

        async def make_domain(text_: str) -> dict[str, Any]:
            return (
                await call("create_domain", {"name": label(text_), "description": label(text_)})
            )["domain"]

        async def make(kind: str) -> Record:
            """A fresh record of `kind` on its own parent chain."""

            if kind == "domain":
                item = await make_domain("domain")
            elif kind == "process":
                parent = await make_domain("domain of process")
                created = await call(
                    "create_process", {"domain_id": parent["id"], "name": label("process")}
                )
                item = created["process"]
            elif kind == "project":
                parent = await make_domain("domain of project")
                created = await call(
                    "create_project",
                    {
                        "domain_id": parent["id"],
                        "title": label("project"),
                        "description": label("project"),
                    },
                )
                item = created["project"]
            elif kind == "task":
                item = (await call("create_task", {"title": label("task")}))["task"]
            elif kind == "step":
                task = await make("task")
                created = await call(
                    "create_task_step", {"task_id": task.id, "title": label("step")}
                )
                item = created["step"]
            elif kind == "action":
                step = await make("step")
                created = await call(
                    "create_step_action", {"step_id": step.id, "title": label("action")}
                )
                item = created["action"]
            elif kind == "contact":
                created = await call("create_contact", {"display_name": label("contact")})
                item = created["contact"]
            elif kind == "entry":
                created = await call(
                    "write_journal_entry",
                    {
                        "journal_date": JOURNAL_DATE,
                        "title": label("entry"),
                        "source_text": label("entry source"),
                        "summary": label("entry summary"),
                    },
                )
                item = created["entry"]
            elif kind == "photo":
                parent = await make("entry")
                created = await call(
                    "add_journal_photo",
                    {
                        "entry_id": parent.id,
                        "photo": base64.b64encode(photo_files.jpeg()).decode(),
                        "thumbnail": base64.b64encode(photo_files.jpeg(320, 240)).decode(),
                        "alt_text": label("photo"),
                        "camera": label("camera"),
                        "location": {"lat": 59.33, "lon": 18.07, "name": label("place")},
                    },
                )
                item = created["photo"]
            elif kind == "list":
                item = (await call("create_shopping_list", {"name": label("list")}))[
                    "shopping_list"
                ]
            elif kind == "item":
                shopping_list = await make("list")
                added = await call(
                    "add_shopping_items",
                    {
                        "list_id": shopping_list.id,
                        "items": [{"name": label("item"), "client_ref": "ref-1"}],
                    },
                )
                item = added["items"][0]["item"]
            elif kind == "matter":
                created = await call(
                    "save_communication_items", {"items": [{"changes": {"title": label("matter")}}]}
                )
                item = created["items"][0]["item"]
            elif kind == "gmail_matter":
                created = await call(
                    "save_communication_items",
                    {
                        "items": [
                            {
                                "changes": {
                                    "title": label("gmail matter"),
                                    "source_kind": "gmail",
                                    "account_label": label("account"),
                                    "source_reference": {
                                        "provider": "google_gmail",
                                        "kind": "mail",
                                        "account_ref": f"{marker}@example.test",
                                        "external_id": f"{marker}-thread-{next(counter)}",
                                        "title": label("thread"),
                                    },
                                }
                            }
                        ]
                    },
                )
                item = created["items"][0]["item"]
            elif kind == "library_item":
                saved = await call(
                    "save_to_library",
                    {
                        "title": label(f"library source {next(counter)}"),
                        "body_markdown": label("text"),
                    },
                )
                item = saved["item"]
            elif kind == "library_page":
                created = await call(
                    "save_library_page",
                    {"title": label(f"wiki page {next(counter)}"), "body_markdown": label("text")},
                )
                item = created["page"]
            elif kind == "context":
                # Context is kept only for a source the instance switches temporary content on
                # for, so the owner's Gmail matter gets one row while the switch is on.
                matter = await make("gmail_matter")
                sources = container.communications.sources
                before = sources.temporary_sources
                sources.temporary_sources = frozenset({SourceKind.GMAIL})
                try:
                    written = await call(
                        "set_communication_context",
                        {"item_id": matter.id, "text": label("context text")},
                    )
                finally:
                    sources.temporary_sources = before
                return Record(written["context_id"], None)
            elif kind == "delivery":
                # An approved reply with an attempt under way. The owner's tap is made at the use
                # case, as the app would; the tool takes it only with a ticket.
                matter = await make("matter")
                created = await call(
                    "save_communication_draft",
                    {
                        "item_id": matter.id,
                        "body": label("reply on its way"),
                        "destination": {
                            "provider": "gmail",
                            "recipients": [f"{marker}-recipient@example.test"],
                        },
                        "state": "ready_for_review",
                    },
                )
                reply = created["draft"]
                with change_source("you"):
                    container.communications.delivery.decide(
                        seed_actor,
                        draft_id=UUID(reply["id"]),
                        digest=reply["digest"],
                        decision=Decision.APPROVE,
                        idempotency_key=f"seed-approve-{reply['id']}",
                    )
                begun = await call(
                    "begin_communication_delivery",
                    {
                        "draft_id": reply["id"],
                        "digest": reply["digest"],
                        "source_checked": True,
                    },
                )
                return Record(begun["delivery"]["id"], None)
            elif kind == "reply_draft":
                matter = await make("matter")
                created = await call(
                    "save_communication_draft",
                    {"item_id": matter.id, "body": label("reply draft body")},
                )
                item = created["draft"]
            else:
                raise AssertionError(kind)
            return Record(item["id"], item.get("version"))

        for kind in (
            "domain",
            "process",
            "project",
            "contact",
            "entry",
            "list",
            "item",
            "matter",
            "reply_draft",
            "gmail_matter",
            "context",
            "delivery",
        ):
            seed.records[kind] = await make(kind)
        seed.records["photo"] = await make("photo")
        # A task inside the project, with a tag, a contact, a step, an action and a reference.
        task = (
            await call(
                "create_task",
                {
                    "title": label("task"),
                    "description": label("task description"),
                    "project_id": seed.records["project"].id,
                    "tags": [f"{marker}tag"],
                    "contact_ids": [seed.records["contact"].id],
                },
            )
        )["task"]
        seed.records["task"] = Record(task["id"], task["version"])
        # More of what is listed, so a list tool has a second page for a cursor to point at.
        for index in range(2):
            await call(
                "create_task",
                {"title": label(f"task {index}"), "project_id": seed.records["project"].id},
            )
            await call(
                "create_project",
                {"domain_id": seed.records["domain"].id, "title": label(f"project {index}")},
            )
            await call("create_contact", {"display_name": label(f"contact {index}")})
            await call("create_shopping_list", {"name": label(f"list {index}")})
            await call(
                "write_journal_entry",
                {
                    "journal_date": JOURNAL_DATE,
                    "title": label(f"entry {index}"),
                    "source_text": label(f"entry source {index}"),
                },
            )
        step = (await call("create_task_step", {"task_id": task["id"], "title": label("step")}))[
            "step"
        ]
        seed.records["step"] = Record(step["id"], step["version"])
        action = (
            await call("create_step_action", {"step_id": step["id"], "title": label("action")})
        )["action"]
        seed.records["action"] = Record(action["id"], action["version"])
        contact = seed.records["contact"]
        aliased = (
            await call(
                "add_contact_alias",
                {
                    "contact_id": contact.id,
                    "value": label("alias"),
                    "expected_version": contact.version,
                },
            )
        )["contact"]
        seed.records["contact"] = Record(contact.id, aliased["version"])
        seed.records["alias"] = Record(aliased["aliases"][0]["id"], None)
        reference = (
            await call(
                "link_external_reference_to_task",
                {
                    "task_id": task["id"],
                    "kind": "mail",
                    "provider": "other",
                    "account_ref": label("account"),
                    "external_id": label("external"),
                    "title": label("reference"),
                },
            )
        )["reference"]
        seed.records["reference"] = Record(reference["id"], reference["version"])
        view = (
            await call(
                "create_saved_work_view",
                {"name": label("view"), "definition": {"view": "list", "context": "all"}},
            )
        )["saved_view"]
        seed.records["view"] = Record(view["id"], view["version"])
        source = (
            await call(
                "create_journal_source",
                {
                    "source_type": "manual_text",
                    "journal_date": JOURNAL_DATE,
                    "raw_text": label("draft source"),
                },
            )
        )["source"]
        seed.records["source"] = Record(source["id"], None)
        draft_id = seed_entry_draft(
            container, seed_actor, UUID(source["id"]), date.fromisoformat(JOURNAL_DATE)
        )
        read = await client.call_tool("get_journal_draft", {"draft_id": str(draft_id)})
        assert read.structured_content is not None
        seed.records["draft"] = Record(str(draft_id), read.structured_content["draft"]["version"])
        # An AI step run that waits for the owner: a plan, its approval, a start and a report.
        ai_task = await make("task")
        plan = (
            await call(
                "set_ai_plan",
                {
                    "task_id": ai_task.id,
                    "task_version": ai_task.version,
                    "steps": [
                        {
                            "title": label("ai step"),
                            "performer": "ai",
                            "ai_spec": {"goal": label("ai goal")},
                        }
                    ],
                },
            )
        )["plan"]
        await call("approve_ai_plan", {"task_id": ai_task.id, "digest": plan["digest"]})
        started = await call("start_ai_step", {"step_id": plan["steps"][0]["step"]["id"]})
        reported = (
            await call(
                "report_ai_step_result",
                {
                    "run_id": started["run"]["id"],
                    "run_version": started["run"]["version"],
                    "outcome": "result",
                    "result": {
                        "format": "text",
                        "text": label("ai result"),
                        "summary": label("ai summary"),
                    },
                },
            )
        )["run"]
        seed.records["run"] = Record(reported["id"], reported["version"])
        # An automation, drafted by the owner's Claude.
        automation = (
            await call(
                "save_automation",
                {
                    "changes": {
                        "title": label("automation"),
                        "purpose": label("automation purpose"),
                        "instruction": label("automation instruction"),
                    }
                },
            )
        )["automation"]
        seed.records["automation"] = Record(automation["id"], automation["version"])
        # A ready conversation, drafted by the owner's Claude.
        conversation = (
            await call(
                "save_ready_conversation",
                {
                    "changes": {
                        "title": label("ready conversation"),
                        "instruction": label("ready instruction"),
                        "cadence": {"frequency": "daily", "local_time": "18:00"},
                    }
                },
            )
        )["conversation"]
        seed.records["conversation"] = Record(conversation["id"], conversation["version"])
        # A suggestion: an approved automation, one run of it and one card the run proposed.
        runnable = (
            await call(
                "save_automation",
                {
                    "changes": {
                        "title": label("runnable automation"),
                        "purpose": label("runnable purpose"),
                        "instruction": label("runnable instruction"),
                        "sources": ["mail"],
                        "allowed_effects": ["create_task"],
                    }
                },
            )
        )["automation"]
        await call(
            "approve_automation",
            {"automation_id": runnable["id"], "spec_digest": runnable["spec_digest"]},
        )
        run = (
            await call(
                "start_automation_run",
                {"automation_id": runnable["id"], "runner": "claude", "occurrence": "manual"},
            )
        )["run"]
        await call(
            "record_automation_results",
            {
                "run_id": run["id"],
                "suggestions": [
                    {
                        "effect": "create_task.v1",
                        "payload": {"title": label("suggested task")},
                        "rationale": label("suggestion rationale"),
                    }
                ],
                "final": True,
            },
        )
        listed = await client.call_tool("list_suggestions", {})
        assert listed.structured_content is not None
        pending = listed.structured_content["items"][0]
        seed.records["suggestion"] = Record(pending["id"], pending["version"])
        # A priority on the board; its version is the board's, which a write must name.
        board = await client.call_tool("get_priorities", {})
        assert board.structured_content is not None
        saved = await call(
            "set_priorities",
            {
                "expected_version": board.structured_content["version"],
                "changes": [{"op": "add", "tier": "top", "title": label("priority")}],
            },
        )
        seed.records["priority"] = Record(saved["top"][0]["id"], saved["version"])
        await seed_library(client, seed, call, label)
        # Today's pace, one row per owner: another owner's choice must not move it.
        await call("set_day_pace", {"pace": "extra"})
        due_task = (
            await call(
                "create_task",
                {
                    "title": label("due task"),
                    "due_at": (utc_now() + timedelta(hours=1)).isoformat(),
                },
            )
        )["task"]
        seed.records["reminder"] = _due_reminder(container, seed, due_task, label("reminder"))
        # A trashed record of each trashable kind.
        for kind in TRASHABLE:
            record = await make(kind)
            trashed = await call(
                "move_to_trash",
                {"kind": enum_for(kind), "record_id": record.id, "version": record.version},
            )
            seed.records[f"trashed_{kind}"] = Record(record.id, trashed["version"])
        # A photo is trashed through its own tool; the trash tools do not reach the kind.
        photo = await make("photo")
        moved = await call(
            "trash_journal_photo", {"photo_id": photo.id, "expected_version": photo.version}
        )
        seed.records["trashed_photo"] = Record(photo.id, moved["version"])
    # A personal token, the connection a revoke by another owner must not reach.
    container.auth.create_personal_token(user_id, f"{marker} connection", frozenset({"tasks:read"}))
    [token] = container.auth.list_personal_tokens(user_id)
    seed.records["connection"] = Record(str(token.id), None)
    # Last, so the run covers the Tasks made above.
    seed_triage(container, seed)
    return seed


def _due_reminder(
    container: Container, seed: OwnerSeed, task: dict[str, Any], title: str
) -> Record:
    """A due reminder of the Task that has just been shown, so it can be snoozed."""

    reminder_id, now = uuid4(), utc_now()
    with container.session_factory.begin() as session:
        session.add(
            PushReminderRow(
                id=reminder_id,
                user_id=seed.user_id,
                kind="due",
                dedup_key=f"d:{task['id']}",
                task_id=UUID(task["id"]),
                due_at=datetime.fromisoformat(task["due_at"]),
                payload_title=title,
                scheduled_for=now,
                created_at=now,
            )
        )
    return Record(str(reminder_id), None)


async def seed_library(
    client: Client,
    seed: OwnerSeed,
    call: Callable[[str, dict[str, Any]], Awaitable[dict[str, Any]]],
    label: Callable[[str], str],
) -> None:
    """The reading library and repetition, switched on, with what each tool names:

    a source with a body, two more that are read next, two captures that wait to be processed, a
    wiki page that has the source, a proposal of six facts of which two were accepted (each with a
    card), two rejected and two still wait for the owner. Every kind has a second row, so that a
    page of one has a cursor. The records are `library_item`, `library_page`, `library_proposal`,
    `library_fact` (an accepted one, with its version), `proposed_fact` and `review_card`.
    """

    await call("update_library_settings", {"enabled": True})
    await call("update_review_settings", {"enabled": True})
    first = (
        await call(
            "save_to_library",
            {
                "url": f"https://example.test/{seed.marker}/first",
                "title": label("library source"),
                "body_markdown": label("library text"),
                "summary": label("library summary"),
                "topics": [label("library topic"), label("library topic two")],
                "read_next": True,
            },
        )
    )["item"]
    for index in range(2):
        await call(
            "save_to_library",
            {
                "title": label(f"library source {index}"),
                "body_markdown": label(f"library text {index}"),
                "read_next": True,
            },
        )
        await call(
            "capture_to_library",
            {
                "title": label(f"capture {index}"),
                "text": f"{label(f'capture line one {index}')}\n{label('capture line two')}",
            },
        )
    page = (
        await call(
            "save_library_page",
            {
                "title": label("wiki page"),
                "body_markdown": label("wiki text"),
                "item_ids": [first["id"]],
            },
        )
    )["page"]
    proposal = await call(
        "propose_review_facts",
        {
            "item_id": first["id"],
            "facts": [
                {"prompt": label(f"fact question {n}"), "answer": label(f"fact answer {n}")}
                for n in range(6)
            ],
        },
    )
    ids = [fact["id"] for fact in proposal["facts"]]
    decided = await call(
        "decide_review_facts",
        {"proposal_id": proposal["proposal_id"], "accepted_ids": ids[:2], "rejected_ids": ids[2:4]},
    )
    by_id = {fact["id"]: fact for fact in decided["facts"]}
    accepted = by_id[ids[0]]
    assert accepted["state"] == "accepted" and accepted["card_id"], accepted
    still_proposed = proposal["facts"][4]
    # The source's version is read back, since what happened to it since it was saved is not ours.
    read = await client.call_tool("get_library_item", {"item_id": first["id"]})
    assert read.structured_content is not None
    seed.records["library_item"] = Record(first["id"], read.structured_content["item"]["version"])
    seed.records["library_page"] = Record(page["id"], page["version"])
    seed.records["library_proposal"] = Record(proposal["proposal_id"], None)
    seed.records["library_fact"] = Record(accepted["id"], accepted["version"])
    seed.records["proposed_fact"] = Record(still_proposed["id"], still_proposed["version"])
    seed.records["review_card"] = Record(accepted["card_id"], None)


# --- the schema walk ---------------------------------------------------------------------------


def is_reference_name(name: str) -> bool:
    if name in NOT_A_REFERENCE:
        return False
    return name.endswith(("_id", "_ids")) or name in ("id", "record_id")


Path = tuple[str | int, ...]


@dataclass(frozen=True, slots=True)
class Slot:
    """One place in a tool's arguments that names a record of some kind."""

    path: Path
    kind: str

    @property
    def label(self) -> str:
        return ".".join(str(part) for part in self.path) + f"[{self.kind}]"


# What a slot is filled with: the id of a record and its version.
Reference = Callable[[Slot], tuple[str, int | None]]
Local = list[tuple[str, int | None]]


def _merge(base: Any, extra: Any) -> Any:
    if isinstance(base, dict) and isinstance(extra, dict):
        return {**base, **{key: _merge(base.get(key), value) for key, value in extra.items()}}
    return extra


class ToolShape:
    """The arguments of one tool, generated from its input schema.

    Required fields get a minimal valid value; every property that names a record (`*_id`,
    `*_ids`, `id`, `record_id`) is included wherever it sits, nested or not, and filled by the
    caller through `Reference`. A bare `id` takes its kind from a sibling `kind` enum, which
    `kind_choices` enumerates.
    """

    def __init__(self, tool: str, schema: dict[str, Any]):
        self.tool = tool
        self.root = schema
        self._only: Slot | None = None

    # -- schema helpers
    def _resolve(self, schema: dict[str, Any]) -> dict[str, Any]:
        while "$ref" in schema:
            schema = self.root["$defs"][schema["$ref"].rsplit("/", 1)[-1]]
        for key in ("anyOf", "oneOf"):
            if key in schema:
                options = [o for o in schema[key] if o.get("type") != "null"]
                return self._resolve(options[0])
        return schema

    def _holds_reference(self, schema: dict[str, Any]) -> bool:
        schema = self._resolve(schema)
        if schema.get("type") == "array":
            return self._holds_reference(schema["items"])
        if schema.get("type") == "object":
            return any(
                is_reference_name(name) or self._holds_reference(sub)
                for name, sub in schema.get("properties", {}).items()
            )
        return False

    def _plain_text(self, properties: dict[str, Any]) -> str | None:
        """The first property that takes any text, to make an otherwise empty object a change."""

        for name, sub in properties.items():
            resolved = self._resolve(sub)
            if resolved.get("type") == "string" and not (
                {"format", "pattern", "enum"} & set(resolved)
            ):
                return name
        return None

    def _wanted(self, path: Path) -> bool:
        """Whether an optional property is in the call: all of them, or only the way to `only`."""

        return self._only is None or self._only.path[: len(path)] == path

    def _is_one_of(self, schema: dict[str, Any]) -> bool:
        if "$ref" in schema:
            schema = self.root["$defs"][schema["$ref"].rsplit("/", 1)[-1]]
        return "oneOf" in schema

    # -- kind choices
    def kind_choices(self) -> list[dict[Path, str]]:
        fields: list[tuple[Path, list[str]]] = []

        def walk(schema: dict[str, Any], path: Path) -> None:
            schema = self._resolve(schema)
            if schema.get("type") == "object":
                properties = schema.get("properties", {})
                if "kind" in properties and ("id" in properties or "record_id" in properties):
                    options = list(self._resolve(properties["kind"])["enum"])
                    fields.append(((*path, "kind"), options))
                for name, sub in properties.items():
                    walk(sub, (*path, name))
            elif schema.get("type") == "array":
                walk(schema["items"], (*path, 0))

        walk(self.root, ())
        for (tool, name), options in ENUM_CHOICES.items():
            if tool == self.tool and name in self.root.get("properties", {}):
                fields.append(((name,), list(options)))
        if not fields:
            return [{}]
        paths = [path for path, _ in fields]
        return [
            dict(zip(paths, values, strict=True))
            for values in itertools.product(*(options for _, options in fields))
        ]

    # -- generation
    def arguments(
        self,
        choice: dict[Path, str],
        reference: Reference,
        only: Slot | None = None,
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """The call. With `only`, the optional references other than that slot are left out, so a
        refusal cannot come from one of the others (a Task has one context, a link is not both
        added and removed). `extra` is merged over the result to make the call well formed."""

        self._only = only
        built = self._object(self.root, (), (), True, choice, reference)
        return _merge(built, extra or {})  # type: ignore[no-any-return]

    def slots(self, choice: dict[Path, str]) -> list[Slot]:
        found: list[Slot] = []

        def record(slot: Slot) -> tuple[str, int | None]:
            found.append(slot)
            return str(uuid4()), 1

        self.arguments(choice, record)
        return found

    def _object(
        self,
        schema: dict[str, Any],
        path: Path,
        parents: tuple[str, ...],
        top: bool,
        choice: dict[Path, str],
        reference: Reference,
    ) -> dict[str, Any]:
        properties = schema.get("properties", {})
        required = schema.get("required", [])
        names = [name for name in properties if name in required]
        names += [
            name
            for name, sub in properties.items()
            if name not in names
            and (is_reference_name(name) or self._holds_reference(sub))
            and self._wanted((*path, name))
        ]
        # A map (the answers of a check-in) has no properties to pick from.
        if not names and not top and properties:
            names = [self._plain_text(properties) or next(iter(properties))]
        value: dict[str, Any] = {}
        local: Local = []
        for name in names:
            if name in VERSION_NAMES:
                continue
            value[name] = self._value(
                properties[name], (*path, name), (*parents, name), name, properties, choice,
                reference, local,
            )  # fmt: skip
        for name in VERSION_NAMES:
            if name in properties:
                value[name] = next((v for _, v in local if v is not None), 1)
        return value

    def _value(
        self,
        schema: dict[str, Any],
        path: Path,
        parents: tuple[str, ...],
        key: str,
        siblings: dict[str, Any],
        choice: dict[Path, str],
        reference: Reference,
        local: Local,
    ) -> Any:
        one_of = self._is_one_of(schema)
        schema = self._resolve(schema)
        if is_reference_name(key) and schema.get("type") == "string":
            return self._reference(key, path, parents, siblings, choice, reference, local)
        if "enum" in schema:
            return choice.get(path, schema["enum"][0])
        kind = schema.get("type")
        if kind == "object":
            return self._object(schema, path, parents, False, choice, reference)
        if kind == "array":
            raw_items = schema["items"]
            items = self._resolve(raw_items)
            if one_of or self._is_one_of(raw_items):
                return []
            if is_reference_name(key) and items.get("type") == "string":
                return [
                    self._reference(key, (*path, 0), parents, siblings, choice, reference, local)
                ]
            if schema.get("minItems", 0) or self._holds_reference(items):
                return [
                    self._value(
                        raw_items, (*path, 0), parents, key, siblings, choice, reference, []
                    )
                ]
            return []
        if kind == "integer":
            return max(1, schema.get("minimum", 1))
        if kind == "boolean":
            return True
        formats = {"uuid": str(uuid4()), "date": JOURNAL_DATE, "date-time": "2026-01-01T00:00:00Z"}
        if schema.get("format") in formats:
            return formats[schema["format"]]
        if schema.get("pattern") == "^[0-9a-f]{64}$":
            return "a" * 64
        if key in ("query", "q"):
            return MARKER_A
        return "x" * max(8, schema.get("minLength", 1))

    def _reference(
        self,
        key: str,
        path: Path,
        parents: tuple[str, ...],
        siblings: dict[str, Any],
        choice: dict[Path, str],
        reference: Reference,
        local: Local,
    ) -> str:
        if key in ("id", "record_id") and "kind" in siblings:
            kind_path = (*path[:-1], "kind")
            enum_value = choice.get(kind_path) or self._resolve(siblings["kind"])["enum"][0]
            kind = ENUM_KIND.get(enum_value, enum_value)
        elif key in ("id", "record_id"):
            kind = next(
                (NAME_KIND[parent] for parent in reversed(parents) if parent in NAME_KIND),
                TOOL_ID_KIND.get(self.tool, ""),
            )
        else:
            kind = TOOL_PARAM_KIND.get((self.tool, key)) or NAME_KIND.get(key, "")
        record_id, version = reference(Slot(path, kind))
        local.append((record_id, version if kind in VERSIONED else None))
        return record_id


# --- one owner's rows --------------------------------------------------------------------------

_OWNER_COLUMNS = ("owner_id", "actor_id", "user_id")


def owner_tables(factory: sessionmaker[Session]) -> dict[str, str]:
    """Each table of the schema that names an owner, and the column that does."""

    with factory() as session:
        rows = session.execute(
            text(
                "SELECT t.tablename, c.column_name FROM pg_tables t "
                "JOIN information_schema.columns c ON c.table_schema = t.schemaname "
                "AND c.table_name = t.tablename AND c.column_name = ANY(:columns) "
                "WHERE t.schemaname = 'sidekick' ORDER BY t.tablename, c.ordinal_position"
            ),
            {"columns": list(_OWNER_COLUMNS)},
        ).all()
    tables: dict[str, str] = {}
    for table, column in rows:
        tables.setdefault(table, column)
    return tables


# Columns that only record when a credential was last used. Authenticating rewrites them (see
# `LAST_USED_WRITE_INTERVAL` in `sidekick.shared.auth.service`), so a call by any owner may move
# them without touching another owner's data. Every other column of these tables, `revoked_at` and
# `scopes` included, stays in the digest.
USAGE_STAMP_COLUMNS: dict[str, tuple[str, ...]] = {
    "personal_access_tokens": ("last_used_at",),
    "webhook_tokens": ("last_used_at",),
}


def row_text(table: str) -> str:
    """The SQL text a digest takes of one row `t` of `table`, without its usage stamps."""

    stamps = USAGE_STAMP_COLUMNS.get(table)
    if not stamps:
        return "t::text"
    columns = ", ".join(f"'{column}'" for column in stamps)
    return f"(to_jsonb(t) - ARRAY[{columns}]::text[])::text"


def owner_digest(
    factory: sessionmaker[Session], tables: dict[str, str], user_id: UUID
) -> dict[str, str]:
    """A digest of every row that belongs to `user_id`, per table."""

    digests: dict[str, str] = {}
    with factory() as session:
        for table, column in tables.items():
            digests[table] = session.execute(
                text(
                    f"SELECT coalesce(md5(string_agg({row_text(table)}, '' "
                    f"ORDER BY {row_text(table)})), '') "
                    f'FROM sidekick."{table}" t WHERE t."{column}" = :owner'
                ),
                {"owner": user_id},
            ).scalar_one()
        digests["users"] = session.execute(
            text("SELECT md5(t::text) FROM sidekick.users t WHERE t.id = :owner"),
            {"owner": user_id},
        ).scalar_one()
    return digests


def whole_digest(factory: sessionmaker[Session]) -> dict[str, str]:
    """A digest of every row of every table."""

    digests: dict[str, str] = {}
    with factory() as session:
        names = session.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'sidekick' ORDER BY 1")
        ).scalars()
        for name in list(names):
            digests[name] = session.execute(
                text(
                    f"SELECT coalesce(md5(string_agg({row_text(name)}, '' "
                    f"ORDER BY {row_text(name)})), '') "
                    f'FROM sidekick."{name}" t'
                )
            ).scalar_one()
    return digests


def strings_in(value: Any) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings_in(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings_in(item)


def leaked(output: Any, other: OwnerSeed, supplied: Any) -> list[str]:
    """What of `other`'s data an answer holds: its marker, or an id the call did not hand it."""

    text_out = json.dumps(output, default=str)
    for given in set(strings_in(supplied)):
        if given in other.ids():
            text_out = text_out.replace(given, "")
    found = [needle for needle in other.needles if needle in text_out]
    found += sorted(
        f"{kind}:{record.id}" for kind, record in other.records.items() if record.id in text_out
    )
    return found
