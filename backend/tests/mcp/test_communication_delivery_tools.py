"""Approving a reply and handing it over, through a real FastMCP client and a real database.

The first half acts as a model that tries to approve: without a ticket, with the app's origin mark
only, with a guessed, changed, used or borrowed ticket, by a replay, and through the tool that
writes drafts. None of it may ever leave a draft approved. The second half is the hand-over: the
exact approved text once, never on a lapsed approval, for a closed matter or to another client, and
an honest outcome after it. No text, recipient or digest reaches a log, an audit row or a replay
record.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from fastmcp.client.client import CallToolResult
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.communications.delivery import APPROVAL_TTL, ATTEMPT_TIMEOUT
from sidekick.communications.delivery_service import Decision
from sidekick.communications.domain import DraftChange, DraftState
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import settle_silent_attempts
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META
from sidekick.shared.change_source import change_source
from sidekick.shared.errors import ConflictError, PermissionDeniedError, ValidationError
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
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


@pytest.fixture
def world() -> World:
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


pytestmark = [pytest.mark.asyncio, pytest.mark.integration]


# --- the owner approves -----------------------------------------------------------------------


async def test_the_owner_approves_what_was_shown_and_the_model_never_sees_the_ticket(
    world: World,
) -> None:
    draft = await world.ready()
    read = await world.read(draft)
    ticket = _tickets(read)[f"{DECIDE}.approve:{draft['id']}"]
    visible = json.dumps([b.model_dump(mode="json") for b in read.content], default=str)
    assert ticket not in visible + json.dumps(read.structured_content, default=str)

    answer = await world.decide(draft)

    assert not answer.is_error, answer.structured_content
    decided = (answer.structured_content or {})["draft"]
    assert decided["state"] == "approved"
    expires = datetime.fromisoformat(decided["approval_expires_at"])
    assert timedelta(hours=23, minutes=59) < expires - datetime.now(UTC) <= APPROVAL_TTL
    assert world.stored(draft) == ("approved", draft["digest"])
    assert world.audit()[-1] == ("communication_draft.approved", "you")
    # What can be decided next is another decision with a proof of its own.
    assert set(_tickets(answer)) == {f"{DECIDE}.revoke:{draft['id']}"}


async def test_the_owner_takes_an_approval_back(world: World) -> None:
    draft = await world.approved()

    answer = await world.decide(draft, "revoke")

    assert not answer.is_error, answer.structured_content
    assert world.stored(draft) == ("ready_for_review", None)
    assert _refusal(await world.call(world.claude, BEGIN, **_begin(draft))) == (
        "conflict",
        "approval_invalid",
    )


async def test_a_ticket_is_given_only_for_what_can_be_decided_and_only_to_one_who_may(
    world: World,
) -> None:
    ready = await world.ready()
    assert set(await world.tickets(ready)) == {"approve"}
    assert await world.tickets(ready, world.reader) == {}
    nowhere = await world.ready(recipients=[], clear=["reply_reference"], reply_reference=None)
    assert await world.tickets(nowhere) == {}
    await world.ok("save_communication_draft", draft_id=ready["id"], expected_version=1, body="x")
    assert await world.tickets(ready) == {}


# --- a model cannot approve ---------------------------------------------------------------------


async def test_the_hand_over_tells_the_client_to_compare_the_digest_it_got_back(
    world: World,
) -> None:
    async with world.server.client(world.claude) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}

    description = " ".join((listed[BEGIN].description or "").split())
    assert "draft.digest" in description
    assert "differ" in description
    # The comparison ends in the one safe action.
    assert description.index("differ") < description.rindex("send nothing")


@pytest.mark.parametrize("marked", [False, True], ids=["plain call", "origin mark"])
@pytest.mark.parametrize("decision", ["approve", "revoke", "reopen"])
async def test_a_call_without_a_ticket_decides_nothing(
    world: World, marked: bool, decision: str
) -> None:
    """The origin mark is enough for other decisions in this release, never for a reply."""

    draft = await world.ready() if decision == "approve" else await world.approved()
    before, audit = world.stored(draft), world.audit()

    answer = await world.call(
        world.claude,
        DECIDE,
        marked,
        draft_id=draft["id"],
        digest=draft["digest"],
        decision=decision,
    )

    assert _refusal(answer) == APP_ONLY
    assert world.stored(draft) == before
    assert world.audit() == audit


async def test_the_model_is_not_shown_the_tool(world: World) -> None:
    async with world.server.client(world.claude) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}
    ui = (listed[DECIDE].meta or {}).get("ui", {})
    assert ui.get("visibility") == ["app"]
    for name in (BEGIN, RECORD):
        assert "app" not in (listed[name].meta or {}).get("ui", {}).get("visibility", [])
    assert listed[BEGIN].annotations is not None
    assert listed[BEGIN].annotations.destructiveHint is True


@pytest.mark.parametrize("marked", [False, True], ids=["plain call", "origin mark"])
async def test_a_guessed_or_changed_ticket_is_refused(world: World, marked: bool) -> None:
    draft = await world.ready()
    version, expires, nonce, mac = (await world.tickets(draft))["approve"].split(".")
    flipped = ("A" if mac[0] != "A" else "B") + mac[1:]
    guesses = [
        "x",
        "v1.9999999999.abc.def",
        ".".join([version, expires, nonce, flipped]),
        ".".join([version, str(int(expires) + 3600), nonce, mac]),
        ".".join([version, expires, "AAAAAAAAAAAAAAAA", mac]),
        f"{version}.{expires}.{nonce}.",
    ]
    for guess in guesses:
        answer = await world.call(
            world.claude,
            DECIDE,
            marked,
            draft_id=draft["id"],
            digest=draft["digest"],
            decision="approve",
            decision_ticket=guess,
        )
        assert _refusal(answer) == APP_ONLY
    assert world.stored(draft) == ("ready_for_review", None)


async def test_a_ticket_holds_for_its_own_decision_draft_text_owner_and_client(
    world: World,
) -> None:
    draft, other = await world.ready(), await world.ready(subject="Another")
    ticket = (await world.tickets(draft))["approve"]
    call: dict[str, Any] = {
        "draft_id": draft["id"],
        "digest": draft["digest"],
        "decision": "approve",
        "decision_ticket": ticket,
    }
    borrowed = [
        (world.claude, {**call, "decision": "revoke"}),
        (world.claude, {**call, "decision": "reopen"}),
        (world.claude, {**call, "draft_id": other["id"], "digest": other["digest"]}),
        (world.claude, {**call, "draft_id": other["id"]}),
        (world.claude, {**call, "digest": "0" * 64}),
        (world.stranger, call),
    ]
    for actor, arguments in borrowed:
        assert _refusal(await world.call(actor, DECIDE, **arguments)) == APP_ONLY
    with patch("sidekick.mcp.change_source.request_client_id", return_value="another-client"):
        assert _refusal(await world.call(world.claude, DECIDE, **call)) == APP_ONLY
    assert world.stored(draft) == world.stored(other) == ("ready_for_review", None)
    # Refused, not spent: the owner's own tap still works.
    assert not (await world.call(world.claude, DECIDE, **call)).is_error


async def test_an_old_ticket_never_approves_again_whatever_key_it_comes_with(
    world: World,
) -> None:
    draft = await world.ready()
    call: dict[str, Any] = {
        "draft_id": draft["id"],
        "digest": draft["digest"],
        "decision": "approve",
        "decision_ticket": (await world.tickets(draft))["approve"],
        "idempotency_key": "the-owners-tap",
    }
    assert not (await world.call(world.claude, DECIDE, **call)).is_error
    assert not (await world.decide(draft, "revoke")).is_error

    for key in ("the-owners-tap", "another-key"):
        answer = await world.call(world.claude, DECIDE, **{**call, "idempotency_key": key})
        assert _refusal(answer) == APP_ONLY
        answer = await world.call(world.claude, DECIDE, True, **{**call, "idempotency_key": key})
        assert _refusal(answer) == APP_ONLY
    # Even with a fresh proof, a replayed key approves nothing and does not say that it did.
    fresh = (await world.tickets(draft))["approve"]
    replayed = await world.call(world.claude, DECIDE, **{**call, "decision_ticket": fresh})
    assert _refusal(replayed) == ("conflict", "stale_version")
    assert (replayed.structured_content or {})["current_version"] == (await world.shown(draft))[
        "version"
    ]
    assert world.stored(draft) == ("ready_for_review", None)


async def test_a_retried_decision_answers_only_while_it_stands(world: World) -> None:
    """The ticket is spent by the tap; these are retries that get past it."""

    def decide(draft: dict[str, Any], decision: Decision, key: str) -> str:
        with change_source("you"):
            decided = world.container.communications.delivery.decide(
                world.claude,
                draft_id=UUID(draft["id"]),
                digest=draft["digest"],
                decision=decision,
                idempotency_key=key,
            )
        return decided.draft.state.value

    def moved_on(draft: dict[str, Any], decision: Decision, key: str) -> None:
        before, audit = world.stored(draft), world.audit()
        with pytest.raises(ConflictError) as refused:
            decide(draft, decision, key)
        assert refused.value.reason == "stale_version"
        assert refused.value.current_version is not None
        assert (world.stored(draft), world.audit()) == (before, audit)

    draft = await world.ready()
    for _ in range(2):
        assert decide(draft, Decision.APPROVE, "approve-1") == "approved"
    # Another text was approved under another key: the first approval does not stand for it.
    version = (await world.shown(draft))["version"]
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=version,
        body="Another text",
        state="ready_for_review",
    )
    changed = await world.shown(draft)
    assert decide(changed, Decision.APPROVE, "approve-2") == "approved"
    moved_on(draft, Decision.APPROVE, "approve-1")
    for _ in range(2):
        assert decide(changed, Decision.REVOKE, "revoke-1") == "ready_for_review"
    moved_on(changed, Decision.APPROVE, "approve-2")
    assert decide(changed, Decision.APPROVE, "approve-3") == "approved"
    moved_on(changed, Decision.REVOKE, "revoke-1")

    begun = await world.ok(BEGIN, **_begin(changed))
    moved_on(changed, Decision.APPROVE, "approve-3")
    await world.ok(
        RECORD,
        delivery_id=begun["delivery"]["id"],
        outcome="failed",
        error_code="provider_error",
        evidence="agent_reported",
    )
    for _ in range(2):
        assert decide(changed, Decision.REOPEN, "reopen-1") == "editing"
    reopened = await world.shown(draft)
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=reopened["version"],
        state="ready_for_review",
    )
    moved_on(changed, Decision.REOPEN, "reopen-1")


async def test_a_text_changed_after_the_owner_saw_it_is_not_approved(world: World) -> None:
    draft = await world.ready()
    ticket = (await world.tickets(draft))["approve"]
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=draft["version"],
        destination={"recipients": ["someone.else@example.test"]},
        state="ready_for_review",
    )
    changed = await world.shown(draft)
    assert changed["digest"] != draft["digest"]

    for digest, refusal in (
        (changed["digest"], APP_ONLY),
        (draft["digest"], ("conflict", "stale_version")),
    ):
        answer = await world.call(
            world.claude,
            DECIDE,
            draft_id=draft["id"],
            digest=digest,
            decision="approve",
            decision_ticket=ticket,
        )
        assert _refusal(answer) == refusal
    assert world.stored(draft) == ("ready_for_review", None)


@pytest.mark.parametrize("state", ["approved", "delivery_pending", "sent"])
async def test_the_draft_tool_cannot_ask_for_a_state_after_review(world: World, state: str) -> None:
    draft = await world.ready()

    answer = await world.call(
        world.claude,
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=draft["version"],
        state=state,
    )

    assert answer.is_error
    assert world.stored(draft) == ("ready_for_review", None)


async def test_the_use_cases_refuse_the_model_without_the_tool_layer(world: World) -> None:
    """The second line: whatever reaches the use case, only the app acts as the owner."""

    draft = await world.ready()
    service = world.container.communications
    for source in (None, "claude"):
        for decision in Decision:
            with pytest.raises(PermissionDeniedError):
                if source is None:
                    service.delivery.decide(
                        world.claude,
                        draft_id=UUID(draft["id"]),
                        digest=draft["digest"],
                        decision=decision,
                        idempotency_key=f"k-{uuid4().hex}",
                    )
                else:
                    with change_source("claude"):
                        service.delivery.decide(
                            world.claude,
                            draft_id=UUID(draft["id"]),
                            digest=draft["digest"],
                            decision=decision,
                            idempotency_key=f"k-{uuid4().hex}",
                        )
    with pytest.raises(ValidationError):
        service.save_draft(
            world.claude,
            item_id=None,
            draft_id=UUID(draft["id"]),
            expected_version=draft["version"],
            change=DraftChange(state=DraftState.APPROVED),
            idempotency_key=f"k-{uuid4().hex}",
        )
    assert world.stored(draft) == ("ready_for_review", None)


async def test_one_without_the_write_scope_or_another_owner_decides_nothing(world: World) -> None:
    draft = await world.ready()
    with change_source("you"):
        for actor, error in ((world.reader, PermissionDeniedError),):
            with pytest.raises(error):
                world.container.communications.delivery.decide(
                    actor,
                    draft_id=UUID(draft["id"]),
                    digest=draft["digest"],
                    decision=Decision.APPROVE,
                    idempotency_key=f"k-{uuid4().hex}",
                )
    missing = await world.call(world.stranger, BEGIN, **_begin(draft))
    assert _refusal(missing) == ("not_found", None)


# --- what an approval is worth ------------------------------------------------------------------


async def test_no_reply_to_a_resolved_or_trashed_matter_is_approved_or_handed_out(
    world: World,
) -> None:
    waiting, approved = await world.ready(), await world.approved()
    ticket = (await world.tickets(waiting))["approve"]
    for draft in (waiting, approved):
        await _change_matter(world, draft, {"state": "resolved", "resolution": "answered"})

    refused = await world.call(
        world.claude,
        DECIDE,
        draft_id=waiting["id"],
        digest=waiting["digest"],
        decision="approve",
        decision_ticket=ticket,
    )
    assert _refusal(refused) == ("conflict", "matter_resolved")
    assert await world.tickets(waiting) == {}
    begun = await world.call(world.claude, BEGIN, **_begin(approved))
    assert _refusal(begun) == ("conflict", "matter_resolved")

    for draft in (waiting, approved):
        await _trash(world, draft)
    refused = await world.call(
        world.claude,
        DECIDE,
        draft_id=waiting["id"],
        digest=waiting["digest"],
        decision="approve",
        decision_ticket=ticket,
    )
    assert _refusal(refused) == ("not_found", None)
    begun = await world.call(world.claude, BEGIN, **_begin(approved))
    assert _refusal(begun) == ("not_found", None)
    assert world.stored(waiting) == ("ready_for_review", None)
    assert world.stored(approved) == ("ready_for_review", None), "the trash takes the approval"


async def test_a_lapsed_approval_reads_as_ready_everywhere_and_is_given_anew(
    world: World,
) -> None:
    draft = await world.approved()

    async def seen() -> tuple[str, str, int, list[int]]:
        page = await world.ok("get_communications")
        found = [
            len((await world.ok("get_communications", draft_state=state))["items"])
            for state in ("ready_for_review", "approved")
        ]
        state = (await world.shown(draft))["state"]
        return state, page["items"][0]["draft"]["state"], page["counts"]["drafts_ready"], found

    assert await seen() == ("approved", "approved", 0, [0, 1])
    cursor = (await world.ok("get_communications"))["poll_cursor"]

    world.clock.offset = APPROVAL_TTL + timedelta(minutes=1)
    assert await seen() == ("ready_for_review", "ready_for_review", 1, [1, 0])
    poll = await world.ok("poll_communications", True, cursor=cursor)
    assert poll["counts"]["drafts_ready"] == 1
    assert [entry["state"] for entry in poll["drafts"]] == ["ready_for_review"]
    begun = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(begun) == ("conflict", "approval_invalid")
    assert world.stored(draft)[0] == "approved", "a read writes nothing"

    again = await world.decide(draft)
    assert not again.is_error, again.structured_content
    assert await seen() == ("approved", "approved", 0, [0, 1])


async def test_an_approval_ends_when_the_message_it_answers_moves(world: World) -> None:
    """The pointer is refreshed in place by any write that names it, and it is what was approved."""

    draft = await world.approved()
    await world.ready(reply_reference=_pointer(url="https://mail.google.com/mail/u/0/elsewhere"))

    assert (await world.shown(draft))["state"] == "ready_for_review"
    counts = (await world.ok("get_communications"))["counts"]
    assert counts["drafts_ready"] == 2
    begun = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(begun) == ("conflict", "approval_invalid")


async def test_the_message_answered_is_stored_checked_and_read_back(world: World) -> None:
    draft = await world.shown(await world.ready())
    assert draft["reply_target"] == {
        "provider": "google_gmail",
        "kind": "mail",
        "account_ref": "owner@example.test",
        "external_id": "thread-1",
        "instance_ref": None,
        "url": "https://mail.google.com/mail/u/0/thread-1",
        "is_matter_thread": False,
    }
    assert (draft["recipients"], draft["subject"]) == ([RECIPIENT], SUBJECT)
    assert draft["destination"] == {
        "label": "Anna",
        "provider": "gmail",
        "account_label": "Gmail private",
    }

    async def change(**destination: Any) -> CallToolResult:
        return await world.call(
            world.claude,
            "save_communication_draft",
            draft_id=draft["id"],
            expected_version=draft["version"],
            destination=destination,
        )

    wrong = _pointer(provider="slack", kind="document", url=None)
    assert _refusal(await change(reply_reference=wrong))[0] == "validation_error"
    assert _refusal(await change(provider="slack", reply_reference=_pointer()))[0] == (
        "validation_error"
    )
    both = await change(reply_reference=_pointer(), clear=["reply_reference"])
    assert _refusal(both)[0] == "validation_error"
    assert (await world.shown(draft))["digest"] == draft["digest"]

    assert not (await change(clear=["reply_reference"])).is_error
    cleared = await world.shown(draft)
    assert cleared["reply_target"] is None
    assert cleared["recipients"] == [RECIPIENT]


@pytest.mark.parametrize(
    ("answered", "is_matter_thread"),
    [
        ({}, True),
        ({"title": "Another short name"}, True),
        ({"external_id": "thread-2"}, False),
        ({"account_ref": "other@example.test"}, False),
        ({"instance_ref": "workspace-2"}, False),
    ],
)
async def test_only_the_very_message_the_matter_points_to_is_called_its_thread(
    world: World, answered: dict[str, Any], is_matter_thread: bool
) -> None:
    """The link is the same in every case: alone it proves nothing about where the reply goes."""

    draft = await world.ready(reply_reference=_pointer(**answered))
    assert (await world.shown(draft))["reply_target"]["is_matter_thread"] is False
    await _change_matter(world, draft, {"source_kind": "gmail", "source_reference": _pointer()})
    assert (await world.shown(draft))["reply_target"]["is_matter_thread"] is is_matter_thread


# --- the hand-over ------------------------------------------------------------------------------


async def test_the_exact_approved_reply_is_handed_out_once(world: World) -> None:
    draft, begun = await world.begun()

    assert begun["reply"] == {
        "provider": "gmail",
        "account_label": "Gmail private",
        "recipients": [RECIPIENT],
        "subject": SUBJECT,
        "reply_target": {
            name: value
            for name, value in draft["reply_target"].items()
            if name != "is_matter_thread"
        },
        "body": BODY,
    }
    assert (begun["delivery"]["outcome"], begun["draft"]["state"]) == (
        "pending",
        "delivery_pending",
    )
    assert world.audit()[-1] == ("communication_delivery.begun", "claude")
    # A second session, with a key of its own, gets nothing.
    second = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(second) == ("conflict", "delivery_live")
    assert await world.tickets(draft) == {}


async def test_a_retry_gets_the_text_again_only_while_the_attempt_is_open(world: World) -> None:
    draft = await world.approved()
    call = _begin(draft, idempotency_key="one-attempt")
    first = await world.ok(BEGIN, **call)

    retried = await world.ok(BEGIN, **call)
    assert retried["reply"] == first["reply"]
    assert retried["delivery"]["id"] == first["delivery"]["id"]
    with patch(
        "sidekick.mcp.communication_delivery_tools.request_client_id", return_value="another"
    ):
        other = await world.call(world.claude, BEGIN, **call)
    assert _refusal(other) == ("conflict", None)
    assert BODY not in json.dumps(other.structured_content)

    world.clock.offset = ATTEMPT_TIMEOUT
    assert (await world.ok(BEGIN, **call))["reply"] is None
    world.clock.offset = timedelta(0)
    await _change_matter(world, draft, {"state": "resolved", "resolution": "answered"})
    assert (await world.ok(BEGIN, **call))["reply"] is None
    await _trash(world, draft)
    trashed = await world.call(world.claude, BEGIN, **call)
    assert not trashed.is_error
    assert BODY not in json.dumps([trashed.structured_content, str(trashed.content)])


async def test_a_retry_after_the_outcome_has_no_text(world: World) -> None:
    draft = await world.approved()
    call = _begin(draft, idempotency_key="one-attempt")
    begun = await world.ok(BEGIN, **call)
    await world.ok(
        RECORD,
        delivery_id=begun["delivery"]["id"],
        outcome="sent",
        evidence="agent_reported",
    )

    retried = await world.ok(BEGIN, **call)

    assert (retried["reply"], retried["delivery"]["outcome"]) == (None, "sent")


async def test_an_attempt_needs_its_scope_the_digest_and_a_look_at_the_source(
    world: World,
) -> None:
    draft = await world.approved()

    denied = await world.call(world.no_delivery, BEGIN, **_begin(draft))
    assert _refusal(denied)[0] == "forbidden"
    from_the_app = await world.call(world.claude, BEGIN, True, **_begin(draft))
    assert _refusal(from_the_app)[0] == "forbidden"
    wrong = await world.call(world.claude, BEGIN, **_begin(draft, digest="0" * 64))
    assert _refusal(wrong) == ("conflict", "approval_invalid")
    unchecked = await world.call(world.claude, BEGIN, **_begin(draft, source_checked=False))
    assert unchecked.is_error
    unapproved = await world.ready(subject="Never approved")
    early = await world.call(world.claude, BEGIN, **_begin(unapproved))
    assert _refusal(early) == ("conflict", "approval_invalid")
    assert world.stored(draft)[0] == "approved"


# --- the outcome --------------------------------------------------------------------------------


async def test_a_sent_reply_is_closed_and_points_to_its_message(world: World) -> None:
    draft, begun = await world.begun()
    report: dict[str, Any] = {
        "delivery_id": begun["delivery"]["id"],
        "outcome": "sent",
        "evidence": "source_verified",
        "message": _pointer("message-2"),
    }
    wrong = {**report, "message": _pointer("m", provider="slack", kind="document", url=None)}
    assert _refusal(await world.call(world.claude, RECORD, **wrong))[0] == "validation_error"
    denied = await world.call(world.no_delivery, RECORD, **report)
    assert _refusal(denied)[0] == "forbidden"
    missing = await world.call(world.stranger, RECORD, **report)
    assert _refusal(missing) == ("not_found", None)

    recorded = await world.ok(RECORD, **report)

    assert recorded["draft"]["state"] == "sent"
    assert recorded["delivery"]["message"]["provider"] == "google_gmail"
    assert world.audit()[-1] == ("communication_delivery.sent", "claude")
    [attempt] = (await world.shown(draft))["deliveries"]
    assert (attempt["outcome"], attempt["evidence"]) == ("sent", "source_verified")
    found = await world.ok("get_communications", draft_state="sent")
    assert [item["id"] for item in found["items"]] == [draft["item_id"]]
    # The same report again changes nothing, and another one is refused.
    audit = world.audit()
    await world.ok(RECORD, **report)
    assert world.audit() == audit
    other = {**report, "outcome": "failed", "error_code": "other", "message": None}
    assert _refusal(await world.call(world.claude, RECORD, **other))[0] == "conflict"


async def test_an_outcome_is_recorded_for_a_matter_in_the_trash(world: World) -> None:
    draft, begun = await world.begun()
    await _trash(world, draft)

    recorded = await world.ok(
        RECORD,
        delivery_id=begun["delivery"]["id"],
        outcome="sent",
        evidence="agent_reported",
    )

    assert recorded["draft"]["state"] == "sent"
    assert world.stored(draft)[0] == "sent"


async def test_an_unknown_outcome_blocks_another_attempt_until_the_source_was_checked(
    world: World,
) -> None:
    draft, begun = await world.begun()
    delivery = begun["delivery"]["id"]
    unknown: dict[str, Any] = {"delivery_id": delivery, "outcome": "unknown"}
    await world.ok(RECORD, **unknown, evidence="agent_reported")
    assert set(await world.tickets(draft)) == {"reopen"}

    assert not (await world.decide(draft, "reopen")).is_error
    reopened = await world.shown(draft)
    assert reopened["state"] == "editing"
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=reopened["version"],
        state="ready_for_review",
    )
    assert not (await world.decide(draft)).is_error
    blocked = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(blocked) == ("conflict", "delivery_live")

    failed: dict[str, Any] = {
        "delivery_id": delivery,
        "outcome": "failed",
        "error_code": "timeout",
    }
    word = await world.call(world.claude, RECORD, **failed, evidence="agent_reported")
    assert _refusal(word)[0] == "conflict"
    await world.ok(RECORD, **failed, evidence="source_verified")
    assert world.stored(draft)[0] == "approved", "a late report leaves the reopened draft alone"
    second = await world.ok(BEGIN, **_begin(draft))
    assert second["reply"]["body"] == BODY


async def test_a_silent_attempt_reads_as_unknown_and_the_owner_can_reopen_the_draft(
    world: World,
) -> None:
    draft, begun = await world.begun()
    delivery = begun["delivery"]["id"]
    assert await world.tickets(draft) == {}
    early = await world.call(
        world.claude, DECIDE, True, **_decision(draft, "reopen"), decision_ticket="x"
    )
    assert _refusal(early) == APP_ONLY

    world.clock.offset = timedelta(minutes=11)
    shown = await world.shown(draft)
    [attempt] = shown["deliveries"]
    assert (shown["state"], attempt["outcome"]) == ("delivery_unknown", "unknown")
    assert (attempt["error_code"], attempt["evidence"]) == ("timeout", None)
    for state, ids in (("delivery_unknown", [draft["item_id"]]), ("delivery_pending", [])):
        page = await world.ok("get_communications", draft_state=state)
        assert [item["id"] for item in page["items"]] == ids
    assert world.stored(draft)[0] == "delivery_pending", "a read writes nothing"

    assert not (await world.decide(draft, "reopen")).is_error
    reopened = await world.shown(draft)
    assert (reopened["state"], world.stored(draft)) == ("editing", ("editing", None))
    assert reopened["deliveries"][0]["outcome"] == "unknown"
    assert [event for event, _ in world.audit()][-2:] == [
        "communication_delivery.unknown",
        "communication_draft.reopened",
    ]

    # It still stands in the way of another attempt, until someone has looked in the source.
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=reopened["version"],
        state="ready_for_review",
    )
    assert not (await world.decide(draft)).is_error
    world.clock.offset = timedelta(minutes=12)
    blocked = await world.call(world.claude, BEGIN, **_begin(draft))
    assert _refusal(blocked) == ("conflict", "delivery_live")
    word: dict[str, Any] = {"delivery_id": delivery, "outcome": "sent"}
    unchecked = await world.call(world.claude, RECORD, **word, evidence="agent_reported")
    assert _refusal(unchecked)[0] == "conflict"


@pytest.mark.parametrize("worker", [False, True], ids=["no worker", "worker"])
async def test_a_report_that_comes_too_late_needs_a_look_in_the_source(
    world: World, worker: bool
) -> None:
    """The same answer whether or not a worker runs on the instance."""

    draft, begun = await world.begun()
    delivery = begun["delivery"]["id"]
    world.clock.offset = ATTEMPT_TIMEOUT + timedelta(seconds=1)
    if worker:
        assert world.settle() == 1
    report: dict[str, Any] = {"delivery_id": delivery, "outcome": "sent"}

    word = await world.call(world.claude, RECORD, **report, evidence="agent_reported")
    assert _refusal(word)[0] == "conflict"
    shown = await world.shown(draft)
    assert (shown["state"], shown["deliveries"][0]["outcome"]) == ("delivery_unknown", "unknown")

    checked = await world.ok(RECORD, **report, evidence="source_verified")
    assert checked["draft"]["state"] == "sent"
    assert [event for event, _ in world.audit()][-2:] == [
        "communication_delivery.unknown",
        "communication_delivery.sent",
    ]


async def test_a_draft_reopened_after_the_worker_gave_up_waits_for_the_source_to_be_checked(
    world: World,
) -> None:
    """What the room says over such a draft: nothing more can be sent until that is settled."""

    draft, begun = await world.begun()
    world.clock.offset = ATTEMPT_TIMEOUT + timedelta(seconds=1)
    assert world.settle() == 1
    assert world.stored(draft)[0] == "delivery_unknown"
    # The database takes an attempt only with a start near its own clock.
    world.clock.offset = timedelta(0)
    assert not (await world.decide(draft, "reopen")).is_error
    reopened = await world.shown(draft)
    assert reopened["deliveries"][0]["outcome"] == "unknown"
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=reopened["version"],
        body="A shorter second try",
        state="ready_for_review",
    )
    assert not (await world.decide(draft)).is_error
    second = await world.shown(draft)
    assert second["state"] == "approved"

    blocked = await world.call(world.claude, BEGIN, **_begin(second))
    assert _refusal(blocked) == ("conflict", "delivery_live")
    report: dict[str, Any] = {
        "delivery_id": begun["delivery"]["id"],
        "outcome": "failed",
        "error_code": "timeout",
    }
    word = await world.call(world.claude, RECORD, **report, evidence="agent_reported")
    assert _refusal(word)[0] == "conflict"
    assert _refusal(await world.call(world.claude, BEGIN, **_begin(second))) == (
        "conflict",
        "delivery_live",
    )

    await world.ok(RECORD, **report, evidence="source_verified")
    again = await world.ok(BEGIN, **_begin(second))
    assert again["reply"]["body"] == "A shorter second try"


async def test_a_hidden_character_stored_before_the_check_is_not_handed_out(world: World) -> None:
    """Straight into the row, as an older build could have left it, with an approval that fits."""

    draft = await world.ready()
    hidden = BODY + "\u202e"
    with world.container.session_factory.begin() as session:
        session.execute(
            text("UPDATE sidekick.communication_drafts SET body = :body WHERE id = :id"),
            {"body": hidden, "id": draft["id"]},
        )
    digest = (await world.shown(draft))["digest"]
    with world.container.session_factory.begin() as session:
        session.execute(
            text(
                "UPDATE sidekick.communication_drafts SET state = 'approved', "
                "approved_digest = :digest, approved_at = now() - interval '1 second' "
                "WHERE id = :id"
            ),
            {"digest": digest, "id": draft["id"]},
        )

    shown = await world.shown(draft)
    assert (shown["state"], await world.tickets(draft)) == ("ready_for_review", {})
    refused = await world.call(world.claude, BEGIN, **_begin(draft, digest=digest))
    assert _refusal(refused)[0] == "validation_error"
    assert "SENTINEL" not in str(refused.structured_content) + str(refused.content)
    assert world.stored(draft)[0] == "approved"


async def test_an_attempt_that_waits_is_not_reopened(world: World) -> None:
    draft, _ = await world.begun()

    with change_source("you"), pytest.raises(ConflictError):
        world.container.communications.delivery.decide(
            world.claude,
            draft_id=UUID(draft["id"]),
            digest=draft["digest"],
            decision=Decision.REOPEN,
            idempotency_key="reopen-too-early",
        )
    assert world.stored(draft)[0] == "delivery_pending"


async def test_the_key_of_an_attempt_does_not_stand_for_another_text(world: World) -> None:
    draft = await world.approved()
    await world.ok(BEGIN, **_begin(draft), idempotency_key="one-attempt-key")

    other = await world.call(
        world.claude, BEGIN, **_begin(draft, digest="0" * 64), idempotency_key="one-attempt-key"
    )

    assert _refusal(other)[0] == "conflict"
    assert BODY not in str(other.structured_content) + str(other.content)


# --- what is kept -------------------------------------------------------------------------------


async def test_no_text_recipient_or_digest_reaches_a_log_audit_row_or_replay_record(
    world: World, all_logs: _Collector
) -> None:
    await _traced(world)
    draft, begun = await world.begun()
    await world.call(world.claude, BEGIN, **_begin(draft))
    await world.call(world.stranger, BEGIN, **_begin(draft))
    await world.ok(
        RECORD,
        delivery_id=begun["delivery"]["id"],
        outcome="sent",
        evidence="agent_reported",
        message=_pointer("sentinel-message"),
    )

    with world.container.session_factory.begin() as session:
        kept = [
            session.execute(text(f"SELECT coalesce(string_agg({column}, ' '), '') {source}"))
            .scalar_one()
            .lower()
            for column, source in (
                ("t::text", "FROM sidekick.audit_events t"),
                ("result::text", "FROM sidekick.idempotency_operations"),
                ("t::text", "FROM sidekick.domain_events t"),
            )
        ]
    assert "communication_delivery.begun" in kept[0]
    assert all(record.exc_info is None for record in all_logs.records)
    for place in (all_logs.rendered().lower(), *kept):
        assert "sentinel" not in place
        assert draft["digest"] not in place


async def test_lists_and_polls_carry_no_recipient_subject_or_text(world: World) -> None:
    draft = await world.approved(recipients=[RECIPIENT, ANNA])
    page = await world.ok("get_communications")
    saved = await _edit_recipients(world, draft, [ADDED, ANNA])
    poll = await world.ok("poll_communications", True, cursor=page["poll_cursor"])
    listed = await world.ok("get_communications")

    assert saved["approval_withdrawn_fields"] == ["recipients"]
    assert [entry["id"] for entry in poll["drafts"]] == [draft["id"]]
    assert (await world.shown(draft))["approval_withdrawn_recipients"] == {
        "added": [ADDED],
        "removed": [RECIPIENT],
    }
    for secret in (BODY, RECIPIENT, SUBJECT, ANNA, ADDED):
        assert secret not in json.dumps([page, poll, listed, saved])
    for answer in (poll["drafts"][0], listed["items"][0]["draft"], saved):
        assert "approval_withdrawn_recipients" not in answer


async def test_a_list_and_a_poll_carry_the_evidence_of_the_newest_attempt(world: World) -> None:
    draft, begun = await world.begun()
    page = await world.ok("get_communications")
    [waiting] = [row["draft"] for row in page["items"]]
    assert waiting["evidence"] is None
    failed = {
        "delivery_id": begun["delivery"]["id"],
        "outcome": "failed",
        "error_code": "provider_error",
    }
    await world.ok(RECORD, **failed, evidence="agent_reported")

    listed = await world.ok("get_communications")
    [row] = [row["draft"] for row in listed["items"]]
    assert (row["state"], row["evidence"]) == ("failed", "agent_reported")
    detail = await world.shown(draft)
    assert detail["evidence"] == "agent_reported"
    assert [attempt["evidence"] for attempt in detail["deliveries"]] == ["agent_reported"]
    # Another owner sees neither the matter nor its evidence.
    assert (await world.call(world.stranger, "get_communications")).structured_content[
        "items"
    ] == []


async def test_a_poll_says_a_reply_was_verified_only_when_the_source_was_checked(
    world: World,
) -> None:
    page = await world.ok("get_communications")
    draft, begun = await world.begun()
    report = {"delivery_id": begun["delivery"]["id"], "outcome": "sent"}
    await world.ok(RECORD, **report, evidence="source_verified")

    poll = await world.ok("poll_communications", True, cursor=page["poll_cursor"])

    assert [(entry["state"], entry["evidence"]) for entry in poll["drafts"]] == [
        ("sent", "source_verified")
    ]
    assert (await world.shown(draft))["evidence"] == "source_verified"
    stranger = await world.call(world.stranger, "poll_communications", True)
    assert stranger.structured_content["drafts"] == []


async def test_the_recipients_an_edit_changed_are_kept_netted_until_the_next_approval(
    world: World,
) -> None:
    draft = await world.approved(recipients=[RECIPIENT, ANNA])
    assert (await world.shown(draft))["approval_withdrawn_recipients"] is None

    first = await _edit_recipients(world, draft, [RECIPIENT, "bo@example.test"])
    assert first["approval_withdrawn_fields"] == ["recipients"]
    shown = await world.shown(draft)
    assert shown["approval_withdrawn_recipients"] == {
        "added": ["bo@example.test"],
        "removed": [ANNA],
    }
    await _edit_recipients(world, draft, [RECIPIENT, ANNA])
    assert (await world.shown(draft))["approval_withdrawn_recipients"] == {
        "added": [],
        "removed": [],
    }
    stranger = await world.call(world.stranger, "get_communication_item", item_id=draft["item_id"])
    assert _refusal(stranger) == ("not_found", None)


async def _edit_recipients(
    world: World, draft: dict[str, Any], recipients: list[str]
) -> dict[str, Any]:
    """The summary `save_communication_draft` answers after the recipients of the draft change."""

    current = await world.shown(draft)
    saved = await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=current["version"],
        destination={"recipients": recipients},
    )
    return saved["draft"]


async def _traced(world: World) -> tuple[dict[str, Any], dict[str, Any]]:
    """A draft whose approval an edit took away, with one recipient added and one removed."""

    draft = await world.approved(recipients=[RECIPIENT, ANNA])
    return draft, await _edit_recipients(world, draft, [ADDED, ANNA])


async def _change_matter(world: World, draft: dict[str, Any], changes: dict[str, Any]) -> None:
    item = await world.ok("get_communication_item", item_id=draft["item_id"])
    await world.ok(
        "save_communication_items",
        items=[
            {
                "item_id": draft["item_id"],
                "expected_version": item["item"]["version"],
                "changes": changes,
            }
        ],
    )


async def _trash(world: World, draft: dict[str, Any]) -> None:
    item = await world.ok("get_communication_item", item_id=draft["item_id"])
    await world.ok(
        "move_to_trash",
        kind="communication_item",
        record_id=draft["item_id"],
        version=item["item"]["version"],
    )
