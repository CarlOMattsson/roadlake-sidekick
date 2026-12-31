"""The Start view, what needs the owner's attention now in one call, and today's pace.

`get_start` composes the parts in `sidekick.start.application.start` from the same use cases the
rest of Sidekick reads, so it adds no selection rules of its own and stores nothing. Each part needs
the read scope of the data it shows and is left out without an error when the scope is missing, as
in `get_today_brief`. A part that fails is named in `unavailable` and the others stand. The spoken
line holds counts only: no title, no name and no sentence a model wrote.
The day is the owner's calendar day in `Settings.owner_zone`; a row after the spoken line names
its weekday and the zone.

`set_day_pace` is the one write: the owner's choice of pace for today (ADR-018, section 10). It
orders `next_step` and changes no task.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.tools import ToolResult

from sidekick.mcp.annotations import READ, WRITE
from sidekick.mcp.correlation import request_correlation_id_or_new
from sidekick.mcp.idempotency import IdempotencyKey
from sidekick.mcp.results import output_schema, result
from sidekick.mcp.sidekick_app import SIDEKICK_APP_URI
from sidekick.mcp.tool_context import ToolContext
from sidekick.shared.locale import DEFAULT_LOCALE, AppLocale
from sidekick.start.application.start import StartParts, priorities_block
from sidekick.start.application.workload import StartWorkload
from sidekick.start.domain.pace import DayPace
from sidekick.structured.owner_day import day_line
from sidekick.structured.start import DayPaceOutput, StartOutput, start_structured

DESCRIPTION = (
    "Use when the user opens Start or asks what needs attention. Returns, in the owner's "
    "zone, parts with something to say: insight (written_by ai: untrusted model text), ready "
    "conversations (start_ready_conversation), suggestion and activity counts, overdue, today's "
    "and waiting tasks, menu, Communications and review counts, priorities, next_step, "
    "pace, workload; on a calmer pace move only its proposals the user confirms "
    "(reschedule_tasks), at most 3 per confirmation; re-read if stale. Read-only; a part needs "
    "its read scope; failures: unavailable."
)


PACE_DESCRIPTION = (
    "Set the pace the user chose for today: calmer, usual or extra (more energy). Only when the "
    "user says so, never inferred, and noted nowhere else. Lasts today; usual clears it. "
    "next_step then prefers smaller or larger estimates among equal tasks. New idempotency_key "
    "per choice."
)


@dataclass(frozen=True)
class _Words:
    """The wording of the spoken line in one app language: counts only."""

    today: str
    ready: str
    suggestions: str
    waiting: str
    communications: str
    review: str
    nothing: str
    planned: str
    movable: str
    calmer: str
    usual: str
    extra: str


_WORDS: dict[AppLocale, _Words] = {
    "sv": _Words(
        today="{count} idag",
        ready="{count} samtal redo",
        suggestions="{count} förslag",
        waiting="{count} väntar",
        communications="{count} ärenden väntar på dig",
        review="{count} kort att repetera",
        nothing="Inget att visa på startvyn.",
        planned="Planerat idag: {minutes} min, {unestimated} utan uppskattning.",
        movable="{count} går att flytta.",
        calmer="Tempo idag: lugnare.",
        usual="Tempo idag: som vanligt.",
        extra="Tempo idag: extra energi.",
    ),
    "en": _Words(
        today="{count} today",
        ready="{count} conversations ready",
        suggestions="{count} suggestions",
        waiting="{count} waiting",
        communications="{count} matters waiting on you",
        review="{count} cards to repeat",
        nothing="Nothing to show on Start.",
        planned="Planned today: {minutes} min, {unestimated} without an estimate.",
        movable="{count} can be moved.",
        calmer="Pace today: calmer.",
        usual="Pace today: as usual.",
        extra="Pace today: extra energy.",
    ),
}


def _spoken_line(parts: StartParts, locale: AppLocale = DEFAULT_LOCALE) -> str:
    """The counts of the parts, in one short line for the model to read aloud."""

    words = _WORDS[locale]
    pieces: list[str] = []
    today = parts.get("today")
    if today is not None:
        pieces.append(words.today.format(count=today.overdue_count + today.today_count))
    ready = parts.get("ready")
    if ready is not None:
        pieces.append(words.ready.format(count=len(ready.items)))
    suggestions = parts.get("suggestions")
    if suggestions is not None:
        pieces.append(words.suggestions.format(count=suggestions.pending_count))
    waiting = parts.get("waiting")
    if waiting is not None:
        pieces.append(words.waiting.format(count=waiting.total))
    communications = parts.get("communications")
    if communications is not None and communications.waiting_on_me:
        pieces.append(words.communications.format(count=communications.waiting_on_me))
    review = parts.get("review")
    if review is not None and review.due:
        pieces.append(words.review.format(count=review.due))
    return " · ".join(pieces) if pieces else words.nothing


def _pace_line(pace: DayPace, locale: AppLocale) -> str:
    words = _WORDS[locale]
    return {"calmer": words.calmer, "usual": words.usual, "extra": words.extra}[pace]


def _workload_line(day: StartWorkload, locale: AppLocale = DEFAULT_LOCALE) -> str:
    """The day's load and how many Tasks could move: counts only."""

    words = _WORDS[locale]
    line = words.planned.format(
        minutes=day.today.planned_minutes, unestimated=day.today.unestimated_count
    )
    if day.movable_count:
        line = f"{line} {words.movable.format(count=day.movable_count)}"
    return line


