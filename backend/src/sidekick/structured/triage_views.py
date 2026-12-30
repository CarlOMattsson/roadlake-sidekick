"""The results of the triage tools, built from what the use cases answer."""

from __future__ import annotations

from typing import cast
from uuid import UUID

from sidekick.structured.triage_records import (
    TriageBatchOutput,
    TriageBatchRowRecord,
    TriageBatchStepRecord,
    TriageBlock,
    TriageChangesOutput,
    TriageChapterCountRecord,
    TriageChapterOutput,
    TriageContactRef,
    TriageDecisionOutput,
    TriageDecisionRecord,
    TriageFinishRefusal,
    TriageGroupRecord,
    TriageItemOutput,
    TriageMergeTargetRecord,
    TriageOutcomeRecord,
    TriagePassRecord,
    TriageProposalRecord,
    TriageRiskSignalRecord,
    TriageRowRecord,
    TriageRunOutput,
    TriageRunRecord,
    TriageSourceRecord,
    TriageStartOutput,
    TriageStepRecord,
    TriageSubmitOutput,
    TriageSubmitRefusal,
    TriageSubmitResultRecord,
    TriageSurface,
    TriageTaskRecord,
    TriageVerdictInput,
)
from sidekick.triage.application.changes import Changes
from sidekick.triage.application.common import WRITE_SCOPE
from sidekick.triage.application.groups import GroupOffer
from sidekick.triage.application.investigation import SubmittedRow
from sidekick.triage.application.views import (
    BatchRowView,
    BatchView,
    ChapterTally,
    ChapterView,
    DecisionView,
    ItemView,
    MergeView,
    OverviewView,
    RowView,
    RunView,
    SubmitView,
)
from sidekick.triage.domain.codes import ItemState
from sidekick.triage.domain.risk import RiskFlag
from sidekick.triage.domain.submission import SourceInput, VerdictInput

# A batch carries the start of each note; the Task's own tools give the rest.
NOTE_EXCERPT = 600
MAX_BATCH_STEPS = 20
_PRIORITIES_READ = "priorities:read"


def submitted_rows(verdicts: list[TriageVerdictInput]) -> list[SubmittedRow]:
    return [
        SubmittedRow(
            item_id=row.item_id,
            seen=row.seen,
            verdict=VerdictInput(
                verdict=row.verdict,
                reason=row.reason,
                short=row.short,
                evidence=row.evidence,
                evidence_on=row.evidence_on,
                still_open=row.still_open,
                doubts=list(row.doubts),
                person_label=row.person_label,
                contact_id=row.contact_id,
                merge_into_task_id=row.merge_into_task_id,
                waiting_contact_id=row.waiting_contact_id,
                follow_up_on=row.follow_up_on,
                next_step=row.next_step,
                sources=[
                    SourceInput(title=source.title, url=source.url, kind=source.kind)
                    for source in row.sources or []
                ],
            ),
        )
        for row in verdicts
    ]


def run_record(view: RunView) -> TriageRunRecord:
    run = view.run
    counts = view.counts
    return TriageRunRecord(
        id=run.id,
        state=view.state.value,
        scope=run.scope.value,
        project_id=run.project_id,
        domain_id=run.domain_id,
        version=run.version,
        task_total=run.task_total,
        not_investigated=counts.get(ItemState.OPEN, 0),
        proposed=counts.get(ItemState.PROPOSED, 0),
        approved=counts.get(ItemState.APPROVED, 0),
        changed=counts.get(ItemState.CHANGED, 0),
        rejected=counts.get(ItemState.REJECTED, 0),
        created_at=run.created_at,
        ready_at=run.ready_at,
        closed_at=run.closed_at,
        expires_at=run.expires_at,
        text_erased=run.purged_at is not None,
    )


def _chapter_count(tally: ChapterTally) -> TriageChapterCountRecord:
    counts = tally.counts
    return TriageChapterCountRecord(
        chapter=tally.chapter.value,
        part=tally.part,
        total=sum(counts.values()),
        proposed=counts.get(ItemState.PROPOSED, 0),
        approved=counts.get(ItemState.APPROVED, 0),
        changed=counts.get(ItemState.CHANGED, 0),
        rejected=counts.get(ItemState.REJECTED, 0),
        stale=tally.stale,
    )


