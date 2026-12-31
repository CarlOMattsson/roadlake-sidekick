"""A watch asks to be paired and the owner approves it (ADR-005): mostly what must be refused.

The two routes are unauthenticated, so these tests are about what a stranger cannot do with them:
store anything outside the owner's window, learn anything about a request, get a credential without
the owner's approval, or stand in the way of `POST /pair`.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from sidekick.api.app import create_app
from sidekick.api.companion import (
    PAIR_REQUEST_BUDGET,
    PAIR_RESERVE_PER_MINUTE,
    PAIR_STATUS_BUDGET,
)
from sidekick.companion.cli import PRESETS
from sidekick.companion.pairing_requests import (
    CODE_ALPHABET,
    MAX_REQUESTS_PER_WINDOW,
    PairingRequestGone,
    PairingWindowFull,
    PairingWindowTaken,
)
from sidekick.shared.errors.core import RefusedError, SidekickError
from sidekick.shared.persistence.models import CompanionPairingRow, CompanionPairingWindowRow
from sidekick.shared.types import utc_now
from tests.db import count_statements, database_factory
from tests.support.companion import (
    _frozen_pairing_clock,  # noqa: F401  (a fixture)
    bearer,
    companion_app,
    create_task,
    devices,
    owner,
    paired_token,
)
from tests.support.companion_pairing import (
    PAIR,
    REQUESTS,
    STATUS,
    WATCH_LABEL,
    MovableClock,
    _clock,  # noqa: F401  (a fixture)
    approve,
    ask,
    audit_rows,
    claim,
    desk,
    new_secret,
    paired_watch,
    poll,
    shown,
    stored_counts,
)
from tests.support.license_support import watched
from tests.support.settings import make_settings
from tests.support.telemetry import CaptureTelemetry

pytestmark = pytest.mark.integration

NOTHING = (0, 0, 0)


def _at_once(*calls: Callable[[], Any]) -> list[Any]:
    """The results of the calls started together; a refusal is returned, not raised."""

    barrier = threading.Barrier(len(calls))
    results: list[Any] = []

    def run(call: Callable[[], Any]) -> None:
        barrier.wait()
        try:
            results.append(call())
        except SidekickError as error:
            results.append(error)

    threads = [threading.Thread(target=run, args=(call,)) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(results) == len(calls)
    return results


def test_a_watch_asks_is_approved_and_exchanges_its_own_secret(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        asked = ask(client, secret)
        assert asked.status_code == 201, asked.text
        assert asked.headers["cache-control"] == "no-store"
        assert asked.json() == {
            "api_version": "companion.v1",
            "code": asked.json()["code"],
            "expires_in_seconds": 600,
            "interval_seconds": 5,
        }
        code = asked.json()["code"]
        assert len(code) == 9 and code[4] == "-"
        assert set(code.replace("-", "")) <= set(CODE_ALPHABET)

        clock.forward(seconds=40)
        waiting = poll(client, secret)
        assert waiting.status_code == 200
        assert waiting.headers["cache-control"] == "no-store"
        assert waiting.json() == {
            "api_version": "companion.v1",
            "status": "pending",
            "expires_in_seconds": 560,
            "interval_seconds": 5,
        }
        pending = shown(app, user_id, code)
        assert (pending.label, pending.waited_seconds, pending.others_waiting) == (
            WATCH_LABEL,
            40,
            0,
        )
        approve(app, user_id, code, device_lifetime_days=14)
        approved = poll(client, secret)
        # Approval starts a fresh claim period, and the answer still holds no credential.
        assert approved.json() == {
            "api_version": "companion.v1",
            "status": "approved",
            "expires_in_seconds": 600,
            "interval_seconds": 5,
        }
        paired = claim(client, secret)
        assert paired.status_code == 201, paired.text
        device = paired.json()["device"]
        assert device["label"] == WATCH_LABEL
        assert device["scopes"] == sorted(PRESETS["watch"])
        token = paired.json()["access_token"]
        assert client.get("/companion/v1/work/today", headers=bearer(token)).status_code == 200
        # Claimed: the status and a second exchange answer as if the secret never existed.
        assert poll(client, secret).status_code == 401
        assert claim(client, secret).status_code == 401
    assert [(row.event, row.outcome) for row in audit_rows(app)] == [
        ("companion.pairing_opened", "success"),
        ("companion.pairing_approved", "success"),
        ("companion.device_paired", "success"),
    ]


def test_without_an_open_window_nothing_is_stored(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)

    def refused() -> None:
        with TestClient(app) as client:
            response = ask(client, new_secret())
        assert response.status_code == 409, response.text
        assert (response.json()["code"], response.json()["reason"]) == (
            "conflict",
            "pairing_closed",
        )
        assert stored_counts(app) == NOTHING

    refused()  # never opened
    desk(app).open(user_id)
    clock.forward(minutes=10)
    refused()  # expired, on the second
    with app.state.container.session_factory.begin() as session:
        window = session.scalar(select(CompanionPairingWindowRow))
        assert window is not None
        window.opened_at, window.expires_at, window.closed_at = (
            clock.now,
            clock.now.replace(microsecond=1),
            clock.now,
        )
    refused()  # closed


def test_the_routes_are_absent_with_the_companion_off() -> None:
    app = create_app(make_settings(), database_factory())
    desk(app).open(owner(app))
    with TestClient(app) as client:
        assert ask(client, new_secret()).status_code == 404
        assert poll(client, new_secret()).status_code == 404
    assert stored_counts(app) == NOTHING


@pytest.mark.parametrize(
    "extra",
    [
        {"scopes": ["companion:tasks:read"]},
        {"preset": "app"},
        {"user_id": "00000000-0000-4000-8000-000000000001"},
    ],
)
def test_a_request_cannot_name_rights_or_an_owner(extra: dict[str, Any]) -> None:
    app = companion_app()
    desk(app).open(owner(app))
    with TestClient(app) as client:
        body = {"pairing_secret": new_secret(), "label": WATCH_LABEL, **extra}
        assert client.post(REQUESTS, json=body).status_code == 422
        status = {"pairing_secret": new_secret(), **extra}
        assert client.post(STATUS, json=status).status_code == 422
    assert stored_counts(app) == NOTHING


@pytest.mark.parametrize(
    "label",
    [
        "",
        " ",
        " Watch",
        "Watch ",
        "W" * 41,
        "Watch\n",
        "Watch\x1b[2J",
        "Watch\x00",
        "Watch\u202eevil",
        "Wätch",
        'Watch" approved',
        "Watch\u00a05",
    ],
)
def test_a_label_that_could_mislead_in_a_terminal_is_refused_and_not_echoed(label: str) -> None:
    app = companion_app()
    desk(app).open(owner(app))
    with TestClient(app) as client:
        response = ask(client, new_secret(), label)
    assert response.status_code == 422
    assert "Watch" not in response.text and "evil" not in response.text
    assert stored_counts(app) == NOTHING


@pytest.mark.parametrize(
    "secret",
    [
        "rspair_" + "A" * 42,
        "rspair_" + "A" * 44,
        "rspair_" + "A" * 42 + "!",
        "rspair_" + "A" * 43 + "\n",
        "rsc_" + "A" * 46,
        "A" * 50,
        "",
    ],
)
def test_a_malformed_secret_is_refused_by_both_routes_and_not_echoed(secret: str) -> None:
    app = companion_app()
    desk(app).open(owner(app))
    with TestClient(app) as client:
        for response in (ask(client, secret), poll(client, secret)):
            assert response.status_code == 422
            assert "AAAA" not in response.text
    assert stored_counts(app) == NOTHING


def test_an_oversized_or_non_json_body_is_refused() -> None:
    app = companion_app()
    desk(app).open(owner(app))
    with TestClient(app) as client:
        for path in (REQUESTS, STATUS):
            big = client.post(
                path,
                content=b'{"pairing_secret": "' + b"x" * 2000 + b'"}',
                headers={"Content-Type": "application/json"},
            )
            assert big.status_code == 413
            assert client.post(path, data={"pairing_secret": new_secret()}).status_code == 415


def test_pair_refuses_a_secret_that_is_pending_rejected_or_expired(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    pending, rejected, expired = new_secret(), new_secret(), new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        ask(client, pending)
        code = ask(client, rejected).json()["code"]
        assert claim(client, pending).status_code == 401
        assert desk(app).reject(user_id, shown(app, user_id, code))
        assert claim(client, rejected).status_code == 401
        assert poll(client, rejected).status_code == 401
        # Approved, but the claim period has passed.
        approve(app, user_id, ask(client, expired).json()["code"])
        clock.forward(minutes=10)
        assert poll(client, expired).status_code == 401
        assert claim(client, expired).status_code == 401
    assert stored_counts(app)[2] == 0


def test_status_answers_every_unusable_secret_alike(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    expired = new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        ask(client, expired)
        clock.forward(minutes=9, seconds=59)
        assert poll(client, expired).json()["expires_in_seconds"] == 1
        clock.forward(seconds=1)
        answers = [poll(client, expired).json(), poll(client, new_secret()).json()]
    for answer in answers:
        answer.pop("correlation_id")
    assert answers[0] == answers[1]
    assert answers[0]["code"] == "pairing_invalid"


def test_the_same_secret_gets_the_same_code_and_one_row(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        first = ask(client, secret)
        clock.forward(seconds=30)
        again = ask(client, secret, "Another name")
        assert again.status_code == 201
        assert again.json()["code"] == first.json()["code"]
        assert again.json()["expires_in_seconds"] == 570
        assert stored_counts(app) == (1, 0, 0)
        # The first name stands: a repeat changes nothing that the owner is shown.
        assert shown(app, user_id, first.json()["code"]).label == WATCH_LABEL


def test_a_claimed_secret_cannot_ask_again_in_a_new_window() -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        approve(app, user_id, ask(client, secret).json()["code"])
        assert claim(client, secret).status_code == 201
        desk(app).open(user_id)
        refused = ask(client, secret)
        assert (refused.status_code, refused.json()["code"]) == (401, "pairing_invalid")
    assert stored_counts(app) == (0, 1, 1)


def test_a_code_that_collides_is_refused_and_a_new_secret_works(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = companion_app()
    service = desk(app)
    service.open(owner(app))
    with TestClient(app) as client:
        with monkeypatch.context() as collision:
            collision.setattr(type(service), "_code_for", lambda _self, _secret: "BBBB-BBBB")
            assert ask(client, new_secret()).status_code == 201
            refused = ask(client, new_secret())
            assert (refused.status_code, refused.json()["code"]) == (401, "pairing_invalid")
        assert ask(client, new_secret()).status_code == 201
    assert stored_counts(app) == (2, 0, 0)


def test_two_claims_at_once_give_one_device_and_two_approvals_one_pairing() -> None:
    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    secret = new_secret()
    service.open(user_id)
    pending = shown(app, user_id, service.request(secret, WATCH_LABEL).code)

    def approve_it() -> Any:
        return service.approve(user_id, pending, scopes=PRESETS["watch"])

    approvals = _at_once(*[approve_it] * 4)
    assert sum(isinstance(item, PairingRequestGone) for item in approvals) == 3
    assert stored_counts(app) == (1, 1, 0)

    claims = _at_once(*[lambda: devices(app).exchange(secret)] * 4)
    assert sum(item is not None for item in claims) == 1
    assert stored_counts(app) == (1, 1, 1)


def test_an_approval_at_the_moment_of_expiry_leaves_no_pairing(clock: MovableClock) -> None:
    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    service.open(user_id)
    pending = shown(app, user_id, service.request(new_secret(), WATCH_LABEL).code)
    clock.forward(minutes=10)
    with pytest.raises(PairingRequestGone):
        service.approve(user_id, pending, scopes=PRESETS["watch"])
    assert stored_counts(app) == (1, 0, 0)
    assert service.preview(user_id, pending.code) is None


def test_an_approval_one_second_before_expiry_gives_ten_minutes_to_claim(
    clock: MovableClock,
) -> None:
    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    secret = new_secret()
    service.open(user_id)
    code = service.request(secret, WATCH_LABEL).code
    clock.forward(minutes=9, seconds=59)
    # The request has outlived its window by now; only creating one needs the window.
    approve(app, user_id, code)
    clock.forward(minutes=9, seconds=59)
    status = service.status(secret)
    assert status is not None and status.status == "approved"
    assert devices(app).exchange(secret) is not None


def test_approving_one_device_forgets_the_others_and_closes_the_window() -> None:
    app = companion_app()
    user_id = owner(app)
    mine, other = new_secret(), new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        code = ask(client, mine).json()["code"]
        ask(client, other)
        assert shown(app, user_id, code).others_waiting == 1
        approve(app, user_id, code)
        assert poll(client, mine).json()["status"] == "approved"
        assert poll(client, other).status_code == 401
        assert ask(client, new_secret()).status_code == 409
    assert stored_counts(app) == (1, 1, 0)


def test_only_the_device_whose_code_was_typed_is_paired_when_names_are_equal() -> None:
    app = companion_app()
    user_id = owner(app)
    attacker, mine = new_secret(), new_secret()
    with TestClient(app) as client:
        desk(app).open(user_id)
        ask(client, attacker)
        approve(app, user_id, ask(client, mine).json()["code"])
        assert claim(client, attacker).status_code == 401
        assert claim(client, mine).status_code == 201
    assert len(devices(app).list_devices(user_id)) == 1


def test_an_approval_is_bound_to_the_request_the_owner_was_shown() -> None:
    """The window was opened again while the owner was reading: the approval must not fall on a
    request the owner never saw, not even one with the same secret and so the same code."""

    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    secret = new_secret()
    service.open(user_id)
    seen = shown(app, user_id, service.request(secret, WATCH_LABEL).code)
    service.open(user_id)
    assert service.request(secret, "Other name").code == seen.code
    with pytest.raises(PairingRequestGone):
        service.approve(user_id, seen, scopes=PRESETS["watch"])
    assert not service.reject(user_id, seen)
    assert stored_counts(app) == (1, 0, 0)


def test_opening_again_forgets_every_request() -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    desk(app).open(user_id)
    desk(app).request(secret, WATCH_LABEL)
    desk(app).open(user_id)
    assert desk(app).status(secret) is None
    assert stored_counts(app) == NOTHING


def test_the_fifty_first_request_is_refused_also_when_they_arrive_together(
    clock: MovableClock,
) -> None:
    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    service.open(user_id)
    for _ in range(MAX_REQUESTS_PER_WINDOW - 2):
        service.request(new_secret(), WATCH_LABEL)
    results = _at_once(*[lambda: service.request(new_secret(), WATCH_LABEL)] * 4)
    assert sum(isinstance(item, PairingWindowFull) for item in results) == 2
    assert stored_counts(app) == (MAX_REQUESTS_PER_WINDOW, 0, 0)
    clock.forward(minutes=4)
    with TestClient(app) as client:
        refused = ask(client, new_secret())
    assert (refused.status_code, refused.json()["code"]) == (429, "rate_limited")
    assert refused.headers["retry-after"] == "360"
    assert stored_counts(app) == (MAX_REQUESTS_PER_WINDOW, 0, 0)


@pytest.mark.usefixtures("frozen_pairing_clock")
def test_spent_request_and_status_budgets_refuse_before_any_sql_and_leave_pair_alone() -> None:
    app = companion_app()
    user_id = owner(app)
    ticket = devices(app).create_pairing(user_id, "Samsung")
    with TestClient(app) as client:
        for call, (per_client, _all, reserve) in (
            (ask, PAIR_REQUEST_BUDGET),
            (poll, PAIR_STATUS_BUDGET),
        ):
            admitted = per_client + reserve
            statuses = [call(client, new_secret()).status_code for _ in range(admitted)]
            assert 429 not in statuses
            with count_statements(app.state.container.session_factory) as statements:
                refused = call(client, new_secret())
            assert refused.status_code == 429
            assert int(refused.headers["retry-after"]) >= 1
            assert statements == []
        # Behind a tunnel every visitor has this address, and the phone still pairs.
        assert claim(client, ticket.secret).status_code == 201


@pytest.mark.usefixtures("frozen_pairing_clock")
def test_a_waiting_watch_polls_freely_but_not_faster_than_twenty_a_minute() -> None:
    app = companion_app()
    desk(app).open(owner(app))
    secret = new_secret()
    with TestClient(app) as client:
        ask(client, secret)
        statuses = [poll(client, secret) for _ in range(21)]
    assert [item.status_code for item in statuses[:20]] == [200] * 20
    assert statuses[20].status_code == 429
    assert 1 <= int(statuses[20].headers["retry-after"]) <= 3


def _from_address(app: Any, number: int, path: str, body: dict[str, str]) -> int:
    client = TestClient(app, client=(f"10.0.{number // 256}.{number % 256}", 4000))
    return client.post(path, json={"pairing_secret": new_secret(), **body}).status_code


@pytest.mark.usefixtures("frozen_pairing_clock")
@pytest.mark.parametrize(
    ("path", "body", "answer", "reserve"),
    [
        (PAIR, {}, 401, PAIR_RESERVE_PER_MINUTE),
        (REQUESTS, {"label": WATCH_LABEL}, 409, PAIR_REQUEST_BUDGET[2]),
        (STATUS, {}, 401, PAIR_STATUS_BUDGET[2]),
    ],
)
def test_many_addresses_meet_a_limit_for_all_that_a_paired_device_never_meets(
    path: str, body: dict[str, str], answer: int, reserve: int
) -> None:
    app = companion_app()
    user_id = owner(app)
    admitted = 300 + reserve
    with TestClient(app) as client:
        token = paired_token(client, app, user_id)
        statuses = [_from_address(app, n, path, body) for n in range(admitted)]
        assert statuses == [answer] * admitted
        with count_statements(app.state.container.session_factory) as statements:
            assert _from_address(app, admitted, path, body) == 429
        assert statements == []
        assert client.get("/companion/v1/work/today", headers=bearer(token)).status_code == 200


@pytest.mark.usefixtures("frozen_pairing_clock")
def test_right_codes_do_not_count_towards_the_limit_for_all() -> None:
    app = companion_app()
    user_id = owner(app)
    with TestClient(app):
        for number in range(40):
            phone = TestClient(app, client=(f"203.0.113.{number}", 4000))
            assert paired_token(phone, app, user_id)
        statuses = [_from_address(app, n, PAIR, {}) for n in range(300)]
    assert statuses == [401] * 300


def test_a_disabled_owner_gets_no_device_at_any_step() -> None:
    app = companion_app()
    user_id = owner(app)
    auth = app.state.container.auth
    service = desk(app)
    claimed = new_secret()
    service.open(user_id)
    approve(app, user_id, service.request(claimed, WATCH_LABEL).code)
    service.open(user_id)
    pending = shown(app, user_id, service.request(new_secret(), WATCH_LABEL).code)
    auth.disable_user(user_id)
    with pytest.raises(RefusedError):
        service.approve(user_id, pending, scopes=PRESETS["watch"])
    with pytest.raises(RefusedError):
        service.open(user_id)
    assert devices(app).exchange(claimed) is None
    with TestClient(app) as client:
        assert ask(client, new_secret()).status_code == 409
    assert stored_counts(app) == (1, 1, 0)


def test_a_disabled_owners_approved_request_is_not_called_claimable() -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    desk(app).open(user_id)
    approve(app, user_id, desk(app).request(secret, WATCH_LABEL).code)
    app.state.container.auth.disable_user(user_id)
    assert desk(app).status(secret) is None


def test_a_second_owner_cannot_open_over_or_decide_in_the_first_ones_window(
    clock: MovableClock,
) -> None:
    app = companion_app()
    first, second = owner(app), owner(app, "second")
    service = desk(app)
    service.open(first)
    pending = shown(app, first, service.request(new_secret(), WATCH_LABEL).code)
    with pytest.raises(PairingWindowTaken):
        service.open(second)
    assert service.preview(second, pending.code) is None
    with pytest.raises(PairingRequestGone):
        service.approve(second, pending, scopes=PRESETS["watch"])
    assert not service.reject(second, pending)
    # The refused attempts changed nothing for the first owner.
    assert shown(app, first, pending.code) == pending
    clock.forward(minutes=10)
    service.open(second)
    assert service.preview(first, pending.code) is None


def test_two_owners_opening_at_once_for_the_first_time_give_one_window() -> None:
    app = companion_app()
    first, second = owner(app), owner(app, "second")
    results = _at_once(lambda: desk(app).open(first), lambda: desk(app).open(second))
    assert sum(isinstance(item, PairingWindowTaken) for item in results) == 1


def test_a_watch_reads_today_moves_ticks_and_shops_and_is_refused_everything_else() -> None:
    app = companion_app()
    user_id = owner(app)
    task = create_task(app, user_id, due_at=utc_now())
    with TestClient(app) as client:
        token = paired_watch(client, app, user_id)

        def status(method: str, path: str, body: dict[str, Any] | None = None) -> int:
            headers = {**bearer(token), "Idempotency-Key": f"watch-{method}-{path}"[:100]}
            return client.request(
                method, f"/companion/v1{path}", headers=headers, json=body
            ).status_code

        today = client.get("/companion/v1/work/today", headers=bearer(token))
        assert [item["id"] for item in today.json()["items"]] == [str(task.id)]
        assert status("GET", "/shopping/lists") == 200
        for path in (
            "/work/agenda",
            "/work/hierarchy",
            f"/tasks/{task.id}",
            f"/tasks/{task.id}/steps",
            f"/tasks/{task.id}/contacts",
            f"/tasks/{task.id}/external-references",
            f"/projects/{task.id}",
            f"/domains/{task.id}",
            f"/processes/{task.id}",
            "/journal/days/2026-12-11",
            "/journal/entries",
            f"/journal/photos/{task.id}",
            "/start",
            "/suggestions",
            "/license",
            "/reminders/pending",
        ):
            assert status("GET", path) == 403, path
        assert status("POST", "/tasks", {"title": "Nej"}) == 403
        trash = f"/tasks/{task.id}/trash"
        assert status("POST", trash, {"version": task.version}) == 403
        assert status("PUT", "/license", {"key": "x" * 40}) == 403
        endpoint = {"endpoint": "https://ntfy.sh/upAbcdefgh123"}
        assert status("PUT", "/push/subscription", endpoint) == 403
        # Its trash list holds Shopping items only, so a trashed Task never shows there.
        listed = client.get("/companion/v1/trash", headers=bearer(token))
        assert listed.status_code == 200 and listed.json()["items"] == []
        # Moving and ticking answer with a receipt: no title comes back to a device that may not
        # read Tasks.
        version = task.version
        for action, body in (("reschedule", {"day": "2099-01-02"}), ("complete", {})):
            done = client.post(
                f"/companion/v1/tasks/{task.id}/{action}",
                headers={**bearer(token), "Idempotency-Key": f"watch-{action}-1"},
                json={"version": version, **body},
            )
            assert done.status_code == 200, done.text
            assert set(done.json()) == {"ok", "id", "version", "status"}
            version = done.json()["version"]
        assert client.post("/mcp/", headers=bearer(token), json={}).status_code == 401
        # Revoked: the next call is refused.
        (device,) = devices(app).list_devices(user_id)
        assert devices(app).revoke_device(user_id, device.id)
        assert status("GET", "/work/today") == 401
    assert app.state.container.auth.verify_personal_token(token) is None


def test_no_log_audit_metric_or_refusal_carries_the_secret_code_or_label(
    caplog: pytest.LogCaptureFixture,
) -> None:
    telemetry = CaptureTelemetry()
    settings = make_settings().model_copy(update={"companion_enabled": True})
    app = create_app(settings, database_factory(), telemetry)
    user_id = owner(app)
    secret, lost = new_secret(), new_secret()
    bodies: list[str] = []
    with watched(caplog), TestClient(app) as client:
        bodies.append(ask(client, secret).text)
        desk(app).open(user_id)
        code = ask(client, secret).json()["code"]
        lost_code = ask(client, lost).json()["code"]
        poll(client, secret)
        bodies.append(poll(client, new_secret()).text)
        assert desk(app).reject(user_id, shown(app, user_id, lost_code))
        bodies.append(poll(client, lost).text)
        approve(app, user_id, code)
        bodies.append(poll(client, secret).text)
        token = claim(client, secret).json()["access_token"]
        bodies.append(ask(client, secret).text)
    records = [item for item in caplog.records if not item.name.startswith(("httpx", "httpcore"))]
    operations = {getattr(item, "companion_operation", None) for item in records}
    assert {"device.pair_request", "device.pair_status"} <= operations
    audit = [
        [str(getattr(row, column.key)) for column in row.__table__.columns]
        for row in audit_rows(app)
    ]
    assert ["companion.pairing_rejected", "denied"] in [row[2:4] for row in audit]
    haystack = "\n".join(
        [
            *(f"{item.getMessage()} {item.__dict__}" for item in records),
            repr(telemetry.records),
            repr(audit),
            *bodies,
        ]
    )
    for forbidden in (secret, lost, code, lost_code, WATCH_LABEL, token):
        assert forbidden not in haystack
        assert forbidden.replace("-", "") not in haystack


def test_the_database_holds_neither_the_secret_nor_the_code() -> None:
    app = companion_app()
    user_id = owner(app)
    secret = new_secret()
    desk(app).open(user_id)
    code = desk(app).request(secret, WATCH_LABEL).code
    approve(app, user_id, code)
    with app.state.container.session_factory() as session:
        stored = "\n".join(
            row
            for table in (
                "companion_pairing_window",
                "companion_pairing_requests",
                "companion_pairings",
                "audit_events",
            )
            for row in session.scalars(text(f"SELECT t::text FROM sidekick.{table} t"))  # noqa: S608
        )
        pairing = session.scalar(select(CompanionPairingRow))
    assert pairing is not None and pairing.secret_digest in stored
    for forbidden in (secret, secret.removeprefix("rspair_"), code, code.replace("-", "")):
        assert forbidden not in stored


def test_the_owner_can_name_the_device_and_bad_choices_write_nothing() -> None:
    app = companion_app()
    user_id = owner(app)
    service = desk(app)
    secret = new_secret()
    service.open(user_id)
    pending = shown(app, user_id, service.request(secret, WATCH_LABEL).code)
    for choice in (
        {"scopes": frozenset()},
        {"scopes": {"tasks:write"}},
        {"scopes": PRESETS["watch"], "device_lifetime_days": 91},
        {"scopes": PRESETS["watch"], "label": "bad\nlabel"},
    ):
        with pytest.raises(ValueError):
            service.approve(user_id, pending, **choice)  # type: ignore[arg-type]  # pyright: ignore[reportArgumentType]
    assert stored_counts(app) == (1, 0, 0)
    service.approve(user_id, pending, scopes=PRESETS["watch"], label="Min klocka på armen")
    paired = devices(app).exchange(secret)
    assert paired is not None and paired.device.label == "Min klocka på armen"


def test_the_pairing_paths_take_post_only() -> None:
    app = companion_app()
    with TestClient(app) as client:
        for path in (REQUESTS, STATUS, PAIR):
            assert client.get(path).status_code in (404, 405)
            assert client.delete(path).status_code in (404, 405)
        assert client.post(f"{STATUS}/BDFG-HJKL", json={}).status_code == 404
