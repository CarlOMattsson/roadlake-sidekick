"""A small owner with records and a priority board, for the tests of the derived `priority_tier`.

The board is written with plain rows, so a test chooses each link's status and period exactly; the
records are made through the use cases, as the owner's tools would.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.shared.types import Actor
from sidekick.tasks.domain import Task
from tests.db import database_factory
from tests.support.priority_rows import insert_board, insert_link, insert_priority
from tests.support.settings import make_settings

WRITER_SCOPES = frozenset(
    {
        "tasks:read",
        "tasks:write",
        "projects:read",
        "projects:write",
        "contacts:read",
        "contacts:write",
    }
)
READER_SCOPES = frozenset({"tasks:read", "projects:read", "priorities:read"})
BLIND_SCOPES = frozenset({"tasks:read", "projects:read"})


class World:
    """One owner's records and board; `reader` and `blind` read them with and without the board."""

    def __init__(self, username: str, other: World | None = None) -> None:
        """`other` shares its database, so two owners can live side by side (a fresh database is
        emptied)."""

        self.factory = other.factory if other is not None else database_factory()
        self.container: Container = create_container(make_settings(), self.factory)
        self.owner = self.container.auth.provision_user(username, username)
        self.writer = Actor(self.owner, WRITER_SCOPES)
        self.reader = Actor(self.owner, READER_SCOPES)
        self.blind = Actor(self.owner, BLIND_SCOPES)
        self._board_written = False
        self._next_position: dict[str, int] = {}

    # --- records ----------------------------------------------------------------------------

    def task(self, title: str, **fields: Any) -> Task:
        return self.container.tasks.create(
            self.writer, title=title, idempotency_key=f"tier-{uuid4().hex}", **fields
        )

    def domain(self, name: str) -> UUID:
        return self.container.contexts.create_domain(
            self.writer, name=name, description=None, idempotency_key=f"tier-{uuid4().hex}"
        ).id

    def project(self, title: str, domain_id: UUID | None = None) -> UUID:
        """A project; one without an area gets an area of its own that no priority names."""

        return self.container.projects.create(
            self.writer,
            title=title,
            domain_id=domain_id or self.domain(f"Area of {title}"),
            idempotency_key=f"tier-{uuid4().hex}",
        ).id

    def process(self, name: str, domain_id: UUID) -> UUID:
        return self.container.contexts.create_process(
            self.writer,
            domain_id=domain_id,
            name=name,
            description=None,
            idempotency_key=f"tier-{uuid4().hex}",
        ).id

    def contact(self, name: str) -> UUID:
        return self.container.contacts.create(
            self.writer, CreateContactCommand(name), f"tier-{uuid4().hex}"
        ).id

    # --- the board --------------------------------------------------------------------------

    def rank(
        self,
        tier: str,
        *links: tuple[str, UUID],
        status: str = "verified",
        title: str = "A priority",
        **overrides: Any,
    ) -> str:
        """A priority in force in `tier`, with links named as ("project", id) and so on."""

        # An ended priority holds no slot, so it takes none of the three.
        position = self._next_position.get(tier, 0) + 1
        if "active_until" not in overrides:
            self._next_position[tier] = position
        else:
            position = 1

        def write(session: Any) -> str:
            connection = session.connection()
            who = str(self.owner)
            if not self._board_written:
                insert_board(connection, who)
                self._board_written = True
            row = insert_priority(
                connection, who, tier=tier, position=position, title=title, **overrides
            )
            for number, (kind, record_id) in enumerate(links, start=1):
                insert_link(
                    connection,
                    who,
                    row,
                    position=number,
                    status=status,
                    **{f"{kind}_id": str(record_id)},
                )
            return row

        return self.container.priorities.store.transaction(write)

    def sql(self, statement: str, **parameters: Any) -> None:
        """A change to the records themselves (complete, archive or trash one)."""

        self.container.priorities.store.transaction(
            lambda session: session.execute(text(statement), parameters)
        )

    def tiers(self, *tasks: Task, actor: Actor | None = None) -> dict[str, str | None]:
        found = self.container.priorities.tiers_for_tasks(
            actor or self.reader, [t.id for t in tasks]
        )
        return {task.title: (found[task.id].value if task.id in found else None) for task in tasks}


def days_ago(now: datetime, days: int) -> datetime:
    from datetime import timedelta

    return now - timedelta(days=days)
