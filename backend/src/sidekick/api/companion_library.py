"""`/companion/v1/library` routes: the owner's reading library from the phone (ADR-005).

For the moments the owner shares a page or a text from the phone. Added to the companion router
by `create_companion_router` (sidekick.api.companion), which also supplies the route class, so
every refusal here is the same versioned problem envelope and the request log carries only the
operation name and the outcome: never a title, an address or a text. Reading and marking the
library is the gateway's job (`/companion/v1/tools/{name}`, ADR-016); the one route here is the
use case of the library MCP tool of the same name and answers that tool's structured content
(`sidekick.structured.library`):

- `POST /companion/v1/library/captures` = `save_library_item` (`{"url", "text", "title"}`, at
  least `url` or `text`; the text is stored as an unprocessed capture; `captured_via` is
  `companion`; `companion:library:write`)

The write carries `Idempotency-Key`, and the owner is always the credential's. While the owner has
the library switched off in the app the use case refuses with 422 `validation_error` and reason
`library_off`; a library rule that refuses the input is 422 `validation_error` with its closed
`refusal` code and never the refused text. A capture body is capped at
`MAX_LIBRARY_CAPTURE_BODY_BYTES` (1 MiB: 200 000 characters of text at four bytes each, and the
JSON around them). The route exists only while the `library` room is on (`SIDEKICK_ENABLED_ROOMS`).
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Annotated

import pydantic_core
from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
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
from sidekick.companion.operations import LIBRARY_CAPTURE, operation_actor
from sidekick.composition import container_of
from sidekick.library.application import SourceInput
from sidekick.library.domain.capture import MAX_CAPTURE_CHARS
from sidekick.library.domain.naming import MAX_URL_CHARS
from sidekick.library.domain.records import CapturedVia
from sidekick.structured.library import saved_item_output

# Generous bound only: the library's own rules (a title of 200 characters ...) refuse with a code.
MAX_TITLE_INPUT_CHARS = 2000


class CaptureBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: Annotated[str, Field(min_length=1, max_length=MAX_URL_CHARS)] | None = None
    text: Annotated[str, Field(min_length=1, max_length=MAX_CAPTURE_CHARS)] | None = None
    title: Annotated[str, Field(max_length=MAX_TITLE_INPUT_CHARS)] | None = None


CAPTURE_BODY = RequestBody(CaptureBody, MAX_LIBRARY_CAPTURE_BODY_BYTES)


def _answer(structured: BaseModel) -> JSONResponse:
    return JSONResponse(
        headers=no_store_headers,
        content=pydantic_core.to_jsonable_python(structured.model_dump(mode="json")),
    )


def add_library_routes(router: CompanionRouter, rooms: Collection[str]) -> None:
    """Register the library capture route, unless the library room is off on this instance."""

    if "library" not in rooms:
        return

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
                correlation_id=request.scope.get("sidekick.correlation_id"),
            )
        )
        return _answer(saved_item_output(saved))
