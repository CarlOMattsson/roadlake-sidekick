"""The next step of Start, end to end over the real use cases and a database.

The rules are in `tests/unit/test_next_step.py`; here the same part is read through the shared Start
use case, MCP `get_start` and the companion route, with a large mixed set, two owners, scopes, an
instance that has switched Communications off, and a check that reading changes nothing and logs no
title. The clock is fixed so the owner's day and every age are exact.
"""

from __future__ import annotations

import json
import logging
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from fastmcp import Client
from sqlalchemy import text, update

from sidekick.api.app import Container
from sidekick.communications import application as communications_application
from sidekick.communications.application import ItemSave
from sidekick.communications.domain import (
    DraftChange,
    DraftState,
    ItemChange,
    ItemState,
    Responsibility,
    SourceKind,
)
from sidekick.companion.operations import START_READ
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.persistence.models import CommunicationItemRow
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS, ROOMS
from sidekick.shared.types import Actor
from sidekick.structured.start import start_structured
from sidekick.tasks.application.models import UpdateTaskCommand
from sidekick.tasks.domain import Task, TaskStatus
from tests.support.companion import (
    FixedClock,
    bearer,
    companion_app,
    create_task,
    owner,
    paired_token,
)
from tests.support.priority_tier_world import World

ZONE = ZoneInfo("Europe/Stockholm")
NOON = datetime(2026, 12, 16, 12, 0, tzinfo=ZONE)
TODAY = NOON.date()
COMMS = frozenset({"communications:read", "communications:write"})
TASKS = frozenset({"tasks:read", "tasks:write"})
SECRET_TITLE = "SENTINEL-TITLE"
SECRET_NOTE = "SENTINEL-NOTE-of-the-matter"
SECRET_BODY = "SENTINEL-BODY-of-the-draft"


WRITER_AND_READERS = frozenset(
    {
        "tasks:read",
        "tasks:write",
        "projects:read",
        "contacts:read",
        "priorities:read",
        "communications:read",
        "communications:write",
    }
)


class Room(World):
    """A `World` of one owner with a fixed clock and the Communications use cases at hand."""

    def __init__(self, username: str, other: World | None = None) -> None:
        super().__init__(username, other)
        self.clock = FixedClock(NOON)
        self.container.work_lists.clock = self.clock
        self.container.communications.clock = self.clock
        self.comms = Actor(self.owner, COMMS)
        self.everything = Actor(self.owner, WRITER_AND_READERS)

    def start(self, actor: Actor | None = None, container: Container | None = None) -> Any:
        built = start_structured(
            container or self.container, actor or self.everything, correlation_id="test"
        )
        return built.output.next_step

    def matter(self, title: str, **fields: Any) -> UUID:
        fields.setdefault("responsibility", Responsibility.ME)
        change = ItemChange(title=title, **fields)
        (saved,) = self.container.communications.save_items(
            self.comms, [ItemSave(None, None, change)], idempotency_key=f"nx-{uuid4().hex}"
        )
        return saved.view.item.id

    def draft(self, matter_id: UUID, body: str = "A reply", *, ready: bool = True) -> UUID:
        saved = self.container.communications.save_draft(
            self.comms,
            item_id=matter_id,
            draft_id=None,
            expected_version=None,
            change=DraftChange(
                body=body, state=DraftState.READY_FOR_REVIEW if ready else DraftState.EDITING
            ),
            idempotency_key=f"nx-{uuid4().hex}",
        )
        return saved.draft.draft.id

    def checked(self, matter_id: UUID, at: datetime) -> None:
        """The source of a matter was reviewed at `at`."""

        self.container.communications.store.transaction(
            lambda session: session.execute(
                update(CommunicationItemRow)
                .where(CommunicationItemRow.id == matter_id)
                .values(last_checked_at=at)
            )
        )

    def update_task(self, task: Task, **changes: Any) -> Task:
        return self.container.tasks.update(
            self.writer,
            task.id,
            version=task.version,
            idempotency_key=f"nx-{uuid4().hex}",
            command=UpdateTaskCommand(**changes),
        )


def _refs(part: Any) -> list[str]:
    return [item.ref for item in part.items]


