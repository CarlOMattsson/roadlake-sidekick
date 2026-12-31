"""The structured content of the Start view, shared by `get_start` and the companion API.

`start_structured` composes the parts in `sidekick.start.application.start` from the same use
cases the rest of Sidekick reads, so neither surface adds a selection rule of its own and nothing
is stored. A part needs the read scope of the data it shows and is left out without an error when
the actor lacks it; a part that fails is named in `unavailable` and the others stand. The day is
the owner's calendar day in `Settings.owner_zone`, named with its weekday and the zone.

`next_step` is the one part that says "nothing" on purpose (status `nothing`, `all_deferred` or
`partial`), so a reader can tell a quiet day from a source that could not be read. It is present
whenever the actor may read Tasks or Communications and never names a source the actor may not read.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING

from pydantic import Field

from sidekick.shared.auth import RUNNER_SCOPES
from sidekick.shared.observability import log_failure
from sidekick.shared.types import Actor
from sidekick.start.application.next_step import NextStepSources, StartNextStep
from sidekick.start.application.start import (
    PartName,
    PartUnavailable,
    StartCommunications,
    StartInsight,
    StartMore,
    StartParts,
    StartPriorities,
    StartReady,
    StartReview,
    StartSinceLast,
    StartSources,
    StartSuggestions,
    StartToday,
    StartWaiting,
    compose_start,
)
from sidekick.start.application.workload import StartWorkload
from sidekick.start.domain.pace import DayPace
from sidekick.start.sources import (
    CommunicationsCountsSource,
    NextStepMattersSource,
    NextStepTasksSource,
    PlannedDaysSource,
    PrioritiesBoardSource,
    ReadyNowSource,
    ReviewCountsSource,
    WaitingTasksSource,
    WorkAgendaSource,
)
from sidekick.structured.base import Output
from sidekick.structured.owner_day import OwnerDayOutput, owner_day_fields

if TYPE_CHECKING:
    from sidekick.composition import Container

LOGGER = logging.getLogger(__name__)


class StartOutput(OwnerDayOutput):
    """A part is present only when its scope was held and it had something to say."""

    insight: StartInsight | None = None
    ready: StartReady | None = None
    suggestions: StartSuggestions | None = None
    today: StartToday | None = None
    waiting: StartWaiting | None = None
    since_last: StartSinceLast | None = None
    more: StartMore | None = None
    communications: StartCommunications | None = None
    priorities: StartPriorities | None = None
    review: StartReview | None = None
    next_step: StartNextStep | None = None
    pace: DayPace | None = None
    workload: StartWorkload | None = None
    unavailable: list[PartUnavailable] | None = None
    health: bool | None = Field(
        default=None, description="True when the health features are on (get_health)."
    )


class DayPaceOutput(Output):
    """Today's pace after a choice."""

    day: date
    pace: DayPace


@dataclass(frozen=True, slots=True)
class StartResult:
    """The closed record, and the parts it was built from (the MCP tool reads counts off them)."""

    output: StartOutput
    parts: StartParts


def start_structured(
    container: Container, actor: Actor, *, correlation_id: str, health: bool | None = None
) -> StartResult:
    """Every part of Start the actor's scopes allow, in the owner's zone and the app language.

    `health` is the caller's own rule for who may be told of health data (the MCP server's);
    left out, it is told to an actor without a runner scope. It is never told while the owner
    has paused Claude."""

    now = container.work_lists.clock.now()
    zone = container.settings.owner_zone
    priorities = PrioritiesBoardSource(container.priorities)
    sources = StartSources(
        agenda=WorkAgendaSource(container.work_lists),
        waiting=WaitingTasksSource(container.work_lists, container.contacts),
        automations=container.automation_activity,
        contacts=container.contacts,
        ready=ReadyNowSource(container.ready_conversations),
        communications=CommunicationsCountsSource(container.communications),
        priorities=priorities,
        review=ReviewCountsSource(container.review),
        next_step=NextStepSources(
            tasks=NextStepTasksSource(container.work_lists, container.steps),
            matters=NextStepMattersSource(container.communications),
            tiers=priorities,
        ),
        pace=container.day_pace,
        planned=PlannedDaysSource(container.work_lists),
    )

    def note_failure(part: PartName, error: Exception) -> None:
        log_failure(
            LOGGER,
            "start_part_unavailable",
            error,
            correlation_id=correlation_id,
            operation=f"get_start.{part}",
        )

    view = compose_start(actor, now, zone, container.settings.mcp_app_locale, sources, note_failure)
    locale = container.settings.mcp_app_locale
    output = StartOutput(**owner_day_fields(now, zone, locale), **view.parts)
    if view.unavailable:
        output.unavailable = view.unavailable
    if health is None:
        health = not actor.scopes & RUNNER_SCOPES
    if (
        health
        and container.settings.health_enabled
        and "health:read" in actor.scopes
        and not container.health.consents.claude_paused(actor.user_id)
    ):
        output.health = True
    return StartResult(output, view.parts)
