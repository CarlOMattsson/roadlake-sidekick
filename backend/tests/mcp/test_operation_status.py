"""`get_operation_status`: did a write the app sent without an answer get recorded?

The answer comes from the replay record the write left. It is the owner's own and nobody else's:
another owner's key answers `unknown`, exactly as a key never used. It names the record by kind,
id and version only, never a title, text, recipient, subject or digest, and it needs the read scope
of the write's room and the app's proof.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastmcp.client.client import CallToolResult

from sidekick.api.app import Container, create_container
from sidekick.communications.delivery_service import READ_SCOPE as COMMUNICATIONS_READ
from sidekick.communications.delivery_service import WRITE_SCOPE as COMMUNICATIONS_WRITE
from sidekick.communications.delivery_service import Decision
from sidekick.operations.application import (
    COMMUNICATIONS_READ_SCOPE,
    JOURNAL_READ_SCOPE,
    OPERATIONS,
    OperationStatusService,
)
from sidekick.operations.persistence import SqlOperationStatusStore
from sidekick.shared.change_source import change_source
from sidekick.shared.errors import PermissionDeniedError, ValidationError
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)
from tests.support.settings import make_settings

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]

STATUS = "get_operation_status"
WRITE_ENTRY = "write_journal_entry"
DECIDE = "decide_communication_draft"
TITLE = "SENTINEL-TITLE of the day"
TEXT = "SENTINEL-TEXT only the owner may read"
BODY = "SENTINEL-BODY thank you, we accept"
RECIPIENT = "sentinel-recipient@example.test"
SUBJECT = "SENTINEL-SUBJECT the offer"
SENTINELS = ("sentinel", RECIPIENT, SUBJECT)
NEVER_USED = {"status": "unknown", "result_ref": None}


class World:
    def __init__(self, container: Container) -> None:
        self.container = container
        self.owner = container.auth.provision_user("status-owner", "Status Owner")
        self.other = container.auth.provision_user("status-other", "Status Other")
        self.everything = Actor(
            self.owner,
            frozenset({"journal:read", "journal:write", COMMUNICATIONS_READ, COMMUNICATIONS_WRITE}),
        )
        self.stranger = Actor(self.other, self.everything.scopes)
        self.server = SwitchableServer.build(container, self.everything)

    async def call(
        self, actor: Actor, name: str, /, *, app: bool = False, **arguments: Any
    ) -> CallToolResult:
        async with self.server.client(actor) as client:
            return await client.call_tool(
                name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
            )

    async def ok(self, actor: Actor, name: str, /, **arguments: Any) -> dict[str, Any]:
        answer = await self.call(actor, name, **arguments)
        assert not answer.is_error, answer.structured_content
        return dict(answer.structured_content or {})

    async def status(self, key: str, operation: str, actor: Actor | None = None) -> dict[str, Any]:
        answer = await self.call(
            actor or self.everything, STATUS, app=True, idempotency_key=key, operation=operation
        )
        assert not answer.is_error, answer.structured_content
        return dict(answer.structured_content or {})

    async def write_entry(self, key: str) -> dict[str, Any]:
        written = await self.ok(
            self.everything,
            WRITE_ENTRY,
            journal_date="2026-12-01",
            title=TITLE,
            source_text=TEXT,
            idempotency_key=key,
        )
        return dict(written["entry"])

    async def draft(self) -> dict[str, Any]:
        saved = await self.ok(
            self.everything,
            "save_communication_items",
            items=[{"changes": {"title": "SENTINEL-matter"}}],
            idempotency_key=f"item-{uuid4().hex}",
        )
        item_id = saved["items"][0]["item"]["id"]
        draft = await self.ok(
            self.everything,
            "save_communication_draft",
            item_id=item_id,
            body=BODY,
            destination={
                "label": "Anna",
                "provider": "gmail",
                "account_label": "Gmail private",
                "recipients": [RECIPIENT],
                "subject": SUBJECT,
            },
            state="ready_for_review",
            idempotency_key=f"draft-{uuid4().hex}",
        )
        return dict(draft["draft"])

    def approve(self, draft: dict[str, Any], key: str) -> None:
        """The owner's approval through the use case: the tool needs a decision ticket this test
        has no use for, and what is kept under the key is the same."""

        with change_source("you"):
            self.container.communications.delivery.decide(
                self.everything,
                draft_id=UUID(draft["id"]),
                digest=draft["digest"],
                decision=Decision.APPROVE,
                idempotency_key=key,
            )


@pytest.fixture
def world() -> World:
    return World(create_container(make_settings(), database_factory()))


# --- what it answers --------------------------------------------------------------------------


async def test_a_key_never_used_is_unknown_and_a_written_entry_is_recorded(world: World) -> None:
    key = f"entry-{uuid4().hex}"
    assert await world.status(key, WRITE_ENTRY) == NEVER_USED

    entry = await world.write_entry(key)

    assert await world.status(key, WRITE_ENTRY) == {
        "status": "recorded",
        "result_ref": {"kind": "journal_entry", "id": entry["id"], "version": entry["version"]},
    }


async def test_a_recorded_decision_names_the_draft_and_its_version(world: World) -> None:
    draft = await world.draft()
    key = f"decide-{uuid4().hex}"
    assert await world.status(key, DECIDE) == NEVER_USED

    world.approve(draft, key)

    approved = await world.status(key, DECIDE)
    assert approved["status"] == "recorded"
    assert approved["result_ref"]["kind"] == "communication_draft"
    assert approved["result_ref"]["id"] == draft["id"]
    assert approved["result_ref"]["version"] == draft["version"] + 1


async def test_a_key_is_only_known_under_the_operation_it_was_used_for(world: World) -> None:
    key = f"entry-{uuid4().hex}"
    await world.write_entry(key)

    assert await world.status(key, DECIDE) == NEVER_USED


async def test_a_decision_that_holds_its_lock_is_in_progress_until_it_commits(
    world: World,
) -> None:
    key = f"decide-{uuid4().hex}"
    draft_id = uuid4()
    store = StoreBase(world.container.session_factory)
    with world.container.session_factory.begin() as session:
        store.idempotent(
            session,
            actor_id=world.owner,
            operation=DECIDE,
            key=key,
            payload={},
            execute=lambda: {"id": str(draft_id)},
            replay=lambda result: {"id": result["id"]},
        )
        assert await world.status(key, DECIDE) == {"status": "in_progress", "result_ref": None}
        assert await world.status(key, DECIDE, world.stranger) == NEVER_USED

    assert await world.status(key, DECIDE) == {
        "status": "recorded",
        "result_ref": {"kind": "communication_draft", "id": str(draft_id), "version": None},
    }


async def test_a_record_that_names_no_record_is_unknown(world: World) -> None:
    key = f"decide-{uuid4().hex}"
    store = StoreBase(world.container.session_factory)
    with world.container.session_factory.begin() as session:
        store.idempotent(
            session,
            actor_id=world.owner,
            operation=DECIDE,
            key=key,
            payload={},
            execute=dict,
            replay=lambda _result: {},
        )

    assert await world.status(key, DECIDE) == NEVER_USED


async def test_a_write_that_holds_its_lock_is_in_progress_until_it_commits(world: World) -> None:
    key = f"entry-{uuid4().hex}"
    entry_id = uuid4()
    store = StoreBase(world.container.session_factory)
    with world.container.session_factory.begin() as session:
        store.idempotent(
            session,
            actor_id=world.owner,
            operation="create_manual_journal_entry",
            key=f"{key}:entry",
            payload={},
            execute=lambda: {"entry_id": str(entry_id)},
        )
        assert await world.status(key, WRITE_ENTRY) == {"status": "in_progress", "result_ref": None}
        # Another owner's identical key is not held by it: it is a key never used.
        assert await world.status(key, WRITE_ENTRY, world.stranger) == NEVER_USED

    # Committed; the entry the record names does not exist, so it has no version to give.
    assert await world.status(key, WRITE_ENTRY) == {
        "status": "recorded",
        "result_ref": {"kind": "journal_entry", "id": str(entry_id), "version": None},
    }


# --- another owner -----------------------------------------------------------------------------


async def test_another_owners_key_answers_exactly_as_a_key_never_used(world: World) -> None:
    key = f"entry-{uuid4().hex}"
    await world.write_entry(key)
    draft = await world.draft()
    decide_key = f"decide-{uuid4().hex}"
    world.approve(draft, decide_key)

    for operation, used in ((WRITE_ENTRY, key), (DECIDE, decide_key)):
        theirs = await world.status(used, operation, world.stranger)
        never = await world.status(f"never-{uuid4().hex}", operation, world.stranger)
        assert theirs == never == NEVER_USED


async def test_the_version_of_a_record_is_read_for_its_owner_only(world: World) -> None:
    entry = await world.write_entry(f"entry-{uuid4().hex}")
    store = SqlOperationStatusStore(world.container.session_factory)

    assert store.record_version(world.owner, "journal_entry", UUID(entry["id"])) == 1
    assert store.record_version(world.other, "journal_entry", UUID(entry["id"])) is None


# --- scope and the app's proof -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("operation", "scopes"),
    [
        (WRITE_ENTRY, {"journal:write", COMMUNICATIONS_READ}),
        (WRITE_ENTRY, set()),
        (DECIDE, {COMMUNICATIONS_WRITE, "journal:read"}),
        (DECIDE, set()),
    ],
)
async def test_the_read_scope_of_the_writes_room_is_needed(
    world: World, operation: str, scopes: set[str]
) -> None:
    answer = await world.call(
        Actor(world.owner, frozenset(scopes)),
        STATUS,
        app=True,
        idempotency_key=f"scope-{uuid4().hex}",
        operation=operation,
    )

    assert answer.is_error
    assert (answer.structured_content or {})["code"] == "forbidden"


async def test_each_operation_asks_for_the_scope_its_room_reads_with() -> None:
    assert OPERATIONS[WRITE_ENTRY].scope == JOURNAL_READ_SCOPE == "journal:read"
    assert OPERATIONS[DECIDE].scope == COMMUNICATIONS_READ_SCOPE == COMMUNICATIONS_READ


async def test_the_model_cannot_ask_without_the_apps_proof(world: World) -> None:
    answer = await world.call(
        world.everything, STATUS, idempotency_key=f"k-{uuid4().hex}", operation=WRITE_ENTRY
    )

    assert answer.is_error
    assert (answer.structured_content or {})["reason"] == "app_only"


async def test_an_operation_outside_the_list_and_a_bad_key_are_refused(world: World) -> None:
    service: OperationStatusService = world.container.operation_status
    bad_operation = await world.call(
        world.everything, STATUS, app=True, idempotency_key="long-enough-key", operation="nope"
    )
    short_key = await world.call(
        world.everything, STATUS, app=True, idempotency_key="short", operation=WRITE_ENTRY
    )

    assert bad_operation.is_error
    assert short_key.is_error
    with pytest.raises(ValidationError):
        service.status(world.everything, operation="nope", idempotency_key="long-enough-key")
    with pytest.raises(PermissionDeniedError):
        service.status(
            Actor(world.owner, frozenset()), operation=WRITE_ENTRY, idempotency_key="long-enough"
        )


# --- what it never carries ---------------------------------------------------------------------


async def test_no_text_recipient_subject_or_digest_reaches_an_answer_or_a_log(
    world: World, all_logs: _Collector
) -> None:
    entry_key = f"entry-{uuid4().hex}"
    await world.write_entry(entry_key)
    draft = await world.draft()
    decide_key = f"decide-{uuid4().hex}"
    world.approve(draft, decide_key)

    answers = [
        await world.call(
            world.everything, STATUS, app=True, idempotency_key=key, operation=operation
        )
        for operation, key in ((WRITE_ENTRY, entry_key), (DECIDE, decide_key))
    ]

    for answer in answers:
        assert not answer.is_error
        content = answer.structured_content or {}
        assert set(content) == {"status", "result_ref"}
        assert set(content["result_ref"]) == {"kind", "id", "version"}
        rendered = json.dumps([content, [getattr(part, "text", "") for part in answer.content]])
        for secret in (*SENTINELS, draft["digest"]):
            assert secret.lower() not in rendered.lower()
    assert all(record.exc_info is None for record in all_logs.records)
    logged = all_logs.rendered().lower()
    for secret in (*SENTINELS, draft["digest"]):
        assert secret.lower() not in logged
