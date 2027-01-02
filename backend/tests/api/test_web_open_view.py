"""What the page may say is open, and when it is forgotten (ADR-019, addendum)."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from sidekick.open_view.domain import OpenView
from sidekick.shared.types import Actor, utc_now
from tests.support.web import WRITE_HEADERS, browser, sign_in, web_app, web_owner

pytestmark = pytest.mark.integration

PATH = "/session/open-view"
SCOPES = frozenset({"contacts:read", "projects:read", "tasks:read", "tasks:write"})


def _report(client: TestClient, **body: Any) -> int:
    body = {"room": "work", "view": "agenda", **body}
    return client.put(PATH, headers=WRITE_HEADERS, json=body).status_code


def _look(app: FastAPI, user_id: UUID, scopes: frozenset[str] = SCOPES) -> Any:
    return app.state.container.open_view.look(Actor(user_id, scopes))


def _sql(app: FastAPI, statement: str, **values: Any) -> list[tuple[Any, ...]]:
    store = app.state.container.open_view.store
    return store.transaction(
        lambda session: (
            [tuple(row) for row in result.all()]
            if (result := session.execute(text(statement), values)).returns_rows
            else []
        )
    )


def _rows(app: FastAPI) -> int:
    return _sql(app, "SELECT count(*) FROM sidekick.web_open_views")[0][0]


def _signed_in(app: FastAPI, username: str = "owner") -> tuple[TestClient, UUID]:
    user_id = web_owner(app, username)
    client = browser(app)
    sign_in(client, app, user_id)
    return client, user_id


def _task(app: FastAPI, user_id: UUID, title: str) -> Any:
    actor = Actor(user_id, SCOPES)
    return app.state.container.tasks.create(
        actor, title=title, idempotency_key=f"open-view-{uuid4()}"
    )


def test_a_report_is_read_with_current_titles_and_overwritten_by_the_next() -> None:
    app = web_app()
    client, user_id = _signed_in(app)
    first, second = _task(app, user_id, "First"), _task(app, user_id, "Second")

    assert (
        _report(
            client,
            view="task",
            object={"kind": "task", "id": str(first.id)},
            marked_task_ids=[str(second.id)],
        )
        == 204
    )
    look = _look(app, user_id)
    assert (look.room, look.view) == ("work", "task")
    assert (look.object.id, look.object.title, look.object.version) == (first.id, "First", 1)
    assert [record.title for record in look.marked] == ["Second"]

    assert _report(client, room="contacts", view="contacts") == 204
    look = _look(app, user_id)
    assert (look.view, look.object, look.marked) == ("contacts", None, ())
    assert _rows(app) == 1


@pytest.mark.parametrize(
    "body",
    [
        {"title": "typed"},
        {"search": "typed"},
        {"room": "journal"},
        {"view": "typed words"},
        {"object": {"kind": "journal_entry", "id": str(uuid4())}},
        {"object": {"kind": "task", "id": "not-an-id"}},
        {"object": {"kind": "task", "id": str(uuid4()), "title": "typed"}},
        {"marked_task_ids": [str(uuid4()) for _ in range(26)]},
    ],
)
def test_only_closed_words_and_ids_are_taken(body: dict[str, Any]) -> None:
    app = web_app()
    client, user_id = _signed_in(app)

    assert _report(client, **body) == 422

    assert _look(app, user_id) is None


def test_a_report_needs_the_pages_own_headers_and_a_session() -> None:
    app = web_app()
    client, user_id = _signed_in(app)
    body = {"room": "work", "view": "agenda"}
    foreign = {**WRITE_HEADERS, "Origin": "http://other.localhost:8765"}

    assert client.put(PATH, headers=foreign, json=body).status_code == 403
    assert client.delete(PATH, headers={"Origin": WRITE_HEADERS["Origin"]}).status_code == 403
    assert browser(app).put(PATH, headers=WRITE_HEADERS, json=body).status_code == 401
    assert _look(app, user_id) is None


def test_clearing_signing_out_and_revoking_each_remove_the_row() -> None:
    app = web_app()
    client, user_id = _signed_in(app)

    _report(client)
    assert client.delete(PATH, headers=WRITE_HEADERS).status_code == 204
    assert _rows(app) == 0

    _report(client)
    assert client.delete("/session", headers=WRITE_HEADERS).status_code == 204
    assert (_rows(app), _look(app, user_id)) == (0, None)

    sign_in(client, app, user_id)
    _report(client)
    [session] = [
        one for one in app.state.container.auth.list_web_sessions(user_id) if not one.revoked_at
    ]
    app.state.container.auth.revoke_personal_token(session.id)
    assert (_rows(app), _look(app, user_id)) == (0, None)


def test_a_report_that_arrives_after_the_revocation_writes_nothing() -> None:
    app = web_app()
    _, user_id = _signed_in(app)
    [session] = app.state.container.auth.list_web_sessions(user_id)
    app.state.container.auth.revoke_personal_token(session.id)

    app.state.container.open_view.report(user_id, session.id, OpenView("work", "agenda"))

    assert _rows(app) == 0


@pytest.mark.parametrize(
    ("column", "age"),
    [("expires_at", timedelta(seconds=1)), ("last_used_at", timedelta(days=8))],
)
def test_the_view_of_a_session_that_no_longer_signs_in_is_not_read(
    column: str, age: timedelta
) -> None:
    app = web_app()
    client, user_id = _signed_in(app)
    _report(client)
    assert _look(app, user_id) is not None

    _sql(
        app,
        f"UPDATE sidekick.personal_access_tokens SET {column} = :then WHERE purpose = 'web'",  # noqa: S608
        then=utc_now() - age,
    )

    assert _look(app, user_id) is None


def test_an_old_view_is_absent_and_the_worker_removes_its_row() -> None:
    app = web_app()
    client, user_id = _signed_in(app)
    _report(client)
    assert app.state.container.open_view.prune() == 0

    _sql(
        app,
        "UPDATE sidekick.web_open_views SET seen_at = :then",
        then=utc_now() - timedelta(minutes=5),
    )

    assert _look(app, user_id) is None
    assert app.state.container.open_view.prune() == 1
    assert _rows(app) == 0


def test_the_latest_seen_of_the_owners_sessions_answers() -> None:
    app = web_app()
    laptop, user_id = _signed_in(app)
    desk = browser(app)
    sign_in(desk, app, user_id)

    _report(desk, view="board")
    _report(laptop, view="hierarchy")
    assert _look(app, user_id).view == "hierarchy"

    _report(desk, view="board")
    assert _look(app, user_id).view == "board"
    assert _rows(app) == 2


def test_another_owner_sees_neither_the_view_nor_the_records_in_it() -> None:
    app = web_app()
    mine, my_id = _signed_in(app, "first")
    theirs, their_id = _signed_in(app, "second")
    secret = _task(app, their_id, "Not yours")

    _report(theirs, view="board")
    assert _look(app, my_id) is None

    # A page can name any id; one of another owner resolves to nothing.
    _report(mine, view="task", object={"kind": "task", "id": str(secret.id)})
    opened = _look(app, my_id).object
    assert opened.withheld
    assert (opened.id, opened.title, opened.version) == (None, None, None)


def test_no_id_of_a_report_reaches_the_logs(caplog: pytest.LogCaptureFixture) -> None:
    app = web_app()
    client, _ = _signed_in(app)
    opened, marked = uuid4(), uuid4()
    caplog.set_level(logging.DEBUG)
    caplog.set_level(logging.DEBUG, logger="sidekick.web")

    _report(client, object={"kind": "task", "id": str(opened)}, marked_task_ids=[str(marked)])
    client.delete(PATH, headers=WRITE_HEADERS)

    logged = " ".join(f"{record.getMessage()} {record.__dict__}" for record in caplog.records)
    assert "web_open_view" in logged
    for value in (str(opened), str(marked), opened.hex, marked.hex):
        assert value not in logged
