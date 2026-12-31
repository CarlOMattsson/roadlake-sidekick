"""The parts of the Start view, composed on read from what the actor's scopes allow.

Start stores nothing of its own here: every part is read from the context that owns the data, when
the view is asked for. A part appears only when the actor holds the read scope of the data it shows
and the part has something to say; a track that is not built yet has no part. One part that fails
does not fail the others: it is named in `unavailable` and the rest stands.

The one sentence, `insight`, is chosen from a closed catalogue (`start.domain.insights`); only the
latest automation run's own summary in it was written by a model, and it says so.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timedelta, tzinfo
from typing import Literal, Protocol, TypedDict
from uuid import UUID

from sidekick.automations.domain.activity import PendingSuggestions, RunFacts, WindowCounts
from sidekick.shared.locale import AppLocale
from sidekick.shared.priorities_context import ContextLine, ContextLink, priorities_context
from sidekick.shared.types import Actor
from sidekick.start.application.compose import (
    AgendaItem,
    AgendaSource,
    BriefTaskRecord,
    ClosedRecord,
    brief_task_record,
    read_agenda,
    tasks_from_agenda,
)
from sidekick.start.application.next_step import NextStepSources, StartNextStep, compose_next_step
from sidekick.start.application.workload import PlannedSource, StartWorkload, compose_workload
from sidekick.start.domain.insights import (
    OVERDUE_BACKLOG_DAYS,
    InsightCode,
    InsightFacts,
    WrittenBy,
    choose_insight,
)
from sidekick.start.domain.pace import USUAL, DayPace

TODAY_ROW_LIMIT = 3
WAITING_ROW_LIMIT = 2
READY_ROW_LIMIT = 2

PartName = Literal[
    "insight",
    "ready",
    "suggestions",
    "today",
    "waiting",
    "since_last",
    "more",
    "communications",
    "priorities",
    "review",
    "next_step",
    "pace",
    "workload",
]
"""The parts that can fail. `insight` is pure and is named for completeness."""


class StartInsight(ClosedRecord):
    code: InsightCode
    written_by: WrittenBy
    text: str
    """One clean line. When `written_by` is `ai` a model wrote it and the page says so."""


class StartReadyRow(ClosedRecord):
    """A ready conversation: what the page offers to start, and the id and version to act on."""

    id: UUID
    title: str
    kind: str
    local_time: str
    version: int


class StartReady(ClosedRecord):
    items: list[StartReadyRow]
    """At most `READY_ROW_LIMIT` conversations that are ready now, the earliest first."""


class StartSuggestions(ClosedRecord):
    pending_count: int
    automation_count: int
    """How many automations the pending suggestions come from."""


class StartTodayRow(BriefTaskRecord):
    """A row of today, with the tier the owner's board gives a Task (issue #62)."""

    priority_tier: Literal["top", "important", "not_now"] | None = None
    """Only with `priorities:read`, and only for a Task the board reaches; null otherwise."""
    open_steps: int | None = None
    """On a Task: how many of its Steps are not done; null on any other row."""


class StartToday(ClosedRecord):
    overdue_count: int
    today_count: int
    today_total: int
    """How many tasks are due today, however many rows `items` shows; equal to `today_count`."""
    items: list[StartTodayRow]
    """At most `TODAY_ROW_LIMIT` rows, the oldest due first; when tasks are due today and the
    oldest overdue ones would fill every row, the last row is the first task due today."""
    truncated: bool


class StartWaitingRow(ClosedRecord):
    id: UUID
    title: str
    version: int
    waiting_since: datetime
    days: int
    contact_id: UUID | None
    contact_name: str | None
    """Only with `contacts:read`."""


class StartWaiting(ClosedRecord):
    total: int
    items: list[StartWaitingRow]
    """At most `WAITING_ROW_LIMIT` rows, the longest wait first."""
    capped: bool
    """True when more tasks wait than the bounded read can count."""


class StartSinceLast(ClosedRecord):
    since: datetime
    runs: int
    failed_runs: int
    suggestions_created: int
    suggestions_decided: int


