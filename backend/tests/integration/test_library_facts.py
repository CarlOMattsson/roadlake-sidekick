"""Facts to remember against PostgreSQL: proposed by Claude, decided by the owner, then cards."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.library.application import FactDecision, FactSource, FactView
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.facts import FactDraft
from sidekick.library.domain.records import FactState
from sidekick.lifecycle.domain import RecordKind
from sidekick.review.domain.cards import MAX_CARDS_IN_PLAY
from sidekick.review.domain.scheduling import Grade, Phase
from sidekick.review.persistence import MAX_LIST_ROWS
from sidekick.shared.errors import ConflictError, NotFoundError, PermissionDeniedError
from tests.support.library_rows import insert_fact
from tests.support.library_service import World, make_world, next_key

pytestmark = pytest.mark.integration


def refusal_of(call: Callable[[], Any]) -> str:
    with pytest.raises(LibraryRefusedError) as caught:
        call()
    return caught.value.refusal


def pairs(count: int, label: str = "Q") -> list[tuple[str, str]]:
    return [(f"{label}{number}?", f"A{number}") for number in range(count)]


def source_with_facts(
    world: World, count: int = 3, *, accept: bool = True
) -> tuple[UUID, list[FactView]]:
    item_id = world.save(f"https://example.com/{uuid4().hex}", body="Text").view.head.id
    facts = world.propose(*pairs(count), item_id=item_id)
    return item_id, world.accept(*facts) if accept else facts


# --- proposing ----------------------------------------------------------------------------------


def test_a_proposal_stores_facts_in_order_and_makes_no_card() -> None:
    world = make_world()
    item_id = world.save("https://example.com/p", title="The source", body="Text").view.head.id
    facts = world.propose(
        ("Capital of France?", "Paris"), ("  Two   words? ", "Yes"), item_id=item_id
    )
    assert [view.fact.prompt for view in facts] == ["Capital of France?", "Two words?"]
    assert [view.fact.position for view in facts] == [0, 1]
    assert {view.fact.state for view in facts} == {FactState.PROPOSED}
    assert {view.fact.source_title for view in facts} == {"The source"}
    assert all(view.card_id is None for view in facts) and facts[0].fact.item_id == item_id
    assert world.count("review_cards") == 0
    assert world.container.library.items.get(world.actor, item_id).view.extras.facts_proposed == 2
    key = next_key()
    drafts = [FactDraft("Same?", "Same")]
    kwargs: dict[str, Any] = {"idempotency_key": key}
    one = world.container.library.facts.propose(world.actor, drafts, FactSource(), **kwargs)
    two = world.container.library.facts.propose(world.actor, drafts, FactSource(), **kwargs)
    assert one.facts[0].fact.id == two.facts[0].fact.id and world.count("library_facts") == 3


def test_a_retry_under_a_new_key_adds_no_second_fact_for_the_same_source_and_question() -> None:
    world = make_world()
    item_id = world.save("https://example.com/dup", body="Text").view.head.id
    first = world.propose(*pairs(2), item_id=item_id)
    # The same questions again: refused, nothing stored.
    assert refusal_of(lambda: world.propose(*pairs(2), item_id=item_id)) == "facts_already_proposed"
    assert world.count("library_facts") == 2
    # One held, one new: only the new one is stored, and the answer says one was left out.
    drafts = [FactDraft(pairs(2)[0][0], "A"), FactDraft("Fresh?", "Yes")]
    mixed = world.container.library.facts.propose(
        world.actor, drafts, FactSource(item_id=item_id), idempotency_key=next_key()
    )
    assert [view.fact.prompt for view in mixed.facts] == ["Fresh?"] and mixed.skipped == 1
    # Another source may ask the same question, and so may the same one once the fact is trashed.
    other = world.save("https://example.com/other", body="Text").view.head.id
    assert len(world.propose(*pairs(1), item_id=other)) == 1
    world.container.library.facts.set_trashed(
        world.actor, first[0].fact.id, trashed=True, idempotency_key=next_key()
    )
    assert len(world.propose(pairs(2)[0], item_id=item_id)) == 1


def test_a_proposal_is_one_to_ten_facts_and_200_a_day() -> None:
    world = make_world()
    assert refusal_of(lambda: world.propose()) == "fact_count_invalid"
    assert refusal_of(lambda: world.propose(*pairs(11))) == "fact_count_invalid"
    assert refusal_of(lambda: world.propose(("  ", "A"))) == "fact_invalid"
    assert refusal_of(lambda: world.propose(("Q?", "a" * 301))) == "fact_invalid"
    assert refusal_of(
        lambda: world.propose(("Q?", "A"), item_id=uuid4(), url="https://e.com/")
    ) == ("item_or_url")
    with world.container.session_factory.begin() as session:
        for _ in range(195):
            insert_fact(session.connection(), str(world.owner), created_at=world.clock.now())
    assert len(world.propose(*pairs(5))) == 5
    assert refusal_of(lambda: world.propose(("One more?", "No"))) == "facts_today_full"
    world.clock.advance(days=1)
    assert len(world.propose(("Tomorrow?", "Yes"))) == 1


def test_facts_proposed_for_an_address_before_it_is_saved_belong_to_it_when_it_is() -> None:
    world = make_world()
    early = world.propose(("Q?", "A"), url="HTTPS://Example.com/Later?utm_source=x")
    assert early[0].fact.item_id is None and early[0].fact.source_url is not None
    other = world.container.library.facts.propose(
        world.stranger_actor,
        [FactDraft("Theirs?", "Yes")],
        FactSource(url="https://example.com/Later"),
        idempotency_key=next_key(),
    )
    saved = world.save("https://example.com/Later", title="Later", body="Text")
    item_id = saved.view.head.id
    listed = world.container.library.facts.list_facts(world.actor, item_id=item_id).items
    assert [view.fact.id for view in listed] == [early[0].fact.id]
    assert saved.view.extras.facts_proposed == 1
    assert (
        world.container.library.facts.list_facts(world.stranger_actor, item_id=item_id).items == []
    )
    assert other.facts[0].fact.item_id is None
    # Accepted before the address was saved: the card is there already and follows the source.
    sourceless = world.accept(*world.propose(("Free?", "Yes")))
    assert world.card_of(sourceless[0]) is not None


# --- deciding -------------------------------------------------------------------------------------


def test_accepting_makes_exactly_one_new_card_and_rejecting_makes_none() -> None:
    world = make_world()
    _, facts = source_with_facts(world, 3, accept=False)
    decided = world.container.library.facts.decide(
        world.actor,
        facts[0].fact.proposal_id,
        [FactDecision(facts[0].fact.id, True), FactDecision(facts[1].fact.id, False)],
        idempotency_key="decide-1",
    )
    assert [view.fact.state for view in decided] == [FactState.ACCEPTED, FactState.REJECTED]
    assert decided[0].card_id is not None and decided[1].card_id is None
    assert decided[0].fact.decided_at == world.clock.now()
    card = world.card(decided[0].card_id)
    assert card.state.phase is Phase.NEW and card.library_fact_id == facts[0].fact.id
    assert world.count("review_cards") == 1
    again = world.container.library.facts.decide(
        world.actor,
        facts[0].fact.proposal_id,
        [FactDecision(facts[0].fact.id, True), FactDecision(facts[1].fact.id, False)],
        idempotency_key="decide-1",
    )
    assert [view.card_id for view in again] == [decided[0].card_id, None]
    assert world.count("review_cards") == 1


def test_a_fact_is_decided_once_and_a_batch_is_all_or_none() -> None:
    world = make_world()
    _, facts = source_with_facts(world, 3, accept=False)
    world.accept(facts[0])
    for accept in (True, False):
        with pytest.raises(ConflictError) as twice:
            world.accept(facts[0], accept=accept)
        assert twice.value.reason == "fact_already_decided"
    with pytest.raises(ConflictError):
        world.accept(facts[1], facts[0])
    assert (
        world.container.library.facts.list_facts(world.actor, state=FactState.PROPOSED)
        .items[0]
        .fact.state
        is FactState.PROPOSED
    )
    assert (
        len(world.container.library.facts.list_facts(world.actor, state=FactState.PROPOSED).items)
        == 2
    )
    assert world.count("review_cards") == 1
    decide = world.container.library.facts.decide
    proposal = facts[0].fact.proposal_id
    ids = [view.fact.id for view in facts]
    assert (
        refusal_of(lambda: decide(world.actor, proposal, [], idempotency_key=next_key()))
        == "fact_count_invalid"
    )
    assert (
        refusal_of(
            lambda: decide(
                world.actor, proposal, [FactDecision(ids[1], True)] * 2, idempotency_key=next_key()
            )
        )
        == "fact_named_twice"
    )
    with pytest.raises(NotFoundError):
        decide(world.actor, proposal, [FactDecision(uuid4(), True)], idempotency_key=next_key())
    with pytest.raises(NotFoundError):
        decide(
            world.stranger_actor, proposal, [FactDecision(ids[1], True)], idempotency_key=next_key()
        )


def test_a_fact_of_another_proposal_is_not_found_and_makes_no_card() -> None:
    world = make_world()
    _, mine = source_with_facts(world, 2, accept=False)
    _, other = source_with_facts(world, 1, accept=False)
    assert mine[0].fact.proposal_id != other[0].fact.proposal_id
    with pytest.raises(NotFoundError):
        world.container.library.facts.decide(
            world.actor,
            mine[0].fact.proposal_id,
            [FactDecision(mine[0].fact.id, True), FactDecision(other[0].fact.id, True)],
            idempotency_key=next_key(),
        )
    assert world.count("review_cards") == 0
    states = world.container.library.facts.list_facts(world.actor, state=FactState.PROPOSED)
    assert len(states.items) == 3


def test_only_a_holder_of_review_write_decides() -> None:
    world = make_world()
    _, facts = source_with_facts(world, 1, accept=False)
    decision = [FactDecision(facts[0].fact.id, True)]
    for scopes in (("library:read", "library:write"), ("review:read", "library:read")):
        with pytest.raises(PermissionDeniedError):
            world.container.library.facts.decide(
                world.actor_with(*scopes),
                facts[0].fact.proposal_id,
                decision,
                idempotency_key=next_key(),
            )
    assert world.count("review_cards") == 0
    world.container.library.facts.decide(
        world.actor_with("library:read", "library:write", "review:write"),
        facts[0].fact.proposal_id,
        decision,
        idempotency_key=next_key(),
    )
    assert world.count("review_cards") == 1


def test_a_source_holds_20_accepted_facts() -> None:
    world = make_world()
    item_id = world.save("https://example.com/many", body="Text").view.head.id
    batches = [world.propose(*pairs(10, f"B{n}"), item_id=item_id) for n in range(3)]
    world.accept(*batches[0])
    accepted = world.accept(*batches[1])
    assert refusal_of(lambda: world.accept(batches[2][0])) == "source_facts_full"
    assert world.count("review_cards") == 20
    world.container.library.facts.set_trashed(
        world.actor,
        accepted[0].fact.id,
        trashed=True,
        expected_version=accepted[0].fact.version,
        idempotency_key=next_key(),
    )
    assert world.accept(batches[2][0])[0].card_id is not None
    # Facts of an address that is not saved share the limit by the address.
    url = "https://example.com/unsaved"
    for number in range(2):
        world.accept(*world.propose(*pairs(10, f"U{number}"), url=url))
    assert refusal_of(lambda: world.accept(*world.propose(("One more?", "Yes"), url=url))) == (
        "source_facts_full"
    )


def test_the_cards_in_play_have_a_cap_below_what_one_read_lists(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert MAX_CARDS_IN_PLAY < MAX_LIST_ROWS
    monkeypatch.setattr("sidekick.library.application.facts.MAX_CARDS_IN_PLAY", 2)
    world = make_world()
    first, second, third = world.propose(*pairs(3))
    world.accept(first, second)
    assert refusal_of(lambda: world.accept(third)) == "cards_in_play_full"
    assert world.count("review_cards") == 2
    # A card that is left out of the day makes room; so does a fact put in the trash.
    world.container.library.facts.set_trashed(
        world.actor, first.fact.id, trashed=True, idempotency_key=next_key()
    )
    assert world.accept(third)[0].card_id is not None


def test_facts_are_listed_by_page_filter_and_cursor() -> None:
    world = make_world()
    facts = world.container.library.facts
    item_id = world.save("https://example.com/list", body="Text").view.head.id
    made: list[FactView] = []
    for number in range(3):
        world.clock.advance(minutes=1)
        made += world.propose(*pairs(3, f"P{number}"), item_id=item_id)
    world.accept(made[0])
    seen: list[UUID] = []
    cursor = None
    while True:
        page = facts.list_facts(world.actor, limit=4, cursor=cursor)
        seen += [view.fact.id for view in page.items]
        cursor = page.next_cursor
        if cursor is None:
            break
    assert len(seen) == len(set(seen)) == 9
    assert seen[:3] == [view.fact.id for view in made[6:9]]
    assert [
        view.fact.id for view in facts.list_facts(world.actor, state=FactState.ACCEPTED).items
    ] == [made[0].fact.id]
    proposal = made[4].fact.proposal_id
    assert len(facts.list_facts(world.actor, proposal_id=proposal).items) == 3
    first = facts.list_facts(world.actor, limit=2)
    assert first.next_cursor is not None
    with pytest.raises(ValueError, match="cursor"):
        facts.list_facts(world.actor, state=FactState.PROPOSED, limit=2, cursor=first.next_cursor)
    with pytest.raises(ValueError, match="cursor"):
        facts.list_facts(world.stranger_actor, limit=2, cursor=first.next_cursor)
    assert facts.list_facts(world.stranger_actor).items == []


# --- the trash -----------------------------------------------------------------------------------


def test_a_fact_in_the_trash_has_a_retired_card_that_returns_with_it() -> None:
    world = make_world()
    item_id, facts = source_with_facts(world, 2)
    card_id = world.card_of(facts[0])
    fact = facts[0].fact
    trashed = world.container.library.facts.set_trashed(
        world.actor,
        fact.id,
        trashed=True,
        expected_version=fact.version,
        idempotency_key=next_key(),
    )
    assert trashed.fact.trashed_at is not None and world.card(card_id).retired_at is not None
    assert fact.id not in [
        v.fact.id for v in world.container.library.facts.list_facts(world.actor).items
    ]
    with pytest.raises(NotFoundError):
        world.container.review.get_card(world.actor, card_id)
    with pytest.raises(ConflictError) as stale:
        world.container.library.facts.set_trashed(
            world.actor,
            fact.id,
            trashed=False,
            expected_version=fact.version,
            idempotency_key=next_key(),
        )
    assert stale.value.reason == "stale_version"
    back = world.container.library.facts.set_trashed(
        world.actor,
        fact.id,
        trashed=False,
        expected_version=trashed.fact.version,
        idempotency_key=next_key(),
    )
    assert back.fact.trashed_at is None and world.card(card_id).retired_at is None
    assert world.container.review.get_card(world.actor, card_id).fact.prompt == fact.prompt
    assert world.container.library.items.get(world.actor, item_id).view.extras.facts == 2


def test_trashing_a_source_retires_its_cards_and_restoring_revives_all_but_one() -> None:
    world = make_world()
    item_id, facts = source_with_facts(world, 3)
    cards = [world.card_of(view) for view in facts]
    alone = facts[1].fact
    world.container.library.facts.set_trashed(
        world.actor,
        alone.id,
        trashed=True,
        expected_version=alone.version,
        idempotency_key=next_key(),
    )
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))
    assert all(world.card(card_id).retired_at is not None for card_id in cards)
    assert world.container.library.facts.list_facts(world.actor, item_id=item_id).items == []
    assert world.container.review.get_review(world.actor).next is None
    world.restore(RecordKind.LIBRARY_ITEM, item_id, trashed.version)
    assert [world.card(card_id).retired_at is None for card_id in cards] == [True, False, True]
    listed = world.container.library.facts.list_facts(world.actor, item_id=item_id).items
    assert {view.fact.id for view in listed} == {facts[0].fact.id, facts[2].fact.id}
    with pytest.raises(NotFoundError):
        world.container.review.get_card(world.actor, cards[1])


def test_removing_a_trashed_source_for_good_removes_its_facts_cards_and_answers() -> None:
    world = make_world()
    item_id, facts = source_with_facts(world, 2)
    world.answer(world.card_of(facts[0]))
    assert (
        world.count("library_facts"),
        world.count("review_cards"),
        world.count("review_log"),
    ) == (2, 2, 1)
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, world.item_version(item_id))
    world.container.lifecycle.permanently_remove(
        world.actor,
        RecordKind.LIBRARY_ITEM,
        item_id,
        version=trashed.version,
        idempotency_key=next_key(),
    )
    assert world.count("library_items") == 0
    assert (
        world.count("library_facts"),
        world.count("review_cards"),
        world.count("review_log"),
    ) == (0, 0, 0)


def test_a_source_or_page_cannot_come_back_while_a_live_one_has_its_address_or_title() -> None:
    world = make_world()
    item_id = world.save("https://example.com/same", title="First", body="Text").view.head.id
    trashed = world.trash(RecordKind.LIBRARY_ITEM, item_id, 1)
    second = world.save("https://example.com/same?utm_source=a", title="Second", body="Text")
    assert second.already_saved is False and second.view.head.id != item_id
    with pytest.raises(ConflictError) as taken:
        world.restore(RecordKind.LIBRARY_ITEM, item_id, trashed.version)
    assert taken.value.reason == "library_taken"
    page = world.container.library.pages.save(
        world.actor, title="Rust", body_markdown="Old", idempotency_key=next_key()
    ).page
    gone = world.trash(RecordKind.LIBRARY_PAGE, page.id, page.version)
    world.container.library.pages.save(
        world.actor, title="rust", body_markdown="New", idempotency_key=next_key()
    )
    with pytest.raises(ConflictError) as same_title:
        world.restore(RecordKind.LIBRARY_PAGE, page.id, gone.version)
    assert same_title.value.reason == "library_taken"
    trash_list = world.container.lifecycle.list_trash(world.actor, limit=10).items
    assert {entry.id for entry in trash_list} == {item_id, page.id}


def test_proposals_nobody_accepted_are_erased_after_30_days() -> None:
    world = make_world()
    item_id = world.save("https://example.com/old", body="Text").view.head.id
    kept, rejected, open_ = world.propose(*pairs(3), item_id=item_id)
    world.accept(kept)
    world.accept(rejected, accept=False)
    world.clock.advance(days=29)
    world.propose(("Fresh?", "Yes"), item_id=item_id)
    assert world.count("library_facts") == 4
    world.clock.advance(days=2)
    world.propose(("Newer?", "Yes"), item_id=item_id)
    left = {view.fact.id for view in world.container.library.facts.list_facts(world.actor).items}
    assert kept.fact.id in left and rejected.fact.id not in left and open_.fact.id not in left
    assert world.count("library_facts") == 3


# --- memorised -----------------------------------------------------------------------------------


def test_a_source_is_memorised_only_while_every_card_in_play_is_mature() -> None:
    world = make_world()
    items = world.container.library.items
    item_id, facts = source_with_facts(world, 2)
    cards = [world.card_of(view) for view in facts]

    def memorised() -> bool:
        return items.get(world.actor, item_id).view.extras.memorised

    assert not memorised()
    world.mature(cards[0])
    assert not memorised()
    world.mature(cards[1])
    assert memorised()
    late = world.accept(*world.propose(("Late?", "Yes"), item_id=item_id))
    assert not memorised()
    late_card = world.card_of(late[0])
    world.container.review.set_suspended(
        world.actor, late_card, suspended=True, idempotency_key=next_key()
    )
    assert memorised()
    world.container.review.set_suspended(
        world.actor, late_card, suspended=False, idempotency_key=next_key()
    )
    assert not memorised()
    world.mature(late_card)
    assert memorised()
    world.answer(cards[0], Grade.AGAIN)
    assert not memorised()
    assert items.get(world.actor, item_id).view.extras.facts == 3
