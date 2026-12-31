"""Signing a browser in and out, and what its cookie does not open."""

from __future__ import annotations

import io
import json
import logging
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from sidekick.companion import cli
from sidekick.companion.browser_cli import WebAccess
from sidekick.companion.persistence import CompanionDeviceStore
from sidekick.connections.service import ConnectionService
from sidekick.shared.auth import MCP_SCOPES, WEB_SCOPES
from sidekick.shared.errors import NotFoundError, PermissionDeniedError
from sidekick.shared.types import Actor
from sidekick.web.session import sign_in_budget
from tests.support.companion import bearer, companion_app, paired_token
from tests.support.web import (
    COOKIE,
    ORIGIN,
    WRITE_HEADERS,
    browser,
    sign_in,
    sign_in_code,
    tool,
    web_app,
    web_app_beside,
    web_owner,
)

pytestmark = pytest.mark.integration

_MCP_HEADERS = {"Accept": "application/json, text/event-stream"}
_MCP_LIST = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}


def _sql(app: Any, statement: str, **values: Any) -> list[tuple[Any, ...]]:
    def run(session: Any) -> list[tuple[Any, ...]]:
        result = session.execute(text(statement), values)
        return [tuple(row) for row in result] if result.returns_rows else []

    return app.state.container.tasks.store.transaction(run)


def _freeze_sign_in_budget(app: Any) -> None:
    """Nothing refills during the test, so how long it takes never changes what is refused."""

    app.state.web_sign_in_budget = sign_in_budget(lambda: 0.0)


def _enter(client: TestClient, code: str) -> Any:
    return client.post("/session", headers=WRITE_HEADERS, json={"code": code})


def _without_correlation(response: Any) -> dict[str, Any]:
    body = dict(response.json())
    body.pop("correlation_id", None)
    return body


def test_signing_in_again_ends_the_session_the_cookie_carried() -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client, browser(app) as elsewhere, browser(app) as copy:
        sign_in(elsewhere, app, user_id)
        earlier = sign_in(client, app, user_id)
        # A code that does not work changes nothing.
        assert _enter(client, "BBBB-BBBB-BBBB").status_code == 401
        assert client.get("/session").status_code == 200
        later = sign_in(client, app, user_id)
        assert later != earlier
        copy.cookies.set(COOKIE, earlier)
        assert copy.get("/session").status_code == 401
        assert client.get("/session").status_code == 200
        assert elsewhere.get("/session").status_code == 200
        assert len(app.state.container.auth.list_web_sessions(user_id)) == 3
        assert (
            sum(
                item.revoked_at is None
                for item in app.state.container.auth.list_web_sessions(user_id)
            )
            == 2
        )


def test_the_page_is_told_the_owners_zone_and_language() -> None:
    app = web_app(owner_timezone="Pacific/Auckland", mcp_app_locale="en")
    user_id = web_owner(app)
    with browser(app) as client:
        entered = _enter(client, sign_in_code(app, user_id))
        for answer in (entered, client.get("/session")):
            body = answer.json()
            assert (body["timezone"], body["locale"]) == ("Pacific/Auckland", "en")
        client.cookies.clear()
        refused = client.get("/session")
        assert refused.status_code == 401 and "timezone" not in refused.json()


# --- the code -----------------------------------------------------------------------------------


def test_a_code_signs_one_browser_in_once() -> None:
    app = web_app()
    user_id = web_owner(app)
    code = sign_in_code(app, user_id)
    with browser(app) as client, browser(app) as other:
        assert client.get("/session").status_code == 401
        # As a person may type it: lower case, spaces for hyphens.
        signed = _enter(client, f" {code.lower().replace('-', ' ')} ")
        assert signed.status_code == 200 and signed.json()["signed_in"] is True
        replayed = _enter(other, code)
        assert replayed.status_code == 401 and "set-cookie" not in replayed.headers
        assert client.get("/session").status_code == 200
    assert len(_sql(app, "SELECT 1 FROM sidekick.personal_access_tokens")) == 1


def test_an_unknown_expired_used_or_replaced_code_gets_the_same_answer() -> None:
    app = web_app()
    user_id = web_owner(app)
    replaced = sign_in_code(app, user_id)
    expired = sign_in_code(app, user_id)
    with browser(app) as client:
        refusals = [_enter(client, "BCDF-BCDF-BCDF"), _enter(client, replaced)]
        _sql(
            app,
            "UPDATE sidekick.personal_access_tokens SET expires_at = now() - interval '1 second' "
            "WHERE revoked_at IS NULL",
        )
        refusals.append(_enter(client, expired))
        used = sign_in_code(app, user_id)
        assert _enter(client, used).status_code == 200
        client.cookies.clear()
        refusals += [_enter(client, used), _enter(client, "nonsense")]
    assert {response.status_code for response in refusals} == {401}
    first = _without_correlation(refusals[0])
    assert all(_without_correlation(response) == first for response in refusals)


