"""The health tools: the owner's daily values and check-ins, when the owner has shared them.

A scope is not the consent: without it every tool that reads or writes values answers
`not_shared` and says nothing about what is stored. No tool the model can see grants or deletes
anything; the two switches for Claude's own access are app-only and take a decision ticket, so
they move only by the owner's tap (ADR-018, sections 4 and 7). A work installation registers
none of them.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Final, cast

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.tools import ToolResult
from pydantic import Field

from sidekick.checkins.domain.instruments import (
    Instrument,
    Question,
    find_instrument,
    offered_instruments,
)
from sidekick.checkins.domain.trend import Response, summarise
from sidekick.health.application.checkins import CheckinEntry, NewCheckin
from sidekick.health.application.retention import first_open_day
from sidekick.health.domain.categories import MEASURED, Category, Purpose
from sidekick.health.domain.comparison import BASELINE_DAYS, compare_latest
from sidekick.health.domain.consent import (
    CLAUDE_MEASURED_STATEMENT,
    CLAUDE_OWN_ANSWERS_STATEMENT,
    CONSENT_VERSION,
)
from sidekick.health.domain.records import DaySummary
from sidekick.mcp.annotations import READ, WRITE
from sidekick.mcp.change_source import OWNER_DECISION_META
from sidekick.mcp.correlation import request_correlation_id_or_new
from sidekick.mcp.decision_ticket import (
    TICKET_REQUIRED_META,
    DecisionTicket,
    TicketEntry,
    decision_action,
    ticket_binding,
)
from sidekick.mcp.health_access import HealthAccess
from sidekick.mcp.idempotency import IdempotencyKey
from sidekick.mcp.results import output_schema, result
from sidekick.mcp.tool_context import ToolContext
from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.locale import LocalizedText
from sidekick.shared.types import Actor
from sidekick.structured.health import (
    CheckInReceiptOutput,
    CheckInRecord,
    CheckInTrendRecord,
    HealthDayRecord,
    HealthOutput,
    HealthQuestionRecord,
    HealthSharingOutput,
    InstrumentName,
    LatestDayRecord,
    LocalizedRecord,
    MeasuredCategoryName,
    SharedPartName,
    SharedPartRecord,
    SlotName,
)

DEFAULT_DAYS: Final = 14
MAX_DAYS: Final = 92
_BASELINE_REACH: Final = 6 * BASELINE_DAYS
"""How far back the earlier days of an average are looked for."""

READ_DESCRIPTION = (
    "The owner's shared health data, up to 92 days: daily values (sleep, steps, activity, heart) "
    "with the latest full day against their own average, and check-in answers with whether recent "
    "ones are higher or lower (on stress higher is worse). Unrecorded days are unknown, never "
    "zero. Describe only: no judgement, health advice, causes or links. Never change tasks, "
    "dates or plans because of the values, and never copy a value into another record. "
    "not_shared until the owner allows it."
)
RECORD_DESCRIPTION = (
    "Record what the owner just told you about one part of the day, all of it in one call. Only "
    "what they said: never infer or fill in a value. Take instrument and question keys from "
    "get_health. day defaults to today; an answer replaces the old one to the same question, "
    "the others stay. A changed answer needs a new idempotency_key. not_shared until the owner "
    "allows it."
)
SHARING_DESCRIPTION = "The app's own read of Claude's two health switches and their texts."
SET_SHARING_DESCRIPTION = "The owner's tap on one of Claude's health switches, made in the app."
_SET_SHARING: Final = "set_health_sharing"

# Strict: `true` is not the number 1.
Days = Annotated[int, Field(ge=1, le=MAX_DAYS, strict=True)]
_Answers = dict[str, Annotated[int, Field(strict=True)]]
type _ActorProvider = Callable[[], Actor]


def register_health_tools(mcp: FastMCP, ctx: ToolContext, access: HealthAccess) -> None:
    """Register the health tools; `access` says which calls may touch health data."""

    def actor() -> Actor:
        return access.actor(ctx.actor_provider())

    def narrowing() -> Actor:
        return access.narrowing(ctx.actor_provider())

    _register_read(mcp, ctx, actor)
    _register_record(mcp, ctx, actor)
    _register_sharing(mcp, ctx, actor, narrowing)


def _register_read(mcp: FastMCP, ctx: ToolContext, actor: _ActorProvider) -> None:
    @mcp.tool(
        name="get_health",
        description=READ_DESCRIPTION,
        output_schema=output_schema(HealthOutput),
        annotations=READ,
    )
    @ctx.instrument("get_health")
    def get_health(days: Days = DEFAULT_DAYS, until: date | None = None) -> ToolResult:
        today = ctx.container.health.summaries.today()
        if until is not None and until < first_open_day(today):
            raise ValidationError("until is older than what is kept")
        last = min(until or today, today)
        first = last - timedelta(days=days - 1)
        output = HealthOutput(first=first, last=last)
        _add_measured(output, ctx, actor(), today)
        _add_answers(output, ctx, actor())
        if output.measured is None and output.check_ins is None:
            raise ConflictError(reason="not_shared")
        structured = output.model_dump(mode="json")
        # A part that is not shared is absent, not null.
        for part in ("measured", "latest", "check_ins", "trends", "questions", "about"):
            if structured[part] is None:
                del structured[part]
        return result(structured, f"Health data {first} to {last}.")


def _add_measured(output: HealthOutput, ctx: ToolContext, actor: Actor, today: date) -> None:
    """Fill in the measured part, when Claude may read it."""

    first, last = output.first, output.last
    try:
        shared = ctx.container.health.summaries.shared_with_claude(
            actor, MEASURED, first - timedelta(days=_BASELINE_REACH), last
        )
    except ConflictError as refusal:
        if refusal.reason != "not_shared":
            raise
        return
    latest: list[LatestDayRecord] = []
    for category, rows in shared.items():
        comparison = compare_latest(category, rows, today)
        if comparison is None or comparison.latest.day < first:
            continue
        direction = comparison.direction
        latest.append(
            LatestDayRecord(
                category=_name(category),
                day=comparison.latest.day,
                value=comparison.latest.value,
                own_average=comparison.average,
                average_days=comparison.days,
                compared=None if direction is None else direction.value,
            )
        )
    output.measured = [
        _day(category, row) for category, rows in shared.items() for row in rows if row.day >= first
    ]
    output.latest = latest


def _add_answers(output: HealthOutput, ctx: ToolContext, actor: Actor) -> None:
    """Fill in the owner's own answers, when Claude may read them."""

    first, last = output.first, output.last
    service = ctx.container.health.checkins
    try:
        # The trend looks further back than the days asked for.
        history = service.history(actor, last - timedelta(days=MAX_DAYS - 1), last, for_claude=True)
    except ConflictError as refusal:
        if refusal.reason != "not_shared":
            raise
        return
    output.check_ins = [_entry(entry) for entry in history if entry.day >= first]
    output.trends = _trends(history)
    output.recording = service.recording_open(actor)
    # Whenever answers are shown, also while nothing new is collected: they need their questions.
    offered = offered_instruments()
    output.questions = [
        _question(instrument, question)
        for instrument in offered
        for question in instrument.questions
    ]
    output.about = offered[0].disclaimer[ctx.container.settings.mcp_app_locale]


