"""Invented data as an installation of release 0.3.0 holds it, for the upgrade test.

The rows go into the schema of that release, through SQL, in the tables that later migrations
alter or read, and in the records around them. Nothing here is real.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import dataclass
from uuid import UUID, uuid4

from sqlalchemy.engine import Connection

from tests.support.automation_rows import Sql, insert_automation, insert_owner, insert_row
from tests.support.communication_rows import (
    insert_context,
    insert_draft,
    insert_item,
    insert_reference,
    insert_review,
)
from tests.support.review_rows import insert_card, insert_log, insert_settings

PHONE_TOKEN = "upgrade-test-phone-token"
MCP_TOKEN = "upgrade-test-mcp-token"
REPLY = "Thanks, I will pay on Friday."

_NOW = Sql("now()")
# The same instant for a Task and its reminder: `now()` is fixed within the seeding transaction.
_TOMORROW = Sql("date_trunc('second', now()) + interval '1 day'")


@dataclass(frozen=True, slots=True)
class Seeded:
    owner: UUID
    task: UUID
    open_step: UUID
    done_step: UUID
    recurring_task: UUID
    completed_task: UUID
    contact: UUID
    entry: UUID
    shopping_list: UUID
    matter: UUID
    ready_draft: UUID
    editing_draft: UUID
    cancelled_draft: UUID
    phone: UUID


def seed(connection: Connection, pepper: str) -> Seeded:
    owner = str(uuid4())
    insert_owner(connection, owner)
    stamps = {"created_at": _NOW, "updated_at": _NOW}
    owned = {"owner_id": owner, "version": 1, **stamps}

    def row(table: str, **values: object) -> str:
        values.setdefault("id", str(uuid4()))
        insert_row(connection, table, values)
        return str(values["id"])

    domain = row("domains", name="Home", status="active", **owned)
    project = row("projects", domain_id=domain, title="Repaint", status="active", **owned)
    task_values = {"status": "todo", "priority": "normal", **owned}
    task = row("tasks", project_id=project, title="Buy paint", due_at=_TOMORROW, **task_values)
    weekly = {
        "frequency": "weekly",
        "interval": 1,
        "weekdays": [],
        "day_of_month": None,
        "last_weekday": False,
        "until": None,
        "mode": "from_completion",
    }
    recurring = row(
        "tasks",
        domain_id=domain,
        title="Water the plants",
        recurrence=json.dumps(weekly),
        due_at=_TOMORROW,
        **task_values,
    )
    completed = row(
        "tasks",
        title="Measure the wall",
        completed_at=_NOW,
        **{**task_values, "status": "completed"},
    )
    done_step = row(
        "steps",
        task_id=task,
        title="Pick a colour",
        status="completed",
        position=0,
        completed_at=_NOW,
        **owned,
    )
    open_step = row(
        "steps", task_id=task, title="Go to the shop", status="in_progress", position=1, **owned
    )
    row("actions", step_id=open_step, title="Bring the sample", status="open", position=0, **owned)

    contact = row("contacts", display_name="Alex Example", display_name_key="alex example", **owned)
    source_id = row(
        "journal_sources",
        owner_id=owner,
        source_type="manual_text",
        journal_date=Sql("current_date"),
        raw_text="Painted half the hall.",
        content_fingerprint="c" * 64,
        created_at=_NOW,
    )
    entry = row(
        "journal_entries",
        source_id=source_id,
        journal_date=Sql("current_date"),
        title="A quiet day",
        summary="Painted half the hall.",
        key_points=json.dumps([{"kind": "fact", "text": "The hall"}]),
        **owned,
    )
    row_link = {"owner_id": owner, "entry_id": entry, "task_id": task, "created_at": _NOW}
    insert_row(connection, "journal_entry_tasks", row_link)
    shopping_list = row("shopping_lists", name="Hardware", **owned)
    row("shopping_items", list_id=shopping_list, name="Paint", quantity=2, **owned)
    row(
        "shopping_items",
        list_id=shopping_list,
        name="Tape",
        quantity=1,
        purchased=True,
        purchased_at=_NOW,
        **owned,
    )

    phone = _sessions(connection, owner, pepper)
    _reminders(connection, owner, task, phone)

    reference = insert_reference(connection, owner)
    review = insert_review(connection, owner)
    source = {"source_kind": "gmail", "account_label": "Gmail private"}
    matter = insert_item(
        connection,
        owner,
        title="Answer the landlord",
        contact_id=contact,
        task_id=task,
        source_reference_id=reference,
        review_id=review,
        **source,
    )
    ready = insert_draft(
        connection,
        owner,
        matter,
        body=REPLY,
        destination_label="Alex",
        state="ready_for_review",
    )
    editing = insert_draft(connection, owner, insert_item(connection, owner, title="Book a time"))
    cancelled = insert_draft(
        connection,
        owner,
        insert_item(
            connection,
            owner,
            title="Old question",
            state="resolved",
            resolved_at=_NOW,
            resolution="no_action",
        ),
        state="cancelled",
        closed_at=_NOW,
    )
    insert_context(connection, owner, matter)
    row(
        "audit_events",
        actor_id=owner,
        event="communication_draft.saved",
        outcome="success",
        target_type="communication_item",
        target_id=matter,
        occurred_at=_NOW,
        source="claude",
    )

    insert_settings(connection, owner, enabled=True)
    card = insert_card(
        connection,
        owner,
        source_kind="contact_face",
        contact_id=contact,
        library_fact_id=None,
    )
    insert_log(connection, owner, card)
    insert_log(connection, owner, card, rating=1)
    insert_automation(connection, owner)

    insert_row(
        connection,
        "priority_boards",
        {"owner_id": owner, "version": 1, "reviewed_at": _NOW, **stamps},
    )
    priority = row(
        "priorities",
        owner_id=owner,
        tier="top",
        position=1,
        title="The hall",
        written_by="you",
        active_from=_NOW,
    )
    link = {"priority_id": priority, "position": 1, "owner_id": owner, "task_id": task}
    insert_row(connection, "priority_links", {**link, "status": "verified"})

    return Seeded(
        *map(
            UUID,
            (
                owner,
                task,
                open_step,
                done_step,
                recurring,
                completed,
                contact,
                entry,
                shopping_list,
                matter,
                ready,
                editing,
                cancelled,
                phone,
            ),
        )
    )


def _sessions(connection: Connection, owner: str, pepper: str) -> str:
    """A token for an assistant and a paired phone; returns the phone's credential id."""

    def token(value: str, purpose: str, scopes: list[str], **extra: object) -> str:
        token_id = str(uuid4())
        insert_row(
            connection,
            "personal_access_tokens",
            {
                "id": token_id,
                "user_id": owner,
                "label": purpose,
                "token_digest": hmac.new(
                    pepper.encode(), value.encode(), hashlib.sha256
                ).hexdigest(),
                "scopes": json.dumps(scopes),
                "purpose": purpose,
                "created_at": _NOW,
                **extra,
            },
        )
        return token_id

    token(MCP_TOKEN, "mcp", ["tasks:read", "communications:read"])
    scopes = ["companion:tasks:read", "companion:push"]
    phone = token(PHONE_TOKEN, "companion", scopes, expires_at=Sql("now() + interval '30 days'"))
    insert_row(
        connection,
        "companion_pairings",
        {
            "id": str(uuid4()),
            "user_id": owner,
            "label": "Phone",
            "scopes": json.dumps(scopes),
            "secret_digest": "b" * 64,
            "device_lifetime_days": 30,
            "expires_at": Sql("now() + interval '10 minutes'"),
            "consumed_at": _NOW,
            "device_token_id": phone,
            "created_at": _NOW,
        },
    )
    return phone


