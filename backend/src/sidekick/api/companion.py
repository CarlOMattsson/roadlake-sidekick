"""`/companion/v1/`: the paired companion app's adapter (ADR-005).

A thin transport over the same use cases and the same result builders as the MCP tools, so the
app's React rooms read exactly the structured content they read in Claude:

- `GET  /companion/v1/work/agenda`              = `get_work_agenda` (same arguments as query)
- `GET  /companion/v1/work/today`               Arbetes Idag (`limit` 1-50, default 20, `cursor`):
  today's Tasks first, then the overdue ones, open Tasks only (`WorkListService.work_today_page`)
- `GET  /companion/v1/tasks/{task_id}`          = `get_task`
- `GET  /companion/v1/tasks/{task_id}/steps`    = `list_task_steps` (`limit`, `cursor`)
- `GET  /companion/v1/tasks/{task_id}/contacts` = `list_task_contacts` (`limit`, `cursor`)
- `GET  /companion/v1/tasks/{task_id}/external-references` = `list_task_external_references`
  (`limit`, `cursor`)
- `POST /companion/v1/tasks/{task_id}/complete` = `complete_task` (`{"version"}` +
  `Idempotency-Key`, optional query `open_steps`)
- `POST /companion/v1/tasks/{task_id}/reopen`   = `update_task` with `changes={"status": "todo"}`,
  only for a completed Task (the undo of a completion; `{"version"}` + `Idempotency-Key`)
- `POST /companion/v1/tasks/{task_id}/reschedule` = `reschedule_tasks` with this one Task
  (`{"version", "day"}`, the day as a date of the owner's + `Idempotency-Key`;
  `companion:tasks:reschedule`)
- `GET  /companion/v1/work/hierarchy`          = `get_work_hierarchy` (`limit`, `cursor`,
  `include_tasks`, and with it `process_id` for only that Process's node and Tasks)
- `GET  /companion/v1/projects/{project_id}`    = `get_project`
- `GET  /companion/v1/projects/{project_id}/tasks` = `list_tasks` with `project_id`
  (`limit`, `cursor`)
- `GET  /companion/v1/domains/{domain_id}`      = `get_domain`
- `GET  /companion/v1/processes/{process_id}`   = `get_process`
- `POST /companion/v1/steps/{step_id}/complete` = `complete_task_step` (`{"version"}` +
  `Idempotency-Key`)
- `POST /companion/v1/steps/{step_id}/reopen`   = `update_task_step` with `changes={"status":
  "todo"}`, only for a completed Step (the undo of a tick; `{"version"}` + `Idempotency-Key`)
- `POST /companion/v1/tasks`                   = `create_task` (`{"title", "due_at", "description",
  "priority"}` and one place, `project_id`, `process_id` or `domain_id`, + `Idempotency-Key`;
  `companion:work:write`)
- `POST /companion/v1/tasks/{task_id}/update`  = `update_task` with `title`, `description`,
  `due_at`, `project_id`, `process_id`, `domain_id` and `priority` only (`{"version", ...}` +
  `Idempotency-Key`)
- `POST /companion/v1/projects/{project_id}/update` = `update_project` with `title`, `status`,
  `description`, `start_date` and `target_date` only (`{"version", ...}` + `Idempotency-Key`)
- `POST /companion/v1/tasks/{task_id}/trash`, `.../untrash`, `.../erase`, `GET /companion/v1/trash`
  and `POST /companion/v1/trash/empty` = `move_to_trash`, `restore_from_trash`, `list_trash`, and
  the permanent removal of a trashed Task (Journal entries, Shopping items and Communications
  matters have the same `trash` and `untrash`; `sidekick.api.companion_trash`)
- `GET  /companion/v1/start`, `GET /companion/v1/suggestions` and the suggestion decisions
  (`sidekick.api.companion_start`): the Start view and the inbox of suggestions from automations
- `POST /companion/v1/library/captures`,
  `GET /companion/v1/review`, `GET /companion/v1/review/cards/{id}` and
  `POST /companion/v1/review/answers`: the reading library and the day's repetition
  (`sidekick.api.companion_library`, `sidekick.api.companion_review`)
- `POST /companion/v1/pair`                     exchange a pairing secret for a device credential
- `POST /companion/v1/pair/requests`            a device without a keyboard (a watch) asks to be
  paired: `{"pairing_secret", "label"}`, the secret being its own; 201 `{"code",
  "expires_in_seconds", "interval_seconds"}`, the code to show. Only while the owner has the window
  open (409 `pairing_closed` otherwise, and nothing is stored)
- `POST /companion/v1/pair/requests/status`     `{"pairing_secret"}`: 200 `{"status":
  "pending" | "approved", "expires_in_seconds", "interval_seconds"}`; `approved` means that
  `/pair` takes the secret now. Never a credential (`sidekick.api.companion_pairing`)
- `GET  /companion/v1/device`                   this device's own status, and `enabled_rooms`: the
  rooms this instance shows (`SIDEKICK_ENABLED_ROOMS`, in the app's order, `work` always), which the
  app reads so it draws no room that is switched off; `/pair` and `/device/renew` answer it too,
  and `timezone`: the owner's IANA zone (`SIDEKICK_OWNER_TIMEZONE`), which the app declares so its
  dates and reminder times are the owner's, not the phone's, and `push_enabled`: whether the server
  delivers push (`SIDEKICK_PUSH_ENABLED`), which the app reads so it hides its push row when off
- `POST /companion/v1/device/renew`             a new credential for this device, only in the last
  7 days before the current one expires (409 `renewal_not_due` with `renew_after` otherwise);
  no body (or `{}`, at most 256 B); 200 like `/pair`; the old credential works until the new
  one is first used, at most 10 minutes; five a day (429 + `Retry-After`)
- `DELETE /companion/v1/device`                 the device unpairs itself
- `PUT  /companion/v1/push/subscription`        register (replace) the device's UnifiedPush endpoint
  (`{"endpoint"}`, `companion:push`; https, an allowed host, port 443; 200 `{"ok": true}`)
- `DELETE /companion/v1/push/subscription`      remove it (204, idempotent)
- `POST /companion/v1/push/test`                 queue a visible test notification to this device
  (202; five an hour per device; only with `SIDEKICK_PUSH_ENABLED`)
- `GET  /companion/v1/reminders/pending`        the reminders not yet shown: `{"timezone",
  "actions", "items": [{"id","kind","title","task_id","due_at","version"}],
  "summary": {"id","today","overdue"} | null}` (at most 20 items, no description; a `due` item
  also has `"scheduled_for"`; `actions` names what this
  device may do with a due Task from the notification; `companion:push`); an item of kind `review`
  has an empty title and `"review_due"`, the number of cards due, and nothing else about the cards
- `POST /companion/v1/reminders/ack`            `{"ids": [...]}` (1-50): shown; 204, idempotent,
  the owner's own only
- `POST /companion/v1/reminders/{reminder_id}/snooze` `{"scheduled_for", "pressed_at"}`: show a
  due reminder again 15 minutes after the press; 200 `{"until"}`, null when the Task is resolved;
  409 when that would be later than a day after the reminder first arrived (`companion:push`; the
  Task is not touched; the same showing snoozed twice is one snooze)

`GET`/`PUT /companion/v1/license` (the instance's license key, D-081: offline signed license keys)
are in
`sidekick.api.companion_license`; the display state also rides as `license` in the `/pair`,
`/device` and `/device/renew` answers.

The route groups live in sibling modules, each added to this router by `create_companion_router`:
pairing and the device's own routes in `sidekick.api.companion_device`, the request a watch makes
before it is paired in `sidekick.api.companion_pairing`, push and reminders in
`sidekick.api.companion_push`, the Work reads in `sidekick.api.companion_work`, Tasks and Steps in
`sidekick.api.companion_tasks`, the Work writes (create and edit a Task, change a Project) in
`sidekick.api.companion_work_writes`, the rooms Shopping and Journal
(`/companion/v1/shopping/...`, `/companion/v1/journal/...`) in `sidekick.api.companion_rooms`, the
reading library and repetition in `sidekick.api.companion_library` and
`sidekick.api.companion_review`, and deleting with undo, the trash list and emptying it in
`sidekick.api.companion_trash`, and the device tool routes (`/companion/v1/tools/<name>`, one per
row of `sidekick.companion.device_tools`, ADR-016) in `sidekick.api.companion_tools`. This module
holds what they share: the problem envelope, the route class, authentication and the body helpers.

Every authenticated route verifies the bearer as a companion credential on each request (digest,
purpose, expiry, revocation, active owner), checks the operation's device capability, and calls
the use case with the operation's fixed application scopes (`sidekick.companion.operations`).
The owner is always the credential's; no route takes an owner id. Errors use one versioned
problem envelope with a closed vocabulary and never echo input, titles or server text. Nothing
here logs a token, a secret, a title or a query value; the request log carries only the
operation name and the outcome.

Off unless `SIDEKICK_COMPANION_ENABLED=true`; the routes are then not registered at all. They are
kept out of the browser OpenAPI document (the browser client never calls them): the result shapes
are the MCP tools' output schemas (`contracts/mcp-tools.generated.json`), and the routes, their
inputs and the refusal vocabulary (`PROBLEMS`) are published for the app's client as
`contracts/companion-api.generated.json`, generated by `sidekick.api.export_companion_contract`.
A route declares its JSON body in its `CompanionRouteSpec(..., body=RequestBody(...))` and reads it
with `RequestBody.read`, so the contract and the handler cannot disagree.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Awaitable, Callable, Collection, Coroutine
from dataclasses import dataclass
from datetime import datetime
from time import monotonic
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from pydantic import ValidationError as PydanticValidationError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException
from starlette.types import Message

from sidekick.api.ingress_problem import problem_response as _problem_response
from sidekick.api.pairing_budget import (
    DEFAULT_FAILURES_GLOBAL_PER_MINUTE,
    DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE,
    DEFAULT_RESERVE_PER_MINUTE,
    PAIRING_MAXIMUM_FAILURES_PER_MINUTE,
    PairingBudget,
    PollBudget,
)
from sidekick.companion.operations import CapabilityMissing
from sidekick.companion.push_reminders import ReminderService
from sidekick.companion.response_budget import ensure_within_budget
from sidekick.composition import container_of
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.shared.auth import CompanionCredential
from sidekick.shared.errors import (
    CLIENT_INPUT_ERRORS,
    ConflictError,
    IdempotencyKeyReusedError,
    NotFoundError,
)
from sidekick.shared.errors import ValidationError as SidekickValidationError
from sidekick.shared.errors.core import InternalFaultError, PermissionDeniedError, SidekickError
from sidekick.shared.observability import safe_log_fields
from sidekick.shared.rooms import ROOMS, disabled_scopes, ordered
from sidekick.shared.text_guard import contains_nul
from sidekick.shared.types import Actor

LOGGER = logging.getLogger("sidekick.companion")

COMPANION_PREFIX = "/companion/v1"
API_VERSION = "companion.v1"
# Only failed exchanges spend the pairing budgets (see `sidekick.api.pairing_budget`). The secret
# has 256 bits, so the limits are no guard against guessing; they bound the unauthenticated work
# (a digest and one UPDATE) a caller who knows the URL can make the server do. Each client address
# may fail 10 times a minute, all clients together 30, ten times what a person mistyping or
# retrying a scan produces. A client that has spent its own budget is refused with 429 before any
# database work; the global budget only gates clients that failed recently, so one stranger's
# failures cannot refuse the owner's valid code from another address.
PAIR_FAILURES_PER_CLIENT_PER_MINUTE = DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE
PAIR_FAILURES_PER_MINUTE = DEFAULT_FAILURES_GLOBAL_PER_MINUTE
PAIR_RESERVE_PER_MINUTE = DEFAULT_RESERVE_PER_MINUTE
# The requests a watch makes before it is paired. Each route has a budget of its own (per client,
# for clients that failed recently, reserve; a minute), so neither can spend the one of `/pair`.
# Asking to be paired is never refunded; a status answer is, so a watch that polls every five
# seconds spends nothing. All three routes also have the total limit, for every client together.
PAIR_REQUEST_BUDGET = (5, 10, 2)
PAIR_STATUS_BUDGET = (10, 10, 3)
PAIR_POLLS_PER_MINUTE = 20
MAX_TASK_BODY_BYTES = 4096
_NO_STORE = {"Cache-Control": "no-store"}


@dataclass(frozen=True, slots=True)
class ProblemKind:
    """One entry of the closed vocabulary of refusals: the status and code a client can see, the
    closed `reason` values that code may carry, and the headers and extra fields it adds."""

    status: int
    code: str
    title: str
    reasons: tuple[str, ...] = ()
    headers: tuple[str, ...] = ()
    extra_fields: tuple[str, ...] = ()


# The closed reasons a use case's conflict may carry to a device: the ones the use cases behind the
# device tools and the phone's own routes raise as a `ConflictError`. A reason that is not listed is
# dropped, so the answer is a bare 409, and the error's own text is never sent either way.
CONFLICT_REASONS: tuple[str, ...] = (
    "stale_version",
    "not_completed",
    "own_device",
    "plan_changed",
    "plan_not_approved",
    "step_not_ready",
    "run_not_open",
    "ai_limit_reached",
    "ai_runner_off",
    "ai_budget_reached",
    "automation_changed",
    "answer_not_changeable",
    "library_page_exists",
    "library_taken",
    "library_item_processed",
    "fact_already_decided",
    "matter_resolved",
    "client_update_required",
    "trash_changed",
    "consent_changed",
    "not_shared",
    "held",
)

# Every refusal a companion route can answer. `tests/unit/test_companion_contract.py` checks that
# each `CompanionProblem` raised in `sidekick.api.companion*` is listed here, and the published
# contract (`contracts/companion-api.generated.json`) is built from it.
PROBLEMS: tuple[ProblemKind, ...] = (
    ProblemKind(400, "bad_request", "Bad request"),
    ProblemKind(401, "unauthorized", "Authentication required", headers=("WWW-Authenticate",)),
    ProblemKind(401, "pairing_invalid", "Pairing secret is invalid, expired or already used"),
    ProblemKind(403, "forbidden", "Forbidden", reasons=("capability_missing",)),
    ProblemKind(404, "not_found", "Not found"),
    ProblemKind(405, "method_not_allowed", "Method not allowed"),
    ProblemKind(
        409,
        "conflict",
        "Conflict",
        reasons=(
            "idempotency_key_reused",
            *CONFLICT_REASONS,
            "no_subscription",
            "renewal_not_due",
            "pairing_closed",
        ),
        extra_fields=("renew_after",),
    ),
    ProblemKind(413, "payload_too_large", "Payload too large"),
    ProblemKind(415, "unsupported_media_type", "Unsupported media type"),
    ProblemKind(
        422,
        "validation_error",
        "Request validation failed",
        reasons=("endpoint_not_allowed", "library_off"),
        # `refusal`: the closed code of a library rule that refused the input (`url_invalid`,
        # `source_empty`, `too_long` ...); never a part of the refused text.
        extra_fields=("refusal",),
    ),
    ProblemKind(429, "rate_limited", "Too many requests", headers=("Retry-After",)),
)


class CompanionProblem(Exception):
    """A refusal with a closed code; the route class renders it as the versioned envelope."""

    def __init__(
        self,
        status: int,
        code: str,
        title: str,
        *,
        reason: str | None = None,
        headers: dict[str, str] | None = None,
        extra: dict[str, object] | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.title = title
        self.reason = reason
        self.headers = headers
        self.extra = extra


def _nul_problem() -> CompanionProblem:
    return CompanionProblem(422, "validation_error", "Request validation failed")


def problem_response(request: Request, problem: CompanionProblem) -> JSONResponse:
    extra: dict[str, Any] = {"api_version": API_VERSION}
    if problem.reason is not None:
        extra["reason"] = problem.reason
    if problem.extra is not None:
        extra.update(problem.extra)
    return _problem_response(
        request.scope,
        status=problem.status,
        code=problem.code,
        title=problem.title,
        headers={**_NO_STORE, **(problem.headers or {})},
        type_prefix="urn:sidekick:companion:v1:error",
        extra=extra,
    )


_VALIDATION_REASONS = ("library_off",)
_REFUSAL_CODE = re.compile(r"[a-z][a-z_]{0,63}")


def _library_refusal(error: LibraryRefusedError) -> CompanionProblem:
    """422 with the library rule's closed code. The code is checked to be one: a refusal that is
    anything else is sent without it, so a refused text could never be echoed."""

    code = error.refusal if _REFUSAL_CODE.fullmatch(error.refusal) else None
    return CompanionProblem(
        422,
        "validation_error",
        "Request validation failed",
        extra=None if code is None else {"refusal": code},
    )


def _translate(error: Exception) -> CompanionProblem | None:
    """The envelope for a known failure; `None` lets anything else become a server error."""

    if isinstance(error, CompanionProblem):
        return error
    if isinstance(error, LibraryRefusedError):
        return _library_refusal(error)
    if isinstance(error, SidekickValidationError):
        # Closed reasons only: the owner's own switch for the library.
        reason = error.reason if error.reason in _VALIDATION_REASONS else None
        return CompanionProblem(422, "validation_error", "Request validation failed", reason=reason)
    if isinstance(error, RequestValidationError):
        return CompanionProblem(422, "validation_error", "Request validation failed")
    if isinstance(error, InternalFaultError):
        return None
    if isinstance(error, CapabilityMissing):
        return CompanionProblem(403, "forbidden", "Forbidden", reason="capability_missing")
    if isinstance(error, PermissionDeniedError):
        return CompanionProblem(403, "forbidden", "Forbidden")
    if isinstance(error, NotFoundError):
        return CompanionProblem(404, "not_found", "Not found")
    if isinstance(error, ConflictError):
        # Closed reasons only; the error's own text and subject (a title) are never sent.
        reason: str | None = None
        if isinstance(error, IdempotencyKeyReusedError):
            reason = "idempotency_key_reused"
        elif error.reason in CONFLICT_REASONS:
            reason = error.reason
        return CompanionProblem(409, "conflict", "Conflict", reason=reason)
    if isinstance(error, SidekickError):
        return CompanionProblem(400, "bad_request", "Bad request")
    if isinstance(error, CLIENT_INPUT_ERRORS):
        return CompanionProblem(400, "bad_request", "Bad request")
    if isinstance(error, HTTPException):
        codes = {
            401: ("unauthorized", "Authentication required"),
            403: ("forbidden", "Forbidden"),
            404: ("not_found", "Not found"),
            405: ("method_not_allowed", "Method not allowed"),
        }
        code, title = codes.get(error.status_code, ("bad_request", "Bad request"))
        return CompanionProblem(error.status_code, code, title)
    return None


class CompanionRoute(APIRoute):
    """Render every refusal of a companion route, request validation included, as the
    versioned companion envelope, and record one content-free log line per request."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()
        operation = str(self.operation_id or self.name)

        async def companion_handler(request: Request) -> Response:
            try:
                # A NUL cannot be stored, so it is a client error, not a database failure. The URL
                # is structure, not data: refusing it before authentication reveals nothing.
                url_values = [*request.query_params.multi_items(), *request.path_params.items()]
                if contains_nul(url_values):
                    raise _nul_problem()
                response = await handler(request)
                ensure_within_budget(bytes(response.body))
            except Exception as error:
                problem = _translate(error)
                if problem is None:
                    _log(request, operation, 500)
                    raise
                _log(request, operation, problem.status, problem.code)
                return problem_response(request, problem)
            _log(request, operation, response.status_code)
            return response

        return companion_handler


