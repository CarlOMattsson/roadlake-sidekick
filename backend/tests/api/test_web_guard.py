"""What keeps other pages, other names and other machines out of the browser workspace."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import text
from starlette.types import Receive, Scope, Send
from starlette.websockets import WebSocketDisconnect

from sidekick.web import __main__ as web_main
from sidekick.web.app import WebDisabledError, create_web_app
from tests.db import database_factory
from tests.support.settings import make_settings
from tests.support.web import (
    ORIGIN,
    WRITE_HEADERS,
    browser,
    sign_in,
    sign_in_code,
    web_app,
    web_owner,
)

SECRET_TITLE = "Ring tandläkaren webb-hemlig-titel"


@pytest.fixture
def signed_in() -> Iterator[tuple[FastAPI, TestClient, UUID]]:
    app = web_app()
    user_id = web_owner(app)
    with browser(app) as client:
        sign_in(client, app, user_id)
        yield app, client, user_id


def _tasks(app: FastAPI, user_id: UUID) -> list[str]:
    """The titles of the owner's Tasks."""

    return app.state.container.tasks.store.transaction(
        lambda session: [
            str(row[0])
            for row in session.execute(
                text("SELECT title FROM sidekick.tasks WHERE owner_id = :owner"),
                {"owner": user_id},
            )
        ]
    )


def _create(client: TestClient, headers: dict[str, str], **kwargs: Any) -> Any:
    kwargs.setdefault("json", {"title": SECRET_TITLE})
    return client.post(
        "/tools/create_task",
        headers={"Idempotency-Key": "web-guard-key-0001", **headers},
        **kwargs,
    )


def _without(name: str) -> dict[str, str]:
    return {key: value for key, value in WRITE_HEADERS.items() if key != name}


# --- off by default, and local ------------------------------------------------------------------


