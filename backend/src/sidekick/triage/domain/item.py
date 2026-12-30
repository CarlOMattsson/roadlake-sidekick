"""One row of a run: a Task, the verdict proposed for it and what the owner made of it.

`open -> proposed -> approved | changed | rejected`, and an undo takes each of the three back to
`proposed`. A row is never applied here: the application writes the Task and hands the row what it
needs to undo that (`previous`, `applied_task_version`).
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sidekick.automations.domain.datapoints import SourceKind

from .codes import (
    CLOSING_VERDICTS,
    Chapter,
    Doubt,
    Example,
    FinalVerdict,
    ItemState,
    Reason,
    Verdict,
)
from .errors import Refusal, TriageRefusedError, stale_version
from .run import TriageRun

MAX_PASSES = 3


@dataclass(frozen=True, slots=True)
class Source:
    """Where the evidence comes from: a title and an https link, both written by the assistant."""

    title: str
    url: str
    kind: SourceKind


@dataclass(frozen=True, slots=True)
class PassRecord:
    """What one pass over the row claimed. `instruction_like` is the server's reading of its
    text, kept so that a later pass cannot remove the warning."""

    number: int
    verdict: Verdict
    reason: Reason | None
    still_open: bool
    doubts: tuple[Doubt, ...]
    instruction_like: bool
    at: datetime
    same_content: bool = False
    """It judged the same Task content as the pass before it, so the two check each other."""


@dataclass(frozen=True, slots=True)
class Assessment:
    """A validated verdict (`submission.build_assessment`). The text is untrusted; retention
    clears it, so it is optional on a stored row."""

    verdict: Verdict
    still_open: bool
    doubts: tuple[Doubt, ...]
    reason: Reason | None = None
    short: str | None = None
    evidence: str | None = None
    evidence_on: date | None = None
    person_label: str | None = None
    contact_id: UUID | None = None
    merge_into_task_id: UUID | None = None
    waiting_contact_id: UUID | None = None
    follow_up_on: date | None = None
    next_step: str | None = None
    sources: tuple[Source, ...] = ()
    source_digests: tuple[str, ...] = ()
    instruction_like: bool = False


@dataclass(frozen=True, slots=True)
class Placement:
    """Where a row is shown, fixed when its run becomes ready."""

    item_id: UUID
    chapter: Chapter
    part: int
    position: int
    example: Example | None = None


@dataclass(frozen=True, slots=True)
class TriageItem:
    id: UUID
    run_id: UUID
    owner_id: UUID
    task_id: UUID
    task_version: int
    task_basis: str
    """Keyed digest of the Task as it was listed (`basis.task_basis`)."""
    queue_position: int
    """The order in which rows are investigated."""
    state: ItemState = ItemState.OPEN
    assessment: Assessment | None = None
    passes: tuple[PassRecord, ...] = ()
    placement: Placement | None = None
    final_verdict: FinalVerdict | None = None
    final_merge_into_task_id: UUID | None = None
    decision_id: UUID | None = None
    previous: Mapping[str, Any] | None = None
    """What the Task was before the decision was applied; the application owns its shape."""
    applied_task_version: int | None = None
    rejected_at: datetime | None = None
    rejected_basis: str | None = None
    """The Task's `basis.task_basis` at the moment the owner said no."""
    version: int = 1

    @property
    def standing_verdict(self) -> Verdict | FinalVerdict | None:
        """What the row says will happen or has happened; nothing for an open or rejected row."""

        if self.state in (ItemState.APPROVED, ItemState.CHANGED):
            return self.final_verdict
        if self.state is ItemState.PROPOSED and self.assessment is not None:
            return self.assessment.verdict
        return None

    @property
    def standing_merge_target(self) -> UUID | None:
        if self.standing_verdict != Verdict.MERGE.value or self.assessment is None:
            return None
        if self.state is ItemState.PROPOSED:
            return self.assessment.merge_into_task_id
        return self.final_merge_into_task_id

    @property
    def closing(self) -> bool:
        return self.standing_verdict in {verdict.value for verdict in CLOSING_VERDICTS}

    def propose(
        self,
        assessment: Assessment,
        *,
        now: datetime,
        task_basis: str | None = None,
        task_version: int | None = None,
    ) -> "TriageItem":
        """Write one pass: the latest pass is the row's assessment, every pass stays on record.

        `task_basis` and `task_version` are those of the Task the pass was formed on, so the row
        is about that content from now on.
        """

        self._require_state(ItemState.OPEN, ItemState.PROPOSED)
        if len(self.passes) >= MAX_PASSES:
            raise TriageRefusedError(Refusal.TOO_MANY_PASSES)
        judged = task_basis or self.task_basis
        record = PassRecord(
            number=len(self.passes) + 1,
            verdict=assessment.verdict,
            reason=assessment.reason,
            still_open=assessment.still_open,
            doubts=assessment.doubts,
            instruction_like=assessment.instruction_like,
            at=now,
            # The row still holds the basis of the pass before.
            same_content=bool(self.passes) and judged == self.task_basis,
        )
        return self._next(
            state=ItemState.PROPOSED,
            assessment=assessment,
            passes=(*self.passes, record),
            task_basis=judged,
            task_version=self.task_version if task_version is None else task_version,
        )

    def place(self, placement: Placement) -> "TriageItem":
        self._require_state(ItemState.PROPOSED)
        return self._next(placement=placement)

    def approve(
        self,
        *,
        run: TriageRun,
        now: datetime,
        decision_id: UUID,
        expected_version: int,
        applied_task_version: int,
        previous: Mapping[str, Any] | None = None,
    ) -> "TriageItem":
        """The owner takes the proposal as it is. A question has nothing to take."""

        run.require_decision(self.run_id, now)
        self._expect(expected_version)
        self._require_state(ItemState.PROPOSED)
        assessment = self.assessment
        if assessment is None:
            raise TriageRefusedError(Refusal.WRONG_ITEM_STATE)
        if assessment.verdict is Verdict.QUESTION:
            raise TriageRefusedError(Refusal.QUESTION_NOT_APPROVABLE)
        if assessment.verdict is Verdict.MERGE and assessment.merge_into_task_id is None:
            # The target was removed for good after the proposal was written.
            raise TriageRefusedError(Refusal.MERGE_TARGET_UNAVAILABLE)
        return self._next(
            state=ItemState.APPROVED,
            final_verdict=FinalVerdict(assessment.verdict.value),
            final_merge_into_task_id=assessment.merge_into_task_id,
            decision_id=decision_id,
            applied_task_version=applied_task_version,
            previous=previous,
        )

    def change(
        self,
        *,
        run: TriageRun,
        now: datetime,
        decision_id: UUID,
        expected_version: int,
        final_verdict: FinalVerdict,
        applied_task_version: int,
        previous: Mapping[str, Any] | None = None,
        merge_into_task_id: UUID | None = None,
    ) -> "TriageItem":
        """The owner decides something else; the proposal stays on the row."""

        run.require_decision(self.run_id, now)
        self._expect(expected_version)
        self._require_state(ItemState.PROPOSED)
        if final_verdict is FinalVerdict.MERGE and merge_into_task_id is None:
            raise TriageRefusedError(Refusal.MERGE_TARGET_REQUIRED)
        if final_verdict is not FinalVerdict.MERGE and merge_into_task_id is not None:
            raise TriageRefusedError(Refusal.MERGE_TARGET_NOT_ALLOWED)
        return self._next(
            state=ItemState.CHANGED,
            final_verdict=final_verdict,
            final_merge_into_task_id=merge_into_task_id,
            decision_id=decision_id,
            applied_task_version=applied_task_version,
            previous=previous,
        )

    def reject(
        self,
        *,
        run: TriageRun,
        now: datetime,
        decision_id: UUID,
        expected_version: int,
        task_basis: str,
    ) -> "TriageItem":
        """The owner says no. `task_basis` is the Task's, computed now under lock."""

        run.require_decision(self.run_id, now)
        self._expect(expected_version)
        self._require_state(ItemState.PROPOSED)
        return self._next(
            state=ItemState.REJECTED,
            decision_id=decision_id,
            rejected_at=now,
            rejected_basis=task_basis,
        )

    def undo(self, *, run: TriageRun, expected_version: int) -> "TriageItem":
        run.require_undo(self.run_id)
        self._expect(expected_version)
        self._require_state(ItemState.APPROVED, ItemState.CHANGED, ItemState.REJECTED)
        return self._next(
            state=ItemState.PROPOSED,
            final_verdict=None,
            final_merge_into_task_id=None,
            decision_id=None,
            previous=None,
            applied_task_version=None,
            rejected_at=None,
            rejected_basis=None,
        )

    def _expect(self, expected_version: int) -> None:
        if expected_version != self.version:
            raise stale_version(self.version)

    def _require_state(self, *allowed: ItemState) -> None:
        if self.state not in allowed:
            raise TriageRefusedError(Refusal.WRONG_ITEM_STATE)

    def _next(self, **changes: Any) -> "TriageItem":
        return replace(self, version=self.version + 1, **changes)


def merge_links(items: Iterable[TriageItem], *, excluding: UUID) -> tuple[set[UUID], set[UUID]]:
    """The Tasks a run merges away and the Tasks it merges others into, without the row of the
    Task `excluding`: what `submission.check_merge` needs."""

    links = [
        (item.task_id, target)
        for item in items
        if item.task_id != excluding and (target := item.standing_merge_target) is not None
    ]
    return {source for source, _ in links}, {target for _, target in links}


def closing_task_ids(items: Iterable[TriageItem]) -> set[UUID]:
    """The Tasks a run closes or has closed, for the risk of merging into one of them."""

    return {item.task_id for item in items if item.closing}