def _log(request: Request, operation: str, status: int, code: str | None = None) -> None:
    fields: dict[str, object] = {
        "correlation_id": request.scope.get("sidekick.correlation_id", "unknown"),
        "companion_operation": operation,
        "http_status": status,
        "outcome": "success" if status < 400 else "denied" if status < 500 else "failure",
    }
    if code is not None:
        fields["companion_error"] = code
    container_of(request).telemetry.count(
        "sidekick.companion.requests",
        {"companion.operation": operation, "outcome": str(fields["outcome"])},
    )
    LOGGER.info("companion_request", extra=safe_log_fields(fields))


JSON_CONTENT = "application/json"
MULTIPART_CONTENT = "multipart/form-data"
# Most parts of a multipart form: the photo upload has two files and eight small fields.
MAX_FORM_PARTS = 12


@dataclass(frozen=True, slots=True)
class RequestBody[Model: BaseModel]:
    """A route's body: the model, and the largest body that is read for it.

    The route declares it once in its `CompanionRouteSpec(..., body=...)` and reads it with
    `read`, so the published contract and the handler cannot name different models or limits.
    `required=False` is for a body that may be left out entirely (an empty object is then the
    only legal value). The body is JSON, except for a route that declares `content_type` as
    `multipart/form-data` (a photo upload): its parts are the model's fields, a file part being a
    `bytes` field.
    """

    model: type[Model]
    max_bytes: int
    required: bool = True
    content_type: str = JSON_CONTENT

    async def read(self, request: Request) -> Model:
        """The body, read only after authentication and capped; a refusal never echoes it."""

        if self.content_type not in request.headers.get("content-type", ""):
            raise CompanionProblem(415, "unsupported_media_type", "Unsupported media type")
        body = await _bounded_body(request, self.max_bytes)
        try:
            if self.content_type == MULTIPART_CONTENT:
                parsed = self.model.model_validate(await _form_fields(request, body))
            else:
                parsed = self.model.model_validate_json(body)
        except (PydanticValidationError, MultiPartException):
            raise CompanionProblem(422, "validation_error", "Request validation failed") from None
        if contains_nul(parsed.model_dump()):
            raise _nul_problem()
        return parsed


