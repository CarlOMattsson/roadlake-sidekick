"""The open view's rules without a database: who may ask, what is withheld, how old is too old."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest

from sidekick.open_view.application import OpenRecord, OpenViewService
from sidekick.open_view.domain import SEEN_LIFETIME, ObjectKind, OpenObject, OpenView, SeenView
from sidekick.shared.errors import NotFoundError, PermissionDeniedError
from sidekick.shared.types import Actor

NOW = datetime(2027, 1, 2, 12, 0, tzinfo=UTC)


class _Clock:
    def __init__(self) -> None:
        self.moment = NOW

    def now(self) -> datetime:
        return self.moment


class _Store:
    def __init__(self) -> None:
        self.seen: SeenView | None = None
        self.asked: dict[str, Any] = {}
        self.written: list[OpenView] = []

    def transaction(self, operation: Callable[[Any], Any]) -> Any:
        return operation(None)

    def put(
        self, session: Any, owner_id: UUID, session_id: UUID, view: OpenView, now: datetime
    ) -> None:
        self.written.append(view)
        self.seen = SeenView(view, now)

    def remove(self, session: Any, session_id: UUID) -> None:
        self.seen = None

    def latest(
        self, session: Any, owner_id: UUID, *, seen_after: datetime, now: datetime
    ) -> SeenView | None:
        self.asked = {"owner_id": owner_id, "seen_after": seen_after}
        return self.seen if self.seen and self.seen.seen_at > seen_after else None

    def remove_seen_before(self, session: Any, before: datetime) -> int:
        self.asked = {"before": before}
        return 0


def _reader(scope: str, titles: dict[UUID, str]) -> Callable[[Actor, UUID], tuple[str, int]]:
    def read(actor: Actor, record_id: UUID) -> tuple[str, int]:
        actor.require(scope)
        if record_id not in titles:
            raise NotFoundError("not here")
        return titles[record_id], 3

    return read


def _service(titles: dict[UUID, str]) -> tuple[OpenViewService, _Store, _Clock]:
    store, clock = _Store(), _Clock()
    readers: dict[ObjectKind, Callable[[Actor, UUID], tuple[str, int]]] = {
        "task": _reader("tasks:read", titles),
        "project": _reader("projects:read", titles),
        "process": _reader("projects:read", titles),
        "contact": _reader("contacts:read", titles),
    }
    return OpenViewService(store, clock, readers), store, clock


def _actor(*scopes: str) -> Actor:
    return Actor(uuid4(), frozenset(scopes))


def test_records_are_resolved_under_the_callers_scopes_and_the_rest_are_withheld() -> None:
    contact, task, gone = uuid4(), uuid4(), uuid4()
    service, _, _ = _service({contact: "Person A", task: "Ring the bank"})
    service.report(
        uuid4(),
        uuid4(),
        OpenView("contacts", "contact", OpenObject("contact", contact), (task, gone, task)),
    )

    look = service.look(_actor("tasks:read"))

    assert look is not None and look.object is not None
    # No contacts:read: the Contact is there, and nothing of it is told.
    assert look.object == OpenRecord("contact")
    assert look.object.withheld
    # A task marked twice is kept once; one that is not there is answered like one not readable.
    assert look.marked == (OpenRecord("task", task, "Ring the bank", 3), OpenRecord("task"))


@pytest.mark.parametrize(
    "scopes",
    [(), ("journal:read",), ("automation:run",), ("tasks:read", "automation:run"), ("ai:run",)],
)
def test_a_caller_without_a_read_scope_of_these_rooms_learns_nothing(
    scopes: tuple[str, ...],
) -> None:
    service, store, _ = _service({})
    service.report(uuid4(), uuid4(), OpenView("work", "agenda"))

    with pytest.raises(PermissionDeniedError):
        service.look(_actor(*scopes))

    assert store.asked == {}


def test_a_view_is_absent_once_it_is_five_minutes_old() -> None:
    service, store, clock = _service({})
    service.report(uuid4(), uuid4(), OpenView("review", "review"))
    actor = _actor("tasks:read")

    clock.moment = NOW + SEEN_LIFETIME - timedelta(seconds=1)
    look = service.look(actor)
    assert look is not None
    assert (look.room, look.view, look.seen_seconds_ago) == ("review", "review", 299)
    assert store.asked["owner_id"] == actor.user_id

    clock.moment = NOW + SEEN_LIFETIME
    assert service.look(actor) is None


def test_pruning_removes_what_can_no_longer_be_read() -> None:
    service, store, _ = _service({})

    service.prune()

    assert store.asked == {"before": NOW - SEEN_LIFETIME}
