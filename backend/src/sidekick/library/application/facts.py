"""Facts to remember: Claude proposes them, the owner decides, and an accepted one is a card.

`decide` is the only use case that makes a card, and only the owner's app reaches it. A fact's text
never changes after it was proposed; another wording is another fact.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sidekick.library.application.common import LibraryUseCases, current_author, id_of
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.facts import (
    MAX_ACCEPTED_FACTS_PER_SOURCE,
    MAX_FACTS_PER_PROPOSAL,
    MAX_PROPOSED_FACTS_PER_DAY,
    FactDraft,
    one_line,
    validate_facts,
)
from sidekick.library.domain.naming import parse_source_url
from sidekick.library.domain.records import MAX_TITLE_CHARS, FactState, LibraryFact
from sidekick.review.domain.cards import MAX_CARDS_IN_PLAY
from sidekick.shared.errors import ConflictError, InvalidInputError, NotFoundError
from sidekick.shared.types import Actor, Page, TxSession, new_uuid7, paginate, validate_limit

REVIEW_WRITE_SCOPE: Final = "review:write"
MAX_LIST_FACTS: Final = 50
UNDECIDED_KEPT: Final = timedelta(days=30)


@dataclass(frozen=True, slots=True)
class FactSource:
    """Where the facts come from: a saved source, or an address and a title, or nothing."""

    item_id: UUID | None = None
    url: str | None = None
    title: str | None = None


@dataclass(frozen=True, slots=True)
class FactDecision:
    fact_id: UUID
    accept: bool


@dataclass(frozen=True, slots=True)
class FactView:
    """A fact, and the card it became when the owner accepted it."""

    fact: LibraryFact
    card_id: UUID | None = None
    suspended: bool = False


@dataclass(frozen=True, slots=True)
class FactProposal:
    """What a proposal stored, and how many drafts were left out as already held."""

    facts: list[FactView]
    skipped: int = 0


class LibraryFactService(LibraryUseCases):
    def propose(
        self,
        actor: Actor,
        facts: Sequence[FactDraft],
        source: FactSource,
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> FactProposal:
        """Store one proposal of 1 to 10 facts. Nothing becomes a card here.

        A draft whose prompt the owner already holds for the same source (not in the trash) is
        left out and counted, so a retry under a new key adds no second card. A proposal where
        every draft is held is refused as `facts_already_proposed`.
        """

        drafts = validate_facts(facts)
        if source.item_id is not None and source.url is not None:
            raise LibraryRefusedError("item_or_url")
        address = None if source.url is None else parse_source_url(source.url)
        title = (
            one_line(source.title, MAX_TITLE_CHARS, "title_invalid")
            if source.title and source.title.strip()
            else None
        )
        now = self.clock.now()
        author = current_author()

        def execute(session: TxSession) -> dict[str, Any]:
            owner_id = actor.user_id
            self.store.prune_undecided(session, owner_id, now - UNDECIDED_KEPT)
            proposed = self.store.count_proposed_since(session, owner_id, self.today())
            if proposed + len(drafts) > MAX_PROPOSED_FACTS_PER_DAY:
                raise LibraryRefusedError("facts_today_full")
            item = None
            if source.item_id is not None:
                item = self.store.get_item(session, owner_id, source.item_id)
            elif address is not None:
                item = self.store.item_by_url_key(session, owner_id, address.key)
            held = self.store.live_prompts(
                session,
                owner_id,
                item_id=item.id if item else None,
                source_key=item.url_key if item else address.key if address else None,
            )
            fresh = [draft for draft in drafts if draft.prompt not in held]
            fresh = list({draft.prompt: draft for draft in fresh}.values())
            if not fresh:
                raise LibraryRefusedError("facts_already_proposed")
            proposal_id = new_uuid7()
            rows = [
                LibraryFact(
                    id=new_uuid7(),
                    owner_id=owner_id,
                    item_id=item.id if item else None,
                    proposal_id=proposal_id,
                    position=position,
                    prompt=draft.prompt,
                    answer=draft.answer,
                    source_key=item.url_key if item else address.key if address else None,
                    source_url=item.url if item else address.url if address else None,
                    source_title=item.title if item else title,
                    state=FactState.PROPOSED,
                    written_by=author,
                    version=1,
                    created_at=now,
                )
                for position, draft in enumerate(fresh)
            ]
            self.store.insert_facts(session, rows)
            self.audit(
                session,
                actor,
                "library_fact.proposed",
                "library_fact_proposal",
                proposal_id,
                correlation_id=correlation_id,
                related_id=item.id if item else None,
            )
            return {"facts": [str(row.id) for row in rows], "skipped": len(drafts) - len(rows)}

        return self.write(
            actor,
            "propose_review_facts",
            key=idempotency_key,
            payload={
                "facts": [[draft.prompt, draft.answer] for draft in drafts],
                "item_id": str(source.item_id) if source.item_id else None,
                "url": source.url,
                "title": title,
            },
            execute=execute,
            answer=lambda session, record: FactProposal(
                self._facts(session, actor, record), int(record.get("skipped", 0))
            ),
        )

    def _facts(self, session: TxSession, actor: Actor, record: dict[str, Any]) -> list[FactView]:
        ids = [UUID(row) for row in record["facts"]]
        return self._views(
            session, actor.user_id, self.store.get_facts(session, actor.user_id, ids)
        )

    def _views(
        self, session: TxSession, owner_id: UUID, facts: Sequence[LibraryFact]
    ) -> list[FactView]:
        cards = self.store.cards_of(session, owner_id, [fact.id for fact in facts])
        return [FactView(fact, *cards.get(fact.id, (None, False))) for fact in facts]

    def list_facts(
        self,
        actor: Actor,
        *,
        state: FactState | None = None,
        item_id: UUID | None = None,
        proposal_id: UUID | None = None,
        limit: int = MAX_LIST_FACTS,
        cursor: str | None = None,
    ) -> Page[FactView]:
        """One page of the live facts, newest proposal first."""

        validate_limit(limit, maximum=MAX_LIST_FACTS)
        query_key = f"library:facts:v1:{state or ''}:{item_id or ''}:{proposal_id or ''}"
        token = self.cursors.decode_position(actor.user_id, cursor, query_key)
        after = None if token is None else _position(token)

        def operation(session: TxSession) -> list[FactView]:
            facts = self.store.list_facts(
                session,
                actor.user_id,
                state=state,
                item_id=item_id,
                proposal_id=proposal_id,
                limit=limit + 1,
                after=after,
            )
            return self._views(session, actor.user_id, facts)

        return Page(
            *paginate(
                self.read(actor, operation),
                limit,
                lambda last: self.cursors.encode_position(
                    actor.user_id, _token(last.fact), query_key
                ),
            )
        )

    def decide(
        self,
        actor: Actor,
        proposal_id: UUID,
        decisions: Sequence[FactDecision],
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> list[FactView]:
        """The owner's yes or no to proposed facts, all or none. A yes makes the fact a card.

        Only an app-only tool calls this. A fact of another proposal is not found and one that was
        decided before is refused, so a card is never made from an answer to something else.
        """

        actor.require(REVIEW_WRITE_SCOPE)
        if not 1 <= len(decisions) <= MAX_FACTS_PER_PROPOSAL:
            raise LibraryRefusedError("fact_count_invalid")
        if len({decision.fact_id for decision in decisions}) != len(decisions):
            raise LibraryRefusedError("fact_named_twice")
        now = self.clock.now()
        # Locked in one order, whatever order they came in, so two calls cannot wait on each other.
        ordered = sorted(decisions, key=lambda decision: decision.fact_id)

        def execute(session: TxSession) -> dict[str, Any]:
            for decision in ordered:
                self._decide_one(session, actor, proposal_id, decision, now, correlation_id)
            return {"facts": [str(decision.fact_id) for decision in decisions]}

        return self.write(
            actor,
            "decide_review_facts",
            key=idempotency_key,
            payload={
                "proposal_id": str(proposal_id),
                "decisions": [[str(row.fact_id), row.accept] for row in decisions],
            },
            execute=execute,
            answer=lambda session, record: self._facts(session, actor, record),
        )

    def _decide_one(
        self,
        session: TxSession,
        actor: Actor,
        proposal_id: UUID,
        decision: FactDecision,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        owner_id = actor.user_id
        fact = self.store.get_fact(session, owner_id, decision.fact_id, lock=True)
        if fact.proposal_id != proposal_id:
            raise NotFoundError("library fact not found")
        if fact.state is not FactState.PROPOSED or fact.trashed_at is not None:
            raise ConflictError("fact was decided", reason="fact_already_decided")
        if decision.accept:
            if fact.item_id is not None:
                # Refuses a fact whose source went to the trash after it was proposed.
                self.store.get_item(session, owner_id, fact.item_id, lock=True)
            accepted = self.store.count_accepted(session, owner_id, fact)
            if accepted >= MAX_ACCEPTED_FACTS_PER_SOURCE:
                raise LibraryRefusedError("source_facts_full")
            if self.store.count_cards_in_play(session, owner_id) >= MAX_CARDS_IN_PLAY:
                raise LibraryRefusedError("cards_in_play_full")
            self.store.accept_fact(session, owner_id, fact.id, now)
        else:
            self.store.reject_fact(session, owner_id, fact.id, now)
        self.audit(
            session,
            actor,
            "library_fact.accepted" if decision.accept else "library_fact.rejected",
            "library_fact",
            fact.id,
            correlation_id=correlation_id,
            related_id=fact.item_id,
        )

    def set_trashed(
        self,
        actor: Actor,
        fact_id: UUID,
        *,
        trashed: bool,
        idempotency_key: str,
        expected_version: int | None = None,
        correlation_id: str | None = None,
    ) -> FactView:
        """Put a fact in the trash, which retires its card, or bring both back."""

        now = self.clock.now()

        def execute(session: TxSession) -> dict[str, Any]:
            fact = self.store.get_fact(session, actor.user_id, fact_id, lock=True)
            if expected_version is not None and fact.version != expected_version:
                raise ConflictError(
                    "stale library fact version",
                    reason="stale_version",
                    current_version=fact.version,
                )
            if (fact.trashed_at is not None) != trashed:
                self.store.set_fact_trashed(session, actor.user_id, fact_id, trashed, now)
                self.audit(
                    session,
                    actor,
                    "library_fact.trashed" if trashed else "library_fact.restored",
                    "library_fact",
                    fact_id,
                    correlation_id=correlation_id,
                    related_id=fact.item_id,
                )
            return {"id": str(fact_id)}

        return self.write(
            actor,
            "trash_review_fact",
            key=idempotency_key,
            payload={"fact_id": str(fact_id), "version": expected_version, "trashed": trashed},
            execute=execute,
            answer=lambda session, record: self._views(
                session,
                actor.user_id,
                [self.store.get_fact(session, actor.user_id, id_of(record))],
            )[0],
        )


def _token(fact: LibraryFact) -> str:
    return f"{fact.created_at.isoformat()}|{fact.position}|{fact.id}"


def _position(token: str) -> tuple[datetime, int, UUID]:
    try:
        created_at, position, fact_id = token.split("|")
        return datetime.fromisoformat(created_at), int(position), UUID(fact_id)
    except ValueError as error:
        raise InvalidInputError("invalid pagination cursor") from error
