"""Search, memory and the overview on a paired phone, through the device tool gateway (ADR-016).

`search`, `recall_memory` and `get_today_brief` look across rooms. The row's own capability
(`companion:search:read`) opens the tool and nothing else: what each answers with is the kinds of
record whose room the device also holds a capability for, so a phone paired for one room finds
nothing of another, whatever it asks for. These tests hold that line with real records of each
kind, and check the other owner's records and the log lines too.
"""

from __future__ import annotations

import logging
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.device_tools import DEVICE_TOOLS, Offline
from sidekick.memory.adapters.fake import FakeMemoryProvider
from sidekick.memory.domain import MemoryKind
from sidekick.memory.ports import RetainItem
from sidekick.shared.types import utc_now
from tests.db import create_test_session_factory, require_test_database_url
from tests.support.companion import bearer, companion_app, create_task, owner, paired_token
from tests.support.mcp_recall import _contact, _journal, _memory_row, _settings, _task
from tests.support.search_fixtures import insert_entry, insert_source

TOOLS = "/companion/v1/tools/"
ROWS = {"search", "recall_memory", "get_today_brief"}
SEARCH = {"companion:search:read"}
TASKS = {"companion:tasks:read"}
CONTACTS = {"companion:contacts:read"}
JOURNAL = {"companion:journal:read"}
WORD = "Zebraqvist"
TASK_TITLE = f"{WORD} uppgift om hyran"
CONTACT_NAME = f"{WORD} Kontaktsson"
JOURNAL_TITLE = f"{WORD} dagboksrad"
FACT = f"{WORD} nämnde flytten"


