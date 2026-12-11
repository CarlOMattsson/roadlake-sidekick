"""One owner with the reading library and repetition on, a stranger, and a clock the test moves.

The integration tests of the library and of repetition share this world: the services of the
container read their time from one `MovableClock`, so a test says what time it is and the services
agree.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import count
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import text
from sqlalchemy.orm import Session

from sidekick.api.app import create_container
from sidekick.composition import Container
from sidekick.library.application import (
    FactDecision,
    FactSource,
    FactView,
    SavedItem,
    SourceInput,
)
from sidekick.library.domain.facts import FactDraft
from sidekick.library.domain.records import CapturedVia
from sidekick.lifecycle.domain import RecordKind, TrashItem
from sidekick.review.application import AnswerInput
from sidekick.review.domain.cards import AnswerChannel, ReviewCard
from sidekick.review.domain.memory_state import is_mature
from sidekick.review.domain.scheduling import Grade
from sidekick.review.persistence import ReviewStore
from sidekick.shared.observability import TelemetryPort
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.priority_rows import insert_board, insert_link, insert_priority
from tests.support.settings import make_settings

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 1, 12, 0, tzinfo=ZONE)
SCOPES = frozenset(
    {
        "library:read",
        "library:write",
        "review:read",
        "review:write",
        "priorities:read",
        "priorities:write",
        "projects:read",
        "projects:write",
    }
)

_KEYS = count(1)


def next_key(prefix: str = "key") -> str:
    """An idempotency key nobody used before in this process."""

    return f"{prefix}-{next(_KEYS)}"


class MovableClock:
    def __init__(self, now: datetime) -> None:
        self.current = now

    def now(self) -> datetime:
        return self.current

    def advance(self, **delta: float) -> None:
        self.current += timedelta(**delta)


@dataclass
class World:
    container: Container
    owner: UUID
    stranger: UUID
    clock: MovableClock
    actor: Actor
    stranger_actor: Actor
    board_position: int = 0

    # --- who -------------------------------------------------------------------------------

    def actor_with(self, *scopes: str) -> Actor:
        """The owner as someone who holds exactly `scopes`."""

        return Actor(self.owner, frozenset(scopes))

    # --- sources ---------------------------------------------------------------------------

    def save(
        self,
        url: str | None = None,
        *,
        title: str | None = None,
        body: str | None = None,
        summary: str | None = None,
        capture: str | None = None,
        topics: tuple[str, ...] = (),
        read_next: bool = False,
        via: CapturedVia = CapturedVia.CLAUDE,
        actor: Actor | None = None,
    ) -> SavedItem:
        source = SourceInput(
            url=url,
            title=title,
            body_markdown=body,
            capture_text=capture,
            summary=summary,
            topics=topics,
            read_next=read_next,
        )
        saved = self.container.library.items.save(
            actor or self.actor, source, captured_via=via, idempotency_key=next_key("save")
        )
        return saved

    # --- priorities ------------------------------------------------------------------------

    def top_priority(
        self, title: str, *, project: str | None = None, status: str = "verified"
    ) -> None:
        """A priority in force in the top tier; `project` names a new project it is linked to."""

        project_id = None
        if project is not None:
            domain = self.container.contexts.create_domain(
                self.actor, name=f"Area {next_key()}", description=None, idempotency_key=next_key()
            )
            project_id = self.container.projects.create(
                self.actor, title=project, domain_id=domain.id, idempotency_key=next_key()
            ).id

        def write(session: Session) -> None:
            connection = session.connection()
            who = str(self.owner)
            if self.board_position == 0:
                insert_board(connection, who)
            self.board_position += 1
            row = insert_priority(
                connection, who, tier="top", position=self.board_position, title=title
            )
            if project_id is not None:
                insert_link(connection, who, row, status=status, project_id=str(project_id))

        self.container.priorities.store.transaction(write)

    # --- facts and cards -------------------------------------------------------------------

    def propose(
        self, *pairs: tuple[str, str], item_id: UUID | None = None, url: str | None = None
    ) -> list[FactView]:
        drafts = [FactDraft(prompt, answer) for prompt, answer in pairs]
        return self.container.library.facts.propose(
            self.actor,
            drafts,
            FactSource(item_id=item_id, url=url),
            idempotency_key=next_key("propose"),
        ).facts

    def accept(self, *facts: FactView, accept: bool = True) -> list[FactView]:
        """Decide facts of one proposal, named by the proposal of the first."""

        return self.container.library.facts.decide(
            self.actor,
            facts[0].fact.proposal_id,
            [FactDecision(view.fact.id, accept) for view in facts],
            idempotency_key=next_key("decide"),
        )

    def card_of(self, view: FactView) -> UUID:
        """The card a fact became; fails the test when it has none."""

        listed = self.container.library.facts.list_facts(self.actor, item_id=view.fact.item_id)
        found = {entry.fact.id: entry.card_id for entry in listed.items}
        card_id = found.get(view.fact.id)
        assert card_id is not None
        return card_id

    def answer(
        self, card_id: UUID, grade: Grade = Grade.GOOD, *, at: datetime | None = None, key: str = ""
    ) -> None:
        self.container.review.answer(
            self.actor,
            AnswerInput(card_id, grade, at or self.clock.now(), key or next_key("answer")),
            AnswerChannel.APP,
        )

    def card(self, card_id: UUID) -> ReviewCard:
        return self.container.review.store.transaction(
            lambda session: ReviewStore.get_card(session, self.owner, card_id)
        )

    def mature(self, card_id: UUID) -> None:
        """Answer well at each due time until the card's memory is expected to last."""

        for _ in range(20):
            card = self.card(card_id)
            if is_mature(card.schedulable()):
                return
            due = card.state.due_at
            if due is not None and due > self.clock.now():
                self.clock.current = due
            self.answer(card_id)
        raise AssertionError("the card never matured")

    def count(self, table: str) -> int:
        """How many rows of the owner a table holds, whatever their state."""

        statement = text(f"SELECT count(*) FROM sidekick.{table} WHERE owner_id = :owner")  # noqa: S608
        with self.container.session_factory.begin() as session:
            return int(session.execute(statement, {"owner": self.owner}).scalar_one())

    def trash(self, kind: RecordKind, record_id: UUID, version: int) -> TrashItem:
        return self.container.lifecycle.trash(
            self.actor, kind, record_id, version=version, idempotency_key=next_key("trash")
        )

    def restore(self, kind: RecordKind, record_id: UUID, version: int) -> TrashItem:
        return self.container.lifecycle.restore(
            self.actor, kind, record_id, version=version, idempotency_key=next_key("restore")
        )

    def item_version(self, item_id: UUID) -> int:
        return self.container.library.items.get(self.actor, item_id).view.head.version


def make_world(
    *, library: bool = True, review: bool = True, telemetry: TelemetryPort | None = None
) -> World:
    """A container on the test database with an owner, a stranger and the clock at `NOON`."""

    container = create_container(make_settings(), database_factory(), telemetry=telemetry)
    owner = container.auth.provision_user("library-owner", "Library Owner")
    stranger = container.auth.provision_user("library-stranger", "Library Stranger")
    clock = MovableClock(NOON)
    services = container.library
    for service in (services.settings, services.items, services.pages, services.facts):
        service.clock = clock
    container.review.clock = clock
    container.lifecycle.clock = clock
    container.priorities.clock = clock
    world = World(container, owner, stranger, clock, Actor(owner, SCOPES), Actor(stranger, SCOPES))
    for who in (world.actor, world.stranger_actor):
        if library:
            services.settings.update(who, idempotency_key=next_key("on"), enabled=True)
        if review:
            container.review.update_settings(who, idempotency_key=next_key("on"), enabled=True)
    return world
