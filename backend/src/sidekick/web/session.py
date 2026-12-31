"""Sign-in, sign-out and the cookie of the browser workspace (ADR-019).

- `POST /session` `{"code"}` redeems a sign-in code from `sidekick-companion pair-browser` and sets
  the cookie. An unknown, expired or used code gets the same 401. Failed attempts are budgeted.
  A sign-in ends the session the browser's cookie carried before.
- `GET /session` says whether the cookie still signs in, and until when. Both it and the sign-in
  give the owner's time zone and language, which the page draws in.
- `DELETE /session` revokes the session and clears the cookie.

The cookie is HttpOnly and SameSite=Strict. Over https it is also Secure with the `__Host-`
prefix; which of the two it is follows from the configured address, never from a request header.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from time import monotonic
from typing import Annotated, Final

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import CompanionProblem, RequestBody
from sidekick.api.failed_auth import client_address
from sidekick.api.pairing_budget import PairingBudget
from sidekick.composition import Container, container_of
from sidekick.shared.auth import WEB_SESSION_LIFETIME, WebCredential
from sidekick.shared.config.web import WebOrigin
from sidekick.shared.observability import safe_log_fields
from sidekick.web.guard import WEB_ORIGIN_SCOPE_KEY

LOGGER = logging.getLogger("sidekick.web")

API_VERSION: Final = "web.v1"
# Failed sign-ins a minute: from one address, from all, and the reserve that keeps a local
# nuisance from locking the owner out. A code has 12 letters of 20, so no budget here guards
# against guessing alone. An address is the peer's, or the visitor's behind a configured proxy
# (SIDEKICK_WEB_TRUSTED_PROXIES).
FAILURES_PER_CLIENT_PER_MINUTE: Final = 5
FAILURES_PER_MINUTE: Final = 10
RESERVE_PER_MINUTE: Final = 2
# For all addresses together: a client with no recent failure passes the shared limit above, so
# without this one many addresses would have no limit. Far below the pairing routes' limit, since a
# sign-in code can be typed by hand and is much shorter than a pairing secret.
MAXIMUM_FAILURES_PER_MINUTE: Final = 30
_SECURE_COOKIE: Final = "__Host-sidekick"
_LOOPBACK_COOKIE: Final = "sidekick"


class SignInBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: Annotated[str, Field(min_length=1, max_length=40)]


SIGN_IN_BODY = RequestBody(SignInBody, 1024)


def sign_in_budget(clock: Callable[[], float] = monotonic) -> PairingBudget:
    return PairingBudget(
        FAILURES_PER_CLIENT_PER_MINUTE,
        FAILURES_PER_MINUTE,
        RESERVE_PER_MINUTE,
        clock,
        total_limit=MAXIMUM_FAILURES_PER_MINUTE,
    )


def _origin(request: Request) -> WebOrigin:
    return request.scope[WEB_ORIGIN_SCOPE_KEY]


def cookie_name(origin: WebOrigin) -> str:
    return _SECURE_COOKIE if origin.secure else _LOOPBACK_COOKIE


def _unauthorized() -> CompanionProblem:
    return CompanionProblem(401, "unauthorized", "Authentication required")


async def signed_in(request: Request) -> WebCredential | None:
    """The session of this request's cookie, verified against the database on every call."""

    token = request.cookies.get(cookie_name(_origin(request)))
    if not token:
        return None
    container: Container = container_of(request)
    return await run_in_threadpool(container.auth.verify_web_token, token)


async def require_session(request: Request) -> WebCredential:
    credential = await signed_in(request)
    if credential is None:
        raise _unauthorized()
    return credential


def _correlation(request: Request) -> str:
    return str(request.scope.get("sidekick.correlation_id", "unknown"))


def _log(request: Request, event: str, outcome: str) -> None:
    LOGGER.info(
        event,
        extra=safe_log_fields({"correlation_id": _correlation(request), "outcome": outcome}),
    )


def _session_answer(request: Request, credential: WebCredential) -> JSONResponse:
    container: Container = container_of(request)
    return JSONResponse(
        {
            "api_version": API_VERSION,
            "signed_in": True,
            "expires_at": credential.expires_at.isoformat(),
            "timezone": container.settings.owner_timezone,
            "locale": container.settings.mcp_app_locale,
        }
    )


async def _end_session(request: Request) -> bool:
    """Revoke the session of this request's cookie, if it still signs in."""

    credential = await signed_in(request)
    if credential is None:
        return False
    container: Container = container_of(request)
    await run_in_threadpool(
        lambda: container.auth.revoke_personal_token(
            credential.session_id, correlation_id=_correlation(request)
        )
    )
    return True


async def read_session(request: Request) -> JSONResponse:
    return _session_answer(request, await require_session(request))


async def sign_in(request: Request) -> JSONResponse:
    body = await SIGN_IN_BODY.read(request)
    budget: PairingBudget = request.app.state.web_sign_in_budget
    client = client_address(request.scope)
    reservation = budget.admit(client)
    if reservation is None:
        _log(request, "web_sign_in", "limited")
        raise CompanionProblem(
            429,
            "rate_limited",
            "Too many requests",
            headers={"Retry-After": str(budget.retry_after(client))},
        )
    container: Container = container_of(request)
    redeemed = await run_in_threadpool(
        lambda: container.auth.redeem_web_sign_in_code(
            body.code, correlation_id=_correlation(request)
        )
    )
    if redeemed is None:
        _log(request, "web_sign_in", "denied")
        raise _unauthorized()
    reservation.refund()
    # The new cookie replaces the one this browser had, so the session it carried ends as well.
    await _end_session(request)
    _log(request, "web_sign_in", "success")
    origin = _origin(request)
    response = _session_answer(request, redeemed.credential)
    response.set_cookie(
        cookie_name(origin),
        redeemed.token,
        max_age=int(WEB_SESSION_LIFETIME.total_seconds()),
        path="/",
        secure=origin.secure,
        httponly=True,
        samesite="strict",
    )
    return response


async def sign_out(request: Request) -> Response:
    if await _end_session(request):
        _log(request, "web_sign_out", "success")
    origin = _origin(request)
    response = Response(status_code=204)
    response.delete_cookie(
        cookie_name(origin), path="/", secure=origin.secure, httponly=True, samesite="strict"
    )
    return response


def add_session_routes(app: FastAPI) -> None:
    for method, handler in (("GET", read_session), ("POST", sign_in), ("DELETE", sign_out)):
        app.add_api_route("/session", handler, methods=[method], include_in_schema=False)
