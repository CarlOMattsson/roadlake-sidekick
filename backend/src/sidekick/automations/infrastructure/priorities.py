"""The owner's priority board for a run whose approved spec asks for it, and the scope that reads
it, which the approval of such a spec needs.

The runner's credential holds `automation:run` and never a priorities scope. The read happens
here, on the server, with an actor that lives for this one call, and only the compact block leaves:
the titles, the kinds of record a line links to and whether each link is confirmed. The other read
scopes are what the board needs to tell a confirmed link from an assumed one; no record's name is
in the block. The actor holds no write scope.
"""

from typing import Final
from uuid import UUID

from sidekick.priorities.application import (
    CONTACTS_READ,
    PROJECTS_READ,
    READ_SCOPE,
    TASKS_READ,
    PriorityService,
)
from sidekick.shared.types import Actor
from sidekick.structured.priorities import board_context

_BLOCK_SCOPES: Final = frozenset({READ_SCOPE, CONTACTS_READ, PROJECTS_READ, TASKS_READ})


class BoardForRuns:
    read_scope: str = READ_SCOPE

    def __init__(self, priorities: PriorityService) -> None:
        self._priorities = priorities

    def block(self, owner_id: UUID) -> str | None:
        return board_context(self._priorities.get_board(Actor(owner_id, _BLOCK_SCOPES)))