def test_a_disabled_owner_can_neither_sign_in_nor_stay_signed_in() -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client, browser(app) as other:
        sign_in(client, app, user_id)
        code = sign_in_code(app, user_id)
        app.state.container.auth.disable_user(user_id)
        assert client.get("/session").status_code == 401
        assert _enter(other, code).status_code == 401


def test_guessing_is_limited() -> None:
    app = web_app()
    user_id = web_owner(app)
    _freeze_sign_in_budget(app)
    with browser(app) as client:
        answers = [_enter(client, "BCDF-BCDF-BCDF") for _ in range(8)]
        assert [answer.status_code for answer in answers] == [401] * 7 + [429]
        assert int(answers[-1].headers["retry-after"]) >= 1
        # The limit also holds for a right code, so a guess cannot be told from a refusal.
        assert _enter(client, sign_in_code(app, user_id)).status_code == 429


PROXY = "172.18.0.1"


def _guess(client: TestClient, forwarded: str) -> int:
    headers = {**WRITE_HEADERS, "X-Forwarded-For": forwarded}
    return client.post("/session", headers=headers, json={"code": "BCDF-BCDF-BCDF"}).status_code


def _from(app: Any, peer: str) -> TestClient:
    return TestClient(app, base_url=ORIGIN, client=(peer, 50000))


def test_behind_a_trusted_proxy_each_visitor_has_its_own_limit() -> None:
    app = web_app(web_trusted_proxies=PROXY)
    user_id = web_owner(app)
    _freeze_sign_in_budget(app)
    with _from(app, PROXY) as proxy:
        assert [_guess(proxy, "203.0.113.7") for _ in range(8)] == [401] * 7 + [429]
        # What a visitor puts in the header itself stands to the left of what the proxy adds.
        assert _guess(proxy, "198.51.100.9, 203.0.113.7") == 429
        headers = {**WRITE_HEADERS, "X-Forwarded-For": "203.0.113.8"}
        code = sign_in_code(app, user_id)
        assert proxy.post("/session", headers=headers, json={"code": code}).status_code == 200


@pytest.mark.parametrize("trusted", ["", PROXY])
def test_a_forged_header_from_another_peer_changes_nothing(trusted: str) -> None:
    app = web_app(web_trusted_proxies=trusted)
    web_owner(app)
    _freeze_sign_in_budget(app)
    with _from(app, "172.18.0.9") as client:
        answers = [_guess(client, f"203.0.113.{number}") for number in range(8)]
    assert answers == [401] * 7 + [429]


def test_many_addresses_behind_a_trusted_proxy_still_meet_a_limit_for_all() -> None:
    app = web_app(web_trusted_proxies=PROXY)
    web_owner(app)
    _freeze_sign_in_budget(app)
    with _from(app, PROXY) as proxy:
        answers = [_guess(proxy, f"203.0.113.{number}") for number in range(40)]
    # The 30 for all addresses and the reserve of 2.
    assert answers == [401] * 32 + [429] * 8


def test_a_forwarded_value_that_is_no_address_is_not_counted_on_its_own() -> None:
    app = web_app(web_trusted_proxies=PROXY)
    web_owner(app)
    _freeze_sign_in_budget(app)
    with _from(app, PROXY) as proxy:
        answers = [_guess(proxy, f"visitor-{number}") for number in range(4)]
        # Counted as the proxy's own address, with the requests that forward nothing.
        answers += [_enter(proxy, "BCDF-BCDF-BCDF").status_code for _ in range(4)]
    assert answers == [401] * 7 + [429]


# --- the cookie ---------------------------------------------------------------------------------


def test_the_cookie_is_http_only_strict_and_stored_as_a_digest() -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client:
        response = _enter(client, sign_in_code(app, user_id))
        token = client.cookies[COOKIE]
    header = response.headers["set-cookie"]
    parts = {part.strip().lower() for part in header.split(";")}
    assert {"httponly", "samesite=strict", "path=/", "max-age=2592000"} <= parts
    assert "secure" not in parts and "domain" not in header.lower()
    assert token not in response.text
    stored = _sql(app, "SELECT token_digest, purpose, scopes FROM sidekick.personal_access_tokens")
    assert stored == [(app.state.container.auth.digest(token), "web", sorted(WEB_SCOPES))]


