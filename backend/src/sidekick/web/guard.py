"""What every request must show before it reaches the browser workspace (ADR-019).

In order:

- the request arrived on a loopback address, unless a wider bind was allowed explicitly. This
  holds also when the process was started some other way than `python -m sidekick.web`;
- the `Host` header is one of the configured ones, so a name that an attacker points at this
  computer (DNS rebinding) is refused;
- a write carries the exact `Origin` of the address it was sent to, no `Sec-Fetch-Site` other than
  `same-origin` (another port of the same host is `same-site` and is refused), the custom header
  `X-Sidekick-Web` and, with a body, `application/json`. A form of another page can send none of
  this, and a script of another page would need a CORS answer, which is never given.

Every answer, refusals included, gets the security headers.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from ipaddress import ip_address
from typing import Final

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from sidekick.api.ingress_problem import refuse_request
from sidekick.shared.config.web import WebOrigin
from sidekick.shared.observability import safe_http_method, safe_log_fields

LOGGER = logging.getLogger("sidekick.web")

# The matched origin of an accepted request, for the routes (the cookie's name and attributes).
WEB_ORIGIN_SCOPE_KEY: Final = "sidekick.web_origin"
CUSTOM_HEADER: Final = b"x-sidekick-web"
CONTENT_SECURITY_POLICY: Final = (
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
    "font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; "
    "form-action 'none'; frame-ancestors 'none'"
)
_SECURITY_HEADERS: Final = (
    (b"content-security-policy", CONTENT_SECURITY_POLICY.encode()),
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    # Not `no-referrer`: with it a browser may send `Origin: null` on a same-origin write.
    (b"referrer-policy", b"same-origin"),
    (b"cross-origin-opener-policy", b"same-origin"),
    (b"cross-origin-resource-policy", b"same-origin"),
    (b"cache-control", b"no-store"),
)
_READ_METHODS: Final = frozenset({"GET", "HEAD"})
_BODY_METHODS: Final = frozenset({"POST", "PUT", "PATCH"})
# The routes that act on the session; the static files may be navigated to from anywhere.
_SESSION_PATHS: Final = ("/session", "/tools/")


class SecurityHeadersMiddleware:
    """The security headers on every HTTP answer. A header a route set itself is kept."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {name.lower() for name, _ in headers}
                headers.extend(item for item in _SECURITY_HEADERS if item[0] not in present)
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _values(scope: Scope, name: bytes) -> list[str]:
    return [
        value.decode("latin-1") for key, value in scope.get("headers", []) if key.lower() == name
    ]


def _reached_from_outside(scope: Scope) -> bool:
    """Whether the request arrived on an address of this computer that others can reach."""

    server = scope.get("server")
    if not server:
        return False  # a unix socket
    try:
        return not ip_address(str(server[0])).is_loopback
    except ValueError:
        return False  # a test client's host name; a server reports the socket's address


class WebRequestGuard:
    def __init__(
        self, app: ASGIApp, *, origins: Sequence[WebOrigin], allow_wide_bind: bool
    ) -> None:
        self.app = app
        self._hosts = {host: origin for origin in origins for host in origin.hosts}
        self._allow_wide_bind = allow_wide_bind

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            await self.app(scope, receive, send)
            return
        if scope["type"] != "http":
            await send({"type": "websocket.close", "code": 1008})
            return
        if not self._allow_wide_bind and _reached_from_outside(scope):
            await self._refuse(scope, receive, send, 403, "bind")
            return
        hosts = _values(scope, b"host")
        origin = self._hosts.get(hosts[0].lower()) if len(hosts) == 1 else None
        if origin is None:
            await self._refuse(scope, receive, send, 400, "host")
            return
        refusal = self._cross_site(scope, origin)
        if refusal is not None:
            status, reason = refusal
            await self._refuse(scope, receive, send, status, reason)
            return
        scope[WEB_ORIGIN_SCOPE_KEY] = origin
        await self.app(scope, receive, send)

    @staticmethod
    def _cross_site(scope: Scope, origin: WebOrigin) -> tuple[int, str] | None:
        method = str(scope.get("method", ""))
        fetch_site = _values(scope, b"sec-fetch-site")
        if method in _READ_METHODS:
            # Nothing is changed by a read, and no other page can see the answer; a read of the
            # session from another page would still count as use of it.
            if str(scope["path"]).startswith(_SESSION_PATHS) and any(
                value not in ("same-origin", "none") for value in fetch_site
            ):
                return 403, "fetch_site"
            return None
        if _values(scope, b"origin") != [origin.origin]:
            return 403, "origin"
        if any(value != "same-origin" for value in fetch_site):
            return 403, "fetch_site"
        if not _values(scope, CUSTOM_HEADER):
            return 403, "header"
        if method in _BODY_METHODS:
            content_type = _values(scope, b"content-type")
            if len(content_type) != 1 or (
                content_type[0].split(";")[0].strip().lower() != "application/json"
            ):
                return 415, "content_type"
        return None

    async def _refuse(
        self, scope: Scope, receive: Receive, send: Send, status: int, reason: str
    ) -> None:
        LOGGER.info(
            "web_request_refused",
            extra=safe_log_fields(
                {
                    "correlation_id": scope.get("sidekick.correlation_id", "unknown"),
                    "http_method": safe_http_method(scope),
                    "http_status": status,
                    "web_refusal": reason,
                    "outcome": "denied",
                }
            ),
        )
        code, title = {
            400: ("bad_request", "Bad request"),
            403: ("forbidden", "Forbidden"),
            415: ("unsupported_media_type", "Unsupported media type"),
        }[status]
        await refuse_request(scope, receive, send, status, code, title)