@dataclass(frozen=True, slots=True)
class CompanionRouteSpec:
    """What one companion route is, declared once where it is registered: the HTTP method, the
    path under `COMPANION_PREFIX`, the operation name (the log line, the capability check and the
    published contract's `operationId`), its JSON body, and the response status.
    `unauthenticated` is only for pairing: the exchange, and a watch's request and its status."""

    method: str
    path: str
    operation: str
    body: RequestBody[Any] | None = None
    unauthenticated: bool = False
    status_code: int | None = None


class CompanionRouter(APIRouter):
    """The companion router. Every route is registered through a `CompanionRouteSpec`, and the
    router keeps the specs, so the log line, the tests and the contract export read the registry
    and not the handlers, which stay plain functions."""

    def __init__(self) -> None:
        super().__init__(prefix=COMPANION_PREFIX, route_class=CompanionRoute)
        self.specs: list[CompanionRouteSpec] = []

    def add(self, spec: CompanionRouteSpec, endpoint: Callable[..., Any]) -> None:
        """Register one companion route; none of them is part of the OpenAPI document. A method
        and path, or an operation name, cannot be registered twice."""

        for known in self.specs:
            if (known.method, known.path) == (spec.method, spec.path):
                raise ValueError(f"companion route registered twice: {spec.method} {spec.path}")
            if known.operation == spec.operation:
                raise ValueError(f"companion operation registered twice: {spec.operation}")
        self.specs.append(spec)
        self.add_api_route(
            spec.path,
            endpoint,
            methods=[spec.method],
            include_in_schema=False,
            status_code=spec.status_code,
            operation_id=spec.operation,
        )

    def register(
        self, spec: CompanionRouteSpec
    ) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
        """A decorator that registers the function under `spec` and returns it unchanged."""

        def decorate(endpoint: Callable[..., Any]) -> Callable[..., Any]:
            self.add(spec, endpoint)
            return endpoint

        return decorate

    def spec_for(self, route: object) -> CompanionRouteSpec | None:
        """The spec a route was registered under, or `None` for a route that has none."""

        if not isinstance(route, APIRoute):
            return None
        return next((spec for spec in self.specs if spec.operation == route.operation_id), None)


