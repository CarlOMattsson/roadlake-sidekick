"""`/companion/v1/review` routes: the day's spaced repetition on the phone (ADR-005).

Repetition belongs to the always-on `start` room, so these routes exist on every instance, except
the card route: a card's text is library text, so that route goes with the `library` room. Added to
the companion router by `create_companion_router` (sidekick.api.companion), which also supplies
the route class, so every refusal here is the same versioned problem envelope and the request log
carries only the operation name and the outcome: never a question, an answer or a card. Each route
is the use case of the repetition tool of the same name (`sidekick.review.application`) and answers
its structured content (`sidekick.structured.review`):

- `GET  /companion/v1/review`                 = `get_review`: the counts of the day and which card
  is next, never what a card asks (`companion:review`)
- `GET  /companion/v1/review/cards/{card_id}` = both sides of one card, for the owner's phone only
- `POST /companion/v1/review/answers`         = one to 50 answers, `{"answers": [{"card_id",
  "grade": "again" | "good", "reviewed_at" (with a time zone), "client_review_id" (8-64
  characters), "duration_ms", "corrects"}]}`; the answer on `{"outcomes": [...], "review": {...}}`,
  one outcome for each answer in the order sent: `ok`, `duplicate` (a success: that answer was
  written before), `card_gone`, `too_old`, `conflict` (that key came with another answer before) or
  `not_changeable`. One answer that cannot be written never stops the others

The owner may change the latest answer on a card, on the day it was given: `corrects` is its id,
which `review.last_answer` names, and `reviewed_at` the moment of the change. The new answer takes
the place of the old one; any other answer is `not_changeable`.

An answer carries its own key, `client_review_id`, so a phone that was offline and sends the same
answers again writes nothing twice; the route needs no `Idempotency-Key`. Another owner's card is
`card_gone` in a batch and 404 on the card route, and the owner is always the credential's. The
actor is narrowed by the rooms that are switched off, as Start's is, so the counts leave out what
belongs to a room that is off.
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Annotated, Literal
from uuid import UUID

import pydantic_core
from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import (
    CompanionRouter,
    CompanionRouteSpec,
    Credential,
    RequestBody,
    credential_for,
    no_store_headers,
    within_rooms,
)
from sidekick.companion.operations import (
    REVIEW_ANSWER,
    REVIEW_CARD,
    REVIEW_READ,
    operation_actor,
)
from sidekick.composition import container_of
from sidekick.review.application import MAX_BATCH, MAX_CLIENT_ID_CHARS, AnswerInput
from sidekick.review.domain.cards import AnswerChannel
from sidekick.review.domain.scheduling import Grade
from sidekick.structured.review import answered_output, card_output, review_output

MAX_ANSWERS_BODY_BYTES = 64 * 1024
MAX_DURATION_MS = 600_000
MIN_CLIENT_ID_CHARS = 8

GradeName = Literal["again", "good"]
# Version 1 of the schedule writes only these two grades (`Grade`).
GRADES: dict[GradeName, Grade] = {"again": Grade.AGAIN, "good": Grade.GOOD}


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AnswerItem(_Body):
    card_id: UUID
    grade: GradeName
    reviewed_at: AwareDatetime
    client_review_id: Annotated[
        str, Field(min_length=MIN_CLIENT_ID_CHARS, max_length=MAX_CLIENT_ID_CHARS)
    ]
    duration_ms: Annotated[int, Field(ge=0, le=MAX_DURATION_MS)] | None = None
    corrects: UUID | None = None


class AnswersBody(_Body):
    answers: Annotated[list[AnswerItem], Field(min_length=1, max_length=MAX_BATCH)]


ANSWERS_BODY = RequestBody(AnswersBody, MAX_ANSWERS_BODY_BYTES)


def _answer(structured: BaseModel) -> JSONResponse:
    return JSONResponse(
        headers=no_store_headers,
        content=pydantic_core.to_jsonable_python(structured.model_dump(mode="json")),
    )


def add_review_routes(router: CompanionRouter, rooms: Collection[str]) -> None:
    """Register the repetition routes; the card route only while the library room is on."""

    @router.register(CompanionRouteSpec("GET", "/review", REVIEW_READ.name))
    async def review(request: Request) -> JSONResponse:
        credential = await credential_for(request)
        actor = within_rooms(operation_actor(credential, REVIEW_READ), rooms)
        container = container_of(request)
        overview = await run_in_threadpool(lambda: container.review.get_review(actor))
        return _answer(review_output(overview))

    if "library" in rooms:

        @router.register(CompanionRouteSpec("GET", "/review/cards/{card_id}", REVIEW_CARD.name))
        async def review_card(request: Request, card_id: UUID) -> JSONResponse:
            credential = await credential_for(request)
            actor = within_rooms(operation_actor(credential, REVIEW_CARD), rooms)
            container = container_of(request)
            face = await run_in_threadpool(lambda: container.review.get_card(actor, card_id))
            return _answer(card_output(face))

    @router.register(
        CompanionRouteSpec("POST", "/review/answers", REVIEW_ANSWER.name, body=ANSWERS_BODY)
    )
    async def review_answers(request: Request, credential: Credential) -> JSONResponse:
        actor = within_rooms(operation_actor(credential, REVIEW_ANSWER), rooms)
        body = await ANSWERS_BODY.read(request)
        container = container_of(request)
        answers = [
            AnswerInput(
                card_id=item.card_id,
                grade=GRADES[item.grade],
                reviewed_at=item.reviewed_at,
                client_review_id=item.client_review_id,
                duration_ms=item.duration_ms,
                corrects=item.corrects,
            )
            for item in body.answers
        ]
        batch = await run_in_threadpool(
            lambda: container.review.answer_batch(actor, answers, AnswerChannel.COMPANION)
        )
        return _answer(answered_output(batch))