# --- a large mixed set ------------------------------------------------------------------------


@pytest.mark.integration
def test_a_hundred_and_twenty_mixed_records_give_three_cards_in_a_stable_order() -> None:
    room = Room("nx-large")
    day = timedelta(days=1)
    overdue = [room.task(f"Overdue {n}", due_at=NOON - n * day) for n in range(3, 13)]
    for n in range(40):
        room.task(f"Later {n}", due_at=NOON + (5 + n) * day)
    for n in range(15):
        room.task(f"No date {n}")
    finished = [room.task(f"Done {n}", due_at=NOON - day) for n in range(5)]
    for task in finished:
        room.update_task(task, status=TaskStatus.COMPLETED)
    for n in range(5):
        room.update_task(room.task(f"Blocked {n}", due_at=NOON - day), status=TaskStatus.BLOCKED)
        room.task(f"Not yet {n}", due_at=NOON + 4 * day, not_before=NOON + 3 * day)
        room.update_task(room.task(f"Waiting {n}", due_at=NOON - day), waiting_since=NOON - day)
    for n in range(35):
        room.matter(
            f"Chasing {n}", responsibility=Responsibility.OTHER, follow_up_on=TODAY + (n + 1) * day
        )
    for n in range(8):
        room.matter(f"Sorted {n}", responsibility=Responsibility.ME)
    vital = room.matter(
        "The vital reply",
        responsibility=Responsibility.ME,
        follow_up_on=TODAY - 40 * day,
        note=SECRET_NOTE,
    )
    room.draft(vital, SECRET_BODY)
    total = 10 + 40 + 15 + 5 + 15 + 35 + 8 + 1
    assert total >= 120

    first = room.start()
    second = room.start()

    assert first.status == "ready" and first.skipped_sources == []
    assert len(first.items) == 3
    assert _refs(first) == _refs(second)
    assert len(set(_refs(first))) == 3
    # The oldest follow-up of all is the vital matter; then the two oldest overdue Tasks.
    assert first.items[0].ref == f"matter:{vital}"
    assert first.items[0].reason == "follow_up_due"
    assert [item.ref for item in first.items[1:]] == [
        f"task:{overdue[-1].id}",
        f"task:{overdue[-2].id}",
    ]
    assert [item.reason for item in first.items[1:]] == ["overdue", "overdue"]
    text_of_part = first.model_dump_json()
    assert SECRET_NOTE not in text_of_part and SECRET_BODY not in text_of_part


@pytest.mark.integration
def test_a_task_and_a_matter_with_an_explicit_link_are_one_card_and_similar_titles_are_two() -> (
    None
):
    room = Room("nx-link")
    linked = room.task("Answer the supplier", due_at=NOON - timedelta(days=1))
    room.matter("Answer the supplier", follow_up_on=TODAY, task_id=linked.id)
    room.task("Call the bank", due_at=NOON - timedelta(hours=2))
    room.matter("Call the bank", responsibility=Responsibility.OTHER, follow_up_on=TODAY)

    part = room.start()

    surfaces = sorted(
        (item.kind, bool(item.open_in.work), bool(item.open_in.communications))
        for item in part.items
    )
    assert surfaces == [
        ("matter", False, True),  # the bank matter, by title only: no link, so no merge
        ("task", True, False),  # the bank task
        ("task", True, True),  # the supplier: the task and its linked matter, one card
    ]


@pytest.mark.integration
def test_the_first_step_to_do_is_the_headline_and_a_task_without_one_names_itself() -> None:
    room = Room("nx-steps")
    task = room.task("Plan the move", due_at=NOON - timedelta(days=1))
    first = room.container.steps.create_step(
        room.writer, task.id, title="Done already", idempotency_key=f"nx-{uuid4().hex}"
    )
    room.container.steps.complete_step(
        room.writer, first.id, version=first.version, idempotency_key=f"nx-{uuid4().hex}"
    )
    second = room.container.steps.create_step(
        room.writer, task.id, title="Pick the boxes", idempotency_key=f"nx-{uuid4().hex}"
    )
    bare = room.task("Renew the pass", due_at=NOON - timedelta(hours=3))

    items = {item.open_in.work.task_id: item for item in room.start().items}

    assert items[task.id].headline == "Pick the boxes"
    assert items[task.id].open_in.work.step_id == second.id
    assert items[bare.id].headline == "Renew the pass"
    assert items[bare.id].open_in.work.step_id is None


