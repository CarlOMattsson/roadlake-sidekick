"""Whose move a matter is: one derived rule for the queue, the poll and Start.

Through a real FastMCP client and database. The clock is the real one plus an offset, as the
attempts need: the database takes one only with a start that is now.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import event, text

from sidekick.communications import application as communications_application
from sidekick.communications.delivery import APPROVAL_TTL, ATTEMPT_TIMEOUT
from tests.support.communication_delivery_world import (
    BEGIN,
    BODY,
    DECIDE,
    DESTINATION,
    RECORD,
    World,
    _begin,
    _tickets,
    _world,  # noqa: F401  (the `world` fixture)
)

pytestmark = [pytest.mark.asyncio, pytest.mark.integration]

TITLE = "SENTINEL-TITLE the offer"


async def _matter(world: World, **changes: Any) -> dict[str, Any]:
    saved = await world.ok(
        "save_communication_items", items=[{"changes": {"title": TITLE, **changes}}]
    )
    return saved["items"][0]["item"]


async def _row(world: World, item_id: str) -> dict[str, Any]:
    return (await world.ok("get_communication_item", item_id=item_id))["item"]


async def _turn(world: World, item_id: str) -> tuple[str, str]:
    row = await _row(world, item_id)
    return row["turn"], row["turn_reason"]


async def _change(
    world: World, item_id: str, /, clear_follow_up: bool = False, **changes: Any
) -> dict[str, Any]:
    """The owner's own choice in the app, at the version that stands."""

    row = await _row(world, item_id)
    saved = await world.ok(
        "save_communication_items",
        True,
        items=[
            {
                "item_id": item_id,
                "expected_version": row["version"],
                "changes": changes,
                **({"clear": ["follow_up_on"]} if clear_follow_up else {}),
            }
        ],
    )
    return saved["items"][0]


async def _claude_says(world: World, item_id: str, /, **changes: Any) -> dict[str, Any]:
    """The assistant's choice, at the version that stands."""

    row = await _row(world, item_id)
    saved = await world.ok(
        "save_communication_items",
        items=[{"item_id": item_id, "expected_version": row["version"], "changes": changes}],
    )
    return saved["items"][0]


async def _record(world: World, begun: dict[str, Any], outcome: str, **fields: Any) -> None:
    fields.setdefault("evidence", "agent_reported")
    await world.ok(RECORD, delivery_id=begun["delivery"]["id"], outcome=outcome, **fields)