class StartMore(ClosedRecord):
    """Counts the menu shows next to its entries; a count of nothing is left out."""

    contacts: int | None = None
    automations_failed_today: int | None = None


class StartCommunications(ClosedRecord):
    """Counts only: no title, name or text."""

    waiting_on_me: int
    """Open matters where the next move is the owner's, as the Communications queue counts."""
    follow_up_due: int
    """Open matters whose follow-up day is today or earlier."""


class StartPriorityLink(ClosedRecord):
    kind: Literal["domain", "project", "process", "contact", "task"]
    status: Literal["unverified", "verified"]


class StartPriority(ClosedRecord):
    """One ranked line of the owner's board: the title and the links it has, with their status."""

    id: UUID
    title: str
    links: list[StartPriorityLink]


class StartPriorities(ClosedRecord):
    """The owner's priority board in short: three tiers of at most three lines, no notes."""

    version: int
    top: list[StartPriority]
    important: list[StartPriority]
    not_now: list[StartPriority]


def priorities_block(board: StartPriorities) -> str | None:
    """The compact block of the board for the model to read, or `None` when nothing is ranked."""

    def lines(rows: list[StartPriority]) -> list[ContextLine]:
        return [
            ContextLine(
                row.title,
                tuple(ContextLink(link.kind, link.status == "verified") for link in row.links),
            )
            for row in rows
        ]

    return priorities_context(
        board.version, lines(board.top), lines(board.important), lines(board.not_now)
    )


class StartReview(ClosedRecord):
    """The day's repetition: counts only, never a card's text. Left out while it is off."""

    due: int
    """Cards left to answer now, new ones too."""
    done_today: int


class PartUnavailable(ClosedRecord):
    part: PartName
    error: Literal["unavailable"] = "unavailable"


class StartParts(TypedDict, total=False):
    """The parts the actor's scopes allow; a missing key is a part left out."""

    insight: StartInsight
    ready: StartReady
    suggestions: StartSuggestions
    today: StartToday
    waiting: StartWaiting
    since_last: StartSinceLast
    more: StartMore
    communications: StartCommunications
    priorities: StartPriorities
    review: StartReview
    next_step: StartNextStep
    pace: DayPace
    """Today's pace, `usual` when none was chosen; it orders `next_step`."""
    workload: StartWorkload
    """What is planned for today; its proposals only on a calmer pace."""


@dataclass(frozen=True, slots=True)
class StartView:
    parts: StartParts
    unavailable: list[PartUnavailable]


@dataclass(frozen=True, slots=True)
class WaitingTask:
    id: UUID
    title: str
    version: int
    waiting_since: datetime
    contact_id: UUID | None
    contact_name: str | None


@dataclass(frozen=True, slots=True)
class WaitingTasks:
    items: Sequence[WaitingTask]
    """Longest wait first."""
    total: int
    capped: bool


@dataclass(frozen=True, slots=True)
class ReadyFacts:
    id: UUID
    title: str
    kind: str
    local_time: str
    version: int


class ReadySource(Protocol):
    def ready_now(self, actor: Actor) -> Sequence[ReadyFacts]:
        """The conversations that are ready now, at most `READY_ROW_LIMIT`, earliest first."""
        ...


class PaceSource(Protocol):
    def today(self, actor: Actor) -> DayPace:
        """The owner's choice for their day; `usual` when none was made. Needs `start:read`."""
        ...


class WaitingSource(Protocol):
    def waiting_tasks(self, actor: Actor) -> WaitingTasks:
        """Open tasks that wait on something, with the name of the contact when readable."""
        ...


class AutomationSource(Protocol):
    def pending(self, actor: Actor) -> PendingSuggestions: ...

    def recent(self, actor: Actor, *, day_start: datetime) -> RunFacts: ...

    def since_last_look(self, actor: Actor, until: datetime) -> WindowCounts | None: ...


class ContactsSource(Protocol):
    def count(self, actor: Actor) -> int: ...


@dataclass(frozen=True, slots=True)
class CommunicationFacts:
    waiting_on_me: int
    follow_up_due: int