@pytest.mark.integration
def test_the_boards_top_tier_brings_an_undated_task_and_only_for_a_reader_of_the_board() -> None:
    room = Room("nx-board")
    wanted = room.task("Write the chapter")
    room.task("Tidy the drawer")
    room.rank("top", ("task", wanted.id))

    with_board = room.start()
    without = room.start(Actor(room.owner, WRITER_AND_READERS - {"priorities:read"}))

    assert [(i.ref, i.reason) for i in with_board.items] == [(f"task:{wanted.id}", "priority")]
    assert without.items == [] and without.status == "nothing"


# --- drafts -----------------------------------------------------------------------------------


@pytest.mark.integration
def test_a_draft_is_current_until_the_source_has_been_read_again() -> None:
    room = Room("nx-stale")
    sourced = room.matter("Reply to the landlord", source_kind=SourceKind.GMAIL)
    manual = room.matter("Reply to the club")
    editing = room.matter("Still writing")
    room.checked(sourced, NOON - timedelta(hours=1))
    draft = room.draft(sourced)
    room.draft(manual)
    room.draft(editing, ready=False)

    fresh = room.start()
    room.checked(sourced, NOON + timedelta(hours=1))  # a later review may have seen a new message
    stale = room.start()

    assert {i.ref for i in fresh.items} == {f"matter:{sourced}", f"matter:{manual}"}
    current = next(i for i in fresh.items if i.ref == f"matter:{sourced}")
    assert current.reason == "draft_ready" and current.draft.status == "current"
    assert current.open_in.communications.draft_id == draft
    assert current.checked_at == NOON - timedelta(hours=1)
    assert {i.ref for i in stale.items} == {f"matter:{manual}"}


@pytest.mark.integration
def test_a_matter_never_reviewed_in_its_service_has_no_draft_that_counts() -> None:
    room = Room("nx-unreviewed")
    room.draft(room.matter("From the mail", source_kind=SourceKind.GMAIL))

    part = room.start()

    assert part.items == [] and part.status == "nothing"


# --- what is left out --------------------------------------------------------------------------


@pytest.mark.integration
def test_deferred_and_waiting_work_is_left_out_and_all_deferred_is_not_nothing() -> None:
    room = Room("nx-deferred")
    later = room.task("After the holiday", not_before=NOON + timedelta(days=2))
    room.rank("top", ("task", later.id))
    room.matter(
        "Later",
        follow_up_on=TODAY,
        state=ItemState.DEFERRED,
        deferred_until=NOON + timedelta(days=1),
    )
    room.matter(
        "Waiting on them",
        responsibility=Responsibility.OTHER,
        follow_up_on=TODAY + timedelta(days=3),
    )

    before = room.start()
    room.clock._now = NOON + timedelta(days=2, hours=1)  # both deferrals have ended
    after = room.start()

    assert before.status == "all_deferred" and before.items == []
    assert [i.reason for i in after.items] == ["follow_up_due", "priority"]