async def _drafted(world: World, **matter: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """A reply saved as a draft at its service, which the owner has yet to send."""

    draft = await world.ready(delivery_mode="provider_draft")
    if matter:
        await _change(world, draft["item_id"], **matter)
    # One to be left at the service has a `v3` digest, which the app says it shows.
    read = await world.call(
        world.claude,
        "get_communication_item",
        True,
        item_id=draft["item_id"],
        shows_digest="v3",
    )
    approved = await world.call(
        world.claude,
        DECIDE,
        True,
        draft_id=draft["id"],
        digest=draft["digest"],
        decision="approve",
        decision_ticket=_tickets(read)[f"{DECIDE}.approve:{draft['id']}"],
        shows_digest="v3",
    )
    assert not approved.is_error, approved.structured_content
    draft = await world.shown(draft)
    begun = await world.ok(BEGIN, **_begin(draft))
    saved = DESTINATION["reply_reference"] | {"external_id": "draft-1"}
    await _record(world, begun, "drafted", message=saved)
    return draft, begun


async def _next_reply(world: World, item_id: str) -> dict[str, Any]:
    """Another reply to the matter, waiting for the owner."""

    saved = await world.ok(
        "save_communication_draft",
        item_id=item_id,
        body=BODY,
        destination=DESTINATION,
        state="ready_for_review",
    )
    return saved["draft"]


async def _sent(world: World, **matter: Any) -> str:
    draft, begun = await world.begun()
    if matter:
        await _change(world, draft["item_id"], **matter)
    await _record(world, begun, "sent")
    return draft["item_id"]


def _day(world: World, days: int = 0) -> str:
    zone: ZoneInfo = world.container.settings.owner_zone
    return (world.clock.now().astimezone(zone).date() + timedelta(days=days)).isoformat()


async def _counts(world: World) -> tuple[int, int]:
    counts = (await world.ok("get_communications"))["counts"]
    return counts["waiting_on_me"], counts["waiting_on_them"]


# --- the reasons ----------------------------------------------------------------------------


async def test_without_anything_else_the_set_responsibility_is_the_turn(world: World) -> None:
    unknown = await _matter(world)
    other = await _matter(world, responsibility="other")
    fyi = await _matter(world, attention="fyi", responsibility="other")

    assert (unknown["turn"], unknown["turn_reason"], unknown.get("waiting_since")) == (
        "me",
        "set",
        None,
    )
    assert (other["turn"], other["turn_reason"]) == ("them", "set")
    since = datetime.fromisoformat(other["waiting_since"])
    assert abs(since - world.clock.now()) < timedelta(minutes=1)
    assert fyi["turn_reason"] == "set"
    # For information only and nothing to do about it: in neither count.
    assert await _counts(world) == (1, 1)


async def test_a_draft_an_approval_and_its_lapse_each_say_why(world: World) -> None:
    draft = await world.ready()
    item = draft["item_id"]
    assert await _turn(world, item) == ("me", "draft_to_review")

    assert not (await world.decide(draft)).is_error
    assert await _turn(world, item) == ("me", "approved_not_sent")
    assert (await world.shown(draft))["approval_lapsed_at"] is None
    expires = datetime.fromisoformat((await world.shown(draft))["approval_expires_at"])
    world.clock.offset = APPROVAL_TTL - timedelta(minutes=1)
    start = await world.ok("poll_communications", True)

    world.clock.offset = APPROVAL_TTL + timedelta(minutes=1)
    assert await _turn(world, item) == ("me", "approval_lapsed")
    shown = await world.shown(draft)
    assert shown["state"] == "ready_for_review"
    assert datetime.fromisoformat(shown["approval_lapsed_at"]) == expires
    assert shown["deliveries"] == []
    # Nothing was written, and the poll still lists the matter with its new turn.
    polled = await world.ok("poll_communications", True, cursor=start["cursor"])
    assert [(row["id"], row["turn_reason"]) for row in polled["items"]] == [
        (item, "approval_lapsed")
    ]


async def test_lapsed_matters_over_the_polls_limit_ask_for_a_new_read(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    await world.approved()
    world.clock.offset = APPROVAL_TTL - timedelta(minutes=1)
    start = await world.ok("poll_communications", True)
    monkeypatch.setattr(communications_application, "POLL_LIMIT", 1)
    await _matter(world)
    world.clock.offset = APPROVAL_TTL + timedelta(minutes=2)

    polled = await world.ok("poll_communications", True, cursor=start["cursor"])

    assert polled["resync"] is True and polled["items"] == []


async def test_an_edit_that_takes_the_approval_away_says_withdrawn(world: World) -> None:
    draft = await world.approved()
    await world.ok(
        "save_communication_draft",
        draft_id=draft["id"],
        expected_version=draft["version"],
        body="Another text",
    )
    assert await _turn(world, draft["item_id"]) == ("me", "approval_withdrawn")


async def test_an_approved_reply_is_the_owners_move_until_an_attempt_is_taken(
    world: World,
) -> None:
    draft = await world.ready()
    item = draft["item_id"]
    await _change(world, item, responsibility="other", follow_up_on=_day(world, -1))
    assert not (await world.decide(await world.shown(draft))).is_error

    # Whatever the responsibility says, and ahead of the follow-up day.
    assert await _turn(world, item) == ("me", "approved_not_sent")
    listed = await world.ok("get_communications")
    assert [(row["id"], row["turn"]) for row in listed["items"]] == [(item, "me")]
    assert (listed["counts"]["waiting_on_me"], listed["counts"]["waiting_on_them"]) == (1, 0)
    assert (await world.ok("poll_communications", True))["counts"] == listed["counts"]
    assert (await world.ok("get_start"))["communications"]["waiting_on_me"] == 1

    await _change(world, item, clear_follow_up=True)
    begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))

    # Under way: the send has been asked for, so the responsibility stands again.
    assert await _turn(world, item) == ("them", "set")
    assert await _counts(world) == (0, 1)
    await _record(world, begun, "sent")
    assert await _turn(world, item) == ("them", "reply_sent")