def _register_record(mcp: FastMCP, ctx: ToolContext, actor: _ActorProvider) -> None:
    @mcp.tool(
        name="record_check_in",
        description=RECORD_DESCRIPTION,
        output_schema=output_schema(CheckInReceiptOutput),
        annotations=WRITE,
    )
    @ctx.instrument("record_check_in")
    def record_check_in(
        idempotency_key: IdempotencyKey,
        instrument: InstrumentName,
        answers: _Answers,
        day: date | None = None,
        slot: SlotName | None = None,
        instrument_version: Annotated[int | None, Field(ge=1, strict=True)] = None,
    ) -> ToolResult:
        service = ctx.container.health.checkins
        found = find_instrument(instrument, instrument_version)
        version = found.version if found else instrument_version or 0
        if slot is None and found is not None:
            slot = found.slot
        checkin = NewCheckin(instrument, version, day or service.today(), slot, answers)
        service.record_dictated(actor(), checkin, key=idempotency_key)
        output = CheckInReceiptOutput(
            day=checkin.day, slot=slot, instrument=instrument, instrument_version=version
        )
        return result(output.model_dump(mode="json"), "Check-in recorded.")


def _register_sharing(
    mcp: FastMCP, ctx: ToolContext, actor: _ActorProvider, narrowing: _ActorProvider
) -> None:
    def state() -> ToolResult:
        """The switches, with one ticket for each so that the app can move it."""

        # The switches hold no health data, and turning one off must always be possible.
        on = ctx.container.health.consents.claude_sharing(narrowing())
        output = HealthSharingOutput(
            consent_version=CONSENT_VERSION,
            claude_measured=_part(Purpose.CLAUDE_MEASURED in on, CLAUDE_MEASURED_STATEMENT),
            claude_own_answers=_part(
                Purpose.CLAUDE_OWN_ANSWERS in on, CLAUDE_OWN_ANSWERS_STATEMENT
            ),
        )
        # One ticket for each part and direction: a ticket to turn off turns nothing on.
        entries = [
            TicketEntry(decision_action(_SET_SHARING, value), part.value, str(CONSENT_VERSION))
            for part in (Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS)
            for value in ("true", "false")
        ]
        reply = result(output.model_dump(mode="json"), "Claude's health switches, for the app.")
        return ctx.with_tickets(reply, entries)

    @mcp.tool(
        name="get_health_sharing",
        description=SHARING_DESCRIPTION,
        output_schema=output_schema(HealthSharingOutput),
        annotations=READ,
        app=AppConfig(visibility=["app"]),
    )
    @ctx.instrument("get_health_sharing")
    def get_health_sharing() -> ToolResult:
        return state()

    @mcp.tool(
        name=_SET_SHARING,
        description=SET_SHARING_DESCRIPTION,
        output_schema=output_schema(HealthSharingOutput),
        annotations=WRITE,
        app=AppConfig(visibility=["app"]),
        # Only a ticket proves the owner's tap: the request's origin mark says nothing about
        # which text the owner was shown.
        meta={
            OWNER_DECISION_META: True,
            TICKET_REQUIRED_META: True,
            **ticket_binding("part", "version", "on"),
        },
    )
    @ctx.instrument(_SET_SHARING)
    def set_health_sharing(
        part: SharedPartName,
        on: bool,
        version: Annotated[int, Field(strict=True)],
        idempotency_key: IdempotencyKey,
        decision_ticket: DecisionTicket = None,
    ) -> ToolResult:
        ctx.container.health.consents.share_with_claude(
            actor() if on else narrowing(),
            Purpose(part),
            on=on,
            version=version,
            key=idempotency_key,
            correlation_id=request_correlation_id_or_new(),
        )
        return state()


