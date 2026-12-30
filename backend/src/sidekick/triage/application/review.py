"""The owner's review of a run: its overview, one part of a chapter and one row in full.

Read-only. Every value that can go out of date (stale, block, risk, digest) is derived here from
the Tasks as they are now.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sidekick.shared.types import Actor, Clock, TxSession
from sidekick.triage.application.common import (
    READ_SCOPE,
    RunContext,
    read_around,
    read_context,
)
from sidekick.triage.application.groups import group_offer
from sidekick.triage.application.ports import TriageStorePort, TriageTasks
from sidekick.triage.application.views import (
    ChapterTally,
    ChapterView,
    ItemView,
    MergeView,
    OverviewView,
    RowView,
)
from sidekick.triage.domain.basis import TriageKeys
from sidekick.triage.domain.codes import Chapter
from sidekick.triage.domain.item import TriageItem

from .runs import run_view


def row_views(
    session: TxSession,
    actor: Actor,
    store: TriageStorePort,
    tasks: TriageTasks,
    context: RunContext,
    items: Sequence[TriageItem],
    now: datetime,
) -> tuple[RowView, ...]:
    """These rows of a run with their Tasks, names and decisions."""

    readable = [
        context.states[item.task_id].task for item in items if item.task_id in context.states
    ]
    projects, domains = tasks.names(session, actor, readable)

    def merge_view(task_id: UUID | None) -> MergeView | None:
        if task_id is None:
            return None
        state = context.states.get(task_id)
        title = None if state is None else state.task.title
        available = state is not None and state.task.archived_at is None
        return MergeView(str(task_id), title, available=available)

    def name(contact_id: UUID | None) -> str | None:
        return None if contact_id is None else tasks.contact_name(session, actor, contact_id)

    views: list[RowView] = []
    for item in items:
        state = context.states.get(item.task_id)
        assessment = item.assessment
        project_id = None if state is None else state.task.project_id
        decision = (
            None
            if item.decision_id is None
            else store.get_decision(session, actor.user_id, item.decision_id)
        )
        views.append(
            RowView(
                item=item,
                digest=context.digest(item, now),
                stale=context.stale(item),
                blocked=context.block(item, now),
                risk=context.risk(item, now),
                state=state,
                project_title=projects.get(project_id) if project_id else None,
                domain_name=domains.get(item.task_id),
                contact_name=name(assessment.contact_id) if assessment else None,
                waiting_contact_name=(name(assessment.waiting_contact_id) if assessment else None),
                merge_into=merge_view(assessment.merge_into_task_id) if assessment else None,
                final_merge_into=merge_view(item.final_merge_into_task_id),
                decision=decision,
            )
        )
    return tuple(views)


class TriageReviewService:
    def __init__(
        self, store: TriageStorePort, tasks: TriageTasks, clock: Clock, keys: TriageKeys
    ) -> None:
        self.store = store
        self.tasks = tasks
        self.clock = clock
        self.keys = keys

    def overview(self, actor: Actor, run_id: UUID | None = None) -> OverviewView:
        """The run named, else the open one, else the latest; with its chapters once it has any."""

        actor.require(READ_SCOPE)

        def read(session: TxSession) -> OverviewView:
            if run_id is not None:
                run = self.store.get_run(session, actor.user_id, run_id)
            else:
                found = self.store.find_open_run(session, actor.user_id) or self.store.latest_run(
                    session, actor.user_id
                )
                if found is None:
                    return OverviewView(None)
                run = found
            now = self.clock.now()
            view = run_view(session, self.store, run, now)
            if run.ready_at is None:
                return OverviewView(view)
            context = read_context(session, actor, self.store, self.tasks, self.keys, run)
            return OverviewView(view, _tallies(context))

        return self.store.transaction(read)

    def chapter(self, actor: Actor, run_id: UUID, chapter: Chapter, part: int = 1) -> ChapterView:
        """One part of one chapter, at most 25 rows; a part that is not there has none."""

        actor.require(READ_SCOPE)

        def read(session: TxSession) -> ChapterView:
            now = self.clock.now()
            run = self.store.get_run(session, actor.user_id, run_id)
            context = read_context(session, actor, self.store, self.tasks, self.keys, run)
            placed = [
                item
                for item in context.items.values()
                if item.placement is not None and item.placement.chapter is chapter
            ]
            parts = max((item.placement.part for item in placed if item.placement), default=0)
            shown = [item for item in placed if item.placement and item.placement.part == part]
            return ChapterView(
                run=run_view(session, self.store, run, now),
                chapter=chapter,
                part=part,
                parts=parts,
                rows=row_views(session, actor, self.store, self.tasks, context, shown, now),
                group=group_offer(context, chapter, shown, placed, now),
            )

        return self.store.transaction(read)

    def item(self, actor: Actor, item_id: UUID) -> ItemView:
        actor.require(READ_SCOPE)

        def read(session: TxSession) -> ItemView:
            now = self.clock.now()
            item = self.store.get_item(session, actor.user_id, item_id)
            run = self.store.get_run(session, actor.user_id, item.run_id)
            context = read_around(session, actor, self.store, self.tasks, self.keys, run, [item])
            (row,) = row_views(
                session,
                actor,
                self.store,
                self.tasks,
                context,
                [context.items[item_id]],
                now,
            )
            return ItemView(run_view(session, self.store, run, now), row)

        return self.store.transaction(read)


def _tallies(context: RunContext) -> tuple[ChapterTally, ...]:
    """Rows per chapter and part, in reading order."""

    grouped: dict[tuple[Chapter, int], list[TriageItem]] = {}
    for item in context.items.values():
        if item.placement is not None:
            grouped.setdefault((item.placement.chapter, item.placement.part), []).append(item)
    order = list(Chapter)
    return tuple(
        ChapterTally(
            chapter=chapter,
            part=part,
            counts=dict(Counter(item.state for item in items)),
            stale=sum(context.stale(item) for item in items),
        )
        for (chapter, part), items in sorted(
            grouped.items(), key=lambda pair: (order.index(pair[0][0]), pair[0][1])
        )
    )
