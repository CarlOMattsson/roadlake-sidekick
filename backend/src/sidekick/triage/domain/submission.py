"""What an assistant may write on a row: validation, the merge rules and earlier rejections.

`still_open` and `doubts` have no default: the assistant states them, an empty list included.
There is no confidence field; a model's opinion of itself is never stored (as in ADR-013).
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from uuid import UUID

from sidekick.automations.domain.datapoints import SourceKind
from sidekick.automations.domain.screening import is_instruction_like
from sidekick.automations.domain.text import normalise_block, normalise_line
from sidekick.library.domain.naming import normalise_url
from sidekick.references.domain import OTHER_PROVIDER, validate_reference_url
from sidekick.shared.errors import ValidationError

from .basis import source_digest
from .codes import CLOSING_VERDICTS, Doubt, Reason, Verdict
from .errors import Refusal, TriageRefusedError
from .item import Assessment, Source

MAX_SOURCES = 5
MAX_URL_CHARS = 500
MAX_TITLE_CHARS = 120
MAX_SHORT_CHARS = 120
MAX_EVIDENCE_CHARS = 1200
MAX_PERSON_CHARS = 80
MAX_NEXT_STEP_CHARS = 200


@dataclass(frozen=True, slots=True)
class SourceInput:
    title: str
    url: str
    kind: str


@dataclass(frozen=True, slots=True)
class VerdictInput:
    """One row as the assistant sent it."""

    verdict: str
    short: str
    evidence: str
    still_open: bool
    doubts: Sequence[str]
    reason: str | None = None
    evidence_on: date | None = None
    person_label: str | None = None
    contact_id: UUID | None = None
    merge_into_task_id: UUID | None = None
    waiting_contact_id: UUID | None = None
    follow_up_on: date | None = None
    next_step: str | None = None
    sources: Sequence[SourceInput] = ()


def _code[C: StrEnum](kind: type[C], value: str, refusal: Refusal) -> C:
    try:
        return kind(value)
    except ValueError:
        raise TriageRefusedError(refusal) from None


def _text(value: str, maximum: int, *, block: bool = False) -> str:
    cleaned = normalise_block(value) if block else normalise_line(value)
    if not cleaned:
        raise TriageRefusedError(Refusal.TEXT_MISSING)
    if len(cleaned) > maximum:
        raise TriageRefusedError(Refusal.TEXT_TOO_LONG)
    return cleaned


def _optional_text(value: str | None, maximum: int) -> str | None:
    if value is None or not normalise_line(value):
        return None
    return _text(value, maximum)


def _source(sent: SourceInput) -> Source:
    try:
        url = validate_reference_url(OTHER_PROVIDER, sent.url)
        normalise_url(url)  # the digest needs a comparable form
    except ValidationError:
        raise TriageRefusedError(Refusal.BAD_SOURCE) from None
    if len(url) > MAX_URL_CHARS:
        raise TriageRefusedError(Refusal.BAD_SOURCE)
    kind = _code(SourceKind, sent.kind, Refusal.BAD_SOURCE)
    return Source(title=_text(sent.title, MAX_TITLE_CHARS), url=url, kind=kind)


def _check_shape(sent: VerdictInput, verdict: Verdict) -> None:
    if verdict in CLOSING_VERDICTS and sent.reason is None:
        raise TriageRefusedError(Refusal.REASON_REQUIRED)
    if verdict not in CLOSING_VERDICTS and sent.reason is not None:
        raise TriageRefusedError(Refusal.REASON_NOT_ALLOWED)
    if verdict is Verdict.MERGE and sent.merge_into_task_id is None:
        raise TriageRefusedError(Refusal.MERGE_TARGET_REQUIRED)
    if verdict is not Verdict.MERGE and sent.merge_into_task_id is not None:
        raise TriageRefusedError(Refusal.MERGE_TARGET_NOT_ALLOWED)
    if verdict is not Verdict.WAITING and (
        sent.waiting_contact_id is not None or sent.follow_up_on is not None
    ):
        raise TriageRefusedError(Refusal.WAITING_FIELDS_NOT_ALLOWED)


def build_assessment(sent: VerdictInput, *, owner_id: UUID, source_key: bytes) -> Assessment:
    """The row `sent` describes, cleaned and bounded, or a `TriageRefusedError`."""

    verdict = _code(Verdict, sent.verdict, Refusal.UNKNOWN_VERDICT)
    _check_shape(sent, verdict)
    reason = None if sent.reason is None else _code(Reason, sent.reason, Refusal.UNKNOWN_REASON)
    doubts = {_code(Doubt, value, Refusal.UNKNOWN_DOUBT) for value in sent.doubts}
    if len(sent.sources) > MAX_SOURCES:
        raise TriageRefusedError(Refusal.TOO_MANY_SOURCES)
    sources = tuple(_source(item) for item in sent.sources)
    raw_texts = [sent.short, sent.evidence, sent.person_label or "", sent.next_step or ""]
    raw_texts += [item.title for item in sent.sources]
    return Assessment(
        verdict=verdict,
        reason=reason,
        still_open=sent.still_open,
        doubts=tuple(doubt for doubt in Doubt if doubt in doubts),
        short=_text(sent.short, MAX_SHORT_CHARS),
        evidence=_text(sent.evidence, MAX_EVIDENCE_CHARS, block=True),
        evidence_on=sent.evidence_on,
        person_label=_optional_text(sent.person_label, MAX_PERSON_CHARS),
        contact_id=sent.contact_id,
        merge_into_task_id=sent.merge_into_task_id,
        waiting_contact_id=sent.waiting_contact_id,
        follow_up_on=sent.follow_up_on,
        next_step=_optional_text(sent.next_step, MAX_NEXT_STEP_CHARS),
        sources=sources,
        source_digests=tuple(
            dict.fromkeys(source_digest(source_key, owner_id, item.url) for item in sources)
        ),
        instruction_like=is_instruction_like(raw_texts),
    )


# --- merge --------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class MergeTarget:
    """The owner's Task a row wants to merge into, as it is now."""

    task_id: UUID
    completed: bool
    archived: bool
    trashed: bool


