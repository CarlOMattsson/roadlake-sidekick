"""Adapters from the Work, journal, Shopping and Contacts services to the ports of the composition.

The services answer in their own records; the composition in `start.application.compose` asks
for the few facts it needs. Each adapter only maps, and holds no selection rule.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace
from datetime import date, datetime
from uuid import UUID

from sidekick.communications.application import CommunicationService
from sidekick.communications.domain import ItemState
from sidekick.contacts.application.service import ContactService
from sidekick.journal.application.day import JournalDayService
from sidekick.priorities.application import PriorityService, PriorityView
from sidekick.review.application import ReviewService
from sidekick.shared.types import Actor
from sidekick.shopping.application.service import ShoppingService
from sidekick.start.application.compose import (
    MAX_PAGES,
    PAGE_SIZE,
    AgendaItem,
    AgendaPage,
    DayFacts,
    OpenItemsPage,
    ShoppingListRef,
    ShoppingListsPage,
)
from sidekick.start.application.ingredients import DiaryDay, DiaryEntryLine
from sidekick.start.application.next_step import MatterRead, StepFacts, TaskRead
from sidekick.start.application.ready import ReadyConversationService
from sidekick.start.application.start import (
    CommunicationFacts,
    PriorityUpkeep,
    ReadyFacts,
    StartPriorities,
    StartPriority,
    StartPriorityLink,
    StartReview,
    WaitingTask,
    WaitingTasks,
    priorities_block,
)
from sidekick.start.application.workload import PlannedRead
from sidekick.start.domain.insights import TOP_PRIORITY_QUIET_DAYS
from sidekick.start.domain.next_step import (
    DraftCandidate,
    MatterCandidate,
    ServiceDraftCandidate,
    TaskCandidate,
)
from sidekick.start.domain.workload import DayLoad, MovableTask
from sidekick.tasks.domain import TaskStatus
from sidekick.work.application.models import WorkQuery, WorkRow
from sidekick.work.application.steps_service import StepsService
from sidekick.work.application.work_lists import WorkListService

NEXT_STEP_MAX_PAGES = 3
"""Pages of `PAGE_SIZE` Tasks the next-step read looks at, nearest date first."""


class WorkAgendaSource:
    def __init__(self, work_lists: WorkListService) -> None:
        self._work_lists = work_lists

    def agenda_page(
        self, actor: Actor, *, due_to: datetime, limit: int, cursor: str | None
    ) -> AgendaPage:
        query = WorkQuery(limit=limit, sort="due_asc", due_to=due_to)
        page = self._work_lists.work_agenda_page(actor, replace(query, cursor=cursor))
        return AgendaPage(
            items=[
                AgendaItem(
                    id=row.id,
                    kind=row.kind,
                    title=row.title,
                    version=row.version,
                    agenda_group=row.agenda_group,
                    due_at=row.due_at,
                    project_title=row.project_title,
                    open_steps=row.open_steps,
                )
                for row in page.items
            ],
            next_cursor=page.next_cursor,
        )


class JournalDayFactsSource:
    def __init__(self, journal_day: JournalDayService) -> None:
        self._journal_day = journal_day

    def day_facts(self, actor: Actor, day: date, *, limit: int) -> DayFacts:
        journal_day = self._journal_day.get_day(
            actor, journal_date=day, include_archived=False, limit=limit, include_done=False
        )
        return DayFacts(
            entry_count=len(journal_day.entries),
            has_summary=journal_day.summary is not None,
            has_more=journal_day.next_cursor is not None,
        )


class ShoppingListsSource:
    def __init__(self, shopping: ShoppingService) -> None:
        self._shopping = shopping

    def lists_page(self, actor: Actor, *, offset: int, limit: int) -> ShoppingListsPage:
        page = self._shopping.list_lists(actor, include_archived=False, limit=limit, offset=offset)
        return ShoppingListsPage(
            lists=[
                ShoppingListRef(id=row.id, name=row.name, version=row.version) for row in page.lists
            ],
            next_offset=page.next_offset,
        )

    def open_items_page(
        self, actor: Actor, list_id: UUID, *, offset: int, limit: int
    ) -> OpenItemsPage:
        detail = self._shopping.get_list(actor, list_id, limit=limit, offset=offset)
        return OpenItemsPage(
            open_count=sum(1 for item in detail.items if not item.purchased),
            next_offset=detail.next_offset,
        )


class WaitingTasksSource:
    """Open tasks that wait on something, longest first; the contact name needs contacts:read."""

    def __init__(self, work_lists: WorkListService, contacts: ContactService) -> None:
        self._work_lists = work_lists
        self._contacts = contacts

    def waiting_tasks(self, actor: Actor) -> WaitingTasks:
        rows: list[WorkRow] = []
        cursor: str | None = None
        capped = True
        for _ in range(MAX_PAGES):
            query = WorkQuery(
                kind="task", waiting="waiting", sort="updated_desc", limit=PAGE_SIZE, cursor=cursor
            )
            page = self._work_lists.work_list_page(actor, query)
            rows.extend(page.items)
            if page.next_cursor is None:
                capped = False
                break
            cursor = page.next_cursor
        waiting = [(row.waiting_since, row) for row in rows if row.waiting_since is not None]
        waiting.sort(key=lambda pair: (pair[0], pair[1].id))
        wanted = [row.waiting_on_contact_id for _, row in waiting if row.waiting_on_contact_id]
        names = (
            self._contacts.waiting_contact_names(actor, wanted)
            if wanted and "contacts:read" in actor.scopes
            else {}
        )
        return WaitingTasks(
            items=[
                WaitingTask(
                    id=row.id,
                    title=row.title,
                    version=row.version,
                    waiting_since=since,
                    contact_id=row.waiting_on_contact_id,
                    contact_name=names.get(row.waiting_on_contact_id)
                    if row.waiting_on_contact_id
                    else None,
                )
                for since, row in waiting
            ],
            total=len(waiting),
            capped=capped,
        )


class NextStepTasksSource:
    """The Tasks the next step may recommend, and the first step still to do of a chosen one.

    Reads the Work agenda (so trashed, archived, completed and ambition Tasks, and the dates of a
    waiting Task, are the agenda's own rules), nearest date first, and holds no selection rule.
    """

    def __init__(self, work_lists: WorkListService, steps: StepsService) -> None:
        self._work_lists = work_lists
        self._steps = steps

    def task_candidates(self, actor: Actor, *, undated: bool) -> TaskRead:
        rows: list[WorkRow] = []
        cursor: str | None = None
        capped = True
        for _ in range(NEXT_STEP_MAX_PAGES):
            query = WorkQuery(
                kind="task", sort="due_asc", include_undated=undated, limit=PAGE_SIZE, cursor=cursor
            )
            page = self._work_lists.work_agenda_page(actor, query)
            rows.extend(page.items)
            if page.next_cursor is None:
                capped = False
                break
            cursor = page.next_cursor
        return TaskRead(
            candidates=[
                TaskCandidate(
                    id=row.id,
                    title=row.title,
                    status=row.status,
                    due_at=row.due_at,
                    waiting=row.waiting,
                    follow_up_due=row.follow_up_due,
                    follow_up_at=row.follow_up_at,
                    actionable_now=row.actionable_now,
                    tier=None,
                    estimated_minutes=row.estimated_minutes,
                )
                for row in rows
            ],
            capped=capped,
        )

    def first_open_step(self, actor: Actor, task_id: UUID) -> StepFacts | None:
        for step in self._steps.list_steps(actor, task_id, limit=PAGE_SIZE).items:
            if step.status is TaskStatus.COMPLETED:
                continue
            # The first step to do decides: when it is blocked, nothing is offered past it.
            return None if step.status is TaskStatus.BLOCKED else StepFacts(step.id, step.title)
        return None


class PlannedDaysSource:
    """Each day's planned Tasks and those that may move, as the Work agenda counts and picks
    them."""

    def __init__(self, work_lists: WorkListService) -> None:
        self._work_lists = work_lists

    def planned_days(self, actor: Actor, *, today: date, last_day: date, limit: int) -> PlannedRead:
        read = self._work_lists.planned_days(actor, today=today, last_day=last_day, limit=limit)
        return PlannedRead(
            loads={
                row.day: DayLoad(row.task_count, row.planned_minutes, row.unestimated_count)
                for row in read.loads
            },
            movable=[
                MovableTask(
                    id=task.id,
                    title=task.title,
                    version=task.version,
                    due_on=task.due_on,
                    estimated_minutes=task.estimated_minutes,
                )
                for task in read.movable
            ],
            movable_count=read.movable_count,
        )


class NextStepMattersSource:
    """The Communications matters the next step may recommend; needs `communications:read`."""

    def __init__(self, communications: CommunicationService) -> None:
        self._communications = communications

    def matter_candidates(self, actor: Actor, *, now: datetime, today: date) -> MatterRead:
        matters, capped = self._communications.next_step_matters(actor, now=now, today=today)
        candidates = [
            MatterCandidate(
                id=matter.id,
                title=matter.title,
                responsibility=matter.responsibility.value,
                deferred=matter.state is ItemState.DEFERRED,
                follow_up_on=matter.follow_up_on,
                task_id=matter.task_id,
                last_checked_at=matter.last_checked_at,
                tier=None if matter.tier is None else matter.tier.value,
                draft=None
                if matter.draft is None
                else DraftCandidate(
                    id=matter.draft.id,
                    revision=matter.draft.revision,
                    current=matter.draft.current,
                ),
                unsent_at_service=None
                if matter.unsent_at_service is None
                else ServiceDraftCandidate(
                    service=matter.unsent_at_service.service.value,
                    saved_at=matter.unsent_at_service.saved_at,
                ),
            )
            for matter in matters
        ]
        return MatterRead(candidates=candidates, capped=capped)


class CommunicationsCountsSource:
    """The Communications room's two counts for the Start view; needs `communications:read`."""

    def __init__(self, communications: CommunicationService) -> None:
        self._communications = communications

    def communication_facts(
        self, actor: Actor, *, now: datetime, today: date
    ) -> CommunicationFacts:
        del today  # the room takes the owner's day from `now`, as its queue does
        counts = self._communications.turn_counts(actor, now=now)
        return CommunicationFacts(
            waiting_on_me=counts.waiting_on_me, follow_up_due=counts.follow_up_due
        )


class PrioritiesBoardSource:
    """The owner's priority board as the Start view's part reads it; needs `priorities:read`."""

    def __init__(self, priorities: PriorityService) -> None:
        self._priorities = priorities

    def board(self, actor: Actor) -> StartPriorities:
        view = self._priorities.get_board(actor)

        def lines(rows: tuple[PriorityView, ...]) -> list[StartPriority]:
            return [
                StartPriority(
                    id=row.priority.id,
                    title=row.priority.title,
                    links=[
                        StartPriorityLink(kind=link.kind.value, status=link.status)
                        for link in row.links
                    ],
                )
                for row in rows
            ]

        return StartPriorities(
            version=view.version,
            top=lines(view.top),
            important=lines(view.important),
            not_now=lines(view.not_now),
        )

    def upkeep(self, actor: Actor, *, now: datetime) -> PriorityUpkeep | None:
        kept = self._priorities.upkeep(actor, now=now, quiet_days=TOP_PRIORITY_QUIET_DAYS)
        if kept is None:
            return None
        return PriorityUpkeep(kept.days_since_reviewed, kept.quiet_top)

    def task_tiers(self, actor: Actor, task_ids: Collection[UUID]) -> dict[UUID, str]:
        return {
            task_id: tier.value
            for task_id, tier in self._priorities.tiers_for_tasks(actor, task_ids).items()
        }

    def block(self, actor: Actor) -> str | None:
        """The compact block of the board for the model, or `None` when nothing is ranked."""

        return priorities_block(self.board(actor))


class ReviewCountsSource:
    """The day's repetition for the Start view; needs `review:read`."""

    def __init__(self, review: ReviewService) -> None:
        self._review = review

    def review_counts(self, actor: Actor) -> StartReview | None:
        overview = self._review.get_review(actor)
        if not overview.settings.enabled:
            return None
        return StartReview(due=overview.due, done_today=overview.done_today)


class ReadyNowSource:
    """The conversations that are ready now, as the Start view's part reads them."""

    def __init__(self, ready: ReadyConversationService) -> None:
        self._ready = ready

    def ready_now(self, actor: Actor) -> list[ReadyFacts]:
        return [
            ReadyFacts(
                id=view.conversation.id,
                title=view.conversation.title,
                kind=view.conversation.kind.value,
                local_time=view.conversation.cadence.local_time,
                version=view.conversation.version,
            )
            for view in self._ready.ready_now(actor)
        ]


class JournalDiaryDaySource:
    """One diary day for the ingredients of a ready conversation: done tasks and the entries."""

    def __init__(self, journal_day: JournalDayService) -> None:
        self._journal_day = journal_day

    def diary_day(self, actor: Actor, day: date) -> DiaryDay:
        journal_day = self._journal_day.get_day(
            actor, journal_date=day, include_archived=False, limit=PAGE_SIZE, include_done=True
        )
        return DiaryDay(
            done_task_count=journal_day.done.counts.tasks,
            done_task_titles=tuple(task.title for task in journal_day.done.tasks),
            entry_count=len(journal_day.entries),
            entries=tuple(
                DiaryEntryLine(title=entry.title, summary=entry.summary)
                for entry in journal_day.entries
            ),
            entries_more=journal_day.next_cursor is not None,
        )
