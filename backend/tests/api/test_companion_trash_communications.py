"""The trash routes of a Communications matter on a paired phone (ADR-005, ADR-015).

The routes call the lifecycle use case of `move_to_trash` and `restore_from_trash`, under the
Communications write capability with the read capability too. Communications is opt-in, so an
instance that does not name the room has no such route and lists no matter."""

from __future__ import annotations

import logging
from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.communications.application import ItemSave
from sidekick.communications.domain import ItemChange, Responsibility
from sidekick.lifecycle import RecordKind
from sidekick.shared.rooms import DEFAULT_ENABLED_ROOMS
from tests.support.companion import bearer, companion_app, owner, owner_actor, paired_token

COMPANION = "/companion/v1"
KIND = "communication_item"
SECRET = "Papperskorg-hemligt-ärende"
NOTE = "Papperskorg-hemlig-anteckning"
READ = {"companion:communications:read"}
WRITE = {"companion:communications:write"}
BOTH = READ | WRITE


def rooms_app() -> FastAPI:
    return companion_app(f"{DEFAULT_ENABLED_ROOMS},communications")


def headers(token: str, key: str = "matter-trash-0001") -> dict[str, str]:
    return {**bearer(token), "Idempotency-Key": key}


def path(item_id: str, action: str) -> str:
    return f"{COMPANION}/communications/items/{item_id}/{action}"


def save_matter(client: TestClient, token: str) -> dict[str, Any]:
    saved = client.post(
        f"{COMPANION}/tools/save_communication_items",
        headers=headers(token, f"seed-{uuid4().hex[:16]}"),
        json={"items": [{"changes": {"title": SECRET, "note": NOTE}}]},
    )
    assert saved.status_code == 200, saved.text
    return dict(saved.json()["structured"]["items"][0]["item"])


def listed(client: TestClient, token: str, **params: Any) -> list[dict[str, Any]]:
    response = client.get(f"{COMPANION}/trash", params=params, headers=bearer(token))
    assert response.status_code == 200, response.text
    return list(response.json()["items"])


def read_matter(client: TestClient, token: str, item_id: str) -> Any:
    return client.post(
        f"{COMPANION}/tools/get_communication_item",
        headers=bearer(token),
        json={"item_id": item_id},
    )


def assert_problem(response: Any, status: int, code: str, reason: str | None = None) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["code"] == code
    assert body["api_version"] == "companion.v1"
    if reason is not None:
        assert body["reason"] == reason
    assert SECRET not in response.text and NOTE not in response.text