async def test_a_sent_reply_moves_the_turn_and_stores_nothing(world: World) -> None:
    draft, begun = await world.begun()
    item = draft["item_id"]
    before = await _row(world, item)

    await _record(world, begun, "sent")

    row = await _row(world, item)
    assert (row["turn"], row["turn_reason"]) == ("them", "reply_sent")
    assert row["waiting_since"] == begun["delivery"]["started_at"]
    # What the owner or Claude set stays as it was: an older app reads what it always read.
    assert (row["responsibility"], row["version"]) == (before["responsibility"], before["version"])
    assert await _counts(world) == (0, 1)


async def test_a_failed_and_an_unknown_outcome_are_the_owners(world: World) -> None:
    failed, begun = await world.begun()
    await _record(world, begun, "failed", error_code="provider_error")
    assert await _turn(world, failed["item_id"]) == ("me", "delivery_failed")

    silent, _ = await world.begun()
    world.clock.offset = ATTEMPT_TIMEOUT + timedelta(minutes=1)
    assert await _turn(world, silent["item_id"]) == ("me", "delivery_unknown")


@pytest.mark.parametrize("reopened", [False, True], ids=["left as it is", "reopened"])
async def test_a_corrected_outcome_corrects_the_turn(world: World, reopened: bool) -> None:
    draft, begun = await world.begun()
    item = draft["item_id"]
    await _record(world, begun, "unknown")
    assert await _turn(world, item) == ("me", "delivery_unknown")
    if reopened:
        assert not (await world.decide(draft, "reopen")).is_error
        assert await _turn(world, item) == ("me", "delivery_unknown")

    await _record(world, begun, "sent", evidence="source_verified")

    row = await _row(world, item)
    assert (row["turn"], row["turn_reason"]) == ("them", "reply_sent")
    assert row["waiting_since"] == begun["delivery"]["started_at"]


async def test_a_draft_left_at_the_service_is_the_owners_until_it_is_sent(world: World) -> None:
    draft, begun = await _drafted(world)
    assert await _turn(world, draft["item_id"]) == ("me", "draft_at_service")

    await _record(world, begun, "sent", evidence="source_verified")

    assert await _turn(world, draft["item_id"]) == ("them", "reply_sent")


# --- the owner's own choice -----------------------------------------------------------------


@pytest.mark.parametrize("responsibility", ["me", "shared"])
async def test_the_owner_takes_a_sent_matter_back(world: World, responsibility: str) -> None:
    item = await _sent(world)
    if responsibility == "me":
        # It already stands as `me`: naming it again is how the owner takes it back.
        await _change(world, item, responsibility="other")
        assert await _turn(world, item) == ("them", "reply_sent")
        await _change(world, item, responsibility="me")
        assert await _turn(world, item) == ("me", "set")
        second = await _sent(world)
        await _change(world, second, note="no responsibility named")
        assert await _turn(world, second) == ("them", "reply_sent")
    else:
        await _change(world, item, responsibility=responsibility)
        assert await _turn(world, item) == ("me", "set")


