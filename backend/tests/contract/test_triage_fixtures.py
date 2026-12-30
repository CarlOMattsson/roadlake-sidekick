"""The synthetic results the app's triage view is built against stay true to the frozen contract."""

import json
from pathlib import Path

import pytest

from sidekick.structured.triage_records import (
    TriageChapterOutput,
    TriageItemOutput,
    TriageRunOutput,
)

FIXTURES = Path(__file__).resolve().parents[3] / "frontend" / "tests" / "fixtures"
NAMES = (
    "triage-run-ready.json",
    "triage-run-investigating.json",
    "triage-run-mixed.json",
)


@pytest.mark.parametrize("name", NAMES)
def test_a_fixture_matches_the_records(name: str) -> None:
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    TriageRunOutput.model_validate_json(json.dumps(data["get_triage_run"]))
    for chapter in data["get_triage_chapter"]:
        TriageChapterOutput.model_validate_json(json.dumps(chapter))
    if data["get_triage_item"] is not None:
        TriageItemOutput.model_validate_json(json.dumps(data["get_triage_item"]))


@pytest.mark.parametrize("name", NAMES)
def test_a_fixture_group_holds_rows_that_could_be_approved(name: str) -> None:
    data = json.loads((FIXTURES / name).read_text(encoding="utf-8"))
    for chapter in data["get_triage_chapter"]:
        group = chapter["group"]
        if group is None:
            continue
        rows = {row["item_id"]: row for row in chapter["rows"]}
        assert chapter["chapter"] != "check_yourself"
        assert 2 <= len(group["item_ids"]) <= 25
        assert set(group["example_item_ids"]) <= set(group["item_ids"])
        for item_id in group["item_ids"]:
            row = rows[item_id]
            assert (row["state"], row["blocked"], row["stale"]) == ("proposed", None, False)
            assert row["score"] < 3
        assert f"approve_triage_group.desktop:{group['digest']}" in data["tickets"]