@pytest.mark.integration
def test_a_matter_goes_to_the_trash_shows_there_and_comes_back(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = rooms_app()
    user_id = owner(app)
    with TestClient(app) as client, caplog.at_level(logging.DEBUG):
        token = paired_token(client, app, user_id)
        matter = save_matter(client, token)
        caplog.clear()
        moved = client.post(
            path(matter["id"], "trash"), headers=headers(token), json={"version": matter["version"]}
        )
        assert moved.status_code == 200, moved.text
        receipt = moved.json()
        assert receipt["kind"] == KIND and receipt["id"] == matter["id"]
        assert receipt["label"] == SECRET and receipt["trashed_at"] is not None
        assert read_matter(client, token, matter["id"]).status_code == 404
        # A write from a view that still shows the matter is told that it is gone (the room then
        # keeps the text and looks for the matter in the trash).
        late = client.post(
            f"{COMPANION}/tools/save_communication_items",
            headers=headers(token, "matter-late-0001"),
            json={
                "items": [
                    {
                        "item_id": matter["id"],
                        "expected_version": matter["version"],
                        "changes": {"note": "Sen anteckning"},
                    }
                ]
            },
        )
        assert late.status_code == 404, late.text
        reply = client.post(
            f"{COMPANION}/tools/save_communication_draft",
            headers=headers(token, "matter-late-0002"),
            json={"item_id": matter["id"], "body": "Sent svar"},
        )
        assert reply.status_code == 404, reply.text

        rows = listed(client, token)
        assert [(row["id"], row["kind"]) for row in rows] == [(matter["id"], KIND)]
        assert rows[0]["version"] == receipt["version"]
        assert [row["id"] for row in listed(client, token, kind=KIND)] == [matter["id"]]

        back = client.post(
            path(matter["id"], "untrash"),
            headers=headers(token, "matter-trash-0002"),
            json={"version": receipt["version"]},
        )
        assert back.status_code == 200, back.text
        assert back.json()["id"] == matter["id"]
        assert read_matter(client, token, matter["id"]).status_code == 200
        assert listed(client, token) == []
    # The request log names the operation and the outcome, never what the matter says.
    logged = "\n".join(f"{record.getMessage()} {record.__dict__}" for record in caplog.records)
    assert "communication.item_trash" in logged
    assert SECRET not in logged and NOTE not in logged


@pytest.mark.integration
def test_a_repeated_key_replays_and_a_stale_version_conflicts() -> None:
    app = rooms_app()
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        matter = save_matter(client, token)
        url = path(matter["id"], "trash")
        body = {"version": matter["version"]}
        first = client.post(url, headers=headers(token), json=body)
        replay = client.post(url, headers=headers(token), json=body)
        assert first.status_code == replay.status_code == 200
        assert replay.json()["version"] == first.json()["version"]
        stale = client.post(url, headers=headers(token, "matter-trash-0002"), json=body)
        assert_problem(stale, 409, "conflict", "stale_version")
        reused = client.post(url, headers=headers(token), json={"version": matter["version"] + 5})
        assert_problem(reused, 409, "conflict", "idempotency_key_reused")
        old = client.post(
            path(matter["id"], "untrash"),
            headers=headers(token, "matter-trash-0003"),
            json=body,
        )
        assert_problem(old, 409, "conflict", "stale_version")
        assert len(listed(client, token)) == 1


@pytest.mark.integration
def test_the_routes_are_refused_before_anything_changes() -> None:
    app = rooms_app()
    user_id = owner(app)
    stranger = owner(app, "annan")
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        matter = save_matter(client, token)
        theirs = save_matter(client, paired_token(client, app, stranger))
        url = path(matter["id"], "trash")
        body = {"version": matter["version"]}

        assert_problem(
            client.post(url, headers={"Idempotency-Key": "matter-trash-0001"}, json=body),
            401,
            "unauthorized",
        )
        # Read alone, write without read, and another room's write are all too little.
        for scopes in (READ, WRITE, {"companion:work:write", "companion:tasks:read"}):
            weak = paired_token(client, app, user_id, scopes=scopes)
            assert_problem(
                client.post(url, headers=headers(weak), json=body),
                403,
                "forbidden",
                "capability_missing",
            )
        assert_problem(client.post(url, headers=bearer(token), json=body), 422, "validation_error")
        assert client.get(url, headers=bearer(token)).status_code == 405
        foreign = client.post(
            path(theirs["id"], "trash"),
            headers=headers(token),
            json={"version": theirs["version"]},
        )
        assert_problem(foreign, 404, "not_found")
        assert listed(client, token) == []
        assert read_matter(client, token, matter["id"]).status_code == 200


@pytest.mark.integration
def test_a_device_without_the_capability_neither_lists_nor_restores_a_matter() -> None:
    app = rooms_app()
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        matter = save_matter(client, token)
        moved = client.post(
            path(matter["id"], "trash"), headers=headers(token), json={"version": matter["version"]}
        ).json()
        other = paired_token(
            client, app, user_id, scopes={"companion:work:write", "companion:tasks:read"}
        )
        assert listed(client, other) == []
        assert_problem(
            client.get(f"{COMPANION}/trash", params={"kind": KIND}, headers=bearer(other)),
            403,
            "forbidden",
        )
        assert_problem(
            client.post(
                path(matter["id"], "untrash"),
                headers=headers(other),
                json={"version": moved["version"]},
            ),
            403,
            "forbidden",
            "capability_missing",
        )
        # A device with the Communications pair alone trashes and restores matters, and lists them.
        own = paired_token(client, app, user_id, scopes=BOTH)
        assert [row["kind"] for row in listed(client, own)] == [KIND]
        restored = client.post(
            path(matter["id"], "untrash"),
            headers=headers(own),
            json={"version": moved["version"]},
        )
        assert restored.status_code == 200, restored.text


@pytest.mark.integration
def test_a_matter_is_never_removed_for_good_from_the_app() -> None:
    app = rooms_app()
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        matter = save_matter(client, token)
        moved = client.post(
            path(matter["id"], "trash"), headers=headers(token), json={"version": matter["version"]}
        ).json()
        erase = client.post(
            path(matter["id"], "erase"),
            headers=headers(token, "matter-trash-0002"),
            json={"version": moved["version"], "confirm": True},
        )
        assert erase.status_code == 404, erase.text
        emptied = client.post(
            f"{COMPANION}/trash/empty", headers=bearer(token), json={"confirm": True}
        )
        assert emptied.json() == {"removed": 0, "kept": 0}
        assert [row["id"] for row in listed(client, token)] == [matter["id"]]


@pytest.mark.integration
def test_a_room_that_is_off_has_no_matter_route_and_lists_none() -> None:
    app = companion_app()  # the opt-in Communications room is not named
    user_id = owner(app)
    actor = owner_actor(user_id)
    change = ItemChange(title=SECRET, responsibility=Responsibility.ME)
    (saved,) = app.state.container.communications.save_items(
        actor, [ItemSave(None, None, change)], idempotency_key="seed-matter-0001"
    )
    item = saved.view.item
    trashed = app.state.container.lifecycle.trash(
        actor,
        RecordKind.COMMUNICATION_ITEM,
        item.id,
        version=item.version,
        idempotency_key="seed-matter-trash",
    )
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        gone = client.post(
            path(str(item.id), "untrash"),
            headers=headers(token),
            json={"version": trashed.version},
        )
        assert gone.status_code == 404
        assert listed(client, token) == []
