"""The browser workspace in tests: its app, a signed-in client and what a page of it sends."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.web.app import create_web_app
from tests.db import create_test_session_factory, database_factory, require_test_database_url
from tests.support.settings import make_settings

ORIGIN = "http://sidekick.localhost:8765"
COOKIE = "sidekick"
# What the browser sends by itself and the page adds on a write of the workspace's own origin.
WRITE_HEADERS = {"Origin": ORIGIN, "Sec-Fetch-Site": "same-origin", "X-Sidekick-Web": "1"}


def web_app(**settings: Any) -> FastAPI:
    """The workspace of a fresh instance."""

    resolved = make_settings().model_copy(update={"web_enabled": True, **settings})
    return create_web_app(resolved, database_factory())


def web_app_beside(**settings: Any) -> FastAPI:
    """The workspace of the instance another app of this test made: one database, two processes."""

    resolved = make_settings().model_copy(update={"web_enabled": True, **settings})
    return create_web_app(resolved, create_test_session_factory(require_test_database_url()))


def browser(app: FastAPI, origin: str = ORIGIN) -> TestClient:
    return TestClient(app, base_url=origin)


def web_owner(app: FastAPI, username: str = "owner") -> UUID:
    return app.state.container.auth.provision_user(username, username.title())


def sign_in_code(app: FastAPI, user_id: UUID, label: str = "Laptop") -> str:
    return app.state.container.auth.create_web_sign_in_code(user_id, label).code


def sign_in(client: TestClient, app: FastAPI, user_id: UUID) -> str:
    """Sign the client in; returns the cookie's value."""

    response = client.post(
        "/session", headers=WRITE_HEADERS, json={"code": sign_in_code(app, user_id)}
    )
    assert response.status_code == 200, response.text
    return str(client.cookies[COOKIE])


def tool(
    client: TestClient, name: str, arguments: dict[str, Any], key: str | None = None
) -> tuple[int, dict[str, Any]]:
    headers = {**WRITE_HEADERS, **({"Idempotency-Key": key} if key else {})}
    response = client.post(f"/tools/{name}", headers=headers, json=arguments)
    return response.status_code, response.json()