def _bearer(request: Request) -> str:
    header = request.headers.get("authorization", "")
    scheme, _, value = header.partition(" ")
    token = value.strip()
    if scheme.lower() != "bearer" or not token or len(token) > 256:
        raise CompanionProblem(
            401,
            "unauthorized",
            "Authentication required",
            headers={"WWW-Authenticate": 'Bearer realm="sidekick-companion"'},
        )
    return token


def companion_credential(request: Request) -> CompanionCredential:
    """The verified device behind this request, checked afresh on every call."""

    credential = container_of(request).auth.verify_companion_token(_bearer(request))
    if not isinstance(credential, CompanionCredential):
        raise CompanionProblem(
            401,
            "unauthorized",
            "Authentication required",
            headers={
                "WWW-Authenticate": 'Bearer realm="sidekick-companion", error="invalid_token"'
            },
        )
    return credential


class CompleteTaskRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=1)


def iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


async def _form_fields(request: Request, body: bytes) -> dict[str, Any]:
    """The parts of a multipart body already read: text parts as text, file parts as bytes.

    A part that is sent twice, or a body with more than a handful of parts, is refused: the upload
    form names each field once.
    """

    sent = False

    async def receive() -> Message:
        nonlocal sent
        if sent:
            return {"type": "http.disconnect"}
        sent = True
        return {"type": "http.request", "body": body, "more_body": False}

    form = await Request(request.scope, receive).form(
        max_files=MAX_FORM_PARTS, max_fields=MAX_FORM_PARTS
    )
    fields: dict[str, Any] = {}
    for name, value in form.multi_items():
        if name in fields:
            raise MultiPartException("a field was sent twice")
        fields[name] = await value.read() if isinstance(value, UploadFile) else value
    return fields