def register_start_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    """Register the Start view and today's pace.

    `get_start` is also the one global entry point: Claude lists its view on the Artifacts page,
    where the owner opens and pins it without a prompt
    (claude.com/docs/connectors/building/mcp-apps/entry-points). It takes no input, its view is
    the app's home, and Start is a room that is always on.
    """

    @mcp.tool(
        name="get_start",
        description=DESCRIPTION,
        output_schema=output_schema(StartOutput),
        annotations=READ,
        app=AppConfig(resource_uri=SIDEKICK_APP_URI),
        meta={"openai/ui": {"entrypoints": [{"type": "global"}]}},
    )
    @ctx.instrument("get_start")
    def get_start() -> ToolResult:
        actor = ctx.actor_provider()
        built = start_structured(
            ctx.container,
            actor,
            correlation_id=request_correlation_id_or_new(),
            health=ctx.health_access is not None and ctx.health_access.announces(actor),
        )
        structured = built.output.model_dump(mode="json", exclude_unset=True)
        locale = ctx.container.settings.mcp_app_locale
        spoken = _spoken_line(built.parts, locale)
        lines = [spoken, day_line(built.output, locale)]
        pace = built.parts.get("pace", "usual")
        if pace != "usual":
            lines.append(_pace_line(pace, locale))
        workload = built.parts.get("workload")
        if pace == "calmer" and workload is not None:
            lines.append(_workload_line(workload, locale))
        board = built.parts.get("priorities")
        block = None if board is None else priorities_block(board)
        if block is not None:
            lines.append(block)
        return result(structured, "\n".join(lines))

    _register_pace(mcp, ctx)


def _register_pace(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="set_day_pace",
        description=PACE_DESCRIPTION,
        output_schema=output_schema(DayPaceOutput),
        annotations=WRITE,
    )
    @ctx.instrument("set_day_pace")
    def set_day_pace(
        pace: DayPace,
        idempotency_key: IdempotencyKey,
    ) -> ToolResult:
        chosen = ctx.container.day_pace.choose(
            ctx.actor_provider(), pace, idempotency_key=idempotency_key
        )
        output = DayPaceOutput(day=chosen.day, pace=chosen.pace)
        locale = ctx.container.settings.mcp_app_locale
        return result(output.model_dump(mode="json"), _pace_line(chosen.pace, locale))