async def test_naming_the_same_side_after_a_sent_reply_is_news_to_the_poll(world: World) -> None:
    await _matter(world)
    draft = await world.ready()
    item = draft["item_id"]
    await _change(world, item, responsibility="me")
    assert not (await world.decide(await world.shown(draft))).is_error
    begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
    await _record(world, begun, "sent")
    world.clock.offset = timedelta(minutes=1)
    start = await world.ok("poll_communications", True)
    before = await _row(world, item)
    world.clock.offset = timedelta(minutes=2)

    saved = await _change(world, item, responsibility="me")

    assert saved["outcome"] == "updated"
    assert (saved["item"]["turn"], saved["item"]["turn_reason"]) == ("me", "set")
    assert saved["item"]["version"] == before["version"]
    polled = await world.ok("poll_communications", True, cursor=start["cursor"])
    assert [(row["id"], row["turn"]) for row in polled["items"]] == [(item, "me")]


@pytest.mark.parametrize("attempt", ["pending", "unknown", "drafted"])
async def test_a_late_report_does_not_undo_what_the_owner_said_since(
    world: World, attempt: str
) -> None:
    # The matter is the owner's before the attempt, so saying it again changes nothing on it.
    if attempt == "drafted":
        draft, begun = await _drafted(world, responsibility="me")
    else:
        draft = await world.ready()
        await _change(world, draft["item_id"], responsibility="me")
        assert not (await world.decide(await world.shown(draft))).is_error
        begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
        if attempt == "unknown":
            await _record(world, begun, "unknown")
    item = draft["item_id"]
    # The other side has answered: the owner says the matter is theirs again. It already reads so.
    await _change(world, item, responsibility="me")

    evidence = "agent_reported" if attempt == "pending" else "source_verified"
    await _record(world, begun, "sent", evidence=evidence)

    assert await _turn(world, item) == ("me", "set")


@pytest.mark.parametrize("outcome", ["failed", "unknown"])
async def test_an_unresolved_attempt_stays_the_owners_on_an_open_draft(
    world: World, outcome: str
) -> None:
    item = await _sent(world)  # an earlier reply has left
    draft = await _next_reply(world, item)
    assert not (await world.decide(await world.shown(draft))).is_error
    begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
    error = {"error_code": "provider_error"} if outcome == "failed" else {}
    await _record(world, begun, outcome, **error)
    assert await _turn(world, item) == ("me", f"delivery_{outcome}")

    assert not (await world.decide(await world.shown(draft), "reopen")).is_error
    await _change(world, item, responsibility="other")

    assert await _turn(world, item) == ("me", f"delivery_{outcome}")
    assert await _counts(world) == (1, 0)
    shown = await world.shown(draft)
    await world.ok(
        "save_communication_draft",
        draft_id=shown["id"],
        expected_version=shown["version"],
        state="ready_for_review",
    )
    assert await _turn(world, item) == ("me", f"delivery_{outcome}")


@pytest.mark.parametrize("who", ["the room's Open again", "the assistant"])
async def test_opening_a_resolved_matter_again_takes_it_back_from_them(
    world: World, who: str
) -> None:
    item = await _sent(world)
    await _change(world, item, state="resolved")

    if who == "the assistant":
        await _claude_says(world, item, state="open")
    else:  # the room names who has it, also when that already stood
        stands = (await _row(world, item))["responsibility"]
        await _change(world, item, state="open", responsibility=stands)

    assert await _turn(world, item) == ("me", "set")
    assert await _counts(world) == (1, 0)


async def test_the_assistant_leaves_a_reopened_matter_with_them_by_naming_other(
    world: World,
) -> None:
    item = await _sent(world)
    await _change(world, item, state="resolved")

    await _claude_says(world, item, state="open", responsibility="other")

    assert await _turn(world, item) == ("them", "reply_sent")