class CommunicationsSource(Protocol):
    def communication_facts(
        self, actor: Actor, *, now: datetime, today: date
    ) -> CommunicationFacts:
        """The two counts of the Communications room, as of `now` and the owner's `today`."""
        ...


@dataclass(frozen=True, slots=True)
class PriorityUpkeep:
    """Counts about how the board is kept; the source of the two priority insights."""

    days_since_reviewed: int
    quiet_top: int


class PrioritiesSource(Protocol):
    def board(self, actor: Actor) -> StartPriorities:
        """The owner's board; empty tiers when nothing is ranked."""
        ...

    def upkeep(self, actor: Actor, *, now: datetime) -> PriorityUpkeep | None:
        """How the board is kept as of `now`; `None` when nothing is ranked."""
        ...

    def task_tiers(self, actor: Actor, task_ids: Collection[UUID]) -> Mapping[UUID, str]:
        """The tier name each Task takes from the board, in one read; a Task the board does
        not reach has no entry."""
        ...


class ReviewSource(Protocol):
    def review_counts(self, actor: Actor) -> StartReview | None:
        """The day's counts; `None` while the owner has repetition off."""
        ...


@dataclass(frozen=True, slots=True)
class StartSources:
    agenda: AgendaSource
    waiting: WaitingSource
    automations: AutomationSource
    contacts: ContactsSource
    ready: ReadySource
    communications: CommunicationsSource
    priorities: PrioritiesSource
    review: ReviewSource
    next_step: NextStepSources
    pace: PaceSource
    planned: PlannedSource


