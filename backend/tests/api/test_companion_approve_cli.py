"""The owner's side of pairing a watch: `open` and `approve` (ADR-005).

The question before the pairing is the only thing between an open window and a stranger who talks
the owner into a code, so most tests here are about every answer that is not a yes.
"""

from __future__ import annotations

import io
import json
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi import FastAPI

from sidekick.companion.cli import PRESETS, run
from sidekick.companion.pairing_requests import typed_code
from sidekick.companion.persistence import CompanionDeviceStore
from tests.support.companion import companion_app, devices, owner
from tests.support.companion_pairing import (
    WATCH_LABEL,
    MovableClock,
    _clock,  # noqa: F401  (a fixture)
    audit_rows,
    desk,
    new_secret,
    stored_counts,
)

STOCKHOLM = ZoneInfo("Europe/Stockholm")


@dataclass(frozen=True, slots=True)
class Outcome:
    code: int
    shown: str
    printed: str


def invoke(app: FastAPI, *argv: str, answer: str = "", **options: Any) -> Outcome:
    container = app.state.container
    out, notice = io.StringIO(), io.StringIO()
    code = run(
        argv,
        CompanionDeviceStore(container.session_factory),
        container.auth,
        out,
        notice,
        stdin=io.StringIO(answer),
        zone=STOCKHOLM,
        **options,
    )
    return Outcome(code, notice.getvalue(), out.getvalue())


def waiting(app: FastAPI) -> tuple[str, str]:
    """A watch that has asked; returns its secret and code."""

    secret = new_secret()
    return secret, desk(app).request(secret, WATCH_LABEL).code


@pytest.mark.parametrize(
    "typed", ["BDFG-HJKL", "bdfghjkl", " bdfg hjkl ", "BDFG - HJKL", "b-d-f-g-h-j-k-l"]
)
def test_a_code_is_read_whatever_its_case_spaces_and_hyphens(typed: str) -> None:
    assert typed_code(typed) == "BDFG-HJKL"


@pytest.mark.parametrize("typed", ["", "BDFG-HJK", "BDFG-HJKLM", "ADFG-HJKL", "BDFG-HJK1", "ÅÄÖ"])
def test_text_that_cannot_be_a_code_is_none(typed: str) -> None:
    assert typed_code(typed) is None


@pytest.mark.integration
def test_open_says_until_when_in_the_owners_time_and_what_to_run(clock: MovableClock) -> None:
    app = companion_app()
    owner(app)
    until = clock.now.astimezone(STOCKHOLM)
    clock.now = clock.now.replace(minute=22)
    result = invoke(app, "open")
    assert result.code == 0
    expected = f"{until.replace(minute=32):%H:%M}"
    assert f"Parkoppling är öppen till {expected} (10 minuter)." in result.shown
    assert "approve <koden på klockan> --preset watch" in result.shown
    assert set(json.loads(result.printed)) == {"open_until"}
    english = invoke(app, "open", locale="en")
    assert f"Pairing is open until {expected} (10 minutes)." in english.shown


@pytest.mark.integration
def test_open_refuses_while_another_owner_has_the_window() -> None:
    app = companion_app()
    first, second = owner(app), owner(app, "second")
    assert invoke(app, "open", "--user-id", str(first)).code == 0
    refused = invoke(app, "open", "--user-id", str(second))
    assert (refused.code, refused.printed) == (1, "")
    assert "En annan ägare har parkopplingen öppen" in refused.shown


@pytest.mark.integration
@pytest.mark.parametrize("answer", ["ja\n", "JA", " yes \n"])
def test_approve_shows_who_asks_and_what_it_gets_before_a_yes_pairs_it(
    answer: str, clock: MovableClock
) -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    secret, code = waiting(app)
    clock.forward(seconds=40)
    result = invoke(app, "approve", code.lower(), "--preset", "watch", answer=answer)
    assert result.code == 0
    assert (
        'En enhet som kallar sig "Google Pixel Watch 5" bad om parkoppling för 40 sekunder sedan. '
        "Den får:"
    ) in result.shown
    for scope in PRESETS["watch"]:
        assert f"  - {scope}: " in result.shown
    assert "OBS" not in result.shown
    assert f"Godkänn bara om koden {code} syns just nu på klockan" in result.shown
    assert "Godkänn? [ja/NEJ]" in result.shown
    assert result.shown.index("Godkänn? [ja/NEJ]") < result.shown.index("Godkänd.")
    assert "Inloggningen gäller i 30 dagar" in result.shown
    document = json.loads(result.printed)
    assert document["approved"] is True
    assert document["scopes"] == sorted(PRESETS["watch"])
    # Nothing that lets someone else claim the pairing is printed.
    assert secret not in result.shown + result.printed
    assert devices(app).exchange(secret) is not None