def check_merge(
    task_id: UUID,
    target: MergeTarget | None,
    *,
    merging: Collection[UUID],
    merged_into: Collection[UUID],
) -> None:
    """Refuse a merge that would lose a Task. Run again under lock when the merge is applied.

    `target` is None when the owner has no such Task. `merging` are the Tasks the run merges away
    and `merged_into` the Tasks the run merges others into (`merge_links`), the row's own excluded.
    """

    if target is None:
        raise TriageRefusedError(Refusal.MERGE_TARGET_UNAVAILABLE)
    if target.task_id == task_id:
        raise TriageRefusedError(Refusal.MERGE_INTO_SELF)
    if target.completed or target.archived or target.trashed:
        raise TriageRefusedError(Refusal.MERGE_TARGET_UNAVAILABLE)
    if target.task_id in merging:
        raise TriageRefusedError(Refusal.MERGE_TARGET_MERGING)
    if task_id in merged_into:
        raise TriageRefusedError(Refusal.MERGE_SOURCE_IS_TARGET)


# --- ending the investigation -------------------------------------------------------------------


class FinishRefusal(StrEnum):
    NOT_INVESTIGATED = "not_investigated"
    ROWS_REFUSED = "rows_refused"


def finish_refusal(*, not_investigated: int, refused: int) -> tuple[FinishRefusal, int] | None:
    """Why an assistant may not end an investigation now, with the number of rows in the way.

    `not_investigated` counts the rows with no verdict whose Task can still be read, `refused`
    the rows refused in the call that asks to finish and still lack that pass. The owner can end
    an investigation early in the app; the assistant cannot.
    """

    if not_investigated:
        return FinishRefusal.NOT_INVESTIGATED, not_investigated
    if refused:
        return FinishRefusal.ROWS_REFUSED, refused
    return None


# --- rejections ---------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class RejectedProposal:
    """A proposal the owner said no to, in any run."""

    task_id: UUID
    verdict: Verdict
    target_id: UUID | None
    source_digests: frozenset[str]
    task_basis: str
    """The Task's `basis.task_basis` when the owner said no."""


def proposal_target(
    verdict: Verdict, merge_into_task_id: UUID | None, waiting_contact_id: UUID | None
) -> UUID | None:
    """What a proposal points at: the merge target or the person waited for."""

    if verdict is Verdict.MERGE:
        return merge_into_task_id
    return waiting_contact_id if verdict is Verdict.WAITING else None


def previously_rejected(
    assessment: Assessment,
    rejections: Sequence[RejectedProposal],
    *,
    task_basis: str,
) -> bool:
    """Whether the owner already said no to this and nothing has changed since.

    `rejections` are those of the row's Task and `task_basis` is that Task's now. The same verdict
    and target is refused unless it brings a source the owner has not said no to, or the Task's
    content differs from what it was at every such no. Moving its card changes no content.
    """

    target = proposal_target(
        assessment.verdict, assessment.merge_into_task_id, assessment.waiting_contact_id
    )
    same = [
        item
        for item in rejections
        if item.verdict is assessment.verdict and item.target_id == target
    ]
    if not same:
        return False
    seen = {digest for item in same for digest in item.source_digests}
    if set(assessment.source_digests) - seen:
        return False
    return any(item.task_basis == task_basis for item in same)