def test_over_https_the_cookie_is_secure_and_bound_to_the_host() -> None:
    origin = "https://box.tail1234.ts.net:8444"
    app = web_app(web_origins=origin)
    user_id = web_owner(app)
    with browser(app, origin) as client:
        headers = {**WRITE_HEADERS, "Origin": origin}
        response = client.post(
            "/session", headers=headers, json={"code": sign_in_code(app, user_id)}
        )
        assert response.status_code == 200
        header = response.headers["set-cookie"]
        assert header.startswith("__Host-sidekick=")
        assert {"secure", "httponly"} <= {part.strip().lower() for part in header.split(";")}
        assert client.get("/session").status_code == 200
        # The name a plain page on this computer would get does not sign in here.
        client.cookies.set(COOKIE, client.cookies.pop("__Host-sidekick"))
        assert client.get("/session").status_code == 401


# --- the end of a session -----------------------------------------------------------------------


def test_signing_out_ends_the_session_for_a_kept_cookie_too() -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client:
        token = sign_in(client, app, user_id)
        response = client.delete("/session", headers=WRITE_HEADERS)
        assert response.status_code == 204 and "max-age=0" in response.headers["set-cookie"].lower()
        client.cookies.set(COOKIE, token)
        assert client.get("/session").status_code == 401
        assert tool(client, "list_tasks", {})[0] == 401


@pytest.mark.parametrize(
    "ending",
    [
        "UPDATE sidekick.personal_access_tokens SET revoked_at = now()",
        "UPDATE sidekick.personal_access_tokens SET expires_at = now() - interval '1 second'",
        "UPDATE sidekick.personal_access_tokens SET last_used_at = now() - interval '7 days'",
    ],
)
def test_a_revoked_expired_or_idle_session_stops_at_the_next_request(ending: str) -> None:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client:
        sign_in(client, app, user_id)
        assert tool(client, "list_tasks", {})[0] == 200
        _sql(app, ending)
        assert client.get("/session").status_code == 401
        assert tool(client, "list_tasks", {})[0] == 401


def test_the_list_of_connections_shows_and_revokes_a_browser() -> None:
    app = web_app()
    user_id = web_owner(app)
    connections: ConnectionService = app.state.container.connections
    owner = Actor(user_id, frozenset({"license:write"}))
    with browser(app) as client:
        sign_in(client, app, user_id)
        # A code that nobody has used yet is not a connection.
        sign_in_code(app, user_id, "Another")
        (listed,) = connections.list_connections(owner).items
        assert (listed.kind, listed.label, listed.status) == ("browser", "Laptop", "active")
        assert listed.expires_at is not None and listed.last_used_at is not None
        assert listed.expires_at - listed.last_used_at == timedelta(days=7)
        with pytest.raises(NotFoundError):
            connections.revoke(owner, "personal_token", listed.id)
        with pytest.raises(PermissionDeniedError):
            connections.revoke(
                Actor(user_id, frozenset(MCP_SCOPES) - {"license:write"}), "browser", listed.id
            )
        stranger = Actor(web_owner(app, "stranger"), frozenset({"license:write"}))
        with pytest.raises(NotFoundError):
            connections.revoke(stranger, "browser", listed.id)
        assert client.get("/session").status_code == 200
        assert connections.revoke(owner, "browser", listed.id).connection.status == "revoked"
        assert client.get("/session").status_code == 401


# --- one credential, one door -------------------------------------------------------------------


def test_a_browser_session_and_an_unused_code_open_nothing_else() -> None:
    api = companion_app()
    web = web_app_beside()
    user_id = web_owner(web)
    with browser(web) as client:
        token = sign_in(client, web, user_id)
    code = sign_in_code(web, user_id).replace("-", "")
    auth = web.state.container.auth
    for secret in (token, code):
        assert auth.verify_personal_token(secret) is None
        assert auth.verify_companion_token(secret) is None
    with TestClient(api) as client:
        for secret in (token, code):
            headers = {**_MCP_HEADERS, **bearer(secret)}
            assert client.post("/mcp/", headers=headers, json=_MCP_LIST).status_code == 401
            assert client.get("/companion/v1/device", headers=bearer(secret)).status_code == 401
            # As the cookie it is on the workspace's own port, it is nothing on the API's.
            cookie = {**_MCP_HEADERS, "Cookie": f"{COOKIE}={secret}"}
            assert client.post("/mcp/", headers=cookie, json=_MCP_LIST).status_code == 401
            assert client.get("/companion/v1/device", headers=cookie).status_code == 401
    assert auth.verify_web_token(token) is not None