@pytest.mark.parametrize("responsibility", ["unknown", "me", "other"])
async def test_undoing_done_puts_a_sent_matter_back_where_it_was(
    world: World, responsibility: str
) -> None:
    draft = await world.ready()
    item = draft["item_id"]
    await _change(world, item, responsibility=responsibility)
    assert not (await world.decide(await world.shown(draft))).is_error
    begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
    await _record(world, begun, "sent")
    before = await _row(world, item)
    await _change(world, item, state="resolved")

    # The room's Undo opens the matter and names nothing else.
    await _change(world, item, state="open")

    row = await _row(world, item)
    assert (row["turn"], row["turn_reason"]) == ("them", "reply_sent")
    assert row["waiting_since"] == before["waiting_since"]
    assert row["responsibility"] == responsibility
    assert await _counts(world) == (0, 1)


@pytest.mark.parametrize("stands", ["unknown", "me"])
@pytest.mark.parametrize(
    "moment", ["before the send is asked for", "while it is under way", "at the service"]
)
async def test_what_the_assistant_says_before_the_reply_has_left_does_not_keep_it(
    world: World, moment: str, stands: str
) -> None:
    if moment == "at the service":
        draft, begun = await _drafted(world, responsibility=stands)
        await _claude_says(world, draft["item_id"], responsibility="me")
    else:
        draft = await world.ready()
        await _change(world, draft["item_id"], responsibility=stands)
        if moment == "before the send is asked for":
            await _claude_says(world, draft["item_id"], responsibility="me")
        assert not (await world.decide(await world.shown(draft))).is_error
        begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
        if moment == "while it is under way":
            await _claude_says(world, draft["item_id"], responsibility="me")
    item = draft["item_id"]
    evidence = "source_verified" if moment == "at the service" else "agent_reported"

    await _record(world, begun, "sent", evidence=evidence)

    assert await _turn(world, item) == ("them", "reply_sent")
    assert await _counts(world) == (0, 1)
    # The other side answers: said now, it holds, also after the same was said earlier.
    await _claude_says(world, item, responsibility="me")
    assert await _turn(world, item) == ("me", "set")
    assert await _counts(world) == (1, 0)


async def _discard(world: World, draft: dict[str, Any]) -> None:
    shown = await world.shown(draft)
    await world.ok(
        "save_communication_draft",
        True,
        draft_id=shown["id"],
        expected_version=shown["version"],
        state="cancelled",
    )


@pytest.mark.parametrize(
    "later", ["nothing else", "another reply is sent", "drafts are discarded after it"]
)
async def test_an_unknown_outcome_stays_when_the_reply_is_discarded(
    world: World, later: str
) -> None:
    draft, begun = await world.begun()
    item = draft["item_id"]
    await _record(world, begun, "unknown")
    assert not (await world.decide(draft, "reopen")).is_error

    await _discard(world, draft)

    if later == "another reply is sent":
        other = await _next_reply(world, item)
        assert not (await world.decide(await world.shown(other))).is_error
        second = await world.ok(BEGIN, **_begin(await world.shown(other)))
        await _record(world, second, "sent")
    elif later == "drafts are discarded after it":
        for _ in range(2):
            await _discard(world, await _next_reply(world, item))

    assert await _turn(world, item) == ("me", "delivery_unknown")
    assert await _counts(world) == (1, 0)
    listed = await world.ok("get_communications")
    assert [(row["id"], row["turn_reason"]) for row in listed["items"]] == [
        (item, "delivery_unknown")
    ]
    # The attempt can still be found, so that someone who looks in the source can settle it.
    read = await world.ok("get_communication_item", item_id=item)
    [discarded] = [d for d in read["drafts"] if d["id"] == draft["id"]]
    assert [a["outcome"] for a in discarded["deliveries"]] == ["unknown"]

    await _record(world, begun, "sent", evidence="source_verified")

    assert await _turn(world, item) == ("them", "reply_sent")