def test_the_workspace_is_off_unless_it_is_enabled(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = make_settings()
    assert settings.web_enabled is False
    with pytest.raises(WebDisabledError):
        create_web_app(settings)
    monkeypatch.setattr(web_main, "get_settings", lambda: settings)
    assert web_main.main() == 1
    assert "SIDEKICK_WEB_ENABLED" in capsys.readouterr().err


def test_the_process_listens_on_this_computer_and_trusts_no_forwarded_header(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = make_settings(web_enabled=True)
    ran: dict[str, Any] = {}
    monkeypatch.setattr(web_main, "get_settings", lambda: settings)
    monkeypatch.setattr(web_main, "create_web_app", lambda _settings: "app")
    monkeypatch.setattr(web_main.uvicorn, "run", lambda app, **options: ran.update(options))
    assert web_main.main() == 0
    assert ran["host"] == "127.0.0.1" and ran["port"] == 8765
    assert ran["proxy_headers"] is False and ran["access_log"] is False
    assert [origin.origin for origin in settings.web_origin_list] == [ORIGIN]


@pytest.mark.parametrize(
    "value", ["*", "0.0.0.0/0", "::/0", "proxy.local", "10.0.0.1/24", "127.0.0.1,*"]
)
def test_a_trusted_proxy_is_an_address_or_a_network_never_everyone(value: str) -> None:
    with pytest.raises(ValidationError, match="SIDEKICK_WEB_TRUSTED_PROXIES"):
        make_settings(web_enabled=True, web_trusted_proxies=value)


def test_trusted_proxies_are_none_unless_named() -> None:
    assert make_settings(web_enabled=True).web_trusted_proxy_list == ()
    named = make_settings(web_enabled=True, web_trusted_proxies=" 127.0.0.1, 172.18.0.0/16,")
    assert named.web_trusted_proxy_list == ("127.0.0.1", "172.18.0.0/16")


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.10", "100.64.0.5", "myhost", ""])  # noqa: S104
def test_a_wider_bind_needs_its_own_setting(host: str) -> None:
    with pytest.raises(ValidationError, match="SIDEKICK_WEB_ALLOW_WIDE_BIND"):
        make_settings(web_enabled=True, web_bind_host=host)
    assert make_settings(web_enabled=True, web_bind_host=host, web_allow_wide_bind=True)
    # The setting of a function that is off is not judged.
    assert make_settings(web_bind_host=host).web_enabled is False


@pytest.mark.parametrize(
    "origin",
    [
        "http://192.168.1.10:8765",
        "http://sidekick.example:8765",
        "http://localhost.attacker.example",
        "ftp://sidekick.localhost",
        "https://user:hemligt@sidekick.example",
        "https://sidekick.example/path",
        "https://*.example",
        "sidekick.localhost:8765",
        "http://sidekick.localhost:port",
    ],
)
def test_plain_http_is_only_for_this_computer(origin: str) -> None:
    with pytest.raises(ValidationError, match="SIDEKICK_WEB_ORIGINS") as refusal:
        make_settings(web_enabled=True, web_origins=origin)
    assert "hemligt" not in str(refusal.value.errors(include_input=False))


def test_an_https_address_of_a_private_network_is_accepted() -> None:
    settings = make_settings(
        web_enabled=True, web_origins="https://Box.tail1234.ts.net:8444/, https://sidekick.example"
    )
    first, second = settings.web_origin_list
    assert first.origin == "https://box.tail1234.ts.net:8444" and first.secure
    assert first.hosts == {"box.tail1234.ts.net:8444"}
    assert second.hosts == {"sidekick.example", "sidekick.example:443"}


def test_a_restored_copy_never_serves_the_workspace() -> None:
    assert make_settings(neutral_copy=True, web_enabled=True).web_enabled is False


def test_a_restored_copy_stays_up_without_serving_anything(tmp_path: Path) -> None:
    """Like a worker that is switched off: a restart policy does not spin, the health check of the
    stack passes, and no request is answered."""

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    environment = {
        **{key: value for key, value in os.environ.items() if not key.startswith("SIDEKICK_")},
        "SIDEKICK_NEUTRAL_COPY": "true",
        "SIDEKICK_WEB_ENABLED": "true",
        "SIDEKICK_WEB_PORT": str(port),
    }
    process = subprocess.Popen(
        [sys.executable, "-m", "sidekick.web"],
        cwd=tmp_path,
        env=environment,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 60
        while True:
            assert process.poll() is None, "the process ended"
            try:
                connection = socket.create_connection(("127.0.0.1", port), 1)
                break
            except OSError:
                assert time.monotonic() < deadline
                time.sleep(0.2)
        with connection:
            connection.settimeout(10)
            assert connection.recv(64) == b""
        # The health check of the stack asks again and again.
        for _ in range(3):
            socket.create_connection(("127.0.0.1", port), 5).close()
        assert process.poll() is None
    finally:
        process.kill()
        process.wait()


@pytest.mark.integration
def test_a_request_from_another_machine_is_refused_however_the_process_was_started() -> None:
    def reached_at(address: str, app: FastAPI) -> TestClient:
        async def as_received(scope: Scope, receive: Receive, send: Send) -> None:
            await app({**scope, "server": (address, 8765)}, receive, send)

        return TestClient(as_received, base_url=ORIGIN)

    app = web_app()
    assert reached_at("192.168.1.10", app).get("/session").status_code == 403
    assert reached_at("127.0.0.1", app).get("/session").status_code == 401
    allowed = web_app(web_allow_wide_bind=True)
    assert reached_at("192.168.1.10", allowed).get("/session").status_code == 401


# --- the Host header (DNS rebinding) ------------------------------------------------------------


@pytest.mark.integration
@pytest.mark.parametrize(
    "host",
    [
        "attacker.example:8765",
        "attacker.example",
        "sidekick.localhost.attacker.example:8765",
        "sidekick.localhost:9999",
        "sidekick.localhost",
        "127.0.0.1:8765",
        "",
    ],
)
def test_another_name_for_this_computer_is_refused_on_every_path(
    signed_in: tuple[FastAPI, TestClient, UUID], host: str
) -> None:
    app, client, user_id = signed_in
    headers = {**WRITE_HEADERS, "Host": host, "Origin": f"http://{host}"}
    for response in (
        client.get("/", headers=headers),
        client.get("/session", headers=headers),
        client.delete("/session", headers=headers),
        client.post("/session", headers=headers, json={"code": "BCDF-BCDF-BCDF"}),
        _create(client, headers),
    ):
        assert response.status_code == 400, response.text
    assert _tasks(app, user_id) == []


@pytest.mark.integration
def test_two_host_headers_are_refused(signed_in: tuple[FastAPI, TestClient, UUID]) -> None:
    _, client, _ = signed_in
    response = client.get(
        "/session",
        headers=[("Host", "sidekick.localhost:8765"), ("Host", "attacker.example")],
    )
    assert response.status_code == 400


# --- writes from another page -------------------------------------------------------------------


@pytest.mark.integration
@pytest.mark.parametrize(
    ("headers", "status"),
    [
        ({**WRITE_HEADERS, "Origin": "http://attacker.example"}, 403),
        ({**WRITE_HEADERS, "Origin": "http://sidekick.localhost:9999"}, 403),
        ({**WRITE_HEADERS, "Origin": "http://localhost:8765"}, 403),
        ({**WRITE_HEADERS, "Origin": "null"}, 403),
        (_without("Origin"), 403),
        ({**WRITE_HEADERS, "Sec-Fetch-Site": "cross-site"}, 403),
        ({**WRITE_HEADERS, "Sec-Fetch-Site": "same-site"}, 403),
        ({**WRITE_HEADERS, "Sec-Fetch-Site": "none"}, 403),
        (_without("X-Sidekick-Web"), 403),
    ],
)
def test_a_write_from_another_page_is_refused_and_nothing_runs(
    signed_in: tuple[FastAPI, TestClient, UUID], headers: dict[str, str], status: int
) -> None:
    app, client, user_id = signed_in
    assert _create(client, headers).status_code == status
    assert client.delete("/session", headers=headers).status_code == status
    code = sign_in_code(app, user_id)
    assert client.post("/session", headers=headers, json={"code": code}).status_code == status
    assert _tasks(app, user_id) == []
    # The session and the code are both still good.
    assert client.get("/session").status_code == 200
    assert client.post("/session", headers=WRITE_HEADERS, json={"code": code}).status_code == 200


@pytest.mark.integration
def test_a_browser_that_sends_no_fetch_metadata_still_needs_the_rest(
    signed_in: tuple[FastAPI, TestClient, UUID],
) -> None:
    _, client, _ = signed_in
    assert _create(client, _without("Sec-Fetch-Site")).status_code == 200


@pytest.mark.integration
@pytest.mark.parametrize(
    "content_type", ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"]
)
def test_a_form_of_another_page_reaches_nothing(
    signed_in: tuple[FastAPI, TestClient, UUID], content_type: str
) -> None:
    """A form can send these three types cross-site, with the cookie of a same-site page."""

    app, client, user_id = signed_in
    body = {"content": f'{{"title": "{SECRET_TITLE}"}}'}
    foreign = {"Origin": "http://attacker.example", "Content-Type": content_type}
    assert _create(client, foreign, **body, json=None).status_code == 403
    # Even a page that could claim the right origin and header is held to JSON.
    own = {**WRITE_HEADERS, "Content-Type": content_type}
    assert _create(client, own, **body, json=None).status_code == 415
    # The guard refuses it before any route: a path without a handler, and a type that only
    # mentions JSON in a parameter, get the same answer.
    assert client.post("/tools/no_such_tool", headers=own, content=b"a=1").status_code == 415
    disguised = {**WRITE_HEADERS, "Content-Type": f"{content_type}; also=application/json"}
    assert client.post("/tools/create_task", headers=disguised, content=b"{}").status_code == 415
    assert _tasks(app, user_id) == []


@pytest.mark.integration
def test_no_answer_lets_another_origin_read_it(
    signed_in: tuple[FastAPI, TestClient, UUID],
) -> None:
    _, client, _ = signed_in
    preflight = client.options(
        "/tools/create_task",
        headers={
            "Origin": "http://attacker.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-sidekick-web",
        },
    )
    assert preflight.status_code == 403
    own = client.get("/session", headers={"Origin": "http://attacker.example"})
    for response in (preflight, own):
        assert not [name for name in response.headers if name.startswith("access-control-")]
    assert client.get("/session", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.get("/session", headers={"Sec-Fetch-Site": "same-site"}).status_code == 403


@pytest.mark.integration
def test_every_answer_carries_the_security_headers(
    signed_in: tuple[FastAPI, TestClient, UUID],
) -> None:
    _, client, _ = signed_in
    for response in (
        client.get("/"),
        client.get("/session"),
        client.get("/nowhere"),
        client.get("/session", headers={"Host": "attacker.example"}),
        _create(client, _without("Origin")),
    ):
        policy = response.headers["content-security-policy"]
        assert "default-src 'none'" in policy and "script-src 'self';" in policy
        assert "unsafe" not in policy and "frame-ancestors 'none'" in policy
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["referrer-policy"] == "same-origin"


@pytest.mark.integration
def test_no_websocket_is_served() -> None:
    with (
        browser(web_app()) as client,
        pytest.raises(WebSocketDisconnect),
        client.websocket_connect("/session"),
    ):
        pass


@pytest.mark.integration
def test_neither_the_mcp_endpoint_nor_the_companion_api_is_served_here(
    signed_in: tuple[FastAPI, TestClient, UUID],
) -> None:
    _, client, _ = signed_in
    for path in ("/mcp/", "/companion/v1/tools", "/webhooks/v1/shopping", "/health/ready"):
        assert client.get(path).status_code == 404, path
        assert client.post(path, headers=WRITE_HEADERS, json={}).status_code == 404, path


# --- the files ----------------------------------------------------------------------------------


@pytest.mark.integration
def test_an_installation_without_the_build_says_so(tmp_path: Any) -> None:
    settings = make_settings().model_copy(update={"web_enabled": True, "mcp_app_locale": "en"})
    app = create_web_app(settings, database_factory(), static_directory=tmp_path / "absent")
    with browser(app) as client:
        response = client.get("/")
        assert response.status_code == 503 and "built files are missing" in response.text
        assert client.get("/assets/app.js").status_code == 404


@pytest.mark.integration
def test_the_built_folder_is_served_and_nothing_outside_it(tmp_path: Any) -> None:
    built = tmp_path / "static"
    (built / "assets").mkdir(parents=True)
    (built / "index.html").write_text("<!doctype html><title>Sidekick test page</title>")
    (built / "assets" / "app.js").write_text("export {};\n")
    (tmp_path / "secret.txt").write_text("outside the folder")
    settings = make_settings().model_copy(update={"web_enabled": True})
    app = create_web_app(settings, database_factory(), static_directory=built)
    with browser(app) as client:
        page = client.get("/")
        assert page.status_code == 200 and "Sidekick test page" in page.text
        assert client.get("/assets/app.js").status_code == 200
        for path in (
            "/%2e%2e/secret.txt",
            "/assets/%2e%2e/%2e%2e/secret.txt",
            "/assets/..%2f..%2fsecret.txt",
            "/%00",
        ):
            response = client.get(path)
            assert response.status_code == 404 and "outside" not in response.text, path
        assert client.post("/assets/app.js", headers=WRITE_HEADERS, json={}).status_code == 404
