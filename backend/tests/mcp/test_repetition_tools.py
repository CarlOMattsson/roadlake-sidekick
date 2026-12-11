"""The repetition and fact tools through a real FastMCP client and a real database.

Claude proposes questions and answers and sees only counts of the day; the owner decides in the app
which become cards and answers them there. No tool the model can call makes a card, grades one or
shows what a card asks, and no prompt, answer, title or address reaches a log or an audit row.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import text

from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from tests.support.library_tools import (
    ANSWER,
    PROMPT,
    SECRETS,
    TITLE,
    URL,
    World,
    call,
    count_rows,
    make_world,
    ok,
    propose,
    refusal,
    text_of,
)
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)

LIBRARY_TOOLS = {
    "save_to_library",
    "capture_to_library",
    "process_library_capture",
    "update_library_item",
    "list_library",
    "search_library",
    "get_library_item",
    "save_library_page",
    "get_library_page",
    "update_library_settings",
    "export_library_vault",
}
REVIEW_TOOLS = {
    "propose_review_facts",
    "decide_review_facts",
    "list_review_facts",
    "trash_review_fact",
    "get_review",
    "get_review_card",
    "answer_review",
    "update_review_settings",
    "suspend_review_card",
}
APP_ONLY = {
    "capture_to_library",
    "decide_review_facts",
    "get_review_card",
    "answer_review",
    "export_library_vault",
}


def _rows(world: World) -> tuple[int, ...]:
    """Everything a refused call must leave as it was."""

    tables = ("library_items", "library_facts", "review_cards", "review_log", "audit_events")
    return tuple(count_rows(world, table) for table in tables)


async def _cards(world: World, count: int = 2) -> list[str]:
    """The owner keeps every fact of a new proposal in the app; the ids of the cards."""

    proposal = await propose(world, count)
    ids = [fact["id"] for fact in proposal["facts"]]
    kept = await ok(
        world, "decide_review_facts", True, proposal_id=proposal["proposal_id"], accepted_ids=ids
    )
    return [fact["card_id"] for fact in kept["facts"]]


def _now() -> str:
    return datetime.now(UTC).isoformat()


# --- the switches ---------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_fact_tools_answer_library_off_and_get_review_answers_review_off() -> None:
    world = make_world(library=False, review=False)
    some_id = str(uuid4())
    fact = [{"prompt": "Q?", "answer": "A"}]
    refused: list[tuple[str, bool, dict[str, Any]]] = [
        ("propose_review_facts", False, {"facts": fact, "url": URL}),
        ("decide_review_facts", True, {"proposal_id": some_id, "accepted_ids": [some_id]}),
        ("list_review_facts", False, {}),
        ("trash_review_fact", False, {"fact_id": some_id}),
    ]
    for name, app, arguments in refused:
        error = refusal(await call(world, name, app, **arguments))
        assert (error["code"], error.get("reason")) == ("library_off", "library_off"), name
    review = refusal(await call(world, "get_review"))
    assert (review["code"], review["reason"]) == ("review_off", "review_off")
    assert count_rows(world, "library_facts") == 0

    settings = await ok(world, "update_review_settings", enabled=True)
    assert settings["settings"]["enabled"] is True
    day = await ok(world, "get_review")
    assert (day["due"], day["done_today"], day.get("next")) == (0, 0, None)
    await ok(world, "update_review_settings", enabled=False)
    assert refusal(await call(world, "get_review"))["code"] == "review_off"


# --- the app's mark -------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_tools_hidden_from_the_model_are_exactly_the_app_only_ones() -> None:
    world = make_world()
    async with world.server.client(world.owner) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}
    area = {name for name in listed if name in LIBRARY_TOOLS | REVIEW_TOOLS}
    assert area >= LIBRARY_TOOLS | REVIEW_TOOLS

    def visibility(name: str) -> list[str]:
        return (listed[name].meta or {}).get("ui", {}).get("visibility", [])

    app_only = {name for name in area if visibility(name) == ["app"]}
    assert app_only == APP_ONLY
    assert visibility("process_library_capture") == ["model"]
    assert all("app" not in visibility(name) for name in area - app_only)


@pytest.mark.asyncio
@pytest.mark.integration
async def test_an_app_only_tool_without_the_apps_mark_is_refused_and_writes_nothing() -> None:
    world = make_world()
    [card_id] = await _cards(world, 1)
    proposal = await propose(world, 1, url=f"{URL}/second", source_title="Second")
    fact_id = proposal["facts"][0]["id"]
    before = _rows(world)
    refused = {
        "capture_to_library": {"text": "A text the app never sent"},
        "decide_review_facts": {
            "proposal_id": proposal["proposal_id"],
            "accepted_ids": [fact_id],
        },
        "get_review_card": {"card_id": card_id},
        "answer_review": {"card_id": card_id, "grade": "good", "reviewed_at": _now()},
        "export_library_vault": {},
    }
    assert set(refused) == APP_ONLY
    for name, arguments in refused.items():
        result = await call(world, name, **arguments)
        assert refusal(result)["code"] == "forbidden", name
        assert not any(secret in text_of(result) for secret in SECRETS)
    assert _rows(world) == before
    states = await ok(world, "list_review_facts", state="proposed")
    assert [fact["id"] for fact in states["facts"]] == [fact_id]


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_tool_the_model_can_call_makes_a_card_an_answer_or_a_memorised_source() -> None:
    world = make_world()
    saved = (await ok(world, "save_to_library", url=URL, title=TITLE, body_markdown="Text"))["item"]
    captured = (await ok(world, "capture_to_library", True, text="One\nTwo"))["item"]
    await ok(
        world,
        "process_library_capture",
        item_id=captured["id"],
        expected_version=1,
        keep_lines=[{"first": 1, "last": 2}],
    )
    await ok(
        world,
        "update_library_item",
        item_id=saved["id"],
        expected_version=1,
        changes={"reading_state": "read", "read_next": True},
    )
    page = await ok(world, "save_library_page", title="Notes", body_markdown="Text")
    await ok(world, "get_library_page", page_id=page["page"]["id"])
    await ok(world, "get_library_item", item_id=saved["id"], include_body=True)
    await ok(world, "search_library", query="text")
    await ok(world, "list_library", view="all")
    await ok(world, "update_library_settings", guide_note="Short pages")
    proposal = await propose(world, 3, item_id=saved["id"])
    fact_ids = [fact["id"] for fact in proposal["facts"]]
    await ok(world, "trash_review_fact", fact_id=fact_ids[0])
    await ok(world, "trash_review_fact", fact_id=fact_ids[0], trashed=False)
    for state in ("proposed", "accepted", "rejected"):
        await ok(world, "list_review_facts", state=state)
    await ok(world, "get_review")
    await ok(world, "update_review_settings", new_per_day=5)
    missing = await call(world, "suspend_review_card", card_id=str(uuid4()))
    assert refusal(missing)["code"] == "not_found"

    async with world.server.client(world.owner) as client:
        listed = {tool.name: tool for tool in await client.list_tools()}
    model_visible = {
        name
        for name in LIBRARY_TOOLS | REVIEW_TOOLS
        if (listed[name].meta or {}).get("ui", {}).get("visibility", []) != ["app"]
    }
    assert model_visible <= world.called, model_visible - world.called

    assert count_rows(world, "review_cards") == 0 and count_rows(world, "review_log") == 0
    everything = await ok(world, "list_library", view="all")
    assert everything["total"] == 2 and not any(row["memorised"] for row in everything["items"])
    assert (await ok(world, "get_review"))["done_today"] == 0
    assert (await ok(world, "list_review_facts"))["facts"] == []
    # Only the owner's yes in the app makes a card.
    kept = await ok(
        world,
        "decide_review_facts",
        True,
        proposal_id=proposal["proposal_id"],
        accepted_ids=fact_ids[:2],
        rejected_ids=fact_ids[2:],
    )
    assert [fact["state"] for fact in kept["facts"]] == ["accepted", "accepted", "rejected"]
    assert count_rows(world, "review_cards") == 2 and count_rows(world, "review_log") == 0


# --- the facts ------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_proposal_waits_for_the_owner_and_a_fact_of_another_proposal_is_not_found() -> None:
    world = make_world()
    first = await propose(world, 2)
    assert first["source"]["title"] == TITLE and first["untrusted"] is True
    assert {fact["state"] for fact in first["facts"]} == {"proposed"}
    assert all(fact.get("card_id") is None for fact in first["facts"])
    second = await propose(world, 1, url="https://example.com/else", source_title="Elsewhere")
    mine, theirs = first["facts"][0]["id"], second["facts"][0]["id"]

    wrong = await call(
        world,
        "decide_review_facts",
        True,
        proposal_id=first["proposal_id"],
        accepted_ids=[mine, theirs],
    )
    assert refusal(wrong)["code"] == "not_found"
    assert count_rows(world, "review_cards") == 0
    both = await ok(world, "list_review_facts", state="proposed")
    assert len(both["facts"]) == 3 and both["untrusted"] is True

    kept = await ok(
        world, "decide_review_facts", True, proposal_id=first["proposal_id"], accepted_ids=[mine]
    )
    assert kept["facts"][0]["card_id"] is not None
    again = await call(
        world, "decide_review_facts", True, proposal_id=first["proposal_id"], accepted_ids=[mine]
    )
    assert (refusal(again)["code"], refusal(again)["reason"]) == (
        "conflict",
        "fact_already_decided",
    )
    accepted = await ok(world, "list_review_facts")
    assert [fact["id"] for fact in accepted["facts"]] == [mine]
    by_proposal = await ok(
        world, "list_review_facts", state="proposed", proposal_id=second["proposal_id"]
    )
    assert [fact["id"] for fact in by_proposal["facts"]] == [theirs]
    # Another owner's proposal is not theirs to decide.
    foreign = await call(
        world,
        "decide_review_facts",
        True,
        actor=world.stranger,
        proposal_id=second["proposal_id"],
        accepted_ids=[theirs],
    )
    assert refusal(foreign)["code"] == "not_found"
    assert count_rows(world, "review_cards") == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_fact_in_the_trash_retires_its_card_and_a_stale_version_conflicts() -> None:
    world = make_world()
    [card_id] = await _cards(world, 1)
    [fact] = (await ok(world, "list_review_facts"))["facts"]
    assert fact["card_id"] == card_id
    stale = refusal(
        await call(
            world, "trash_review_fact", fact_id=fact["id"], expected_version=fact["version"] + 5
        )
    )
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    trashed = await ok(
        world, "trash_review_fact", fact_id=fact["id"], expected_version=fact["version"]
    )
    assert trashed["fact"]["trashed_at"] is not None and trashed["untrusted"] is True
    assert (await ok(world, "get_review"))["due"] == 0
    assert refusal(await call(world, "get_review_card", True, card_id=card_id))["code"] == (
        "not_found"
    )
    await ok(world, "trash_review_fact", fact_id=fact["id"], trashed=False)
    assert (await ok(world, "get_review"))["due"] == 1


# --- what the model sees and what the app sees -------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_day_is_counts_and_an_opaque_card_id_never_what_a_card_asks() -> None:
    world = make_world()
    cards = await _cards(world, 2)
    result = await call(world, "get_review")
    day = result.structured_content
    assert day is not None and not result.is_error
    assert (day["due"], day["done_today"], day["new_available"], day["later_today"]) == (2, 0, 2, 0)
    assert day["next"]["card_id"] in cards and day["next"]["kind"] == "fact"
    assert sorted(day["next"]) == ["card_id", "kind"]
    rendered = f"{day} {text_of(result)}"
    assert not any(secret in rendered for secret in SECRETS)
    assert "2 card(s) to repeat now" in text_of(result)

    card = await call(world, "get_review_card", True, card_id=day["next"]["card_id"])
    face = card.structured_content
    assert face is not None and not card.is_error
    assert face["kind"] == "fact" and face["suspended"] is False
    assert face["front"]["text"].startswith(PROMPT)
    assert face["back"]["title"].startswith(ANSWER) and face["back"]["meta"] == TITLE
    assert face["source_url"] == URL
    assert not any(secret in text_of(card) for secret in SECRETS)
    assert text_of(card) == "One card, for the app."
    foreign = await call(world, "get_review_card", True, actor=world.stranger, card_id=cards[0])
    assert refusal(foreign)["code"] == "not_found"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_good_and_again_move_the_counts_and_the_same_key_writes_one_answer() -> None:
    world = make_world()
    first, second = await _cards(world, 2)
    answered = await ok(
        world,
        "answer_review",
        True,
        card_id=first,
        grade="good",
        reviewed_at=_now(),
        duration_ms=900,
    )
    assert (answered["done_today"], answered["new_available"]) == (1, 1)
    assert answered["next"]["card_id"] == second
    assert not any(secret in str(answered) for secret in SECRETS)

    key = "answer-key-0001"
    args: dict[str, Any] = {"card_id": second, "grade": "again", "reviewed_at": _now()}
    forgotten = await ok(world, "answer_review", True, idempotency_key=key, **args)
    assert (forgotten["done_today"], forgotten["later_today"], forgotten["due"]) == (2, 1, 0)
    assert forgotten.get("next") is None and forgotten["next_at"] is not None
    replay = await ok(world, "answer_review", True, idempotency_key=key, **args)
    assert (replay["done_today"], replay["later_today"]) == (2, 1)
    assert count_rows(world, "review_log") == 2

    gone = await call(
        world, "answer_review", True, card_id=str(uuid4()), grade="good", reviewed_at=_now()
    )
    assert refusal(gone)["code"] == "not_found"
    old = await call(
        world,
        "answer_review",
        True,
        card_id=first,
        grade="good",
        reviewed_at="2020-01-01T10:00:00+00:00",
    )
    assert (refusal(old)["code"], refusal(old)["reason"]) == (
        "validation_error",
        "answer_too_old",
    )
    for bad in (
        {"grade": "easy", "reviewed_at": _now()},
        {"grade": "good", "reviewed_at": "2026-12-01"},
    ):
        invalid = await call(world, "answer_review", True, card_id=first, **bad)
        assert invalid.is_error and "wrong value" in text_of(invalid)
    assert count_rows(world, "review_log") == 2
    other = await call(world, "answer_review", True, actor=world.stranger, **args)
    assert refusal(other)["code"] == "not_found"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_suspended_card_leaves_the_day_and_comes_back() -> None:
    world = make_world()
    first, second = await _cards(world, 2)
    state = await ok(world, "suspend_review_card", card_id=first)
    assert state["suspended"] is True and state["card_id"] == first
    assert (await ok(world, "get_review"))["due"] == 1
    assert (await ok(world, "get_review"))["next"]["card_id"] == second
    assert (await ok(world, "get_review_card", True, card_id=first))["suspended"] is True
    same = await ok(world, "suspend_review_card", card_id=first)
    assert same["version"] == state["version"]
    back = await ok(world, "suspend_review_card", card_id=first, suspended=False)
    assert back["suspended"] is False and back["version"] > state["version"]
    assert (await ok(world, "get_review"))["due"] == 2
    foreign = await call(world, "suspend_review_card", actor=world.stranger, card_id=first)
    assert refusal(foreign)["code"] == "not_found"


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_settings_change_by_version_and_are_checked() -> None:
    world = make_world(review=False)
    on = await ok(
        world, "update_review_settings", enabled=True, new_per_day=3, push_local_time="07:30"
    )
    settings = on["settings"]
    assert (settings["enabled"], settings["new_per_day"]) == (True, 3)
    assert settings["push_local_time"] == "07:30"
    for arguments in (
        {"new_per_day": 51},
        {"max_reviews_per_day": 9},
        {"push_local_time": "25:00"},
    ):
        refused = await call(world, "update_review_settings", **arguments)
        assert refused.is_error and "wrong value" in text_of(refused)
    stale = refusal(await call(world, "update_review_settings", new_per_day=4, expected_version=99))
    assert (stale["code"], stale["reason"]) == ("conflict", "stale_version")
    limited = await ok(world, "update_review_settings", include_library=False)
    assert limited["settings"]["include_library"] is False and limited["due"] == 0
    assert (await ok(world, "update_review_settings"))["settings"]["new_per_day"] == 3


# --- the Start view ---------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_get_start_has_a_review_part_with_the_scope_and_repetition_on() -> None:
    world = make_world()
    await _cards(world, 2)
    start = await ok(world, "get_start")
    assert start["review"] == {"due": 2, "done_today": 0}
    assert not any(secret in str(start["review"]) for secret in SECRETS)

    without_scope = Actor(world.owner.user_id, frozenset(MCP_SCOPES) - {"review:read"})
    assert "review" not in await ok(world, "get_start", actor=without_scope)

    await ok(world, "update_review_settings", enabled=False)
    assert "review" not in await ok(world, "get_start")
    await ok(world, "update_review_settings", enabled=True)
    assert (await ok(world, "get_start"))["review"]["due"] == 2


# --- privacy ----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_no_title_address_question_or_answer_reaches_a_log_or_an_audit_row(
    all_logs: _Collector,
) -> None:
    world = make_world()
    saved = await ok(world, "save_to_library", url=URL, title=TITLE, body_markdown="Text")
    proposal = await propose(world, 2, item_id=saved["item"]["id"])
    loose = await propose(world, 1, url=f"{URL}/loose", source_title=f"{TITLE} loose")
    ids = [fact["id"] for fact in proposal["facts"]]
    kept = await ok(
        world,
        "decide_review_facts",
        True,
        proposal_id=proposal["proposal_id"],
        accepted_ids=ids[:1],
        rejected_ids=ids[1:],
    )
    card_id = kept["facts"][0]["card_id"]
    await ok(world, "get_review")
    await ok(world, "get_review_card", True, card_id=card_id)
    await ok(world, "answer_review", True, card_id=card_id, grade="good", reviewed_at=_now())
    await ok(world, "list_review_facts")
    await ok(world, "list_review_facts", state="rejected")
    await ok(world, "suspend_review_card", card_id=card_id)
    await ok(world, "trash_review_fact", fact_id=loose["facts"][0]["id"])
    await call(world, "get_review_card", True, actor=world.stranger, card_id=card_id)
    await call(world, "get_review_card", card_id=card_id)
    await call(
        world,
        "decide_review_facts",
        True,
        proposal_id=loose["proposal_id"],
        accepted_ids=[ids[0]],
    )

    rendered = all_logs.rendered()
    assert all(record.exc_info is None for record in all_logs.records)
    with world.container.session_factory.begin() as session:
        audit = session.execute(
            text("SELECT string_agg(t::text, ' ') FROM sidekick.audit_events t")
        ).scalar_one()
    assert "review" in audit and "library_fact" in audit
    for sentinel in (*SECRETS, f"{TITLE} loose", f"{URL}/loose"):
        assert sentinel not in rendered, sentinel
        assert sentinel not in audit, sentinel


# --- changing the latest answer -----------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.integration
async def test_the_app_changes_the_latest_answer_by_its_id_and_the_model_never_sees_it(
    all_logs: _Collector,
) -> None:
    world = make_world()
    first, second = await _cards(world, 2)

    async def answer(key: str, card_id: str, grade: str, **more: Any) -> Any:
        return await call(
            world,
            "answer_review",
            True,
            idempotency_key=key,
            card_id=card_id,
            grade=grade,
            reviewed_at=_now(),
            **more,
        )

    slip = (await answer("answer-key-0001", first, "again")).structured_content
    assert slip is not None and slip["last_answer"]["card_id"] == first
    corrects = slip["last_answer"]["answer_id"]
    change = {"card_id": first, "grade": "good", "corrects": corrects}
    changed = (await answer("change-key-0001", **change)).structured_content
    replay = (await answer("change-key-0001", **change)).structured_content
    assert changed is not None and changed == replay
    assert (changed["done_today"], changed["later_today"]) == (1, 0)
    assert changed["last_answer"]["answer_id"] != corrects
    assert (await ok(world, "get_start"))["review"] == {"due": 1, "done_today": 1}

    settled = refusal(await answer("change-key-0002", **change))
    assert (settled["code"], settled["reason"]) == ("conflict", "answer_not_changeable")
    reused = refusal(await answer("answer-key-0001", first, "good"))
    assert reused["code"] == "conflict" and reused.get("reason") is None
    # Only the app gets the id, and only the app can use it.
    assert "last_answer" not in await ok(world, "get_review")
    model = await call(
        world,
        "answer_review",
        card_id=first,
        grade="again",
        reviewed_at=_now(),
        corrects=changed["last_answer"]["answer_id"],
    )
    assert refusal(model)["code"] == "forbidden"
    foreign = await call(
        world,
        "answer_review",
        True,
        actor=world.stranger,
        card_id=first,
        grade="again",
        reviewed_at=_now(),
        corrects=changed["last_answer"]["answer_id"],
    )
    assert refusal(foreign)["code"] == "not_found"
    assert count_rows(world, "review_log") == 2

    later = (await answer("answer-key-0002", second, "good")).structured_content
    assert later is not None and later["last_answer"]["card_id"] == second
    rendered = all_logs.rendered()
    for secret in (*SECRETS, corrects, "change-key-0001"):
        assert secret not in rendered