async def test_a_discarded_reply_of_unknown_outcome_still_brings_a_put_off_matter_back(
    world: World,
) -> None:
    draft, begun = await world.begun()
    item = draft["item_id"]
    await _change(world, item, state="deferred", deferred_until=_day(world, 3))
    await _record(world, begun, "unknown")
    assert not (await world.decide(draft, "reopen")).is_error

    await _discard(world, draft)

    row = await _row(world, item)
    assert (row["state"], row["turn_reason"]) == ("open", "delivery_unknown")
    # Put off again after that, the choice stands.
    await _change(world, item, state="deferred", deferred_until=_day(world, 3))
    assert (await _row(world, item))["state"] == "deferred"


# --- deferred matters -----------------------------------------------------------------------


@pytest.mark.parametrize("how", ["failed", "unknown", "silent"])
async def test_a_delivery_that_fails_after_later_brings_the_matter_back(
    world: World, how: str
) -> None:
    draft, begun = await world.begun()
    item = draft["item_id"]
    later = {"state": "deferred", "deferred_until": _day(world, 3)}
    await _change(world, item, **later)
    assert (await _row(world, item))["state"] == "deferred"
    assert await _counts(world) == (0, 0)

    if how == "silent":  # nobody reports and no worker runs
        world.clock.offset = ATTEMPT_TIMEOUT + timedelta(minutes=1)
    else:
        error = {"error_code": "provider_error"} if how == "failed" else {}
        await _record(world, begun, how, **error)

    assert (await _row(world, item))["state"] == "open"
    opened = await world.ok("get_communications", states=["open"])
    assert [(row["id"], row["state"], row["turn"]) for row in opened["items"]] == [
        (item, "open", "me")
    ]
    assert (await world.ok("get_communications", states=["deferred"]))["items"] == []
    assert (opened["counts"]["waiting_on_me"], opened["counts"]["deferred"]) == (1, 0)
    assert (await world.ok("poll_communications", True))["counts"] == opened["counts"]
    if how != "silent":  # Start keeps its own clock, which this world does not move
        assert (await world.ok("get_start"))["communications"]["waiting_on_me"] == 1

    # Chosen again after the outcome, the choice stands, also once a worker has written it down.
    saved = await _change(world, item, **later)

    assert (saved["outcome"], saved["item"]["state"]) == ("updated", "deferred")
    world.settle()
    assert (await _row(world, item))["state"] == "deferred"
    assert (await world.ok("get_communications", states=["open"]))["items"] == []
    assert await _counts(world) == (0, 0)


# --- what the poll cannot list --------------------------------------------------------------


@pytest.mark.parametrize("passes", ["a day", "the time of an attempt"])
async def test_a_turn_that_time_alone_changes_asks_for_a_new_read(
    world: World, passes: str
) -> None:
    after = timedelta(days=1)
    if passes == "the time of an attempt":
        await world.begun()
        after = ATTEMPT_TIMEOUT + timedelta(minutes=1)
    else:
        await _matter(world)
    start = await world.ok("poll_communications", True)
    quiet = await world.ok("poll_communications", True, cursor=start["cursor"])
    assert quiet["resync"] is False

    world.clock.offset = after
    polled = await world.ok("poll_communications", True, cursor=quiet["cursor"])

    assert polled["resync"] is True


# --- the cost of a read ---------------------------------------------------------------------