def call(client: TestClient, token: str, tool: str, body: dict[str, Any] | None = None) -> Any:
    return client.post(f"{TOOLS}{tool}", headers=bearer(token), json=body or {})


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["api_version"] == "companion.v1"
    return dict(body["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    for secret in (TASK_TITLE, CONTACT_NAME, JOURNAL_TITLE, FACT):
        assert secret not in response.text


def hits(read: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """The kinds a search answered with, and their hits."""

    return {
        kind: page["hits"]
        for kind in ("tasks", "projects", "contacts", "journal")
        if (page := read.get(kind)) is not None and page["hits"]
    }


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def _factory() -> Any:
    """A session factory on the app's database that, unlike `database_factory`, empties nothing."""

    return create_test_session_factory(require_test_database_url())


def seed(app: FastAPI, user_id: Any) -> dict[str, Any]:
    """One record of each kind that matches the word, and a retained fact for each."""

    factory = _factory()
    task = create_task(app, user_id, TASK_TITLE)
    contact = _contact(factory, user_id, CONTACT_NAME)
    source = insert_source(factory, user_id, f"Råtext {WORD}")
    entry = insert_entry(factory, user_id, source, JOURNAL_TITLE)
    return {"task": task.id, "contact": contact, "journal": entry}


def test_the_three_rows_are_reads_under_the_search_capability() -> None:
    assert {name for name, row in DEVICE_TOOLS.items() if {row.capability} == SEARCH} == ROWS
    for name in ROWS:
        row = DEVICE_TOOLS[name]
        assert row.capability_class == "read" and row.also is None
        assert row.offline is Offline.NONE


@pytest.mark.integration
def test_a_search_answers_only_with_the_kinds_of_the_rooms_the_device_can_read(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    seed(app, user_id)
    with TestClient(app) as client:
        everything = paired_token(client, app, user_id, scopes=SEARCH | TASKS | CONTACTS | JOURNAL)
        found = hits(structured(call(client, everything, "search", {"query": WORD})))
        assert set(found) == {"tasks", "contacts", "journal"}

        for rooms, kinds in (
            (TASKS, {"tasks"}),
            (CONTACTS, {"contacts"}),
            (JOURNAL, {"journal"}),
            (TASKS | JOURNAL, {"tasks", "journal"}),
        ):
            token = paired_token(client, app, user_id, scopes=SEARCH | rooms)
            response = call(client, token, "search", {"query": WORD})
            assert set(hits(structured(response))) == kinds
            # A record of a room the device cannot read is not named anywhere in the answer.
            for kind, title in (
                ("tasks", TASK_TITLE),
                ("contacts", CONTACT_NAME),
                ("journal", JOURNAL_TITLE),
            ):
                assert (title in response.text) == (kind in kinds), (rooms, kind)


@pytest.mark.integration
def test_a_search_for_a_kind_the_device_cannot_read_is_refused_whole(app: FastAPI) -> None:
    user_id = owner(app)
    seed(app, user_id)
    with TestClient(app) as client:
        tasks = paired_token(client, app, user_id, scopes=SEARCH | TASKS)
        forbidden(call(client, tasks, "search", {"query": WORD, "kinds": ["task", "contact"]}))
        forbidden(call(client, tasks, "search", {"query": WORD, "kinds": ["journal"]}))
        assert hits(structured(call(client, tasks, "search", {"query": WORD, "kinds": ["task"]})))


@pytest.mark.integration
def test_search_needs_its_own_capability_and_a_room_to_look_in(app: FastAPI) -> None:
    user_id = owner(app)
    seed(app, user_id)
    with TestClient(app) as client:
        rooms = paired_token(client, app, user_id, scopes=TASKS | CONTACTS | JOURNAL)
        no_room = paired_token(client, app, user_id, scopes=SEARCH)
        other = paired_token(
            client, app, user_id, scopes=SEARCH | {"companion:shopping:read", "companion:review"}
        )
        for token in (rooms, no_room, other):
            for tool, body in (
                ("search", {"query": WORD}),
                ("recall_memory", {"query": WORD}),
            ):
                forbidden(call(client, token, tool, body))
        assert call(client, "rsc_not-a-token", "search", {"query": WORD}).status_code == 401


@pytest.mark.integration
def test_recall_memory_returns_facts_only_of_the_kinds_the_device_can_read(app: FastAPI) -> None:
    user_id = owner(app)
    factory = _factory()
    # Records written the way the recall tests write them, so each fact's source is verified.
    ids = {
        "task": _task(factory, user_id, TASK_TITLE, completed_at=None),
        "contact": _contact(factory, user_id, CONTACT_NAME),
        "journal": _journal(factory, user_id, JOURNAL_TITLE),
    }
    _settings(factory, user_id, journal=True, contacts=True, projects=True, tasks=True)
    provider = FakeMemoryProvider()
    app.state.container.memory = provider
    for kind, record in (
        (MemoryKind.TASK, ids["task"]),
        (MemoryKind.CONTACT, ids["contact"]),
        (MemoryKind.JOURNAL_ENTRY, ids["journal"]),
    ):
        provider.retain_batch(
            owner_id=user_id,
            items=[
                RetainItem(
                    document_id=_memory_row(factory, user_id, kind, record),
                    content=f"{FACT} {kind.value}",
                    timestamp="unset",
                    entities=(),
                    tags=(),
                )
            ],
        )
    with TestClient(app) as client:
        everything = paired_token(client, app, user_id, scopes=SEARCH | TASKS | CONTACTS | JOURNAL)
        read = structured(call(client, everything, "recall_memory", {"query": WORD}))
        assert {fact["source"]["kind"] for fact in read["facts"]} == {
            "task",
            "contact",
            "journal_entry",
        }
        contacts = paired_token(client, app, user_id, scopes=SEARCH | CONTACTS)
        response = call(client, contacts, "recall_memory", {"query": WORD})
        assert {fact["source"]["kind"] for fact in structured(response)["facts"]} == {"contact"}
        assert TASK_TITLE not in response.text and JOURNAL_TITLE not in response.text
        # Asking for a kind of a room the device cannot read is refused, not answered in part.
        forbidden(
            call(client, contacts, "recall_memory", {"query": WORD, "kinds": ["contact", "task"]})
        )


@pytest.mark.integration
def test_the_overview_names_the_rooms_the_device_can_read_and_no_other(app: FastAPI) -> None:
    user_id = owner(app)
    create_task(app, user_id, TASK_TITLE, due_at=utc_now())
    with TestClient(app) as client:
        bare = paired_token(client, app, user_id, scopes=SEARCH)
        brief = call(client, bare, "get_today_brief")
        assert brief.status_code == 200, brief.text
        assert TASK_TITLE not in brief.text
        with_tasks = paired_token(client, app, user_id, scopes=SEARCH | TASKS)
        assert TASK_TITLE in call(client, with_tasks, "get_today_brief").text
        no_search = paired_token(client, app, user_id, scopes=TASKS)
        forbidden(call(client, no_search, "get_today_brief"))


@pytest.mark.integration
def test_a_phone_never_finds_another_owners_records(app: FastAPI) -> None:
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    seed(app, mine)
    with TestClient(app) as client:
        token = paired_token(client, app, theirs, scopes=SEARCH | TASKS | CONTACTS | JOURNAL)
        response = call(client, token, "search", {"query": WORD})
        assert hits(structured(response)) == {}
        for secret in (TASK_TITLE, CONTACT_NAME, JOURNAL_TITLE):
            assert secret not in response.text
        assert TASK_TITLE not in call(client, token, "get_today_brief").text


@pytest.mark.integration
def test_the_gateway_lists_the_search_tools_only_with_a_room_to_look_in(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        for scopes, expected in (
            (SEARCH | TASKS, {"search", "recall_memory", "get_today_brief"}),
            (SEARCH, {"get_today_brief"}),
            (TASKS, set()),
        ):
            token = paired_token(client, app, user_id, scopes=scopes)
            listed = client.get("/companion/v1/device", headers=bearer(token)).json()["tools"]
            assert set(listed) & ROWS == expected


@pytest.mark.integration
def test_no_log_line_carries_a_query_or_a_title(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    seed(app, user_id)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes=SEARCH | TASKS | CONTACTS | JOURNAL)
        with caplog.at_level(logging.DEBUG):
            call(client, token, "search", {"query": WORD})
            call(client, token, "recall_memory", {"query": WORD})
            call(client, token, "get_today_brief")
    logged = " ".join(str(vars(item)) for item in caplog.records)
    assert logged
    for secret in (WORD, TASK_TITLE, CONTACT_NAME, JOURNAL_TITLE):
        assert secret not in logged