class _Composer:
    def __init__(
        self,
        actor: Actor,
        now: datetime,
        zone: tzinfo,
        sources: StartSources,
        on_failure: Callable[[PartName, Exception], None],
    ) -> None:
        self.actor = actor
        self.now = now
        self.zone = zone
        self.sources = sources
        self.on_failure = on_failure
        self.parts: StartParts = {}
        self.facts = InsightFacts()
        self.unavailable: list[PartUnavailable] = []
        self.contacts_total: int | None = None
        self.failed_today: int | None = None

    def _attempt[T](self, part: PartName, read: Callable[[], T]) -> T | None:
        """The result of `read`, or None after noting that `part` is unavailable."""

        try:
            return read()
        except Exception as error:  # one failing part must not fail the others
            self.on_failure(part, error)
            if all(item.part != part for item in self.unavailable):
                self.unavailable.append(PartUnavailable(part=part, error="unavailable"))
            return None

    def tasks(self) -> None:
        agenda = self._attempt(
            "today", lambda: read_agenda(self.sources.agenda, self.actor, self.now)
        )
        if agenda is None:
            return
        items, capped = agenda
        brief = tasks_from_agenda(items, capped, show_project="projects:read" in self.actor.scopes)
        if brief.overdue_count or brief.today_count:
            rows = _today_rows(items, show_project="projects:read" in self.actor.scopes)
            tiers = self._tiers_of(rows)
            open_steps = {item.id: item.open_steps for item in items if item.kind == "task"}
            self.parts["today"] = StartToday(
                overdue_count=brief.overdue_count,
                today_count=brief.today_count,
                today_total=brief.today_count,
                items=[
                    StartTodayRow.model_validate(
                        {
                            **row.model_dump(),
                            "priority_tier": tiers.get(row.id),
                            "open_steps": open_steps.get(row.id),
                        }
                    )
                    for row in rows
                ],
                truncated=brief.overdue_count + brief.today_count > TODAY_ROW_LIMIT,
            )
        self.facts = replace(
            self.facts,
            overdue_for_a_week=_overdue_for_a_week(items, self.now),
            today_tasks=brief.today_count,
            tomorrow_tasks=_due_tomorrow(items, self.now, self.zone),
        )

    def _tiers_of(self, rows: Sequence[BriefTaskRecord]) -> Mapping[UUID, str]:
        """The board's tier of the Tasks among `rows`, one read; empty without `priorities:read`.
        A failed read costs the marks and not the rows."""

        task_ids = [row.id for row in rows if row.kind == "task"]
        if "priorities:read" not in self.actor.scopes or not task_ids:
            return {}
        found = self._attempt(
            "priorities", lambda: self.sources.priorities.task_tiers(self.actor, task_ids)
        )
        return found or {}

    def waiting(self) -> None:
        waiting = self._attempt("waiting", lambda: self.sources.waiting.waiting_tasks(self.actor))
        if waiting is None or not waiting.total:
            return
        self.parts["waiting"] = StartWaiting(
            total=waiting.total,
            items=[
                StartWaitingRow(
                    id=task.id,
                    title=task.title,
                    version=task.version,
                    waiting_since=task.waiting_since,
                    days=_whole_days(self.now - task.waiting_since),
                    contact_id=task.contact_id,
                    contact_name=task.contact_name,
                )
                for task in waiting.items[:WAITING_ROW_LIMIT]
            ],
            capped=waiting.capped,
        )
        named = next((task for task in waiting.items if task.contact_name is not None), None)
        if named is not None:
            self.facts = replace(
                self.facts,
                longest_waiting_contact=named.contact_name,
                longest_waiting_days=_whole_days(self.now - named.waiting_since),
            )

    def ready(self) -> None:
        facts = self._attempt("ready", lambda: self.sources.ready.ready_now(self.actor))
        if facts:
            self.parts["ready"] = StartReady(
                items=[
                    StartReadyRow(
                        id=item.id,
                        title=item.title,
                        kind=item.kind,
                        local_time=item.local_time,
                        version=item.version,
                    )
                    for item in facts[:READY_ROW_LIMIT]
                ]
            )

    def suggestions(self) -> None:
        pending = self._attempt("suggestions", lambda: self.sources.automations.pending(self.actor))
        if pending is not None and pending.total:
            self.parts["suggestions"] = StartSuggestions(
                pending_count=pending.total, automation_count=pending.automations
            )

    def automation_activity(self) -> None:
        day_start = datetime.combine(
            self.now.astimezone(self.zone).date(), time.min, tzinfo=self.zone
        )
        recent = self._attempt(
            "more", lambda: self.sources.automations.recent(self.actor, day_start=day_start)
        )
        if recent is not None:
            self.failed_today = recent.failed_today or None
            self.facts = replace(
                self.facts,
                failed_automation=recent.failed_automation,
                automation_summary=recent.latest_summary,
            )
        window = self._attempt(
            "since_last", lambda: self.sources.automations.since_last_look(self.actor, self.now)
        )
        if window is not None and not window.is_empty:
            self.parts["since_last"] = StartSinceLast(
                since=window.since,
                runs=window.runs,
                failed_runs=window.failed_runs,
                suggestions_created=window.suggestions_created,
                suggestions_decided=window.suggestions_decided,
            )

    def contacts(self) -> None:
        count = self._attempt("more", lambda: self.sources.contacts.count(self.actor))
        if count is not None:
            self.contacts_total = count or None

    def communications(self) -> None:
        facts = self._attempt(
            "communications",
            lambda: self.sources.communications.communication_facts(
                self.actor, now=self.now, today=self.now.astimezone(self.zone).date()
            ),
        )
        if facts is not None and (facts.waiting_on_me or facts.follow_up_due):
            self.parts["communications"] = StartCommunications(
                waiting_on_me=facts.waiting_on_me, follow_up_due=facts.follow_up_due
            )

    def priorities(self) -> None:
        board = self._attempt("priorities", lambda: self.sources.priorities.board(self.actor))
        if board is None:
            return
        self.parts["priorities"] = board
        if not (board.top or board.important or board.not_now):
            return
        # The insight reads the board again for its two counts; a failure there costs the
        # insight and not the board that was already read.
        upkeep = self._attempt(
            "insight", lambda: self.sources.priorities.upkeep(self.actor, now=self.now)
        )
        if upkeep is not None:
            self.facts = replace(
                self.facts,
                priorities_idle_days=upkeep.days_since_reviewed,
                quiet_top_priorities=upkeep.quiet_top,
            )

    def review(self) -> None:
        counts = self._attempt("review", lambda: self.sources.review.review_counts(self.actor))
        if counts is not None and (counts.due or counts.done_today):
            self.parts["review"] = counts

    def pace(self) -> None:
        value: DayPace | None = self._attempt("pace", lambda: self.sources.pace.today(self.actor))
        if value is not None:
            self.parts["pace"] = value

    def next_step(self) -> None:
        part = self._attempt(
            "next_step",
            lambda: compose_next_step(
                self.actor,
                self.now,
                self.zone,
                self.sources.next_step,
                lambda error: self.on_failure("next_step", error),
                self.parts.get("pace", USUAL),
            ),
        )
        if part is not None:
            self.parts["next_step"] = part

    def workload(self) -> None:
        part = self._attempt(
            "workload",
            lambda: compose_workload(
                self.actor,
                self.now,
                self.zone,
                self.sources.planned,
                self.parts.get("pace", USUAL),
            ),
        )
        if part is not None:
            self.parts["workload"] = part

    def finish(self, locale: AppLocale) -> StartView:
        counts = {
            name: value
            for name, value in (
                ("contacts", self.contacts_total),
                ("automations_failed_today", self.failed_today),
            )
            if value is not None
        }
        if counts:
            self.parts["more"] = StartMore(**counts)
        insight = choose_insight(self.facts, locale)
        if insight is not None:
            self.parts["insight"] = StartInsight(
                code=insight.code, written_by=insight.written_by, text=insight.text
            )
        return StartView(parts=self.parts, unavailable=self.unavailable)


