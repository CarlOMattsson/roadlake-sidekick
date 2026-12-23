"""The world of the delivery tool tests: a server, its callers and a reply to approve."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import settle_silent_attempts
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
)
from tests.support.settings import make_settings

BODY = "SENTINEL-BODY thank you, we accept the offer"
RECIPIENT = "sentinel-recipient@example.test"
SUBJECT = "SENTINEL-SUBJECT the offer"
ANNA = "sentinel-anna@example.test"
ADDED = "sentinel-added@example.test"
DECIDE = "decide_communication_draft"
BEGIN = "begin_communication_delivery"
RECORD = "record_communication_delivery"
READ = "communications:read"
WRITE = "communications:write"
DELIVER = "communications:deliver"


def _pointer(external_id: str = "thread-1", **overrides: Any) -> dict[str, Any]:
    return {
        "provider": "google_gmail",
        "kind": "mail",
        "account_ref": "owner@example.test",
        "external_id": external_id,
        "title": "SENTINEL-TITLE the thread",
        "url": "https://mail.google.com/mail/u/0/thread-1",
        **overrides,
    }


DESTINATION: dict[str, Any] = {
    "label": "Anna",
    "provider": "gmail",
    "account_label": "Gmail private",
    "recipients": [RECIPIENT],
    "subject": SUBJECT,
    "reply_reference": _pointer(),
}


class ShiftedClock:
    """The real time plus `offset`: the database takes an attempt only with a start that is now."""

    offset = timedelta(0)

    def now(self) -> datetime:
        return datetime.now(UTC) + self.offset


@dataclass(frozen=True, slots=True)
class World:
    container: Container
    server: SwitchableServer
    clock: ShiftedClock
    claude: Actor
    no_delivery: Actor
    reader: Actor
    stranger: Actor

    async def call(self, actor: Actor, name: str, /, app: bool = False, **arguments: Any) -> Any:
        if not name.startswith(("get_", "poll_")):
            arguments.setdefault("idempotency_key", f"deliver-{uuid4().hex}")
        async with self.server.client(actor) as client:
            return await client.call_tool(
                name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
            )

    async def ok(self, name: str, /, app: bool = False, **arguments: Any) -> dict[str, Any]:
        answer = await self.call(self.claude, name, app, **arguments)
        assert not answer.is_error, answer.structured_content
        return dict(answer.structured_content)

    async def ready(self, **destination: Any) -> dict[str, Any]:
        """A matter with a draft that waits for the owner, as the model leaves it."""

        saved = await self.ok("save_communication_items", items=[{"changes": {"title": "Offer"}}])
        draft = await self.ok(
            "save_communication_draft",
            item_id=saved["items"][0]["item"]["id"],
            body=BODY,
            destination={**DESTINATION, **destination},
            state="ready_for_review",
        )
        return draft["draft"]

    async def read(self, draft: dict[str, Any], actor: Actor | None = None) -> CallToolResult:
        answer = await self.call(
            actor or self.claude, "get_communication_item", item_id=draft["item_id"]
        )
        assert not answer.is_error, answer.structured_content
        return answer

    async def shown(self, draft: dict[str, Any]) -> dict[str, Any]:
        answer = await self.read(draft)
        assert answer.structured_content is not None
        return next(d for d in answer.structured_content["drafts"] if d["id"] == draft["id"])

    async def tickets(self, draft: dict[str, Any], actor: Actor | None = None) -> dict[str, str]:
        """The tickets the app holds after it has read the matter, by decision."""

        found = _tickets(await self.read(draft, actor))
        assert all(key.startswith(f"{DECIDE}.") for key in found)
        assert all(key.endswith(f":{draft['id']}") for key in found)
        return {key.removeprefix(f"{DECIDE}.").split(":")[0]: found[key] for key in found}

    async def decide(
        self, draft: dict[str, Any], decision: str = "approve", **overrides: Any
    ) -> CallToolResult:
        """The owner's tap: the matter is read and the decision sent with its ticket."""

        shown = await self.shown(draft)
        arguments: dict[str, Any] = {
            "draft_id": draft["id"],
            "digest": shown["digest"],
            "decision": decision,
            "decision_ticket": (await self.tickets(draft)).get(decision, ""),
            **overrides,
        }
        return await self.call(self.claude, DECIDE, **arguments)

    async def approved(self, **destination: Any) -> dict[str, Any]:
        draft = await self.ready(**destination)
        answer = await self.decide(draft)
        assert not answer.is_error, answer.structured_content
        return await self.shown(draft)

    async def begun(self) -> tuple[dict[str, Any], dict[str, Any]]:
        draft = await self.approved()
        return draft, await self.ok(BEGIN, **_begin(draft))

    def stored(self, draft: dict[str, Any]) -> tuple[str, str | None]:
        """What the table holds, whatever a read makes of it."""

        with self.container.session_factory.begin() as session:
            row = session.execute(
                text(
                    "SELECT state, approved_digest FROM sidekick.communication_drafts "
                    "WHERE id = :id"
                ),
                {"id": draft["id"]},
            ).one()
        return row[0], row[1]

    def settle(self) -> int:
        """The worker's turn, on this world's clock."""

        store = SqlCommunicationStore(self.container.session_factory)
        return settle_silent_attempts(store, self.clock.now, str(uuid4()))

    def audit(self) -> list[tuple[str, str | None]]:
        with self.container.session_factory.begin() as session:
            rows = session.execute(
                text(
                    "SELECT event, source FROM sidekick.audit_events "
                    "WHERE event LIKE 'communication_d%' ORDER BY occurred_at, id"
                )
            ).all()
        return [(row[0], row[1]) for row in rows]


def _begin(draft: dict[str, Any], **overrides: Any) -> dict[str, Any]:
    return {
        "draft_id": draft["id"],
        "digest": draft["digest"],
        "source_checked": True,
        **overrides,
    }


def _decision(draft: dict[str, Any], decision: str) -> dict[str, Any]:
    return {"draft_id": draft["id"], "digest": draft["digest"], "decision": decision}


def _tickets(answer: CallToolResult) -> dict[str, str]:
    return dict((answer.meta or {}).get(DECISION_TICKETS_META) or {})


def _refusal(answer: CallToolResult) -> tuple[str, str | None]:
    assert answer.is_error, answer.structured_content
    assert answer.structured_content is not None
    return answer.structured_content["code"], answer.structured_content.get("reason")


APP_ONLY = ("forbidden", "app_only")


@pytest.fixture(name="world")
def _world() -> World:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("delivery-owner", "Delivery Owner")
    other = container.auth.provision_user("delivery-other", "Delivery Other")
    clock = ShiftedClock()
    container.communications.clock = clock
    container.lifecycle.clock = clock
    claude = Actor(owner, frozenset({READ, WRITE, DELIVER}))
    return World(
        container,
        SwitchableServer.build(container, claude),
        clock,
        claude=claude,
        no_delivery=Actor(owner, frozenset({READ, WRITE})),
        reader=Actor(owner, frozenset({READ})),
        stranger=Actor(other, frozenset({READ, WRITE, DELIVER})),
    )
