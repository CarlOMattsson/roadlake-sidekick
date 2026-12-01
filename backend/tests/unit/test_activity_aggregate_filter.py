"""`ActivityService.list_activity` filtered to one record: what the store is asked for.

The use case decides which aggregate types the actor may read and what one record's filter means;
the store only runs the query. A recording store stands in for it, so no database is needed.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any, cast
from uuid import UUID, uuid4

import pytest

from sidekick.activity.application.service import ActivityService
from sidekick.shared.errors import InvalidInputError, PermissionDeniedError, ValidationError
from sidekick.shared.types import Actor, CursorCodec

TASKS_ONLY = frozenset({"tasks:read"})
TASKS_AND_PROJECTS = frozenset({"tasks:read", "projects:read"})


class RecordingStore:
    """Answers every activity query with no rows and remembers what it was asked."""

    def __init__(self) -> None:
        self.queries: list[dict[str, Any]] = []

    def transaction[T](self, operation: Callable[[None], T]) -> T:
        return operation(None)

    def activity_entries(self, session: None, owner: UUID, **query: Any) -> list[Any]:
        self.queries.append({"owner": owner, **query})
        return []


def _service() -> tuple[ActivityService, RecordingStore]:
    store = RecordingStore()
    codec = CursorCodec("cursor-secret-for-tests-only-1234567890")
    return ActivityService(cast("Any", store), codec), store


def test_a_record_is_named_by_its_type_and_id() -> None:
    service, store = _service()
    owner, record = uuid4(), uuid4()

    service.list_activity(
        Actor(owner, TASKS_ONLY), aggregate_type="task", aggregate_id=record, limit=10
    )

    [query] = store.queries
    assert query["owner"] == owner
    assert query["aggregate_types"] == ("task",)
    assert query["aggregate_id"] == record


def test_without_the_filter_the_query_is_as_before() -> None:
    service, store = _service()

    service.list_activity(Actor(uuid4(), TASKS_ONLY))

    [query] = store.queries
    assert query["aggregate_id"] is None
    assert query["aggregate_types"] == ("automation_run", "task")


def test_an_id_without_its_type_is_refused_before_any_query() -> None:
    service, store = _service()

    with pytest.raises(ValidationError):
        service.list_activity(Actor(uuid4(), TASKS_ONLY), aggregate_id=uuid4())

    assert store.queries == []


def test_the_scope_is_still_required() -> None:
    service, store = _service()

    with pytest.raises(PermissionDeniedError):
        service.list_activity(
            Actor(uuid4(), frozenset({"projects:read"})),
            aggregate_type="process_run",
            aggregate_id=uuid4(),
        )

    assert store.queries == []


@pytest.mark.parametrize(
    ("scopes", "aggregate_type", "asked"),
    [
        (TASKS_ONLY, "process_run", ()),
        (TASKS_ONLY, "ai_step_run", ()),
        (TASKS_AND_PROJECTS, "process_run", ("process_run",)),
        (TASKS_AND_PROJECTS, "ai_step_run", ("ai_step_run",)),
        (TASKS_ONLY, "task", ("task",)),
    ],
)
def test_a_type_the_actor_may_not_read_asks_for_nothing(
    scopes: frozenset[str], aggregate_type: str, asked: tuple[str, ...]
) -> None:
    service, store = _service()

    service.list_activity(
        Actor(uuid4(), scopes), aggregate_type=aggregate_type, aggregate_id=uuid4()
    )

    assert store.queries[0]["aggregate_types"] == asked


def test_a_cursor_belongs_to_the_filter_it_was_issued_for() -> None:
    service, store = _service()
    owner, record = uuid4(), uuid4()
    key = f"activity:v1:category=*:state=*:types=task:id={record}"
    cursor = service.cursor_codec.encode_keyset(owner, (datetime.now(UTC), uuid4()), key)
    actor = Actor(owner, TASKS_ONLY)

    service.list_activity(actor, cursor=cursor, aggregate_type="task", aggregate_id=record)
    with pytest.raises(InvalidInputError):
        service.list_activity(actor, cursor=cursor, aggregate_type="task", aggregate_id=uuid4())
    with pytest.raises(InvalidInputError):
        service.list_activity(actor, cursor=cursor, aggregate_type="task")

    assert len(store.queries) == 1


@pytest.mark.parametrize(
    ("scopes", "asked"),
    [
        (TASKS_ONLY, ()),
        (TASKS_AND_PROJECTS, ()),
        (TASKS_AND_PROJECTS | {"contacts:read"}, ("contact",)),
    ],
)
def test_contact_history_needs_the_contacts_read_scope(
    scopes: frozenset[str], asked: tuple[str, ...]
) -> None:
    service, store = _service()

    service.list_activity(Actor(uuid4(), scopes), aggregate_type="contact", aggregate_id=uuid4())

    assert store.queries[0]["aggregate_types"] == asked


def test_a_whole_history_leaves_out_contacts_the_actor_may_not_read() -> None:
    service, store = _service()

    service.list_activity(Actor(uuid4(), TASKS_AND_PROJECTS))
    service.list_activity(Actor(uuid4(), TASKS_AND_PROJECTS | {"contacts:read"}))

    without, with_scope = store.queries
    assert without["aggregate_types"] is None
    assert without["excluded_aggregate_types"] == ("contact",)
    assert with_scope["aggregate_types"] is None
    assert with_scope["excluded_aggregate_types"] == ()