async def _bounded_body(request: Request, limit: int) -> bytes:
    received = bytearray()
    async for chunk in request.stream():
        received.extend(chunk)
        if len(received) > limit:
            raise CompanionProblem(413, "payload_too_large", "Payload too large")
    return bytes(received)


# The helpers the sibling `sidekick.api.companion_*` modules share with this module.
no_store_headers = _NO_STORE
bounded_body = _bounded_body
bearer_token = _bearer
translate_error = _translate


async def authenticated(request: Request) -> CompanionCredential:
    """Dependency of the write routes: a caller without a valid token is refused with 401
    before the body is read or parsed."""

    return await run_in_threadpool(companion_credential, request)


def credential_for(request: Request) -> Awaitable[CompanionCredential]:
    """The verified device behind this request, for routes that read no body."""

    return run_in_threadpool(companion_credential, request)


def within_rooms(actor: Actor, rooms: Collection[str]) -> Actor:
    """The actor minus the scopes of the rooms this instance switches off.

    The MCP surface narrows its actor the same way (`room_actor_provider`), so a view that reads
    across rooms (Start, the inbox, the day's cards) never shows or applies what belongs to a room
    that is off, whatever the device was granted.
    """

    off = disabled_scopes(rooms)
    return Actor(actor.user_id, actor.scopes - off) if off else actor


