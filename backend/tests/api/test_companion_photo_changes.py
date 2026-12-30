"""A phone changes a photo's caption, removes it and takes it back, over the device tool gateway.

The rows are `update_journal_photo`, `trash_journal_photo` and `restore_journal_photo`, under the
Journal's write and read capabilities. They answer only for the caller's own photos. Synthetic
images only.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from tests.support.companion import bearer, companion_app, owner, paired_token
from tests.support.companion_photos import ALT, PHOTOS, READ_ONLY, WRITE_ONLY, upload

TOOLS = "/companion/v1/tools"
NEW_ALT = "Synthetic new caption"


def call(client: TestClient, token: str, tool: str, body: dict[str, Any]) -> Any:
    return client.post(
        f"{TOOLS}/{tool}",
        headers={**bearer(token), "Idempotency-Key": f"photo-{uuid4().hex}"},
        json=body,
    )


def change(photo: dict[str, Any], caption: str = NEW_ALT) -> dict[str, Any]:
    return {
        "photo_id": photo["id"],
        "expected_version": photo["version"],
        "changes": {"alt_text": caption},
    }


def at(photo_id: str, version: int) -> dict[str, Any]:
    return {"photo_id": photo_id, "expected_version": version}


@pytest.mark.integration
def test_a_phone_edits_a_caption_removes_the_photo_and_takes_it_back() -> None:
    app = companion_app()
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        photo = upload(client, token, {"journal_date": "2026-11-22", "alt_text": ALT}).json()[
            "photo"
        ]

        edited = call(client, token, "update_journal_photo", change(photo))
        assert edited.status_code == 200, edited.text
        saved = edited.json()["structured"]["photo"]
        assert saved["alt_text"] == NEW_ALT and saved["alt_text_by"] == "you"
        stale = call(client, token, "update_journal_photo", change(photo, "Too late"))
        assert stale.status_code == 409

        cleared = call(
            client,
            token,
            "update_journal_photo",
            {**at(photo["id"], saved["version"]), "changes": {}, "clear": ["alt_text"]},
        )
        bare = cleared.json()["structured"]["photo"]
        assert bare["alt_text"] is None and bare["alt_text_by"] is None

        removed = call(client, token, "trash_journal_photo", at(photo["id"], bare["version"]))
        assert removed.status_code == 200, removed.text
        assert client.get(f"{PHOTOS}/{photo['id']}", headers=bearer(token)).status_code == 404

        version = removed.json()["structured"]["version"]
        back = call(client, token, "restore_journal_photo", at(photo["id"], version))
        assert back.status_code == 200, back.text
        assert client.get(f"{PHOTOS}/{photo['id']}", headers=bearer(token)).status_code == 200


@pytest.mark.integration
def test_changing_a_photo_needs_both_capabilities_and_the_owners_own_photo() -> None:
    app = companion_app()
    mine = owner(app, "mine")
    theirs = owner(app, "theirs")
    with TestClient(app) as client:
        their_token = paired_token(client, app, theirs)
        photo = upload(client, their_token, {"journal_date": "2026-11-22"}).json()["photo"]
        reader = paired_token(client, app, theirs, scopes=READ_ONLY)
        writer_only = paired_token(client, app, theirs, scopes=WRITE_ONLY)
        my_token = paired_token(client, app, mine)
        calls = {
            "update_journal_photo": change(photo),
            "trash_journal_photo": at(photo["id"], photo["version"]),
            "restore_journal_photo": at(photo["id"], photo["version"]),
        }
        for tool, body in calls.items():
            assert call(client, reader, tool, body).status_code == 403, tool
            assert call(client, writer_only, tool, body).status_code == 403, tool
            foreign = call(client, my_token, tool, body)
            assert foreign.status_code == 404, (tool, foreign.text)
            assert photo["id"] not in foreign.text
        untouched = client.get(f"{PHOTOS}/{photo['id']}", headers=bearer(their_token))

    assert untouched.status_code == 200
    assert untouched.json()["photo"]["version"] == photo["version"]
