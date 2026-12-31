"""Triage runs, rows and decisions, read and written owner-filtered.

Every statement names the owner, and a row of another owner answers as not found. The two
retention operations are the exception: they run on a timer over every owner and return counts.
A row holds personal text (`short`, `evidence`, names, links); nothing here logs it.

`TriageStore` holds the operations, static so that a use case can run several in its own
transaction; `SqlTriageStore` adds the transaction, idempotency and audit of `StoreBase`.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, case, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from sidekick.automations.domain.datapoints import SourceKind
from sidekick.shared.errors import NotFoundError
from sidekick.shared.observability import TelemetryPort
from sidekick.shared.persistence.models import (
    AuditEventRow,
    TriageDecisionRow,
    TriageItemRow,
    TriageRunRow,
)
from sidekick.shared.persistence.stores.base import StoreBase
from sidekick.triage.application.ports import ChangeEvent
from sidekick.triage.domain.codes import (
    CLOSING_VERDICTS,
    OPEN_RUN_STATES,
    Chapter,
    DecisionKind,
    DecisionSurface,
    Doubt,
    Example,
    FinalVerdict,
    ItemState,
    Reason,
    RunState,
    Scope,
    Verdict,
)
from sidekick.triage.domain.errors import RunAlreadyOpenError, stale_version
from sidekick.triage.domain.item import Assessment, PassRecord, Placement, Source, TriageItem
from sidekick.triage.domain.run import MAX_GROUP_SIZE, TriageDecision, TriageRun
from sidekick.triage.domain.submission import RejectedProposal, proposal_target

_OPEN_RUN_INDEX = "uq_triage_runs_open"
_OPEN_VALUES = tuple(sorted(state.value for state in OPEN_RUN_STATES))
_CLOSING_VALUES = tuple(sorted(verdict.value for verdict in CLOSING_VERDICTS))


@dataclass(frozen=True, slots=True)
class ChapterCount:
    chapter: Chapter
    part: int
    state: ItemState
    count: int


def _to_investigate(owner_id: UUID, run_id: UUID, pass_number: int) -> list[ColumnElement[bool]]:
    filters = [TriageItemRow.owner_id == owner_id, TriageItemRow.run_id == run_id]
    if pass_number == 1:
        return [*filters, TriageItemRow.state == ItemState.OPEN.value]
    return [
        *filters,
        TriageItemRow.state == ItemState.PROPOSED.value,
        TriageItemRow.verdict.in_(_CLOSING_VALUES),
        func.jsonb_array_length(TriageItemRow.passes) == pass_number - 1,
    ]


# --- mapping ------------------------------------------------------------------------------------


def _run_from_row(row: TriageRunRow) -> TriageRun:
    return TriageRun(
        id=row.id,
        owner_id=row.owner_id,
        state=RunState(row.state),
        scope=Scope(row.scope),
        project_id=row.project_id,
        domain_id=row.domain_id,
        task_total=row.task_total,
        rules_version=row.rules_version,
        based_on_run_id=row.based_on_run_id,
        investigated_at=row.investigated_at,
        ready_at=row.ready_at,
        closed_at=row.closed_at,
        expires_at=row.expires_at,
        purged_at=row.purged_at,
        version=row.version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _apply_run(row: TriageRunRow, run: TriageRun) -> None:
    row.state = run.state.value
    row.scope = run.scope.value
    row.project_id = run.project_id
    row.domain_id = run.domain_id
    row.task_total = run.task_total
    row.rules_version = run.rules_version
    row.based_on_run_id = run.based_on_run_id
    row.investigated_at = run.investigated_at
    row.ready_at = run.ready_at
    row.closed_at = run.closed_at
    row.expires_at = run.expires_at
    row.purged_at = run.purged_at
    row.version = run.version
    row.updated_at = run.updated_at


def _pass_data(record: PassRecord) -> dict[str, Any]:
    return {
        "pass": record.number,
        "verdict": record.verdict.value,
        "reason": None if record.reason is None else record.reason.value,
        "still_open": record.still_open,
        "doubts": [doubt.value for doubt in record.doubts],
        "instruction_like": record.instruction_like,
        "at": record.at.isoformat(),
        "same_content": record.same_content,
    }


def _pass_from_data(data: dict[str, Any]) -> PassRecord:
    return PassRecord(
        number=data["pass"],
        verdict=Verdict(data["verdict"]),
        reason=None if data["reason"] is None else Reason(data["reason"]),
        still_open=data["still_open"],
        doubts=tuple(Doubt(value) for value in data["doubts"]),
        instruction_like=data["instruction_like"],
        at=datetime.fromisoformat(data["at"]),
        same_content=data.get("same_content", False),
    )


def _assessment_from_row(row: TriageItemRow) -> Assessment | None:
    if row.verdict is None:
        return None
    return Assessment(
        verdict=Verdict(row.verdict),
        reason=None if row.reason is None else Reason(row.reason),
        short=row.short,
        evidence=row.evidence,
        evidence_on=row.evidence_on,
        still_open=bool(row.still_open),
        doubts=tuple(Doubt(value) for value in row.doubts),
        person_label=row.person_label,
        contact_id=row.contact_id,
        merge_into_task_id=row.merge_into_task_id,
        waiting_contact_id=row.waiting_contact_id,
        follow_up_on=row.follow_up_on,
        next_step=row.next_step,
        sources=tuple(
            Source(title=data["title"], url=data["url"], kind=SourceKind(data["kind"]))
            for data in row.sources
        ),
        source_digests=tuple(row.source_digests),
        instruction_like=any(data["instruction_like"] for data in row.passes[-1:]),
    )


def _placement_from_row(row: TriageItemRow) -> Placement | None:
    if row.chapter is None or row.part is None or row.position is None:
        return None
    example = None if row.example is None else Example(row.example)
    return Placement(row.id, Chapter(row.chapter), row.part, row.position, example)


def _item_from_row(row: TriageItemRow) -> TriageItem:
    return TriageItem(
        id=row.id,
        run_id=row.run_id,
        owner_id=row.owner_id,
        task_id=row.task_id,
        task_version=row.task_version,
        task_basis=row.task_basis,
        queue_position=row.queue_position,
        state=ItemState(row.state),
        assessment=_assessment_from_row(row),
        passes=tuple(_pass_from_data(data) for data in row.passes),
        placement=_placement_from_row(row),
        final_verdict=None if row.final_verdict is None else FinalVerdict(row.final_verdict),
        final_merge_into_task_id=row.final_merge_into_task_id,
        decision_id=row.decision_id,
        previous=row.previous,
        applied_task_version=row.applied_task_version,
        rejected_at=row.rejected_at,
        rejected_basis=row.rejected_basis,
        version=row.version,
    )


def _apply_assessment(row: TriageItemRow, assessment: Assessment) -> None:
    row.verdict = assessment.verdict.value
    row.reason = None if assessment.reason is None else assessment.reason.value
    row.short = assessment.short
    row.evidence = assessment.evidence
    row.evidence_on = assessment.evidence_on
    row.still_open = assessment.still_open
    row.doubts = [doubt.value for doubt in assessment.doubts]
    row.person_label = assessment.person_label
    row.contact_id = assessment.contact_id
    row.merge_into_task_id = assessment.merge_into_task_id
    row.waiting_contact_id = assessment.waiting_contact_id
    row.follow_up_on = assessment.follow_up_on
    row.next_step = assessment.next_step
    row.sources = [
        {"title": source.title, "url": source.url, "kind": source.kind.value}
        for source in assessment.sources
    ]
    row.source_digests = list(assessment.source_digests)


def _apply_item(row: TriageItemRow, item: TriageItem) -> None:
    row.task_version = item.task_version
    row.task_basis = item.task_basis
    row.queue_position = item.queue_position
    row.state = item.state.value
    if item.assessment is not None:
        _apply_assessment(row, item.assessment)
    row.passes = [_pass_data(record) for record in item.passes]
    placement = item.placement
    row.chapter = None if placement is None else placement.chapter.value
    row.part = None if placement is None else placement.part
    row.position = None if placement is None else placement.position
    example = None if placement is None else placement.example
    row.example = None if example is None else example.value
    row.final_verdict = None if item.final_verdict is None else item.final_verdict.value
    row.final_merge_into_task_id = item.final_merge_into_task_id
    row.decision_id = item.decision_id
    row.previous = None if item.previous is None else dict(item.previous)
    row.applied_task_version = item.applied_task_version
    row.rejected_at = item.rejected_at
    row.rejected_basis = item.rejected_basis
    row.version = item.version


def _decision_from_row(row: TriageDecisionRow) -> TriageDecision:
    return TriageDecision(
        id=row.id,
        run_id=row.run_id,
        owner_id=row.owner_id,
        kind=DecisionKind(row.kind),
        item_count=row.item_count,
        group_digest=row.group_digest,
        surface=None if row.surface is None else DecisionSurface(row.surface),
        decided_at=row.decided_at,
        undone_at=row.undone_at,
        version=row.version,
    )


def _reading_order(item: TriageItem) -> tuple[int, int, int, int]:
    placement = item.placement
    if placement is None:
        return (len(Chapter), 0, 0, item.queue_position)
    chapter = list(Chapter).index(placement.chapter)
    return (chapter, placement.part, placement.position, item.queue_position)


def _said_open_in_a_pass() -> ColumnElement[bool]:
    """Whether any pass, not only the latest, read the Task as still open or waiting."""

    return or_(
        TriageItemRow.passes.contains([{"still_open": True}]),
        TriageItemRow.passes.contains([{"verdict": Verdict.WAITING.value}]),
    )


# --- operations ---------------------------------------------------------------------------------


class TriageStore:
    """Every operation takes the owner and reaches only that owner's rows."""

    # runs

    @staticmethod
    def add_run(session: Session, run: TriageRun) -> None:
        """Insert a new run; `RunAlreadyOpenError` when the owner has an open one."""

        row = TriageRunRow(id=run.id, owner_id=run.owner_id, created_at=run.created_at)
        _apply_run(row, run)
        try:
            with session.begin_nested():
                session.add(row)
                session.flush()
        except IntegrityError as error:
            diag = getattr(error.orig, "diag", None)
            if getattr(diag, "constraint_name", None) == _OPEN_RUN_INDEX:
                raise RunAlreadyOpenError("a triage run is already open") from None
            raise

    @staticmethod
    def get_run(session: Session, owner_id: UUID, run_id: UUID, *, lock: bool = False) -> TriageRun:
        statement = select(TriageRunRow).where(
            TriageRunRow.id == run_id, TriageRunRow.owner_id == owner_id
        )
        row = session.scalar(statement.with_for_update() if lock else statement)
        if row is None:
            raise NotFoundError("triage run not found")
        return _run_from_row(row)

    @staticmethod
    def find_open_run(session: Session, owner_id: UUID, *, lock: bool = False) -> TriageRun | None:
        """The run stored as investigating or ready. It may be past `expires_at` until the timer
        has run: ask `effective_state`, and save the expiry before starting another."""

        statement = select(TriageRunRow).where(
            TriageRunRow.owner_id == owner_id, TriageRunRow.state.in_(_OPEN_VALUES)
        )
        row = session.scalar(statement.with_for_update() if lock else statement)
        return None if row is None else _run_from_row(row)

    @staticmethod
    def latest_run(session: Session, owner_id: UUID) -> TriageRun | None:
        row = session.scalar(
            select(TriageRunRow)
            .where(TriageRunRow.owner_id == owner_id)
            .order_by(TriageRunRow.created_at.desc(), TriageRunRow.id.desc())
            .limit(1)
        )
        return None if row is None else _run_from_row(row)

    @staticmethod
    def save_run(session: Session, run: TriageRun, *, expected_version: int) -> None:
        row = session.scalar(
            select(TriageRunRow)
            .where(TriageRunRow.id == run.id, TriageRunRow.owner_id == run.owner_id)
            .with_for_update()
        )
        if row is None:
            raise NotFoundError("triage run not found")
        if row.version != expected_version:
            raise stale_version(row.version)
        _apply_run(row, run)
        session.flush()

    # rows

    @staticmethod
    def add_items(session: Session, items: Sequence[TriageItem]) -> None:
        """Insert the rows of a new run. A Task or run of another owner is refused by the keys."""

        for item in items:
            row = TriageItemRow(
                id=item.id, owner_id=item.owner_id, run_id=item.run_id, task_id=item.task_id
            )
            _apply_item(row, item)
            session.add(row)
        session.flush()

    @staticmethod
    def get_item(
        session: Session, owner_id: UUID, item_id: UUID, *, lock: bool = False
    ) -> TriageItem:
        statement = select(TriageItemRow).where(
            TriageItemRow.id == item_id, TriageItemRow.owner_id == owner_id
        )
        row = session.scalar(statement.with_for_update() if lock else statement)
        if row is None:
            raise NotFoundError("triage item not found")
        return _item_from_row(row)

    @staticmethod
    def items_around(
        session: Session,
        owner_id: UUID,
        run_id: UUID,
        *,
        task_ids: Collection[UUID],
        merging_into: Collection[UUID],
    ) -> list[TriageItem]:
        """A run's rows of `task_ids` and its rows that merge into one of `merging_into`."""

        rows = session.scalars(
            select(TriageItemRow).where(
                TriageItemRow.owner_id == owner_id,
                TriageItemRow.run_id == run_id,
                or_(
                    TriageItemRow.task_id.in_(task_ids),
                    TriageItemRow.merge_into_task_id.in_(merging_into),
                    TriageItemRow.final_merge_into_task_id.in_(merging_into),
                ),
            )
        )
        return [_item_from_row(row) for row in rows]

    @staticmethod
    def list_items(
        session: Session,
        owner_id: UUID,
        run_id: UUID,
        *,
        chapter: Chapter | None = None,
        part: int | None = None,
        decision_id: UUID | None = None,
        item_ids: Collection[UUID] | None = None,
        lock: bool = False,
    ) -> list[TriageItem]:
        """A run's rows in reading order, narrowed by the filters given. With `lock` they are
        locked in the order of their ids, so two callers cannot deadlock."""

        statement = select(TriageItemRow).where(
            TriageItemRow.owner_id == owner_id, TriageItemRow.run_id == run_id
        )
        if chapter is not None:
            statement = statement.where(TriageItemRow.chapter == chapter.value)
        if part is not None:
            statement = statement.where(TriageItemRow.part == part)
        if decision_id is not None:
            statement = statement.where(TriageItemRow.decision_id == decision_id)
        if item_ids is not None:
            statement = statement.where(TriageItemRow.id.in_(item_ids))
        statement = statement.order_by(TriageItemRow.id)
        rows = session.scalars(statement.with_for_update() if lock else statement)
        return sorted((_item_from_row(row) for row in rows), key=_reading_order)

    @staticmethod
    def items_to_investigate(
        session: Session, owner_id: UUID, run_id: UUID, *, pass_number: int, limit: int | None
    ) -> list[TriageItem]:
        """The next rows of a pass, at most 25 (all of them with `limit` None): unwritten ones for
        the first pass, and for a later pass the closing rows with exactly the passes before it."""

        statement = (
            select(TriageItemRow)
            .where(*_to_investigate(owner_id, run_id, pass_number))
            .order_by(TriageItemRow.queue_position, TriageItemRow.id)
        )
        if limit is not None:
            statement = statement.limit(max(0, min(limit, MAX_GROUP_SIZE)))
        return [_item_from_row(row) for row in session.scalars(statement)]

    @staticmethod
    def count_to_investigate(
        session: Session, owner_id: UUID, run_id: UUID, *, pass_number: int
    ) -> int:
        """How many rows a pass still has to write."""

        statement = select(func.count()).where(*_to_investigate(owner_id, run_id, pass_number))
        return session.scalar(statement) or 0

    @staticmethod
    def changes_since(
        session: Session, owner_id: UUID, since: datetime, limit: int
    ) -> list[ChangeEvent]:
        """The owner's audit rows of successful changes after `since`, oldest first."""

        rows = session.execute(
            select(
                AuditEventRow.id,
                AuditEventRow.target_type,
                AuditEventRow.target_id,
                AuditEventRow.occurred_at,
            )
            .where(
                AuditEventRow.actor_id == owner_id,
                AuditEventRow.occurred_at > since,
                AuditEventRow.outcome == "success",
                AuditEventRow.target_type.is_not(None),
                AuditEventRow.target_id.is_not(None),
            )
            .order_by(AuditEventRow.occurred_at, AuditEventRow.id)
            .limit(limit)
        )
        return [
            ChangeEvent(event_id, target_type, target_id, occurred_at)
            for event_id, target_type, target_id, occurred_at in rows.tuples()
            if target_type is not None and target_id is not None
        ]

    @staticmethod
    def save_item(session: Session, item: TriageItem, *, expected_version: int) -> None:
        row = session.scalar(
            select(TriageItemRow)
            .where(TriageItemRow.id == item.id, TriageItemRow.owner_id == item.owner_id)
            .with_for_update()
        )
        if row is None:
            raise NotFoundError("triage item not found")
        if row.version != expected_version:
            raise stale_version(row.version)
        _apply_item(row, item)
        session.flush()

    @staticmethod
    def save_items(session: Session, items: Sequence[tuple[TriageItem, int]]) -> None:
        """`save_item` for many rows of one owner: one locking read, one batched write."""

        if not items:
            return
        rows = session.scalars(
            select(TriageItemRow)
            .where(
                TriageItemRow.owner_id == items[0][0].owner_id,
                TriageItemRow.id.in_([item.id for item, _ in items]),
            )
            .order_by(TriageItemRow.id)
            .with_for_update()
        )
        found = {row.id: row for row in rows}
        for item, expected_version in items:
            row = found.get(item.id)
            if row is None or item.owner_id != items[0][0].owner_id:
                raise NotFoundError("triage item not found")
            if row.version != expected_version:
                raise stale_version(row.version)
            _apply_item(row, item)
        session.flush()

    @staticmethod
    def state_counts(session: Session, owner_id: UUID, run_id: UUID) -> dict[ItemState, int]:
        rows = session.execute(
            select(TriageItemRow.state, func.count())
            .where(TriageItemRow.owner_id == owner_id, TriageItemRow.run_id == run_id)
            .group_by(TriageItemRow.state)
        )
        return {ItemState(state): count for state, count in rows.tuples()}

    @staticmethod
    def chapter_counts(session: Session, owner_id: UUID, run_id: UUID) -> list[ChapterCount]:
        """Rows per chapter, part and state, in the order the chapters are shown."""

        rows = session.execute(
            select(TriageItemRow.chapter, TriageItemRow.part, TriageItemRow.state, func.count())
            .where(
                TriageItemRow.owner_id == owner_id,
                TriageItemRow.run_id == run_id,
                TriageItemRow.chapter.is_not(None),
            )
            .group_by(TriageItemRow.chapter, TriageItemRow.part, TriageItemRow.state)
        )
        counts = [
            ChapterCount(Chapter(chapter), part, ItemState(state), count)
            for chapter, part, state, count in rows.tuples()
            if chapter is not None and part is not None
        ]
        order = list(Chapter)
        return sorted(counts, key=lambda item: (order.index(item.chapter), item.part, item.state))

    # what earlier runs said

    @staticmethod
    def rejected_proposals(
        session: Session, owner_id: UUID, task_ids: Collection[UUID]
    ) -> dict[UUID, list[RejectedProposal]]:
        """Every standing no of the owner about these Tasks, in any run, purged ones included."""

        rows = session.scalars(
            select(TriageItemRow).where(
                TriageItemRow.owner_id == owner_id,
                TriageItemRow.task_id.in_(task_ids),
                TriageItemRow.state == ItemState.REJECTED.value,
            )
        )
        found: dict[UUID, list[RejectedProposal]] = {}
        for row in rows:
            if row.verdict is None or row.rejected_basis is None:
                continue
            verdict = Verdict(row.verdict)
            found.setdefault(row.task_id, []).append(
                RejectedProposal(
                    task_id=row.task_id,
                    verdict=verdict,
                    target_id=proposal_target(
                        verdict, row.merge_into_task_id, row.waiting_contact_id
                    ),
                    source_digests=frozenset(row.source_digests),
                    task_basis=row.rejected_basis,
                )
            )
        return found

    @staticmethod
    def earlier_open_task_ids(
        session: Session, owner_id: UUID, run_id: UUID, task_ids: Collection[UUID]
    ) -> set[UUID]:
        """Which of the Tasks an earlier run read as still open or waiting, in any pass."""

        return set(
            session.scalars(
                select(TriageItemRow.task_id).where(
                    TriageItemRow.owner_id == owner_id,
                    TriageItemRow.run_id != run_id,
                    TriageItemRow.task_id.in_(task_ids),
                    or_(
                        TriageItemRow.still_open.is_(True),
                        TriageItemRow.verdict == Verdict.WAITING.value,
                        _said_open_in_a_pass(),
                    ),
                )
            )
        )

    # decisions

    @staticmethod
    def add_decision(session: Session, decision: TriageDecision) -> None:
        session.add(
            TriageDecisionRow(
                id=decision.id,
                owner_id=decision.owner_id,
                run_id=decision.run_id,
                kind=decision.kind.value,
                item_count=decision.item_count,
                group_digest=decision.group_digest,
                surface=None if decision.surface is None else decision.surface.value,
                decided_at=decision.decided_at,
                undone_at=decision.undone_at,
                version=decision.version,
            )
        )
        session.flush()

    @staticmethod
    def get_decision(
        session: Session, owner_id: UUID, decision_id: UUID, *, lock: bool = False
    ) -> TriageDecision:
        statement = select(TriageDecisionRow).where(
            TriageDecisionRow.id == decision_id, TriageDecisionRow.owner_id == owner_id
        )
        row = session.scalar(statement.with_for_update() if lock else statement)
        if row is None:
            raise NotFoundError("triage decision not found")
        return _decision_from_row(row)

    @staticmethod
    def save_decision(session: Session, decision: TriageDecision, *, expected_version: int) -> None:
        """Record that a decision was undone; nothing else of it ever changes."""

        row = session.scalar(
            select(TriageDecisionRow)
            .where(
                TriageDecisionRow.id == decision.id,
                TriageDecisionRow.owner_id == decision.owner_id,
            )
            .with_for_update()
        )
        if row is None:
            raise NotFoundError("triage decision not found")
        if row.version != expected_version:
            raise stale_version(row.version)
        row.undone_at = decision.undone_at
        row.version = decision.version
        session.flush()

    # retention, over every owner

    @staticmethod
    def expire_runs(session: Session, now: datetime, limit: int) -> int:
        """Write down as expired the open runs past their time; they ended when it passed. The ids
        are read first, because an update over a limited, locking subquery may re-run that
        subquery and change more rows than the limit."""

        due = (
            select(TriageRunRow.id)
            .where(TriageRunRow.state.in_(_OPEN_VALUES), TriageRunRow.expires_at <= now)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
        ids = list(session.scalars(due))
        if not ids:
            return 0
        expired = session.scalars(
            update(TriageRunRow)
            .where(TriageRunRow.id.in_(ids))
            .values(
                state=RunState.EXPIRED.value,
                closed_at=TriageRunRow.expires_at,
                updated_at=now,
                version=TriageRunRow.version + 1,
            )
            .returning(TriageRunRow.id),
            execution_options={"synchronize_session": False},
        )
        return len(expired.all())

    @staticmethod
    def purge_ended_runs(
        session: Session, *, ended_before: datetime, now: datetime, limit: int
    ) -> tuple[int, int]:
        """Erase the text, links, passes and undo snapshot of runs that ended before
        `ended_before`; codes and digests stay. Returns the runs and rows erased.

        Both versions are raised, so that a write by someone who read the row or run before is
        refused and cannot bring the text back. `still_open` takes over what an earlier pass
        said, which the next run's risk reads once the passes are gone."""

        run_ids = list(
            session.scalars(
                select(TriageRunRow.id)
                .where(
                    TriageRunRow.closed_at <= ended_before,
                    TriageRunRow.purged_at.is_(None),
                )
                .order_by(TriageRunRow.closed_at)
                .limit(limit)
                .with_for_update(skip_locked=True)
            )
        )
        if not run_ids:
            return 0, 0
        erased = session.scalars(
            update(TriageItemRow)
            .where(TriageItemRow.run_id.in_(run_ids))
            .values(
                short=None,
                evidence=None,
                evidence_on=None,
                person_label=None,
                next_step=None,
                sources=[],
                passes=[],
                previous=None,
                # An open row has no passes and keeps its NULL.
                still_open=case((_said_open_in_a_pass(), True), else_=TriageItemRow.still_open),
                version=TriageItemRow.version + 1,
            )
            .returning(TriageItemRow.id),
            execution_options={"synchronize_session": False},
        )
        item_count = len(erased.all())
        session.execute(
            update(TriageRunRow)
            .where(TriageRunRow.id.in_(run_ids))
            .values(purged_at=now, updated_at=now, version=TriageRunRow.version + 1),
            execution_options={"synchronize_session": False},
        )
        return len(run_ids), item_count


class SqlTriageStore(TriageStore, StoreBase):
    """The triage operations with the transaction, idempotency and audit of `StoreBase`."""

    def __init__(
        self, session_factory: sessionmaker[Session], telemetry: TelemetryPort | None = None
    ) -> None:
        super().__init__(session_factory, telemetry)