@pytest.mark.integration
def test_matters_past_the_read_limit_with_no_card_are_partial_not_all_deferred(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    room = Room("nx-capped")
    for n in range(3):
        room.matter(
            f"Later {n}",
            follow_up_on=TODAY,
            state=ItemState.DEFERRED,
            deferred_until=NOON + timedelta(days=1),
        )

    monkeypatch.setattr(communications_application, "NEXT_STEP_LIMIT", 2)
    capped = room.start()
    monkeypatch.setattr(communications_application, "NEXT_STEP_LIMIT", 3)
    whole = room.start()

    assert (capped.status, capped.items, capped.skipped_sources) == (
        "partial",
        [],
        ["communications"],
    )
    assert (whole.status, whole.skipped_sources) == ("all_deferred", [])


@pytest.mark.integration
def test_nothing_to_do_says_nothing() -> None:
    room = Room("nx-nothing")
    room.task("Far away", due_at=NOON + timedelta(days=30))

    part = room.start()

    assert (part.status, part.items, part.skipped_sources) == ("nothing", [], [])


# --- who may see what ---------------------------------------------------------------------------


@pytest.mark.integration
def test_another_owner_scopes_and_a_room_that_is_off_leak_neither_card_nor_count() -> None:
    room = Room("nx-owner")
    stranger = Room("nx-stranger", room)
    room.task(f"{SECRET_TITLE} task", due_at=NOON - timedelta(days=1))
    matter = room.matter(f"{SECRET_TITLE} matter", follow_up_on=TODAY)
    room.draft(matter, SECRET_BODY)

    seen_by_stranger = stranger.start(Actor(stranger.owner, WRITER_AND_READERS))
    no_comms = room.start(Actor(room.owner, frozenset({"tasks:read"})))
    no_tasks = room.start(Actor(room.owner, frozenset({"communications:read"})))
    blind = start_structured(
        room.container, Actor(room.owner, frozenset({"journal:read"})), correlation_id="t"
    )

    assert seen_by_stranger.items == [] and seen_by_stranger.status == "nothing"
    assert [i.kind for i in no_comms.items] == ["task"] and no_comms.skipped_sources == []
    assert [i.kind for i in no_tasks.items] == ["matter"] and no_tasks.skipped_sources == []
    assert blind.output.next_step is None
    assert "SENTINEL-BODY" not in json.dumps(
        [no_comms.model_dump(mode="json"), seen_by_stranger.model_dump(mode="json")]
    )
    assert SECRET_TITLE not in seen_by_stranger.model_dump_json()


@pytest.mark.asyncio
@pytest.mark.integration
async def test_over_mcp_a_room_that_is_off_or_a_token_without_the_scope_hides_the_source() -> None:
    room = Room("nx-mcp")
    room.task("A task", due_at=NOON - timedelta(days=1))
    room.draft(room.matter(f"{SECRET_TITLE} matter", follow_up_on=TODAY))
    off = replace(
        room.container,
        settings=room.container.settings.model_copy(
            update={"enabled_rooms": DEFAULT_ENABLED_ROOMS}
        ),
    )

    async def get(container: Container, scopes: frozenset[str]) -> dict[str, Any]:
        actor = Actor(room.owner, scopes)
        server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
        async with Client(server) as client:
            result = await client.call_tool("get_start", {})
        assert result.structured_content is not None
        return dict(result.structured_content)

    on = await get(room.container, frozenset({"tasks:read", "communications:read"}))
    narrowed = await get(off, frozenset({"tasks:read", "communications:read"}))
    scoped = await get(room.container, frozenset({"tasks:read"}))

    assert {i["kind"] for i in on["next_step"]["items"]} == {"task", "matter"}
    for blind in (narrowed, scoped):
        assert {i["kind"] for i in blind["next_step"]["items"]} == {"task"}
        assert blind["next_step"]["skipped_sources"] == []
        assert SECRET_TITLE not in json.dumps(blind)


@pytest.mark.integration
def test_the_companion_route_and_mcp_give_the_same_references_for_the_same_grant() -> None:
    app = companion_app(",".join(ROOMS))
    container = app.state.container
    container.work_lists.clock = FixedClock(NOON.astimezone(UTC))
    container.communications.clock = container.work_lists.clock
    user = owner(app)
    task = create_task(app, user, title="Ring the dentist", due_at=NOON - timedelta(days=1))
    comms = Actor(user, COMMS)
    container.communications.save_items(
        comms,
        [ItemSave(None, None, ItemChange(title=f"{SECRET_TITLE} matter", follow_up_on=TODAY))],
        idempotency_key=f"nx-{uuid4().hex}",
    )
    granted = Actor(user, START_READ.application_scopes)
    assert {"communications:read", "priorities:read"} <= START_READ.application_scopes

    with TestClient(app) as client:
        token = paired_token(
            client, app, user, scopes={"companion:start:read", "companion:tasks:read"}
        )
        response = client.get("/companion/v1/start", headers=bearer(token))
    assert response.status_code == 200, response.text
    over_http = response.json()["next_step"]
    over_tool = start_structured(container, granted, correlation_id="t").output.next_step

    # Owner's decision 2026-12-16: the phone's Start names the same moves as Claude's, the matter
    # included, for the same data.
    assert [item["ref"] for item in over_http["items"]] == _refs(over_tool)
    assert f"task:{task.id}" in _refs(over_tool) and len(over_tool.items) == 2
    assert {item["kind"] for item in over_http["items"]} == {"task", "matter"}
    assert over_http["skipped_sources"] == []


@pytest.mark.integration
def test_the_companion_route_leaves_a_room_that_is_off_out_and_reads_the_board() -> None:
    app = companion_app(DEFAULT_ENABLED_ROOMS)  # Communications is opt-in and off
    container = app.state.container
    container.work_lists.clock = FixedClock(NOON.astimezone(UTC))
    container.communications.clock = container.work_lists.clock
    user = owner(app)
    create_task(app, user, title="Ring the dentist", due_at=NOON - timedelta(days=1))
    container.communications.save_items(
        Actor(user, COMMS),
        [ItemSave(None, None, ItemChange(title=f"{SECRET_TITLE} matter", follow_up_on=TODAY))],
        idempotency_key=f"nx-{uuid4().hex}",
    )
    with TestClient(app) as client:
        token = paired_token(
            client, app, user, scopes={"companion:start:read", "companion:tasks:read"}
        )
        response = client.get("/companion/v1/start", headers=bearer(token))
    assert response.status_code == 200, response.text
    body = response.json()
    assert {item["kind"] for item in body["next_step"]["items"]} == {"task"}
    assert "communications" not in body
    assert SECRET_TITLE not in response.text
    assert "priorities" in body


# --- reading changes nothing ----------------------------------------------------------------------


def _fingerprint(room: Room) -> dict[str, str]:
    """A digest of every row of every table of the schema: any insert, update or delete shows."""

    def read(session: Any) -> dict[str, str]:
        names = session.execute(
            text(
                "SELECT table_name FROM information_schema.tables "
                "WHERE table_schema = 'sidekick' AND table_type = 'BASE TABLE' ORDER BY 1"
            )
        ).scalars()
        found: dict[str, str] = {}
        for name in list(names):
            found[name] = session.execute(
                text(
                    f"SELECT count(*)::text || ':' || coalesce(md5(string_agg(t::text, '|' "  # noqa: S608
                    f"ORDER BY t::text)), '') FROM sidekick.{name} t"
                )
            ).scalar_one()
        return found

    return room.container.priorities.store.transaction(read)


@pytest.mark.integration
def test_reading_the_next_step_changes_no_row_anywhere() -> None:
    room = Room("nx-readonly")
    task = room.task("Pay the invoice", due_at=NOON - timedelta(days=1))
    room.container.steps.create_step(
        room.writer, task.id, title="Find the invoice", idempotency_key=f"nx-{uuid4().hex}"
    )
    room.draft(room.matter("Answer", follow_up_on=TODAY, task_id=task.id))
    room.rank("top", ("task", task.id))
    before = _fingerprint(room)

    for _ in range(3):
        assert room.start().items

    assert _fingerprint(room) == before


# --- logs --------------------------------------------------------------------------------


@pytest.mark.integration
def test_neither_a_read_nor_a_failing_source_logs_a_title_a_note_or_a_draft(
    caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    room = Room("nx-logs")
    room.task(f"{SECRET_TITLE} task", due_at=NOON - timedelta(days=1))
    room.draft(
        room.matter(f"{SECRET_TITLE} matter", follow_up_on=TODAY, note=SECRET_NOTE), SECRET_BODY
    )
    caplog.set_level(logging.DEBUG)

    room.start()

    def broken(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError(f"{SECRET_TITLE} {SECRET_NOTE}")

    monkeypatch.setattr(room.container.communications, "next_step_matters", broken)
    part = room.start()

    assert part.status == "partial" and part.skipped_sources == ["communications"]
    assert [i.kind for i in part.items] == ["task"]
    logged = " ".join(f"{r.getMessage()} {r.__dict__}" for r in caplog.records)
    assert "start_part_unavailable" in logged and "RuntimeError" in logged
    assert "SENTINEL" not in logged