Credential = Annotated[CompanionCredential, Depends(authenticated)]
IdempotencyKey = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=128)]


TASK_BODY = RequestBody(CompleteTaskRequest, MAX_TASK_BODY_BYTES)


async def task_body(request: Request) -> CompleteTaskRequest:
    """The `{"version"}` body of complete and reopen, read only after authentication and capped
    at `MAX_TASK_BODY_BYTES`; FastAPI's own body model would read it before any dependency."""

    return await TASK_BODY.read(request)


def reminder_service(request: Request) -> ReminderService:
    return container_of(request).reminders


def create_companion_router(
    clock: Callable[[], float] = monotonic,
    rooms: Collection[str] = ROOMS,
    *,
    health: bool = True,
) -> CompanionRouter:
    """The companion routes, with this app's own pairing rate limit."""

    router = CompanionRouter()

    def pairing_budget(per_client: int, global_limit: int, reserve: int) -> PairingBudget:
        return PairingBudget(
            per_client,
            global_limit,
            reserve,
            clock,
            total_limit=PAIRING_MAXIMUM_FAILURES_PER_MINUTE,
        )

    failed_pairings = pairing_budget(
        PAIR_FAILURES_PER_CLIENT_PER_MINUTE, PAIR_FAILURES_PER_MINUTE, PAIR_RESERVE_PER_MINUTE
    )
    # Additive: an older app reads `device` and ignores this field.
    enabled_rooms = list(ordered(rooms))

    # The route groups live in sibling modules, which import this one; the imports wait until
    # this module is complete.
    from sidekick.api.companion_device import add_device_routes
    from sidekick.api.companion_health import add_health_routes
    from sidekick.api.companion_library import add_library_routes
    from sidekick.api.companion_license import add_license_routes
    from sidekick.api.companion_pairing import add_pairing_request_routes
    from sidekick.api.companion_push import add_push_routes
    from sidekick.api.companion_review import add_review_routes
    from sidekick.api.companion_rooms import add_room_routes
    from sidekick.api.companion_start import add_start_routes
    from sidekick.api.companion_tasks import add_task_routes
    from sidekick.api.companion_tools import add_tool_routes
    from sidekick.api.companion_trash import add_trash_routes
    from sidekick.api.companion_work import add_work_routes
    from sidekick.api.companion_work_writes import add_work_write_routes

    add_device_routes(router, failed_pairings, enabled_rooms)
    add_pairing_request_routes(
        router,
        request_budget=pairing_budget(*PAIR_REQUEST_BUDGET),
        status_budget=pairing_budget(*PAIR_STATUS_BUDGET),
        polls=PollBudget(PAIR_POLLS_PER_MINUTE, clock),
    )
    add_push_routes(router)
    add_work_routes(router)
    add_task_routes(router)
    add_work_write_routes(router)
    add_room_routes(router, rooms)
    add_library_routes(router, rooms)
    add_review_routes(router, rooms)
    add_start_routes(router, rooms)
    add_trash_routes(router, rooms)
    add_license_routes(router)
    add_tool_routes(router)
    if health:
        add_health_routes(router)
    return router