def _reminders(connection: Connection, owner: str, task: str, phone: str) -> None:
    pairing = connection.exec_driver_sql(
        "SELECT id::text FROM sidekick.companion_pairings"
    ).scalar_one()
    subscription = str(uuid4())
    insert_row(
        connection,
        "push_subscriptions",
        {
            "id": subscription,
            "pairing_id": pairing,
            "user_id": owner,
            "endpoint": "https://push.example.test/topic",
            "endpoint_host": "push.example.test",
            "created_at": _NOW,
            "updated_at": _NOW,
        },
    )
    insert_row(
        connection,
        "push_outbox",
        {
            "id": str(uuid4()),
            "subscription_id": subscription,
            "kind": "w",
            "dedup_key": f"w:{phone}",
            "created_at": _NOW,
            "next_attempt_at": _NOW,
        },
    )
    shapes: list[dict[str, object]] = [
        {"kind": "summary", "summary_today": 2, "summary_overdue": 0},
        {"kind": "due", "task_id": task, "payload_title": "Buy paint", "due_at": _TOMORROW},
        {"kind": "test", "payload_title": "Test"},
    ]
    for shape in shapes:
        insert_row(
            connection,
            "push_reminders",
            {
                "id": str(uuid4()),
                "user_id": owner,
                "dedup_key": f"{shape['kind']}:1",
                "scheduled_for": _NOW,
                "created_at": _NOW,
                **shape,
            },
        )
