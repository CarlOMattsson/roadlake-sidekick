"""The Journal on the device tool gateway (ADR-016): days, entries, sources, summaries and drafts.

The tools are the ones Claude calls; these tests check what the device edge adds: each row's
capability (reads, writes that also need the read capability, and an erase for the two drafts
decisions that cannot be undone), that a refused call changes nothing and echoes nothing, that a
draft that proposes work needs the Work capability of the room it touches, and that what a phone
writes is the owner's own text, found again by the same tools and never written to a log.
"""

from __future__ import annotations

import logging
from datetime import date
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.cli import PRESETS
from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from sidekick.shared.types import Actor
from tests.support.companion import OWNER_SCOPES, bearer, companion_app, owner, paired_token
from tests.support.companion_work import seed_work
from tests.support.journal_drafts import seed_entry_draft
from tests.support.mcp_journal_review import finalize_args, update_args

BASE = "/companion/v1/tools/"
READ = "companion:journal:read"
WRITE = "companion:journal:write"
ERASE = "companion:journal:erase"
SECRET = "Hemlig dagbokstext Zebulon"
DAY = "2026-07-21"
RANGE = {"from_date": DAY, "to_date": DAY}
READS = (
    "list_journal_entries",
    "get_journal_entry",
    "get_journal_day",
    "get_daily_journal_summary",
    "get_journal_source",
    "list_pending_journal",
    "get_journal_draft",
)
WRITES = (
    "create_journal_source",
    "create_manual_journal_entry",
    "write_journal_entry",
    "update_journal_entry",
    "set_daily_journal_summary",
    "update_journal_draft",
)
ERASES = ("reject_journal_draft", "finalize_journal_draft")
JOURNAL_TOOLS = (*READS, *WRITES, *ERASES)


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], *, write: bool = True
) -> Any:
    key = {"Idempotency-Key": f"journal-key-{uuid4().hex[:12]}"} if write else {}
    return client.post(BASE + tool, headers={**bearer(token), **key}, json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    body = response.json()
    assert body["code"] == "forbidden"
    assert SECRET not in response.text


def without_key(arguments: dict[str, Any]) -> dict[str, Any]:
    """The arguments a device sends: the key of the write travels in the header."""

    return {name: value for name, value in arguments.items() if name != "idempotency_key"}


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def new_source(client: TestClient, token: str, text: str = SECRET) -> dict[str, Any]:
    return structured(
        post(
            client,
            token,
            "create_journal_source",
            {"source_type": "manual_text", "journal_date": DAY, "raw_text": text},
        )
    )["source"]


def seeded_draft(app: FastAPI, user_id: UUID, source_id: str) -> UUID:
    return seed_entry_draft(
        app.state.container,
        Actor(user_id, OWNER_SCOPES),
        UUID(source_id),
        date.fromisoformat(DAY),
    )


def test_the_journal_rows_sit_under_the_journal_capabilities() -> None:
    for name in JOURNAL_TOOLS:
        row = DEVICE_TOOLS[name]
        assert name not in NOT_ON_DEVICES
        expected = READ if name in READS else ERASE if name in ERASES else WRITE
        assert row.capability == expected, name
        assert row.also == (None if name in READS else READ), name
    # Putting a draft aside and finishing it are one-way: the erase class and nothing else here is.
    assert {
        name for name in JOURNAL_TOOLS if DEVICE_TOOLS[name].capability_class == "erase"
    } == set(ERASES)
    # The owner's own words wait encrypted on the phone when no network answers.
    assert {
        name for name in WRITES if DEVICE_TOOLS[name].offline is Offline.QUEUE_ENCRYPTED
    } == set(WRITES)
    assert {DEVICE_TOOLS[name].offline for name in (*READS, *ERASES)} == {Offline.NONE}
    # A photo's file goes through the multipart routes, whatever the capability.
    for name in ("add_journal_photo", "get_journal_photo"):
        assert name in NOT_ON_DEVICES and name not in DEVICE_TOOLS
    # What carries no file is a row under the same capabilities as trashing an entry.
    for name in ("update_journal_photo", "trash_journal_photo", "restore_journal_photo"):
        row = DEVICE_TOOLS[name]
        assert (row.capability, row.also, row.offline) == (WRITE, READ, Offline.NONE), name


@pytest.mark.integration
def test_a_phone_writes_the_day_by_hand_and_reads_it_back(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        written = structured(
            post(
                client,
                token,
                "write_journal_entry",
                {"journal_date": DAY, "title": "En dag", "source_text": SECRET},
            )
        )["entry"]
        day = structured(post(client, token, "get_journal_day", {"journal_date": DAY}, write=False))
        assert [entry["id"] for entry in day["entries"]] == [written["id"]]
        listed = structured(post(client, token, "list_journal_entries", RANGE, write=False))
        assert [entry["id"] for entry in listed["entries"]] == [written["id"]]

        edited = structured(
            post(
                client,
                token,
                "update_journal_entry",
                {
                    "entry_id": written["id"],
                    "expected_version": written["version"],
                    "append_key_points": [{"kind": "fact", "text": "Ett tillägg."}],
                },
            )
        )["entry"]
        assert edited["version"] == written["version"] + 1
        assert [point["text"] for point in edited["key_points"]] == ["Ett tillägg."]
        entry = structured(
            post(
                client,
                token,
                "get_journal_entry",
                {"entry_id": written["id"], "include_content": True},
                write=False,
            )
        )["entry"]
        assert [point["text"] for point in entry["key_points"]] == ["Ett tillägg."]

        # The day gets its own summary, over the entries as they stand now.
        day = structured(post(client, token, "get_journal_day", {"journal_date": DAY}, write=False))
        summary = structured(
            post(
                client,
                token,
                "set_daily_journal_summary",
                {
                    "journal_date": DAY,
                    "summary_text": "Dagens översikt.",
                    "expected_entry_fingerprint": day["entry_fingerprint"],
                    "expected_summary_version": None,
                },
            )
        )["summary"]
        assert summary["exists"] is True and summary["version"] == 1
        read_back = structured(
            post(client, token, "get_daily_journal_summary", {"journal_date": DAY}, write=False)
        )["summary"]
        assert read_back["content"]["overview"] == "Dagens översikt."


@pytest.mark.integration
def test_a_phone_keeps_a_source_and_makes_an_entry_of_it(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        source = new_source(client, token)
        pending = structured(post(client, token, "list_pending_journal", RANGE, write=False))
        assert [item["source_id"] for item in pending["items"]] == [source["id"]]
        text = structured(
            post(
                client,
                token,
                "get_journal_source",
                {"source_id": source["id"], "include_content": True},
                write=False,
            )
        )["source"]
        assert text["raw_text"] == SECRET
        entry = structured(
            post(
                client,
                token,
                "create_manual_journal_entry",
                {
                    "source_id": source["id"],
                    "title": "Av underlaget",
                    "summary": "Ett manuellt beslut.",
                    "key_points": [],
                    "project_ids": [],
                    "task_ids": [],
                    "contact_ids": [],
                },
            )
        )["entry"]
        assert entry["source_id"] == source["id"]
        # The entry is the source's, so nothing is pending any more.
        after = structured(post(client, token, "list_pending_journal", RANGE, write=False))
        assert after["items"] == []


@pytest.mark.integration
def test_a_phone_edits_a_draft_and_finishes_it_or_puts_it_aside(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        finished = seeded_draft(app, user_id, new_source(client, token, "En källa")["id"])
        aside = seeded_draft(app, user_id, new_source(client, token, "En annan källa")["id"])

        draft = {
            "draft": structured(
                post(
                    client,
                    token,
                    "get_journal_draft",
                    {"draft_id": str(finished), "include_content": True},
                    write=False,
                )
            )["draft"]
        }
        assert draft["draft"]["state"] == "pending_review"
        assert draft["draft"]["task_proposals"] == []
        edited = structured(
            post(client, token, "update_journal_draft", without_key(update_args(draft, "-")))
        )["draft"]
        assert edited["title"] == "Granskad titel" and edited["version"] == 2
        entry = structured(
            post(
                client,
                token,
                "finalize_journal_draft",
                without_key(
                    finalize_args(
                        {"draft": {**edited, "task_proposals": []}}, "-", expected_version=2
                    )
                ),
            )
        )["entry"]
        assert entry["title"] == "Granskad titel"

        other = structured(
            post(client, token, "get_journal_draft", {"draft_id": str(aside)}, write=False)
        )["draft"]
        rejected = structured(
            post(
                client,
                token,
                "reject_journal_draft",
                {"draft_id": str(aside), "expected_version": other["version"]},
            )
        )["draft"]
        assert rejected["state"] == "rejected"


@pytest.mark.integration
def test_each_journal_row_is_forbidden_without_its_capability_and_changes_nothing(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        source = new_source(client, full)
        entry = structured(
            post(
                client,
                full,
                "write_journal_entry",
                {"journal_date": DAY, "title": SECRET, "source_text": SECRET},
            )
        )["entry"]
        draft_id = seeded_draft(app, user_id, new_source(client, full, "Käll-text")["id"])
        draft = structured(
            post(client, full, "get_journal_draft", {"draft_id": str(draft_id)}, write=False)
        )["draft"]
        calls: dict[str, dict[str, Any]] = {
            "list_journal_entries": RANGE,
            "get_journal_entry": {"entry_id": entry["id"]},
            "get_journal_day": {"journal_date": DAY},
            "get_daily_journal_summary": {"journal_date": DAY},
            "get_journal_source": {"source_id": source["id"]},
            "list_pending_journal": RANGE,
            "get_journal_draft": {"draft_id": str(draft_id)},
            "create_journal_source": {
                "source_type": "manual_text",
                "journal_date": DAY,
                "raw_text": SECRET,
            },
            "create_manual_journal_entry": {
                "source_id": source["id"],
                "title": SECRET,
                "summary": SECRET,
                "key_points": [],
                "project_ids": [],
                "task_ids": [],
                "contact_ids": [],
            },
            "write_journal_entry": {"journal_date": DAY, "title": SECRET, "source_text": SECRET},
            "update_journal_entry": {
                "entry_id": entry["id"],
                "expected_version": entry["version"],
                "title": SECRET,
            },
            "set_daily_journal_summary": {
                "journal_date": DAY,
                "summary_text": SECRET,
                "expected_entry_fingerprint": "0" * 64,
                "expected_summary_version": None,
            },
            "update_journal_draft": without_key(
                update_args({"draft": draft}, "-", title=SECRET, summary=SECRET)
            ),
            "reject_journal_draft": {"draft_id": str(draft_id), "expected_version": 1},
            "finalize_journal_draft": without_key(
                finalize_args({"draft": draft}, "-", title=SECRET, summary=SECRET)
            ),
        }
        assert set(calls) == set(JOURNAL_TOOLS)

        # A read capability does not write; a write capability alone does not read, and writing is
        # not erasing; and the capabilities of other rooms open none of the rows.
        read_only = paired_token(client, app, user_id, scopes={READ})
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        no_read = paired_token(client, app, user_id, scopes={WRITE, ERASE})
        writer = paired_token(client, app, user_id, scopes={READ, WRITE})
        other = paired_token(
            client,
            app,
            user_id,
            scopes={"companion:contacts:read", "companion:library:read", "companion:tasks:read"},
        )
        for tool, body in calls.items():
            is_read = tool in READS
            forbidden(post(client, other, tool, body, write=not is_read))
            if is_read:
                forbidden(post(client, write_only, tool, body, write=False))
                assert post(client, read_only, tool, body, write=False).status_code == 200
                continue
            forbidden(post(client, read_only, tool, body))
            forbidden(post(client, write_only, tool, body))
            forbidden(post(client, no_read, tool, body))
            if tool in ERASES:
                forbidden(post(client, writer, tool, body))

        # Nothing a refused call tried was done: the entry, the draft and the day are as they were.
        reread = structured(
            post(
                client,
                full,
                "get_journal_entry",
                {"entry_id": entry["id"], "include_content": True},
                write=False,
            )
        )["entry"]
        assert reread["version"] == entry["version"]
        again = structured(
            post(client, full, "get_journal_draft", {"draft_id": str(draft_id)}, write=False)
        )["draft"]
        assert again["version"] == draft["version"] and again["state"] == "pending_review"
        day = structured(post(client, full, "get_journal_day", {"journal_date": DAY}, write=False))
        assert day["summary"]["exists"] is False


@pytest.mark.integration
def test_a_draft_that_changes_a_task_needs_the_work_capability_as_well(app: FastAPI) -> None:
    user_id = owner(app)
    work = seed_work(app, user_id)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE, ERASE})
        draft_id = seeded_draft(app, user_id, new_source(client, full)["id"])
        # The proposals are in the view only for a device that reads Tasks.
        reader = paired_token(client, app, user_id, scopes={READ, "companion:tasks:read"})
        draft = {
            "draft": structured(
                post(
                    client,
                    reader,
                    "get_journal_draft",
                    {"draft_id": str(draft_id), "include_content": True},
                    write=False,
                )
            )["draft"]
        }
        assert draft["draft"]["task_proposals"]
        selection = {
            "project_ids": [],
            "task_ids": [{"id": str(work.task.id), "origin": "model_suggested"}],
            "contact_ids": [],
        }
        body = without_key(finalize_args(draft, "-", relation_selection=selection))

        # The journal capabilities alone do not reach the Task the draft proposes to change.
        refused = post(client, full, "finalize_journal_draft", body)
        assert refused.status_code == 403, refused.text
        still = structured(
            post(client, full, "get_journal_draft", {"draft_id": str(draft_id)}, write=False)
        )["draft"]
        assert still["state"] == "pending_review"
        task = app.state.container.tasks.get(Actor(user_id, OWNER_SCOPES), work.task.id)
        assert task.version == work.task.version

        # With the capabilities of that room the same call goes through and moves the Task.
        both = paired_token(
            client,
            app,
            user_id,
            scopes={READ, WRITE, ERASE, "companion:work:write", "companion:tasks:read"},
        )
        finished = structured(post(client, both, "finalize_journal_draft", body))
        assert finished["updated_task_ids"] == [str(work.task.id)]


@pytest.mark.integration
def test_the_watch_cannot_reach_the_journal_rows(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        watch = paired_token(client, app, user_id, scopes=PRESETS["watch"])
        for tool in ("list_journal_entries", "list_pending_journal"):
            forbidden(post(client, watch, tool, {}, write=False))
        forbidden(
            post(
                client,
                watch,
                "write_journal_entry",
                {"journal_date": DAY, "title": SECRET, "source_text": SECRET},
            )
        )


@pytest.mark.integration
def test_what_a_phone_writes_to_the_journal_is_never_logged(
    app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        with caplog.at_level(logging.DEBUG):
            post(
                client,
                token,
                "write_journal_entry",
                {"journal_date": DAY, "title": "En dag", "source_text": SECRET},
            )
            post(client, token, "list_journal_entries", {"include_content": True}, write=False)
            forbidden(
                post(
                    client,
                    paired_token(client, app, user_id, scopes={READ}),
                    "write_journal_entry",
                    {"journal_date": DAY, "title": "Nej", "source_text": SECRET},
                )
            )
    logged = " ".join(str(vars(record)) for record in caplog.records)
    assert SECRET not in logged
    operations = {getattr(record, "companion_operation", None) for record in caplog.records}
    assert "tool.write_journal_entry" in operations