def start_output(run: RunView | None, *, created: bool, more: bool) -> TriageStartOutput:
    return TriageStartOutput(
        run=None if run is None else run_record(run), created=created, more_open_tasks=more
    )


def overview_output(view: OverviewView) -> TriageRunOutput:
    return TriageRunOutput(
        run=None if view.run is None else run_record(view.run),
        chapters=[_chapter_count(tally) for tally in view.chapters],
    )


def _batch_row(row: BatchRowView) -> TriageBatchRowRecord:
    task = row.state.task
    note = task.description
    if note is not None and len(note) > NOTE_EXCERPT:
        note = note[:NOTE_EXCERPT] + " [...]"
    steps = row.state.steps
    return TriageBatchRowRecord(
        item_id=row.item.id,
        task_id=row.item.task_id,
        seen=row.seen,
        passes=len(row.item.passes),
        title=task.title,
        note=note or None,
        status=task.status.value,
        priority=task.priority.value,
        due_at=task.due_at,
        not_before=task.not_before,
        follow_up_at=task.follow_up_at,
        waiting_since=task.waiting_since,
        repeats=task.recurrence is not None,
        created_at=task.created_at,
        updated_at=task.updated_at,
        project_title=row.project_title,
        domain_name=row.domain_name,
        steps=[
            TriageBatchStepRecord(title=step.title, done=step.status.value == "completed")
            for step in steps[:MAX_BATCH_STEPS]
        ],
        steps_total=len(steps),
        contacts=[
            TriageContactRef(id=UUID(contact_id), name=name) for contact_id, name in row.contacts
        ],
    )


def batch_output(view: BatchView) -> TriageBatchOutput:
    return TriageBatchOutput(
        run_id=view.run.id,
        run_state=view.state.value,
        pass_number=view.pass_number,
        rows=[_batch_row(row) for row in view.rows],
        remaining=view.remaining,
    )


def submit_output(view: SubmitView) -> TriageSubmitOutput:
    return TriageSubmitOutput(
        run=run_record(view.run),
        results=[
            TriageSubmitResultRecord(
                item_id=UUID(entry.item_id),
                recorded=entry.refusal is None,
                refusal=cast("TriageSubmitRefusal | None", entry.refusal),
            )
            for entry in view.results
        ],
        closing_unchecked=view.closing_unchecked,
        finish_refused=cast("TriageFinishRefusal | None", view.finish_refused),
        finish_waiting=view.finish_waiting,
    )


def _merge_record(view: MergeView | None) -> TriageMergeTargetRecord | None:
    if view is None:
        return None
    return TriageMergeTargetRecord(
        task_id=UUID(view.task_id), title=view.title, available=view.available
    )


def _task_record(row: RowView) -> TriageTaskRecord:
    task = None if row.state is None else row.state.task
    return TriageTaskRecord(
        id=row.item.task_id,
        available=task is not None and task.archived_at is None,
        title=None if task is None else task.title,
        status=None if task is None else task.status.value,
        priority=None if task is None else task.priority.value,
        due_at=None if task is None else task.due_at,
        not_before=None if task is None else task.not_before,
        follow_up_at=None if task is None else task.follow_up_at,
        repeats=task is not None and task.recurrence is not None,
        project_title=row.project_title,
        domain_name=row.domain_name,
    )


def _proposal(row: RowView) -> TriageProposalRecord | None:
    said = row.item.assessment
    if said is None:
        return None
    return TriageProposalRecord(
        verdict=said.verdict.value,
        reason=None if said.reason is None else said.reason.value,
        still_open=said.still_open,
        doubts=[doubt.value for doubt in said.doubts],
        short=said.short,
        evidence=said.evidence,
        evidence_on=said.evidence_on,
        person_label=said.person_label,
        contact_id=said.contact_id,
        contact_name=row.contact_name,
        merge_into=_merge_record(row.merge_into),
        waiting_contact_id=said.waiting_contact_id,
        waiting_contact_name=row.waiting_contact_name,
        follow_up_on=said.follow_up_on,
        next_step=said.next_step,
        sources=[
            TriageSourceRecord(title=source.title, url=source.url, kind=source.kind.value)
            for source in said.sources
        ],
        passes=len(row.item.passes),
    )