def test_no_other_credential_is_a_cookie() -> None:
    api = companion_app()
    web = web_app_beside()
    user_id = web_owner(web)
    auth = web.state.container.auth
    personal = auth.create_personal_token(user_id, "cli", frozenset(MCP_SCOPES), None)
    with TestClient(api) as client:
        device = paired_token(client, api, user_id)
    with browser(web) as client:
        for secret in (personal, device, sign_in_code(web, user_id)):
            client.cookies.set(COOKIE, secret)
            assert client.get("/session").status_code == 401
            assert tool(client, "list_tasks", {})[0] == 401
            # Nor as a bearer token on the workspace, which reads no Authorization header.
            client.cookies.clear()
            assert client.get("/session", headers=bearer(secret)).status_code == 401


# --- logs ---------------------------------------------------------------------------------------


def test_no_log_holds_a_code_a_cookie_or_an_argument(caplog: pytest.LogCaptureFixture) -> None:
    app = web_app()
    user_id = web_owner(app)
    code = sign_in_code(app, user_id)
    secret_title = "Ring tandläkaren webb-hemlig-titel"
    with browser(app) as client, caplog.at_level(logging.DEBUG):
        _enter(client, "BCDF-GHJK-LMNP")
        _enter(client, code)
        token = client.cookies[COOKIE]
        status, _ = tool(
            client, "create_task", {"title": secret_title}, key=f"web-{uuid4().hex[:16]}"
        )
        assert status == 200
        tool(client, "create_task", {"title": secret_title, secret_title: 1}, key="web-key-000001")
        client.get("/session", headers={"Host": "hemlig-vard.example"})
        client.delete("/session", headers=WRITE_HEADERS)
    logged = " ".join(str(vars(record)) for record in caplog.records)
    for secret in (code, code.replace("-", ""), "BCDF-GHJK-LMNP", token, secret_title):
        assert secret not in logged
    assert "hemlig-vard" not in logged
    events = {record.getMessage() for record in caplog.records}
    assert {"web_sign_in", "web_sign_out", "web_request_refused"} <= events
    refusals = {getattr(record, "web_refusal", None) for record in caplog.records}
    assert "host" in refusals


# --- the command line ---------------------------------------------------------------------------


def _run(app: Any, *argv: str, web: WebAccess | None) -> tuple[str, str]:
    out, notice = io.StringIO(), io.StringIO()
    container = app.state.container
    store = CompanionDeviceStore(container.tasks.store.session_factory)
    assert cli.run(list(argv), store, container.auth, out, notice, "en", web=web) == 0
    return out.getvalue(), notice.getvalue()


def test_the_command_line_pairs_lists_and_revokes_a_browser() -> None:
    app = web_app()
    web_owner(app)
    access = WebAccess(enabled=True, origin=ORIGIN)
    out, notice = _run(app, "pair-browser", "--label", "Kitchen laptop", web=access)
    answer = json.loads(out)
    assert answer["link"] == f"{ORIGIN}/#code={answer['code']}"
    assert answer["code"] in notice
    with browser(app) as client:
        assert _enter(client, answer["code"]).status_code == 200
        (listed,) = json.loads(_run(app, "list-browsers", web=access)[0])
        assert listed["label"] == "Kitchen laptop" and listed["revoked_at"] is None
        with pytest.raises(SystemExit):
            _run(app, "revoke-browser", "--session-id", str(uuid4()), web=access)
        _run(app, "revoke-browser", "--session-id", listed["id"], web=access)
        assert client.get("/session").status_code == 401


@pytest.mark.parametrize("access", [None, WebAccess(enabled=False, origin="")])
def test_no_code_is_made_while_the_workspace_is_off(
    access: WebAccess | None, capsys: pytest.CaptureFixture[str]
) -> None:
    app = web_app()
    user_id: UUID = web_owner(app)
    with pytest.raises(SystemExit):
        _run(app, "pair-browser", "--user-id", str(user_id), web=access)
    assert "SIDEKICK_WEB_ENABLED" in capsys.readouterr().err
    assert _sql(app, "SELECT 1 FROM sidekick.personal_access_tokens") == []
