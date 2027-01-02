"""`PUT` and `DELETE /session/open-view`: what the page has open (ADR-019, addendum).

Not a tool and not a way to change a record: a page writes the one row of its own session, which
Claude may read. The body is closed words and ids; any other field is refused, so a title or typed
text cannot be sent. Both are writes to the guard (exact origin, the custom header). Nothing about
the report is logged above debug level, and no id at all.
"""

from __future__ import annotations

import logging
from typing import Annotated, Final
from uuid import UUID

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import RequestBody
from sidekick.composition import Container, container_of
from sidekick.open_view.domain import (
    MAX_MARKED_TASKS,
    ObjectKind,
    OpenObject,
    OpenView,
    Room,
    View,
)
from sidekick.shared.observability import safe_log_fields
from sidekick.web.session import require_session

LOGGER = logging.getLogger("sidekick.web")

_PATH: Final = "/session/open-view"


class OpenObjectBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: ObjectKind
    id: UUID


class OpenViewBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    room: Room
    view: View
    object: OpenObjectBody | None = None
    marked_task_ids: Annotated[list[UUID], Field(default_factory=list, max_length=MAX_MARKED_TASKS)]


OPEN_VIEW_BODY: Final = RequestBody(OpenViewBody, 2048)


def _log(request: Request, outcome: str) -> None:
    correlation_id = str(request.scope.get("sidekick.correlation_id", "unknown"))
    LOGGER.debug(
        "web_open_view",
        extra=safe_log_fields({"correlation_id": correlation_id, "outcome": outcome}),
    )


async def report_open_view(request: Request) -> Response:
    credential = await require_session(request)
    body = await OPEN_VIEW_BODY.read(request)
    opened = None if body.object is None else OpenObject(body.object.kind, body.object.id)
    view = OpenView(body.room, body.view, opened, tuple(body.marked_task_ids))
    container: Container = container_of(request)
    await run_in_threadpool(
        container.open_view.report, credential.user_id, credential.session_id, view
    )
    _log(request, "seen")
    return Response(status_code=204)


async def clear_open_view(request: Request) -> Response:
    credential = await require_session(request)
    container: Container = container_of(request)
    await run_in_threadpool(container.open_view.clear, credential.session_id)
    _log(request, "cleared")
    return Response(status_code=204)


def add_open_view_routes(app: FastAPI) -> None:
    for method, handler in (("PUT", report_open_view), ("DELETE", clear_open_view)):
        app.add_api_route(_PATH, handler, methods=[method], include_in_schema=False)