def _name(category: Category) -> MeasuredCategoryName:
    return cast(MeasuredCategoryName, category.value)


def _localized(text: LocalizedText) -> LocalizedRecord:
    return LocalizedRecord(sv=text["sv"], en=text["en"])


def _part(on: bool, text: LocalizedText) -> SharedPartRecord:
    return SharedPartRecord(on=on, text=_localized(text))


def _day(category: Category, row: DaySummary) -> HealthDayRecord:
    return HealthDayRecord(
        category=_name(category),
        day=row.day,
        value=row.value,
        basis=row.basis.value,
        source=row.source,
        read_at=row.read_at,
        sessions=row.sessions,
        kinds=None if row.kinds is None else [kind.value for kind in row.kinds],
    )


def _entry(entry: CheckinEntry) -> CheckInRecord:
    return CheckInRecord(
        day=entry.day,
        slot=entry.slot,
        instrument=cast(InstrumentName, entry.instrument),
        instrument_version=entry.instrument_version,
        answers=dict(entry.answers),
    )


def _question(instrument: Instrument, question: Question) -> HealthQuestionRecord:
    return HealthQuestionRecord(
        instrument=cast(InstrumentName, instrument.id),
        instrument_version=instrument.version,
        key=question.key,
        name=_localized(question.name),
        text=_localized(question.text),
        low=_localized(question.anchors.low),
        high=_localized(question.anchors.high),
        labels=[_localized(label) for label in question.labels],
        minimum=question.minimum,
        maximum=question.maximum,
        slot=instrument.slot,
        frequency=instrument.frequency,
        higher_is=question.higher_is,
    )


def _trends(history: Sequence[CheckinEntry]) -> list[CheckInTrendRecord]:
    """One line per question that has answers; versions are kept apart."""

    responses = [
        Response(
            entry.instrument,
            entry.instrument_version,
            entry.day,
            datetime.combine(entry.day, time(), tzinfo=UTC),
            entry.answers,
        )
        for entry in history
    ]
    answered = dict.fromkeys((entry.instrument, entry.instrument_version) for entry in history)
    trends: list[CheckInTrendRecord] = []
    for instrument_id, version in answered:
        instrument = find_instrument(instrument_id, version)
        if instrument is None:
            continue
        trends.extend(
            CheckInTrendRecord(
                instrument=cast(InstrumentName, instrument_id),
                instrument_version=version,
                key=question.key,
                recent_mean=question.recent_mean,
                previous_mean=question.previous_mean,
                direction=None if question.direction is None else question.direction.value,
            )
            for question in summarise(instrument, responses).questions
            if question.recent_mean is not None
        )
    return trends
