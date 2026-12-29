"""`/companion/v1/` push and reminder routes (ADR-005; D-078, push through UnifiedPush):
`/push/...` and `/reminders/...`.

Added to the companion router by `create_companion_router` (sidekick.api.companion), which also
supplies the route class, so every refusal here is the same versioned problem envelope and the
request log carries only the operation name and the outcome. The routes are listed in the module
docstring of `sidekick.api.companion`.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import (
    CompanionProblem,
    CompanionRouter,
    CompanionRouteSpec,
    Credential,
    RequestBody,
    credential_for,
    iso,
    no_store_headers,
    reminder_service,
)
from sidekick.companion.operations import (
    PUSH_REMINDERS,
    PUSH_SUBSCRIPTION,
    TASK_COMPLETE,
    TASK_RESCHEDULE,
    operation_actor,
)
from sidekick.companion.push import (
    MAX_ENDPOINT_LENGTH,
    EndpointRejected,
    PairingNotFound,
    PushSubscriptionService,
)
from sidekick.companion.push_reminder_models import (
    NoActiveSubscription,
    PendingItem,
    PendingReminders,
    PushTestRateLimited,
)
from sidekick.companion.push_reminders import MAX_ACK_IDS
from sidekick.composition import container_of
from sidekick.shared.auth import CompanionCredential

MAX_PUSH_BODY_BYTES = 2048
MAX_ACK_BODY_BYTES = 4096


class PushSubscriptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The service validates the endpoint (SSRF rules); the cap here keeps the model cheap.
    endpoint: str = Field(min_length=1, max_length=MAX_ENDPOINT_LENGTH)


class AckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ids: list[UUID] = Field(min_length=1, max_length=MAX_ACK_IDS)


class SnoozeReminderRequest(BaseModel):
    """`{"scheduled_for", "pressed_at"}`: the showing that was snoozed, as `pending` named it,
    and when the button was pressed (a press may wait offline)."""

    model_config = ConfigDict(extra="forbid")

    scheduled_for: AwareDatetime
    pressed_at: AwareDatetime


SUBSCRIPTION_BODY = RequestBody(PushSubscriptionRequest, MAX_PUSH_BODY_BYTES)
ACK_BODY = RequestBody(AckRequest, MAX_ACK_BODY_BYTES)
SNOOZE_BODY = RequestBody(SnoozeReminderRequest, MAX_PUSH_BODY_BYTES)


def _push_service(request: Request) -> PushSubscriptionService:
    return container_of(request).push_subscriptions


# What a notification about a due Task may offer, and the operation each offer calls.
_REMINDER_ACTIONS = (
    ("complete", TASK_COMPLETE),
    ("reschedule", TASK_RESCHEDULE),
    ("snooze", PUSH_REMINDERS),
)


def _reminder_actions(credential: CompanionCredential) -> list[str]:
    """The actions this device may take on a due Task, so it draws no button the server refuses."""

    return [
        action
        for action, operation in _REMINDER_ACTIONS
        if operation.capability in credential.scopes
    ]


def _item_json(item: PendingItem) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "id": str(item.id),
        "kind": item.kind,
        "title": item.title,
        "task_id": str(item.task_id) if item.task_id is not None else None,
        "due_at": iso(item.due_at),
        "version": item.version,
    }
    if item.kind == "due":
        # Which showing this is; a snooze names it.
        entry["scheduled_for"] = iso(item.scheduled_for)
    if item.review_due is not None:
        # A repetition reminder: the count of cards due and nothing a card asks about.
        entry["review_due"] = item.review_due
    return entry


def _reminders_json(pending: PendingReminders, timezone: str, actions: list[str]) -> dict[str, Any]:
    """The phone's reminders: ids, a title, times and the version an action is written against.
    No description, no other Task field; a repetition reminder has no title, only the number of
    cards due."""

    return {
        "timezone": timezone,
        "actions": actions,
        "items": [_item_json(item) for item in pending.items],
        "summary": (
            {
                "id": str(pending.summary.id),
                "today": pending.summary.today,
                "overdue": pending.summary.overdue,
            }
            if pending.summary is not None
            else None
        ),
    }


async def push_subscribe(request: Request, credential: Credential) -> JSONResponse:
    actor = operation_actor(credential, PUSH_SUBSCRIPTION)
    body = await SUBSCRIPTION_BODY.read(request)
    try:
        await run_in_threadpool(
            lambda: _push_service(request).subscribe(
                actor.user_id,
                credential.device_id,
                body.endpoint,
                correlation_id=request.scope.get("sidekick.correlation_id"),
            )
        )
    except EndpointRejected:
        # A closed reason; neither the endpoint nor the rule that failed is echoed.
        raise CompanionProblem(
            422, "validation_error", "Request validation failed", reason="endpoint_not_allowed"
        ) from None
    except PairingNotFound:
        raise CompanionProblem(401, "unauthorized", "Authentication required") from None
    return JSONResponse(headers=no_store_headers, content={"ok": True})


async def push_unsubscribe(request: Request, credential: Credential) -> Response:
    actor = operation_actor(credential, PUSH_SUBSCRIPTION)
    await run_in_threadpool(
        lambda: _push_service(request).unsubscribe(
            actor.user_id,
            credential.device_id,
            correlation_id=request.scope.get("sidekick.correlation_id"),
        )
    )
    return Response(status_code=204, headers=no_store_headers)


async def push_test(request: Request, credential: Credential) -> JSONResponse:
    actor = operation_actor(credential, PUSH_REMINDERS)
    if not container_of(request).settings.push_enabled:
        raise CompanionProblem(404, "not_found", "Not found")
    try:
        await run_in_threadpool(
            lambda: reminder_service(request).queue_test(
                actor.user_id,
                credential.device_id,
                correlation_id=request.scope.get("sidekick.correlation_id"),
            )
        )
    except PushTestRateLimited:
        raise CompanionProblem(
            429, "rate_limited", "Too many requests", headers={"Retry-After": "3600"}
        ) from None
    except NoActiveSubscription:
        raise CompanionProblem(409, "conflict", "Conflict", reason="no_subscription") from None
    return JSONResponse(status_code=202, headers=no_store_headers, content={"ok": True})


async def reminders_pending(request: Request) -> JSONResponse:
    credential = await credential_for(request)
    actor = operation_actor(credential, PUSH_REMINDERS)
    pending = await run_in_threadpool(reminder_service(request).pending, actor.user_id)
    return JSONResponse(
        headers=no_store_headers,
        content=_reminders_json(
            pending,
            container_of(request).settings.owner_timezone,
            _reminder_actions(credential),
        ),
    )


async def reminders_ack(request: Request, credential: Credential) -> Response:
    actor = operation_actor(credential, PUSH_REMINDERS)
    body = await ACK_BODY.read(request)
    await run_in_threadpool(reminder_service(request).ack, actor.user_id, body.ids)
    return Response(status_code=204, headers=no_store_headers)


async def reminder_snooze(request: Request, reminder_id: UUID) -> JSONResponse:
    credential = await credential_for(request)
    actor = operation_actor(credential, PUSH_REMINDERS)
    body = await SNOOZE_BODY.read(request)
    until = await run_in_threadpool(
        lambda: reminder_service(request).snooze(
            actor.user_id,
            reminder_id,
            fired_at=body.scheduled_for,
            pressed_at=body.pressed_at,
        )
    )
    # `until` is null when the Task is resolved, so the reminder will not come back.
    return JSONResponse(headers=no_store_headers, content={"until": iso(until)})


def add_push_routes(router: CompanionRouter) -> None:
    """Register the push subscription and reminder routes on the companion router."""

    router.add(
        CompanionRouteSpec(
            "PUT", "/push/subscription", PUSH_SUBSCRIPTION.name, body=SUBSCRIPTION_BODY
        ),
        push_subscribe,
    )
    router.add(
        CompanionRouteSpec(
            "DELETE", "/push/subscription", f"{PUSH_SUBSCRIPTION.name}.remove", status_code=204
        ),
        push_unsubscribe,
    )
    router.add(
        CompanionRouteSpec("POST", "/push/test", f"{PUSH_REMINDERS.name}.test", status_code=202),
        push_test,
    )
    router.add(
        CompanionRouteSpec("GET", "/reminders/pending", f"{PUSH_REMINDERS.name}.pending"),
        reminders_pending,
    )
    router.add(
        CompanionRouteSpec(
            "POST", "/reminders/ack", f"{PUSH_REMINDERS.name}.ack", body=ACK_BODY, status_code=204
        ),
        reminders_ack,
    )
    router.add(
        CompanionRouteSpec(
            "POST",
            "/reminders/{reminder_id}/snooze",
            f"{PUSH_REMINDERS.name}.snooze",
            body=SNOOZE_BODY,
        ),
        reminder_snooze,
    )
