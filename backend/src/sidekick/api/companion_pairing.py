"""`/companion/v1/pair/requests`: how a watch asks to be paired, before it calls `/pair` (ADR-005).

Both routes are unauthenticated, so they are the only ones besides `/pair` that a stranger can
reach. Neither returns a credential, a label or an id, and neither takes a code: approving is the
owner's operator command (`sidekick.companion.cli`), never a route. The secret is in the body, so it
is never in a URL, and the request log carries only the operation name and the outcome.

The budget is spent after the body is parsed and before any database work (`spend_pairing_budget`).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import (
    API_VERSION,
    CompanionProblem,
    CompanionRouter,
    CompanionRouteSpec,
    RequestBody,
    no_store_headers,
)
from sidekick.api.companion_device import count_pairing_failure, spend_pairing_budget
from sidekick.api.pairing_budget import PairingBudget, PollBudget
from sidekick.companion.pairing_requests import (
    POLL_INTERVAL_SECONDS,
    REQUEST_LABEL_PATTERN,
    REQUEST_SECRET_PATTERN,
    PairingClosed,
    PairingRequestRefused,
    PairingRequestService,
    PairingWindowFull,
)
from sidekick.composition import container_of

MAX_PAIR_REQUEST_BODY_BYTES = 1024


class PairingRequestBody(BaseModel):
    """What a device sends to ask: its own secret and its name. It cannot name any right."""

    model_config = ConfigDict(extra="forbid")

    pairing_secret: str = Field(pattern=REQUEST_SECRET_PATTERN)
    label: str = Field(pattern=REQUEST_LABEL_PATTERN, max_length=40)


class PairingStatusBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pairing_secret: str = Field(pattern=REQUEST_SECRET_PATTERN)


REQUEST_BODY = RequestBody(PairingRequestBody, MAX_PAIR_REQUEST_BODY_BYTES)
STATUS_BODY = RequestBody(PairingStatusBody, MAX_PAIR_REQUEST_BODY_BYTES)


def _service(request: Request) -> PairingRequestService:
    return container_of(request).pairing_requests


def _invalid(request: Request) -> CompanionProblem:
    """The one answer for a secret that cannot be used, whatever the reason."""

    count_pairing_failure(request, limited=False)
    return CompanionProblem(
        401, "pairing_invalid", "Pairing secret is invalid, expired or already used"
    )


def _limited(request: Request, retry_after_seconds: int) -> CompanionProblem:
    count_pairing_failure(request, limited=True)
    return CompanionProblem(
        429,
        "rate_limited",
        "Too many requests",
        headers={"Retry-After": str(retry_after_seconds)},
    )


def make_pair_request(budget: PairingBudget) -> Callable[[Request], Awaitable[JSONResponse]]:
    """The `POST /pair/requests` handler. Its budget is never refunded: asking is rare."""

    async def pair_request(request: Request) -> JSONResponse:
        payload = await REQUEST_BODY.read(request)
        spend_pairing_budget(request, budget)
        try:
            issued = await run_in_threadpool(
                _service(request).request, payload.pairing_secret, payload.label
            )
        except PairingClosed:
            raise CompanionProblem(409, "conflict", "Conflict", reason="pairing_closed") from None
        except PairingRequestRefused:
            raise _invalid(request) from None
        except PairingWindowFull as full:
            raise _limited(request, full.retry_after_seconds) from None
        return JSONResponse(
            status_code=201,
            headers=no_store_headers,
            content={
                "api_version": API_VERSION,
                "code": issued.code,
                "expires_in_seconds": issued.expires_in_seconds,
                "interval_seconds": POLL_INTERVAL_SECONDS,
            },
        )

    return pair_request


def make_pair_status(
    budget: PairingBudget, polls: PollBudget
) -> Callable[[Request], Awaitable[JSONResponse]]:
    """The `POST /pair/requests/status` handler. A 200 gives its reservation back."""

    async def pair_status(request: Request) -> JSONResponse:
        payload = await STATUS_BODY.read(request)
        reservation = spend_pairing_budget(request, budget)
        found = await run_in_threadpool(_service(request).status, payload.pairing_secret)
        if found is None:
            raise _invalid(request)
        wait = polls.take(found.request_id)
        if wait is not None:
            # The reservation stays spent, so polling too fast ends up refused before the database.
            raise _limited(request, wait)
        reservation.refund()
        return JSONResponse(
            headers=no_store_headers,
            content={
                "api_version": API_VERSION,
                "status": found.status,
                "expires_in_seconds": found.expires_in_seconds,
                "interval_seconds": POLL_INTERVAL_SECONDS,
            },
        )

    return pair_status


def add_pairing_request_routes(
    router: CompanionRouter,
    *,
    request_budget: PairingBudget,
    status_budget: PairingBudget,
    polls: PollBudget,
) -> None:
    """Register the two routes a device uses before it is paired."""

    router.add(
        CompanionRouteSpec(
            "POST",
            "/pair/requests",
            "device.pair_request",
            body=REQUEST_BODY,
            unauthenticated=True,
            status_code=201,
        ),
        make_pair_request(request_budget),
    )
    router.add(
        CompanionRouteSpec(
            "POST",
            "/pair/requests/status",
            "device.pair_status",
            body=STATUS_BODY,
            unauthenticated=True,
        ),
        make_pair_status(status_budget, polls),
    )