async def test_a_read_derives_each_turn_once(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    item = (await _matter(world))["id"]
    await _matter(world, responsibility="other")
    start = await world.ok("poll_communications", True)
    await _change(world, item, note="changed")
    store = world.container.communications.store
    derive = store.turn_facts
    asked: list[object] = []

    def counted(*args: Any, **kwargs: Any) -> Any:
        asked.append(args)
        return derive(*args, **kwargs)

    monkeypatch.setattr(store, "turn_facts", counted)

    await world.ok("get_communications")
    assert len(asked) == 1
    polled = await world.ok("poll_communications", True, cursor=start["cursor"])
    assert polled["items"] and len(asked) == 2


async def test_a_queue_without_replies_or_waits_reads_no_audit_rows(world: World) -> None:
    await _matter(world)
    statements: list[str] = []

    def seen(_conn: Any, _cursor: Any, statement: str, *_rest: Any) -> None:
        statements.append(statement)

    with world.container.session_factory() as session:
        engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", seen)
    try:
        await world.ok("get_communications")
    finally:
        event.remove(engine, "before_cursor_execute", seen)

    assert statements
    assert not [statement for statement in statements if "audit_events" in statement]


# --- the follow-up day ----------------------------------------------------------------------


async def test_a_follow_up_day_is_the_owners_move_until_a_later_reply_answers_it(
    world: World,
) -> None:
    draft = await world.ready()
    item = draft["item_id"]
    await _change(world, item, responsibility="other", follow_up_on=_day(world, -1))
    assert await _turn(world, item) == ("me", "follow_up_overdue")
    assert (await world.ok("get_communications"))["counts"]["follow_up_due"] == 1

    assert not (await world.decide(await world.shown(draft))).is_error
    begun = await world.ok(BEGIN, **_begin(await world.shown(draft)))
    await _record(world, begun, "sent")

    assert await _turn(world, item) == ("them", "reply_sent")
    assert (await world.ok("get_communications"))["counts"]["follow_up_due"] == 0
    # A day chosen after the reply asks again when it comes.
    await _change(world, item, follow_up_on=_day(world, 1))
    assert await _turn(world, item) == ("them", "reply_sent")
    world.clock.offset = timedelta(days=2)
    assert await _turn(world, item) == ("me", "follow_up_overdue")


async def test_an_answered_follow_up_stays_answered_under_a_new_draft(world: World) -> None:
    draft = await world.ready()
    item = draft["item_id"]
    await _change(world, item, follow_up_on=_day(world, -1))
    assert not (await world.decide(await world.shown(draft))).is_error
    await _record(world, await world.ok(BEGIN, **_begin(await world.shown(draft))), "sent")

    await _next_reply(world, item)

    assert await _turn(world, item) == ("me", "draft_to_review")
    assert (await world.ok("get_communications"))["counts"]["follow_up_due"] == 0


async def test_answered_follow_ups_do_not_fill_what_start_reads(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    draft = await world.ready()
    await _change(world, draft["item_id"], follow_up_on=_day(world, -2))
    assert not (await world.decide(await world.shown(draft))).is_error
    await _record(world, await world.ok(BEGIN, **_begin(await world.shown(draft))), "sent")
    waiting = await _matter(world, follow_up_on=_day(world, -1))
    monkeypatch.setattr(communications_application, "NEXT_STEP_LIMIT", 1)

    matters, capped = world.container.communications.next_step_matters(
        world.claude, now=world.clock.now(), today=date.fromisoformat(_day(world))
    )

    assert [matter.id for matter in matters] == [UUID(waiting["id"])]
    assert capped is False


# --- order, counts and who may read them ----------------------------------------------------


async def test_the_queue_lists_the_owners_move_first_and_pages_in_that_order(
    world: World,
) -> None:
    fyi = (await _matter(world, attention="fyi"))["id"]
    theirs = (await _matter(world, responsibility="other"))["id"]
    plain = (await _matter(world))["id"]
    review = (await world.ready())["item_id"]
    approved = (await world.approved())["item_id"]
    late = (await _matter(world, follow_up_on=_day(world, -1)))["id"]
    later = (await _matter(world, follow_up_on=_day(world, -3)))["id"]
    withdrawn = await world.approved()
    await world.ok(
        "save_communication_draft",
        draft_id=withdrawn["id"],
        expected_version=withdrawn["version"],
        body="Another text",
    )
    unknown, begun = await world.begun()
    await _record(world, begun, "unknown")
    failed, begun = await world.begun()
    await _record(world, begun, "failed", error_code="provider_error")
    expected = [
        failed["item_id"],
        unknown["item_id"],
        withdrawn["item_id"],
        approved,
        later,
        late,
        review,
        plain,
        theirs,
        fyi,
    ]

    listed = await world.ok("get_communications")
    assert [row["id"] for row in listed["items"]] == expected

    seen: list[str] = []
    cursor: str | None = None
    for _ in range(len(expected)):
        page = await world.ok("get_communications", limit=2, cursor=cursor)
        seen += [row["id"] for row in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == expected


async def test_what_only_waits_is_ordered_by_its_day_and_then_by_its_wait(world: World) -> None:
    """The owner's: the nearest follow-up day first. The others': the same, then the longest
    wait. A day that a later reply has answered is none."""

    in_two_weeks = (await _matter(world, follow_up_on=_day(world, 14)))["id"]
    tomorrow = (await _matter(world, follow_up_on=_day(world, 1)))["id"]
    undated = (await _matter(world))["id"]
    newer = (await _matter(world))["id"]
    longest = (await _matter(world, responsibility="other"))["id"]
    answered = await _sent(world, follow_up_on=_day(world, -1))
    shorter = (await _matter(world, responsibility="other"))["id"]
    theirs_dated = (await _matter(world, responsibility="other", follow_up_on=_day(world, 5)))["id"]
    # The longest wait is not the newest change, and the other way round.
    await _change(world, longest, title="Another title")
    draft = (await _drafted(world, follow_up_on=_day(world, 20)))[0]["item_id"]
    expected = [
        draft,
        tomorrow,
        in_two_weeks,
        newer,
        undated,
        theirs_dated,
        longest,
        answered,
        shorter,
    ]

    listed = await world.ok("get_communications")
    assert [row["id"] for row in listed["items"]] == expected

    seen: list[str] = []
    cursor: str | None = None
    for _ in range(len(expected)):
        page = await world.ok("get_communications", limit=2, cursor=cursor)
        seen += [row["id"] for row in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen == expected


async def test_the_queue_the_poll_and_start_count_the_same(world: World) -> None:
    await _sent(world)
    await world.ready()
    await _matter(world)
    await _matter(world, responsibility="other")
    await _matter(world, attention="fyi")
    await _matter(world, responsibility="other", follow_up_on=_day(world))

    listed = await world.ok("get_communications")
    polled = await world.ok("poll_communications", True)
    start = await world.ok("get_start")

    mine = [
        row
        for row in listed["items"]
        if row["turn"] == "me"
        and not (row["attention"] == "fyi" and row["turn_reason"] in ("set", "reply_sent"))
    ]
    assert listed["counts"]["waiting_on_me"] == len(mine) == 3
    assert listed["counts"]["waiting_on_them"] == 2
    assert polled["counts"] == listed["counts"]
    assert start["communications"]["waiting_on_me"] == 3
    assert start["communications"]["follow_up_due"] == listed["counts"]["follow_up_due"] == 1


async def test_another_owner_is_not_counted_and_the_noted_sides_hold_ids_only(
    world: World,
) -> None:
    item = (await _matter(world, responsibility="other"))["id"]
    await _change(world, item, responsibility="me")
    theirs = await world.call(world.stranger, "get_communications")
    assert theirs.structured_content["counts"]["waiting_on_me"] == 0
    assert theirs.structured_content["counts"]["waiting_on_them"] == 0

    with world.container.session_factory.begin() as session:
        rows = session.execute(
            text(
                "SELECT event, source, reason, target_id::text FROM sidekick.audit_events "
                "WHERE event LIKE 'communication_item.given%' ORDER BY occurred_at, id"
            )
        ).all()
    assert [tuple(row) for row in rows] == [
        ("communication_item.given_them", "claude", None, item),
        ("communication_item.given_me", "you", None, item),
    ]
    assert TITLE not in str(rows)