@pytest.mark.integration
@pytest.mark.parametrize("answer", ["", "\n", "nej\n", "no\n", "j\n", "y\n", "jag vet inte\n"])
def test_every_answer_that_is_not_a_yes_rejects_the_device(answer: str) -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    secret, code = waiting(app)
    result = invoke(app, "approve", code, "--preset", "watch", answer=answer)
    assert result.code == 1
    assert "Avvisad. Inget har kopplats." in result.shown
    assert json.loads(result.printed) == {"approved": False}
    assert desk(app).status(secret) is None
    assert devices(app).exchange(secret) is None
    assert stored_counts(app) == (0, 0, 0)
    assert [(row.event, row.outcome) for row in audit_rows(app)][-1] == (
        "companion.pairing_rejected",
        "denied",
    )


@pytest.mark.integration
def test_other_waiting_devices_are_reported_as_unusual() -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    codes = [waiting(app)[1] for _ in range(3)]
    result = invoke(app, "approve", codes[0], "--preset", "watch")
    assert "OBS: 2 andra enheter väntar också. Det är ovanligt." in result.shown
    result = invoke(app, "approve", codes[1], "--preset", "watch", locale="en")
    assert "Note: one other device is also waiting. That is unusual." in result.shown
    # The others are counted, never listed: their codes are not shown.
    assert codes[2] not in result.shown


@pytest.mark.integration
def test_an_unknown_or_expired_code_asks_nothing(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    _secret, code = waiting(app)
    clock.forward(minutes=10)
    for typed in (code, "BBBB-BBBB", "hello"):
        result = invoke(app, "approve", typed, "--preset", "watch", answer="ja\n")
        assert (result.code, result.printed) == (1, "")
        assert result.shown == "Ingen väntande enhet har den koden. Börja om på klockan.\n"
    assert stored_counts(app)[1:] == (0, 0)


@pytest.mark.integration
def test_a_request_that_expires_while_the_owner_reads_is_not_approved(
    clock: MovableClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    _secret, code = waiting(app)

    def slow_yes(_self: io.StringIO, _size: int = -1) -> str:
        clock.forward(minutes=10)
        return "ja\n"

    class SlowOwner(io.StringIO):
        readline = slow_yes  # type: ignore[assignment]

    monkeypatch.setattr("sidekick.companion.cli.sys.stdin", SlowOwner())
    container = app.state.container
    out, notice = io.StringIO(), io.StringIO()
    argv = ["approve", code, "--preset", "watch"]
    store = CompanionDeviceStore(container.session_factory)
    assert run(argv, store, container.auth, out, notice) == 1
    assert "Ingen väntande enhet har den koden." in notice.getvalue()
    assert out.getvalue() == ""
    assert stored_counts(app)[1:] == (0, 0)


@pytest.mark.integration
@pytest.mark.parametrize(
    "choice",
    [
        [],
        ["--preset", "app"],
        ["--scope", "companion:tasks:read"],
        ["--preset", "watch", "--yes"],
        ["--preset", "watch", "--device-days", "91"],
        ["--preset", "watch", "--label", "bad\nlabel"],
    ],
)
def test_only_the_watch_preset_can_be_approved_and_nothing_skips_the_question(
    choice: list[str],
) -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    _secret, code = waiting(app)
    with pytest.raises(SystemExit) as exit_info:
        invoke(app, "approve", code, *choice, answer="ja\n")
    assert exit_info.value.code == 2
    # Wrong arguments decide nothing: the watch still waits.
    assert stored_counts(app) == (1, 0, 0)


@pytest.mark.integration
def test_the_label_and_lifetime_can_be_chosen_and_the_notice_is_in_english() -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    secret, code = waiting(app)
    result = invoke(
        app,
        "approve",
        *code.split("-"),
        "--preset",
        "watch",
        "--label",
        "Min klocka",
        "--device-days",
        "7",
        answer="yes\n",
        locale="en",
    )
    assert result.code == 0
    assert 'A device calling itself "Google Pixel Watch 5" asked to pair' in result.shown
    assert "If someone sent you the code, answer no." in result.shown
    assert "Its sign-in lasts 7 days" in result.shown
    assert "Godkänn" not in result.shown
    paired = devices(app).exchange(secret)
    assert paired is not None and paired.device.label == "Min klocka"


@pytest.mark.integration
def test_a_paired_watch_can_be_granted_the_preset_again_and_keeps_its_rights() -> None:
    app = companion_app()
    user_id = owner(app)
    desk(app).open(user_id)
    secret, code = waiting(app)
    invoke(app, "approve", code, "--preset", "watch", answer="ja\n")
    paired = devices(app).exchange(secret)
    assert paired is not None
    granted = invoke(app, "grant", "--device-id", str(paired.device.id), "--preset", "watch")
    assert json.loads(granted.printed)["scopes"] == sorted(PRESETS["watch"])
