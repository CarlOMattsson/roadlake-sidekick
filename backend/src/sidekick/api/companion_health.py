"""`/companion/v1/health/` routes: the owner's health data on their own phone (ADR-018).

The contract, route by route, is in `sidekick.api.companion_health_models`. Granting consent and
deleting are done here and nowhere else: no token and no connector holds those scopes. Nothing is
logged beyond the operation name and the outcome, and no refusal repeats a value.

Not registered at all with the health features off (`SIDEKICK_HEALTH_ENABLED=false`).
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from sidekick.api.companion import (
    CompanionRouter,
    CompanionRouteSpec,
    Credential,
    IdempotencyKey,
    RequestBody,
    credential_for,
    no_store_headers,
)
from sidekick.api.companion_health_models import (
    BatchAnswer,
    CheckinBody,
    CheckinItem,
    CheckinRecordedAnswer,
    CheckinsAnswer,
    ConsentAnswer,
    ConsentItem,
    ConsentsAnswer,
    ConsentState,
    ConsentTexts,
    ErasedAnswer,
    GrantBody,
    GuardInfo,
    HeldBody,
    HeldInfo,
    PauseBody,
    QuestionItem,
    QuestionsAnswer,
    Seen,
    SummariesAnswer,
    SummaryBatchBody,
    SummaryItem,
    Text,
)
from sidekick.checkins.domain.consent import CONSENT_STATEMENTS
from sidekick.checkins.domain.instruments import Instrument, Question
from sidekick.companion.operations import (
    HEALTH_CHECKIN_PUT,
    HEALTH_CHECKINS_DELETE,
    HEALTH_CHECKINS_READ,
    HEALTH_CONSENT_GRANT,
    HEALTH_CONSENT_PAUSE,
    HEALTH_CONSENT_WITHDRAW,
    HEALTH_CONSENTS,
    HEALTH_DATA_DELETE,
    HEALTH_HELD,
    HEALTH_QUESTIONS,
    HEALTH_SUMMARIES_PUT,
    HEALTH_SUMMARIES_READ,
    CompanionOperation,
    operation_actor,
)
from sidekick.composition import Container, container_of
from sidekick.health.application.checkins import NewCheckin
from sidekick.health.application.consents import Overview
from sidekick.health.application.gate import GuardSummary, SeenSequence
from sidekick.health.application.retention import first_open_day
from sidekick.health.application.summaries import Batch
from sidekick.health.domain.categories import Category, Purpose
from sidekick.health.domain.consent import (
    CLAUDE_MEASURED_STATEMENT,
    CLAUDE_OWN_ANSWERS_STATEMENT,
    CONSENT_VERSION,
    INTENDED_PURPOSE,
    MEASURED_STATEMENTS,
    Consent,
)
from sidekick.health.domain.records import DaySummary
from sidekick.shared.errors.core import ValidationError
from sidekick.shared.locale import LocalizedText
from sidekick.shared.types import Actor, Clock, SystemClock

_SMALL_BODY_BYTES = 2048
# 62 days of one category, with room for the longest source name and every exercise kind.
_BATCH_BODY_BYTES = 40_960
DEFAULT_RANGE_DAYS = 30
MAX_RANGE_DAYS = 366

GRANT_BODY = RequestBody(GrantBody, _SMALL_BODY_BYTES)
PAUSE_BODY = RequestBody(PauseBody, _SMALL_BODY_BYTES)
BATCH_BODY = RequestBody(SummaryBatchBody, _BATCH_BODY_BYTES)
CHECKIN_BODY = RequestBody(CheckinBody, _SMALL_BODY_BYTES)
HELD_BODY = RequestBody(HeldBody, _SMALL_BODY_BYTES)

_From = Annotated[date | None, Query(alias="from")]
_To = Annotated[date | None, Query(alias="to")]


def _answer(model: BaseModel) -> JSONResponse:
    return JSONResponse(headers=no_store_headers, content=model.model_dump(mode="json"))


def _seen(seen: Seen | None) -> SeenSequence | None:
    return None if seen is None else (seen.instance_id, seen.sequence)


def _guard(summary: GuardSummary) -> GuardInfo:
    return GuardInfo(
        instance_id=summary.instance_id, sequence=summary.sequence, file_ok=summary.file_ok
    )


def _text(pair: LocalizedText) -> Text:
    return Text(sv=pair["sv"], en=pair["en"])


def _consent(purpose: Purpose, consent: Consent | None, device_id: UUID) -> ConsentItem:
    if consent is None:
        return ConsentItem(purpose=purpose, state="off")
    here = consent.device_id == device_id
    state: ConsentState = consent.state if consent.current else "outdated"
    return ConsentItem(
        purpose=purpose,
        state=state,
        consent_id=consent.consent_id if here else None,
        this_device=here,
        granted_at=consent.granted_at,
    )


def _texts() -> ConsentTexts:
    return ConsentTexts(
        intended_purpose=_text(INTENDED_PURPOSE),
        measured=[_text(item) for item in MEASURED_STATEMENTS],
        check_ins=[_text(item) for item in CONSENT_STATEMENTS],
        claude_measured=_text(CLAUDE_MEASURED_STATEMENT),
        claude_own_answers=_text(CLAUDE_OWN_ANSWERS_STATEMENT),
    )


def _consents(overview: Overview, device_id: UUID) -> ConsentsAnswer:
    held = overview.held
    return ConsentsAnswer(
        consent_version=CONSENT_VERSION,
        purposes=[
            _consent(purpose, overview.consents.get(purpose), device_id) for purpose in Purpose
        ],
        texts=_texts(),
        held=None
        if held is None
        else HeldInfo(
            newest_day=held.newest_day,
            categories=list(held.categories),
            rows=held.rows,
            claude=list(held.claude),
        ),
        guard=_guard(overview.guard),
    )


def _questions(instrument: Instrument) -> list[QuestionItem]:
    def item(question: Question) -> QuestionItem:
        return QuestionItem(
            instrument=instrument.id,
            instrument_version=instrument.version,
            slot=instrument.slot,
            frequency=instrument.frequency,
            default_on=instrument.default_on,
            key=question.key,
            name=_text(question.name),
            text=_text(question.text),
            low=_text(question.anchors.low),
            high=_text(question.anchors.high),
            labels=[_text(label) for label in question.labels],
            minimum=question.minimum,
            maximum=question.maximum,
            higher_is=question.higher_is,
        )

    return [item(question) for question in instrument.questions]


def _summary(row: DaySummary) -> SummaryItem:
    return SummaryItem(
        day=row.day,
        value=row.value,
        basis=row.basis,
        source=row.source,
        read_at=row.read_at,
        sessions=row.sessions,
        kinds=None if row.kinds is None else list(row.kinds),
    )


def _range(
    container: Container, first: date | None, last: date | None, clock: Clock
) -> tuple[date, date]:
    """The days asked for: the last thirty by default, at most a year and a day."""

    today = clock.now().astimezone(container.settings.owner_zone).date()
    last = last or today
    if last < first_open_day(today):
        raise ValidationError("the range ends before what is kept")
    first = first or last - timedelta(days=DEFAULT_RANGE_DAYS - 1)
    if not timedelta(0) <= last - first < timedelta(days=MAX_RANGE_DAYS):
        raise ValidationError("the range is empty or longer than a year")
    return first, last


async def _reader(request: Request, operation: CompanionOperation) -> tuple[Actor, UUID]:
    credential = await credential_for(request)
    return operation_actor(credential, operation), credential.device_id


def add_health_routes(router: CompanionRouter, clock: Clock | None = None) -> None:
    """Register the health routes; the caller leaves this out when the features are off."""

    _add_consent_routes(router)
    _add_summary_routes(router, clock or SystemClock())
    _add_checkin_routes(router, clock or SystemClock())


def _add_consent_routes(router: CompanionRouter) -> None:
    @router.register(CompanionRouteSpec("GET", "/health/consents", HEALTH_CONSENTS.name))
    async def health_consents(
        request: Request,
        seen_instance: UUID | None = None,
        seen_sequence: Annotated[int | None, Query(ge=0, le=2**53)] = None,
    ) -> JSONResponse:
        actor, device_id = await _reader(request, HEALTH_CONSENTS)
        service = container_of(request).health.consents
        seen = (
            None
            if seen_instance is None or seen_sequence is None
            else (seen_instance, seen_sequence)
        )
        overview = await run_in_threadpool(lambda: service.overview(actor, seen))
        return _answer(_consents(overview, device_id))

    @router.register(
        CompanionRouteSpec(
            "PUT", "/health/consents/{purpose}", HEALTH_CONSENT_GRANT.name, body=GRANT_BODY
        )
    )
    async def health_consent_grant(
        request: Request, purpose: Purpose, credential: Credential
    ) -> JSONResponse:
        actor = operation_actor(credential, HEALTH_CONSENT_GRANT)
        body = await GRANT_BODY.read(request)
        service = container_of(request).health.consents

        def grant() -> ConsentAnswer:
            consent = service.grant(actor, credential.device_id, purpose, body.version)
            return ConsentAnswer(
                consent=_consent(purpose, consent, credential.device_id),
                guard=_guard(service.guard_summary()),
            )

        return _answer(await run_in_threadpool(grant))

    @router.register(
        CompanionRouteSpec(
            "POST",
            "/health/consents/{purpose}/pause",
            HEALTH_CONSENT_PAUSE.name,
            body=PAUSE_BODY,
        )
    )
    async def health_consent_pause(
        request: Request, purpose: Purpose, credential: Credential
    ) -> JSONResponse:
        actor = operation_actor(credential, HEALTH_CONSENT_PAUSE)
        body = await PAUSE_BODY.read(request)
        service = container_of(request).health.consents

        def pause() -> ConsentAnswer:
            consent = service.pause(actor, purpose, paused=body.paused)
            return ConsentAnswer(
                consent=_consent(purpose, consent, credential.device_id),
                guard=_guard(service.guard_summary()),
            )

        return _answer(await run_in_threadpool(pause))

    @router.register(
        CompanionRouteSpec("DELETE", "/health/consents/{purpose}", HEALTH_CONSENT_WITHDRAW.name)
    )
    async def health_consent_withdraw(request: Request, purpose: Purpose) -> JSONResponse:
        actor, _ = await _reader(request, HEALTH_CONSENT_WITHDRAW)
        service = container_of(request).health.consents

        def withdraw() -> ErasedAnswer:
            service.withdraw(actor, purpose)
            return ErasedAnswer(consent=None, guard=_guard(service.guard_summary()))

        return _answer(await run_in_threadpool(withdraw))

    @router.register(
        CompanionRouteSpec("DELETE", "/health/categories/{category}/data", HEALTH_DATA_DELETE.name)
    )
    async def health_data_delete(request: Request, category: Category) -> JSONResponse:
        actor, device_id = await _reader(request, HEALTH_DATA_DELETE)
        service = container_of(request).health.consents

        def delete() -> ErasedAnswer:
            renewed = service.delete_category(actor, category)
            return ErasedAnswer(
                consent=None if renewed is None else _consent(renewed.purpose, renewed, device_id),
                guard=_guard(service.guard_summary()),
            )

        return _answer(await run_in_threadpool(delete))

    @router.register(CompanionRouteSpec("POST", "/health/held", HEALTH_HELD.name, body=HELD_BODY))
    async def health_held(request: Request, credential: Credential) -> JSONResponse:
        actor = operation_actor(credential, HEALTH_HELD)
        body = await HELD_BODY.read(request)
        service = container_of(request).health.consents

        def answer() -> ConsentsAnswer:
            service.answer_held(actor, credential.device_id, body.answer, _seen(body.seen))
            return _consents(service.overview(actor), credential.device_id)

        return _answer(await run_in_threadpool(answer))


def _add_summary_routes(router: CompanionRouter, clock: Clock) -> None:
    @router.register(
        CompanionRouteSpec(
            "PUT", "/health/summaries/{category}", HEALTH_SUMMARIES_PUT.name, body=BATCH_BODY
        )
    )
    async def health_summaries_put(
        request: Request,
        category: Category,
        credential: Credential,
        idempotency_key: IdempotencyKey,
    ) -> JSONResponse:
        actor = operation_actor(credential, HEALTH_SUMMARIES_PUT)
        body = await BATCH_BODY.read(request)
        container = container_of(request)
        batch = Batch(
            category,
            body.consent_id,
            [
                DaySummary(
                    day=row.day,
                    value=row.value,
                    basis=row.basis,
                    source=row.source,
                    read_at=row.read_at,
                    sessions=row.sessions,
                    kinds=None if row.kinds is None else tuple(row.kinds),
                )
                for row in body.rows
            ],
            body.removed,
        )

        def upload() -> BatchAnswer:
            result = container.health.summaries.upload(
                actor, credential.device_id, batch, key=idempotency_key, seen=_seen(body.seen)
            )
            return BatchAnswer(
                category=category,
                days=list(result.days),
                removed=list(result.removed),
                guard=_guard(container.health.consents.guard_summary()),
            )

        return _answer(await run_in_threadpool(upload))

    @router.register(
        CompanionRouteSpec("GET", "/health/summaries/{category}", HEALTH_SUMMARIES_READ.name)
    )
    async def health_summaries(
        request: Request, category: Category, first: _From = None, last: _To = None
    ) -> JSONResponse:
        actor, _ = await _reader(request, HEALTH_SUMMARIES_READ)
        container = container_of(request)
        start, end = _range(container, first, last, clock)

        def read() -> SummariesAnswer:
            rows = container.health.summaries.history(actor, category, start, end)
            return SummariesAnswer(
                category=category,
                rows=[_summary(row) for row in rows],
                guard=_guard(container.health.consents.guard_summary()),
            )

        return _answer(await run_in_threadpool(read))


def _add_checkin_routes(router: CompanionRouter, clock: Clock) -> None:
    @router.register(CompanionRouteSpec("GET", "/health/questions", HEALTH_QUESTIONS.name))
    async def health_questions(request: Request) -> JSONResponse:
        actor, _ = await _reader(request, HEALTH_QUESTIONS)
        instruments = container_of(request).health.checkins.questions(actor)
        return _answer(
            QuestionsAnswer(
                questions=[item for each in instruments for item in _questions(each)],
                disclaimer=_text(instruments[0].disclaimer),
            )
        )

    @router.register(
        CompanionRouteSpec("PUT", "/health/check-ins", HEALTH_CHECKIN_PUT.name, body=CHECKIN_BODY)
    )
    async def health_checkin_put(
        request: Request, credential: Credential, idempotency_key: IdempotencyKey
    ) -> JSONResponse:
        actor = operation_actor(credential, HEALTH_CHECKIN_PUT)
        body = await CHECKIN_BODY.read(request)
        container = container_of(request)
        checkin = NewCheckin(
            body.instrument, body.instrument_version, body.day, body.slot, body.answers
        )

        def record() -> CheckinRecordedAnswer:
            container.health.checkins.record_from_device(
                actor,
                credential.device_id,
                body.consent_id,
                checkin,
                key=idempotency_key,
                seen=_seen(body.seen),
            )
            return CheckinRecordedAnswer(
                instrument=body.instrument,
                day=body.day,
                slot=body.slot,
                guard=_guard(container.health.consents.guard_summary()),
            )

        return _answer(await run_in_threadpool(record))

    @router.register(CompanionRouteSpec("GET", "/health/check-ins", HEALTH_CHECKINS_READ.name))
    async def health_checkins(
        request: Request, first: _From = None, last: _To = None
    ) -> JSONResponse:
        actor, _ = await _reader(request, HEALTH_CHECKINS_READ)
        container = container_of(request)
        start, end = _range(container, first, last, clock)

        def read() -> CheckinsAnswer:
            entries = container.health.checkins.history(actor, start, end)
            return CheckinsAnswer(
                check_ins=[
                    CheckinItem(
                        instrument=entry.instrument,
                        instrument_version=entry.instrument_version,
                        day=entry.day,
                        slot=entry.slot,
                        answers=dict(entry.answers),
                    )
                    for entry in entries
                ],
                guard=_guard(container.health.consents.guard_summary()),
            )

        return _answer(await run_in_threadpool(read))

    @router.register(
        CompanionRouteSpec("DELETE", "/health/check-ins/{day}", HEALTH_CHECKINS_DELETE.name)
    )
    async def health_checkins_delete(request: Request, day: date) -> JSONResponse:
        actor, _ = await _reader(request, HEALTH_CHECKINS_DELETE)
        container = container_of(request)

        def delete() -> ErasedAnswer:
            container.health.checkins.delete_day(actor, day)
            return ErasedAnswer(
                consent=None, guard=_guard(container.health.consents.guard_summary())
            )

        return _answer(await run_in_threadpool(delete))