def _outcome(row: RowView) -> TriageOutcomeRecord | None:
    decision = row.decision
    if decision is None:
        return None
    final = row.item.final_verdict
    return TriageOutcomeRecord(
        decision_id=decision.id,
        decision_version=decision.version,
        decision_kind=decision.kind.value,
        decision_item_count=decision.item_count,
        decision_undone=decision.undone_at is not None,
        final_verdict=None if final is None else final.value,
        merge_into=_merge_record(row.final_merge_into),
        decided_at=decision.decided_at,
    )


def _row(row: RowView, scopes: frozenset[str]) -> TriageRowRecord:
    item = row.item
    placement = item.placement
    signals = [
        signal
        for signal in row.risk.signals
        if signal.flag is not RiskFlag.ON_PRIORITY_BOARD or _PRIORITIES_READ in scopes
    ]
    return TriageRowRecord(
        item_id=item.id,
        digest=row.digest,
        version=item.version,
        state=item.state.value,
        stale=row.stale,
        blocked=cast("TriageBlock | None", row.blocked),
        score=row.risk.score,
        signals=[
            TriageRiskSignalRecord(flag=signal.flag.value, points=signal.points)
            for signal in signals
        ],
        chapter=None if placement is None else placement.chapter.value,
        part=None if placement is None else placement.part,
        position=None if placement is None else placement.position,
        example=None if placement is None or placement.example is None else placement.example.value,
        task=_task_record(row),
        proposal=_proposal(row),
        outcome=_outcome(row),
    )


def _group_record(offer: GroupOffer | None) -> TriageGroupRecord | None:
    if offer is None:
        return None
    return TriageGroupRecord(
        digest=offer.digest,
        item_ids=list(offer.item_ids),
        example_item_ids=list(offer.example_ids),
        left_out_item_ids=list(offer.left_out_ids),
        rejected_warning=offer.rejected_warning,
    )


def chapter_output(
    view: ChapterView, surface: TriageSurface, scopes: frozenset[str]
) -> TriageChapterOutput:
    # A group is offered exactly where its ticket is issued.
    offered = surface == "desktop" and WRITE_SCOPE in scopes
    return TriageChapterOutput(
        run=run_record(view.run),
        chapter=view.chapter.value,
        part=view.part,
        parts=view.parts,
        surface=surface,
        rows=[_row(row, scopes) for row in view.rows],
        group=_group_record(view.group if offered else None),
    )


def item_output(view: ItemView, scopes: frozenset[str]) -> TriageItemOutput:
    state = view.row.state
    row = _row(view.row, scopes)
    # No verdict is shown while the investigation goes on.
    judged = view.run.run.ready_at is not None
    return TriageItemOutput(
        run=run_record(view.run),
        row=row if judged else row.model_copy(update={"proposal": None}),
        note=None if state is None else state.task.description,
        steps=[]
        if state is None
        else [TriageStepRecord(title=step.title, status=step.status.value) for step in state.steps],
        passes=[
            TriagePassRecord(
                number=record.number,
                verdict=record.verdict.value,
                reason=None if record.reason is None else record.reason.value,
                still_open=record.still_open,
                doubts=[doubt.value for doubt in record.doubts],
                at=record.at,
            )
            for record in (view.row.item.passes if judged else ())
        ],
    )


def decision_output(view: DecisionView, scopes: frozenset[str]) -> TriageDecisionOutput:
    decision = view.decision
    return TriageDecisionOutput(
        run=run_record(view.run),
        rows=[_row(row, scopes) for row in view.rows],
        decision=TriageDecisionRecord(
            id=decision.id,
            version=decision.version,
            kind=decision.kind.value,
            item_count=decision.item_count,
            undone=decision.undone_at is not None,
        ),
        skipped_item_ids=list(view.skipped_item_ids),
    )


def changes_output(changes: Changes) -> TriageChangesOutput:
    return TriageChangesOutput(
        cursor=changes.cursor,
        kinds=list(changes.kinds),
        ids=list(changes.ids),
        resync=changes.resync,
    )
