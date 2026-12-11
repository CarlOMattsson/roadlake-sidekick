"""`/companion/v1/library` routes: the owner's reading library from the phone (ADR-005).

For the moments the owner shares a page or a text from the phone, or reads what was saved. Added
to the companion router by `create_companion_router` (sidekick.api.companion), which also supplies
the route class, so every refusal here is the same versioned problem envelope and the request log
carries only the operation name and the outcome: never a title, an address or a text. Each route
is the use case of the library MCP tool of the same name and answers that tool's structured
content (`sidekick.structured.library`):

- `POST /companion/v1/library/captures`     = `save_library_item` (`{"url", "text", "title"}`, at
  least `url` or `text`; the text is stored as an unprocessed capture; `captured_via` is
  `companion`; `companion:library:write`)
- `GET  /companion/v1/library`              = `list_library` (`view` `read_next` (default),
  `unread`, `all` or `unprocessed`; `limit` 1-25; `cursor`; `companion:library:read`)
- `GET  /companion/v1/library/{item_id}`    = `get_library_item` (`include_body`, `offset`)
- `POST /companion/v1/library/{item_id}/state` = `update_library_item` with `reading_state` and
  `read_next` only (`{"version", "reading_state", "read_next"}`, at least one of the two;
  `companion:library:write`)

Every write carries `Idempotency-Key`; a stale `version` is 409 `stale_version`, another owner's id
is 404, and the owner is always the credential's. While the owner has the library switched off in
the app the use cases refuse with 422 `validation_error` and reason `library_off`; a library rule
that refuses the input is 422 `validation_error` with its closed `refusal` code and never the
refused text. A capture body is capped at `MAX_LIBRARY_CAPTURE_BODY_BYTES` (1 MiB: 200 000
characters of text at four bytes each, and the JSON around them); every other body here is small.
The routes exist only while the `library` room is on (`SIDEKICK_ENABLED_ROOMS`).
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Annotated, Literal, Self
from uuid import UUID

import pydantic_core
from fastapi import Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from starlette.concurrency import run_in_threadpool

from sidekick.api.body_limits import MAX_LIBRARY_CAPTURE_BODY_BYTES
from sidekick.api.companion import (
    CompanionRouter,
    CompanionRouteSpec,
    Credential,
    IdempotencyKey,
    RequestBody,
    no_store_headers,
)
from sidekick.companion.operations import (
    LIBRARY_CAPTURE,
    LIBRARY_ITEM,
    LIBRARY_LIST,
    LIBRARY_STATE,
    operation_actor,
)
from sidekick.composition import container_of
from sidekick.library.application import SourceInput
from sidekick.library.application.items import MAX_LIST_ITEMS
from sidekick.library.domain.capture import MAX_CAPTURE_CHARS
from sidekick.library.domain.naming import MAX_URL_CHARS
from sidekick.library.domain.reading import ReadingState
from sidekick.library.domain.records import CapturedVia, ItemListView
from sidekick.shared.types import MAX_CURSOR_LENGTH, UNSET
from sidekick.structured.library import (
    item_output,
    item_record,
    list_output,
    saved_item_output,
)

MAX_STATE_BODY_BYTES = 4096
# Generous bounds only: the library's own rules (a title of 200 characters ...) refuse with a code.
MAX_TITLE_INPUT_CHARS = 2000
MAX_OFFSET = 10_000_000

ViewName = Literal["read_next", "unread", "all", "unprocessed"]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CaptureBody(_Body):
    url: Annotated[str, Field(min_length=1, max_length=MAX_URL_CHARS)] | None = None
    text: Annotated[str, Field(min_length=1, max_length=MAX_CAPTURE_CHARS)] | None = None
    title: Annotated[str, Field(max_length=MAX_TITLE_INPUT_CHARS)] | None = None


class StateBody(_Body):
    version: Annotated[int, Field(ge=1)]
    reading_state: ReadingState | None = None
    read_next: bool | None = None

    @model_validator(mode="after")
    def _names_a_change(self) -> Self:
        if self.reading_state is None and self.read_next is None:
            raise ValueError("a change names reading_state or read_next")
        return self


CAPTURE_BODY = RequestBody(CaptureBody, MAX_LIBRARY_CAPTURE_BODY_BYTES)
STATE_BODY = RequestBody(StateBody, MAX_STATE_BODY_BYTES)


def _answer(structured: BaseModel) -> JSONResponse:
    return JSONResponse(
        headers=no_store_headers,
        content=pydantic_core.to_jsonable_python(structured.model_dump(mode="json")),
    )


def _correlation(request: Request) -> str | None:
    return request.scope.get("sidekick.correlation_id")


def add_library_routes(router: CompanionRouter, rooms: Collection[str]) -> None:
    """Register the library routes, unless the library room is switched off on this instance."""

    if "library" not in rooms:
        return
    _add_reads(router)
    _add_writes(router)


def _add_reads(router: CompanionRouter) -> None:
    @router.register(CompanionRouteSpec("GET", "/library", LIBRARY_LIST.name))
    async def library_list(
        request: Request,
        credential: Credential,
        view: ViewName = "read_next",
        limit: Annotated[int, Query(ge=1, le=MAX_LIST_ITEMS)] = MAX_LIST_ITEMS,
        cursor: Annotated[str | None, Query(max_length=MAX_CURSOR_LENGTH)] = None,
    ) -> JSONResponse:
        actor = operation_actor(credential, LIBRARY_LIST)
        container = container_of(request)
        page = await run_in_threadpool(
            lambda: container.library.items.list_items(
                actor, ItemListView(view), limit=limit, cursor=cursor
            )
        )
        return _answer(list_output(view, page))

    @router.register(CompanionRouteSpec("GET", "/library/{item_id}", LIBRARY_ITEM.name))
    async def library_item(
        request: Request,
        item_id: UUID,
        credential: Credential,
        include_body: bool = False,
        offset: Annotated[int, Query(ge=0, le=MAX_OFFSET)] = 0,
    ) -> JSONResponse:
        actor = operation_actor(credential, LIBRARY_ITEM)
        container = container_of(request)
        detail = await run_in_threadpool(
            lambda: container.library.items.get(
                actor, item_id, include_body=include_body, offset=offset
            )
        )
        return _answer(item_output(detail))


def _add_writes(router: CompanionRouter) -> None:
    @router.register(
        CompanionRouteSpec("POST", "/library/captures", LIBRARY_CAPTURE.name, body=CAPTURE_BODY)
    )
    async def library_capture(
        request: Request, credential: Credential, idempotency_key: IdempotencyKey
    ) -> JSONResponse:
        actor = operation_actor(credential, LIBRARY_CAPTURE)
        body = await CAPTURE_BODY.read(request)
        container = container_of(request)
        saved = await run_in_threadpool(
            lambda: container.library.items.save(
                actor,
                SourceInput(url=body.url, title=body.title, capture_text=body.text),
                captured_via=CapturedVia.COMPANION,
                idempotency_key=idempotency_key,
                correlation_id=_correlation(request),
            )
        )
        return _answer(saved_item_output(saved))

    @router.register(
        CompanionRouteSpec("POST", "/library/{item_id}/state", LIBRARY_STATE.name, body=STATE_BODY)
    )
    async def library_state(
        request: Request, item_id: UUID, credential: Credential, idempotency_key: IdempotencyKey
    ) -> JSONResponse:
        actor = operation_actor(credential, LIBRARY_STATE)
        body = await STATE_BODY.read(request)
        container = container_of(request)
        view = await run_in_threadpool(
            lambda: container.library.items.update(
                actor,
                item_id,
                expected_version=body.version,
                idempotency_key=idempotency_key,
                reading_state=UNSET if body.reading_state is None else body.reading_state,
                read_next=UNSET if body.read_next is None else body.read_next,
                correlation_id=_correlation(request),
            )
        )
        return _answer(item_record(view))
