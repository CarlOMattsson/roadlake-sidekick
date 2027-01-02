"""The composition of the browser workspace's own process (ADR-019).

It serves the built workspace, `/session` (with `/session/open-view`) and `/tools/<name>`, and
nothing else: neither `/mcp`
nor `/companion/v1/` is mounted here, and the API process serves none of these paths. The process
exists only with `SIDEKICK_WEB_ENABLED=true`.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from sidekick import __version__
from sidekick.api.app import install_exception_handlers
from sidekick.api.body_limits import RequestBodyLimitMiddleware
from sidekick.api.change_source import OwnerAppChangeSource
from sidekick.api.companion import CompanionProblem
from sidekick.api.companion_tools import MAX_TOOL_BODY_BYTES
from sidekick.api.failed_auth import RememberPeerMiddleware
from sidekick.api.ingress_problem import problem_response
from sidekick.api.unexpected_errors import UnexpectedErrorMiddleware
from sidekick.composition import SessionFactory, create_container
from sidekick.shared.config import Settings, get_settings
from sidekick.shared.errors import RefusedError
from sidekick.shared.observability import (
    CorrelationMiddleware,
    TelemetryPort,
    configure_observability,
)
from sidekick.web.files import PACKAGED_BUILD, WorkspaceFiles
from sidekick.web.gateway import WebToolGateway
from sidekick.web.guard import SecurityHeadersMiddleware, WebRequestGuard
from sidekick.web.open_view import add_open_view_routes
from sidekick.web.session import add_session_routes, sign_in_budget
from sidekick.web.tool_routes import add_tool_routes


class WebDisabledError(RefusedError):
    def __init__(self) -> None:
        super().__init__("the web workspace is off: set SIDEKICK_WEB_ENABLED=true to allow it")


async def _refused(request: Request, problem: Exception) -> JSONResponse:
    assert isinstance(problem, CompanionProblem)  # noqa: S101  # the handler's registered class
    extra = dict(problem.extra or {})
    if problem.reason is not None:
        extra["reason"] = problem.reason
    return problem_response(
        request.scope,
        status=problem.status,
        code=problem.code,
        title=problem.title,
        headers=problem.headers,
        extra=extra or None,
    )


def create_web_app(
    settings: Settings | None = None,
    session_factory: SessionFactory | None = None,
    telemetry: TelemetryPort | None = None,
    *,
    static_directory: Path = PACKAGED_BUILD,
) -> FastAPI:
    resolved = settings or get_settings()
    if not resolved.web_enabled:
        raise WebDisabledError
    resolved_telemetry = telemetry or configure_observability(resolved.environment)
    container = create_container(resolved, session_factory, resolved_telemetry)

    app = FastAPI(
        title="Sidekick web workspace",
        version=__version__,
        docs_url=None,
        openapi_url=None,
        redoc_url=None,
        redirect_slashes=False,
    )
    app.state.container = container
    app.state.web_gateway = WebToolGateway(container)
    app.state.web_sign_in_budget = sign_in_budget()

    # The first one added sits innermost.
    app.add_middleware(
        RequestBodyLimitMiddleware,
        telemetry=resolved_telemetry,
        default_limit=MAX_TOOL_BODY_BYTES,
        body_read_timeout=resolved.body_read_timeout_seconds,
        max_buffered_requests=resolved.max_buffered_requests,
    )
    app.add_middleware(OwnerAppChangeSource)
    app.add_middleware(UnexpectedErrorMiddleware)
    app.add_middleware(
        WebRequestGuard,
        origins=resolved.web_origin_list,
        allow_wide_bind=resolved.web_allow_wide_bind,
    )
    app.add_middleware(CorrelationMiddleware, telemetry=resolved_telemetry)
    app.add_middleware(SecurityHeadersMiddleware)
    if resolved.web_trusted_proxy_list:
        # Only a request from one of these peers gets its client address from X-Forwarded-For, so
        # that the sign-in budget counts each visitor behind the proxy by itself.
        app.add_middleware(
            ProxyHeadersMiddleware, trusted_hosts=list(resolved.web_trusted_proxy_list)
        )
        app.add_middleware(RememberPeerMiddleware)

    install_exception_handlers(app)
    app.add_exception_handler(CompanionProblem, _refused)
    add_session_routes(app)
    add_open_view_routes(app)
    add_tool_routes(app)
    app.mount("/", WorkspaceFiles(static_directory, resolved.mcp_app_locale))
    return app
