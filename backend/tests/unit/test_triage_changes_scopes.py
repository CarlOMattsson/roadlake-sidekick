"""The change poll names an id only to a session that may read the record behind it."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any, cast
from uuid import uuid4

import pytest

from sidekick.shared.errors import PermissionDeniedError
from sidekick.shared.types import Actor
from sidekick.triage.application.changes import KIND_SCOPES, TriageChangesService
from sidekick.triage.application.ports import ChangeEvent, TriageStorePort

NOW = datetime(2026, 10, 1, 12, tzinfo=UTC)

# The scope that reads the record whose id each audit kind carries. A link between a contact and
# a task or project is audited with the contact's id.
ID_SCOPE = {
    "task": "tasks:read",
    "step": "tasks:read",
    "action": "tasks:read",
    "task_contact": "contacts:read",
    "task_board": "tasks:read",
    "external_reference": "tasks:read",
    "triage_run": "tasks:read",
    "triage_item": "tasks:read",
    "project": "projects:read",
    "process": "projects:read",
    "domain": "projects:read",
    "project_contact": "contacts:read",
    "saved_view": "projects:read",
    "contact": "contacts:read",
    "contact_alias": "contacts:read",
    "journal_entry": "journal:read",
    "journal_draft": "journal:read",
    "journal_source": "journal:read",
    "journal_summary": "journal:read",
    "journal_attachment": "journal:read",
    "shopping": "shopping:read",
    "shopping_item": "shopping:read",
    "priority": "priorities:read",
    "communication_item": "communications:read",
    "communication_draft": "communications:read",
    "library_item": "library:read",
    "library_page": "library:read",
}
# A link also says something about the task or project it is on.
LINK_SCOPE = {"task_contact": "tasks:read", "project_contact": "projects:read"}


class _Store:
    def __init__(self, event: ChangeEvent) -> None:
        self.event = event

    def transaction(self, operation: Any) -> Any:
        return operation(None)

    def changes_since(self, *_: Any) -> list[ChangeEvent]:
        return [self.event]


class _Clock:
    def now(self) -> datetime:
        return NOW


class _Cursor:
    def encode_position(self, _owner: object, position: str, _query: str) -> str:
        return position

    def decode_position(self, _owner: object, token: str | None, _query: str) -> str | None:
        return token


def _answered(kind: str, scopes: set[str]) -> tuple[str, ...]:
    store = _Store(ChangeEvent(uuid4(), kind, uuid4(), NOW))
    service = TriageChangesService(cast("TriageStorePort", store), _Clock(), cast("Any", _Cursor()))
    earlier = datetime(2026, 10, 1, 11, tzinfo=UTC).isoformat()
    return service.poll(Actor(uuid4(), frozenset(scopes)), f"{earlier}|").kinds


def test_every_kind_states_the_scope_of_its_id() -> None:
    assert set(KIND_SCOPES) == set(ID_SCOPE)


@pytest.mark.parametrize("kind", sorted(ID_SCOPE))
def test_a_kind_is_answered_only_with_the_scope_of_the_id_it_returns(kind: str) -> None:
    needed = {ID_SCOPE[kind], LINK_SCOPE.get(kind, ID_SCOPE[kind])}
    assert _answered(kind, needed) == (kind,)
    for missing in needed:
        everything_else = set(ID_SCOPE.values()) - {missing}
        assert _answered(kind, everything_else) == ()


@pytest.mark.parametrize(
    "scopes", [set(), {"preferences:read", "preferences:write"}, {"tasks:propose"}]
)
def test_a_session_that_can_read_no_kind_is_refused(scopes: set[str]) -> None:
    with pytest.raises(PermissionDeniedError):
        _answered("task", scopes)