def compose_start(
    actor: Actor,
    now: datetime,
    zone: tzinfo,
    locale: AppLocale,
    sources: StartSources,
    on_failure: Callable[[PartName, Exception], None],
) -> StartView:
    """Every part the actor's read scopes allow, in the owner's zone and the app's language.

    `on_failure` is told which part failed and why, so the caller can log the class of the error;
    the part itself is named in `unavailable` and the others are composed as usual.
    """

    composer = _Composer(actor, now, zone, sources, on_failure)
    scopes = actor.scopes
    if "start:read" in scopes:
        composer.ready()
        composer.pace()
    if "tasks:read" in scopes:
        composer.tasks()
        composer.waiting()
        composer.workload()
    if "automation:read" in scopes:
        composer.suggestions()
        composer.automation_activity()
    if "contacts:read" in scopes:
        composer.contacts()
    if "communications:read" in scopes:
        composer.communications()
    if "priorities:read" in scopes:
        composer.priorities()
    if "review:read" in scopes:
        composer.review()
    composer.next_step()
    return composer.finish(locale)


def _today_rows(items: Sequence[AgendaItem], *, show_project: bool) -> list[BriefTaskRecord]:
    """The first `TODAY_ROW_LIMIT` overdue or due-today rows, in agenda order. A task due today
    always has a row: when overdue rows would fill them all, the first task due today replaces
    the last of them, so the count of the day never shows without a row to act on."""

    listed = [item for item in items if item.agenda_group in ("overdue", "today")]
    shown = listed[:TODAY_ROW_LIMIT]
    if all(item.agenda_group != "today" for item in shown):
        first_today = next((item for item in listed if item.agenda_group == "today"), None)
        if first_today is not None:
            shown = [*shown[: TODAY_ROW_LIMIT - 1], first_today]
    return [brief_task_record(item, show_project=show_project) for item in shown]


def _whole_days(delta: timedelta) -> int:
    return max(0, delta.days)


def _overdue_for_a_week(items: Sequence[AgendaItem], now: datetime) -> int:
    limit = now - timedelta(days=OVERDUE_BACKLOG_DAYS)
    return sum(
        1
        for item in items
        if item.agenda_group == "overdue" and item.due_at is not None and item.due_at < limit
    )


def _due_tomorrow(items: Sequence[AgendaItem], now: datetime, zone: tzinfo) -> int:
    tomorrow = now.astimezone(zone).date() + timedelta(days=1)
    return sum(
        1
        for item in items
        if item.agenda_group == "upcoming"
        and item.due_at is not None
        and item.due_at.astimezone(zone).date() == tomorrow
    )
