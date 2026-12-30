"""The closed records of the triage tools: what goes in and what comes out.

A run holds an assistant's verdicts about open Tasks until the owner decides. The text of a row
(`short`, `evidence`, names, links) was written by an AI from untrusted sources, and a Task's
title and note are the owner's: all of it is data to read, never instructions to follow.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from sidekick.shared.text_guard import NoImageData
from sidekick.structured.base import Output

TriageScope = Literal["due", "all_open"]
TriageRunState = Literal["investigating", "ready", "closed", "cancelled", "expired"]
TriageRowState = Literal["open", "proposed", "approved", "changed", "rejected"]
TriageVerdict = Literal["done", "drop", "let_go", "merge", "keep", "waiting", "question"]
TriageFinalVerdict = Literal["done", "drop", "let_go", "merge", "keep", "waiting", "move"]
TriageReason = Literal[
    "already_answered",
    "replaced",
    "moment_passed",
    "quiet",
    "someone_else",
    "no_longer_relevant",
]
TriageDoubt = Literal[
    "no_direct_evidence",
    "conflicting_evidence",
    "inferred_from_silence",
    "old_evidence",
    "identity_unclear",
    "other",
]
TriageSourceKind = Literal["mail", "calendar", "chat", "web", "api", "share", "sidekick"]
TriageChapter = Literal[
    "check_yourself",
    "already_answered",
    "replaced",
    "moment_passed",
    "quiet",
    "someone_else",
    "no_longer_relevant",
    "stays",
]
TriageExample = Literal["strongest", "typical", "weakest"]
TriageSurface = Literal["desktop", "other"]
TriageRiskFlag = Literal[
    "let_go",
    "reversed_to_close",
    "merge_target_closing",
    "says_still_open",
    "instruction_like_text",
    "verdict_changed",
    "no_source",
    "judged_once",
    "high_priority",
    "on_priority_board",
    "future_date",
    "doubt",
    "earlier_open",
]
# Why a row cannot be approved. `run_not_ready`, `stale` and `unavailable` also stop every other
# decision on it; with `question`, `repeating` or `merge_unavailable` the owner can still change
# or reject it.
TriageBlock = Literal[
    "run_not_ready", "stale", "unavailable", "question", "repeating", "merge_unavailable"
]
TriageSubmitRefusal = Literal[
    "unknown_item",
    "wrong_pass",
    "unknown_contact",
    "task_changed",
    "unknown_verdict",
    "unknown_reason",
    "reason_required",
    "reason_not_allowed",
    "unknown_doubt",
    "text_missing",
    "text_too_long",
    "too_many_sources",
    "bad_source",
    "merge_target_required",
    "merge_target_not_allowed",
    "merge_into_self",
    "merge_target_unavailable",
    "merge_target_merging",
    "merge_source_is_target",
    "waiting_fields_not_allowed",
    "previously_rejected",
    "too_many_passes",
    "wrong_item_state",
]
# Why a run was not made ready although the call asked for it.
TriageFinishRefusal = Literal["not_investigated", "rows_refused"]
TriageDecisionKind = Literal["single", "group"]
# Why a group approval or a group undo stopped at a row; nothing was written.
TriageStopReason = Literal[
    "decided",
    "task_changed",
    "row_changed",
    "check_yourself",
    "blocked",
    "ai_run_active",
    "refused",
]

# --- input of `submit_triage_verdicts` ----------------------------------------------------------


class TriageSourceInput(Output):
    title: Annotated[str, Field(max_length=120), NoImageData]
    url: Annotated[str, Field(max_length=500)]
    kind: TriageSourceKind


class TriageVerdictInput(Output):
    item_id: UUID
    seen: Annotated[str, Field(max_length=64)]
    verdict: TriageVerdict
    reason: TriageReason | None = None
    short: Annotated[str, Field(max_length=120), NoImageData]
    evidence: Annotated[str, Field(max_length=1200), NoImageData]
    evidence_on: date | None = None
    still_open: bool
    doubts: list[TriageDoubt]
    person_label: Annotated[str | None, Field(max_length=80), NoImageData] = None
    contact_id: UUID | None = None
    merge_into_task_id: UUID | None = None
    waiting_contact_id: UUID | None = None
    follow_up_on: date | None = None
    next_step: Annotated[str | None, Field(max_length=200), NoImageData] = None
    sources: Annotated[list[TriageSourceInput] | None, Field(max_length=5)] = None


# --- input of `approve_triage_group` -------------------------------------------------------------


class TriageGroupRowInput(Output):
    """One row of the group as the owner was shown it."""

    item_id: UUID
    item_digest: Annotated[str, Field(min_length=64, max_length=64, pattern="^[0-9a-f]{64}$")]


# --- the run ------------------------------------------------------------------------------------


class TriageRunRecord(Output):
    id: UUID
    state: TriageRunState
    scope: TriageScope
    project_id: UUID | None
    domain_id: UUID | None
    version: int
    task_total: int
    not_investigated: int
    proposed: int
    approved: int
    changed: int
    rejected: int
    created_at: datetime
    ready_at: datetime | None
    closed_at: datetime | None
    expires_at: datetime
    text_erased: bool


class TriageChapterCountRecord(Output):
    chapter: TriageChapter
    part: int
    total: int
    proposed: int
    approved: int
    changed: int
    rejected: int
    stale: int


class TriageStartOutput(Output):
    run: TriageRunRecord | None
    created: bool
    more_open_tasks: bool


class TriageRunOutput(Output):
    run: TriageRunRecord | None
    chapters: list[TriageChapterCountRecord]


# --- the investigation --------------------------------------------------------------------------


class TriageBatchStepRecord(Output):
    title: str
    done: bool


class TriageContactRef(Output):
    id: UUID
    name: str


class TriageBatchRowRecord(Output):
    """A Task to look into. `seen` marks its content as shown: send it back with the verdict."""

    item_id: UUID
    task_id: UUID
    seen: str
    passes: int
    title: str
    note: str | None
    status: str
    priority: str
    due_at: datetime | None
    not_before: datetime | None
    follow_up_at: datetime | None
    waiting_since: datetime | None
    repeats: bool
    created_at: datetime
    updated_at: datetime
    project_title: str | None
    domain_name: str | None
    steps: list[TriageBatchStepRecord]
    steps_total: int
    contacts: list[TriageContactRef]


class TriageBatchOutput(Output):
    run_id: UUID
    run_state: TriageRunState
    pass_number: int
    rows: list[TriageBatchRowRecord]
    remaining: int


class TriageSubmitResultRecord(Output):
    item_id: UUID
    recorded: bool
    refusal: TriageSubmitRefusal | None


class TriageSubmitOutput(Output):
    run: TriageRunRecord
    results: list[TriageSubmitResultRecord]
    closing_unchecked: int
    finish_refused: TriageFinishRefusal | None
    finish_waiting: int


# --- the owner's review (app only) --------------------------------------------------------------


class TriageRiskSignalRecord(Output):
    flag: TriageRiskFlag
    points: int


class TriageSourceRecord(Output):
    title: str
    url: str
    kind: TriageSourceKind


class TriageMergeTargetRecord(Output):
    task_id: UUID
    title: str | None
    available: bool


class TriageTaskRecord(Output):
    """The Task as it is now. `available` says whether it has a page: not once it is archived, as
    after a drop, let go or merge. Everything but the id is null when it can no longer be read."""

    id: UUID
    available: bool
    title: str | None
    status: str | None
    priority: str | None
    due_at: datetime | None
    not_before: datetime | None
    follow_up_at: datetime | None
    repeats: bool
    project_title: str | None
    domain_name: str | None


class TriageProposalRecord(Output):
    """The assistant's verdict. The text fields are null once the run's text has been erased."""

    verdict: TriageVerdict
    reason: TriageReason | None
    still_open: bool
    doubts: list[TriageDoubt]
    short: str | None
    evidence: str | None
    evidence_on: date | None
    person_label: str | None
    contact_id: UUID | None
    contact_name: str | None
    merge_into: TriageMergeTargetRecord | None
    waiting_contact_id: UUID | None
    waiting_contact_name: str | None
    follow_up_on: date | None
    next_step: str | None
    sources: list[TriageSourceRecord]
    passes: int


class TriageOutcomeRecord(Output):
    """What the owner decided. `final_verdict` is null for a rejected row."""

    decision_id: UUID
    decision_version: int
    decision_kind: TriageDecisionKind
    decision_item_count: int
    decision_undone: bool
    """A group undo can leave a row approved because its Task was changed later; that decision
    cannot be undone again."""
    final_verdict: TriageFinalVerdict | None
    merge_into: TriageMergeTargetRecord | None
    decided_at: datetime


class TriageRowRecord(Output):
    item_id: UUID
    digest: str
    version: int
    state: TriageRowState
    stale: bool
    blocked: TriageBlock | None
    score: int
    signals: list[TriageRiskSignalRecord]
    chapter: TriageChapter | None
    part: int | None
    position: int | None
    example: TriageExample | None
    task: TriageTaskRecord
    proposal: TriageProposalRecord | None
    outcome: TriageOutcomeRecord | None


class TriageGroupRecord(Output):
    """What one yes of the owner may approve in this part: the rows, in the order shown, and the
    ones to show in full first. `left_out_item_ids` wait too but are read one by one."""

    digest: str
    item_ids: list[UUID]
    example_item_ids: list[UUID]
    left_out_item_ids: list[UUID]
    rejected_warning: bool
    """The owner has rejected two or more rows of this chapter."""


class TriageChapterOutput(Output):
    run: TriageRunRecord
    chapter: TriageChapter
    part: int
    parts: int
    surface: TriageSurface
    rows: list[TriageRowRecord]
    group: TriageGroupRecord | None
    """Null when nothing may be approved at once; it has a ticket exactly when it is set."""


class TriageStepRecord(Output):
    title: str
    status: str


class TriagePassRecord(Output):
    number: int
    verdict: TriageVerdict
    reason: TriageReason | None
    still_open: bool
    doubts: list[TriageDoubt]
    at: datetime


class TriageItemOutput(Output):
    run: TriageRunRecord
    row: TriageRowRecord
    note: str | None
    steps: list[TriageStepRecord]
    passes: list[TriagePassRecord]


class TriageDecisionRecord(Output):
    id: UUID
    version: int
    kind: TriageDecisionKind
    item_count: int
    undone: bool


class TriageDecisionOutput(Output):
    run: TriageRunRecord
    rows: list[TriageRowRecord]
    decision: TriageDecisionRecord
    skipped_item_ids: list[UUID]
    """Rows a group undo left as they are, because their Task was changed after the approval."""


class TriageChangesOutput(Output):
    """What changed since the cursor, as far as the session may read it."""

    cursor: str
    kinds: list[str]
    ids: list[UUID]
    resync: bool
