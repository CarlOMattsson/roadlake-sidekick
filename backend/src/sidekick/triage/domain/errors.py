"""Why a triage write is refused. The codes are fixed and the messages hold no owner text."""

from collections.abc import Sequence
from enum import StrEnum
from uuid import UUID

from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.shared.errors.core import SidekickErrorReason


class Refusal(StrEnum):
    # A row an assistant submits.
    UNKNOWN_VERDICT = "unknown_verdict"
    UNKNOWN_REASON = "unknown_reason"
    REASON_REQUIRED = "reason_required"
    REASON_NOT_ALLOWED = "reason_not_allowed"
    UNKNOWN_DOUBT = "unknown_doubt"
    TEXT_MISSING = "text_missing"
    TEXT_TOO_LONG = "text_too_long"
    TOO_MANY_SOURCES = "too_many_sources"
    BAD_SOURCE = "bad_source"
    MERGE_TARGET_REQUIRED = "merge_target_required"
    MERGE_TARGET_NOT_ALLOWED = "merge_target_not_allowed"
    MERGE_INTO_SELF = "merge_into_self"
    MERGE_TARGET_UNAVAILABLE = "merge_target_unavailable"
    MERGE_TARGET_MERGING = "merge_target_merging"
    MERGE_SOURCE_IS_TARGET = "merge_source_is_target"
    WAITING_FIELDS_NOT_ALLOWED = "waiting_fields_not_allowed"
    PREVIOUSLY_REJECTED = "previously_rejected"
    TOO_MANY_PASSES = "too_many_passes"
    # A state change.
    WRONG_RUN_STATE = "wrong_run_state"
    WRONG_ITEM_STATE = "wrong_item_state"
    QUESTION_NOT_APPROVABLE = "question_not_approvable"
    ALREADY_UNDONE = "already_undone"
    BAD_DECISION = "bad_decision"


class TriageRefusedError(ValidationError):
    """A triage write was refused; `refusal` says why."""

    safe_title = "Triage request refused"

    def __init__(self, refusal: Refusal) -> None:
        super().__init__(refusal.value)
        self.refusal = refusal


class RunAlreadyOpenError(ConflictError):
    """The owner already has a run that is investigating or ready."""

    safe_title = "A triage run is already open"


class RowsStoppedError(ConflictError):
    """Nothing was written because of some of the rows: `stopped` names each with a fixed code.

    Ids and codes only, so the caller can be told which rows without any text of them.
    """

    def __init__(self, stopped: Sequence[tuple[UUID, str]], *, reason: SidekickErrorReason) -> None:
        super().__init__(reason, reason=reason)
        self.stopped = tuple(stopped)


def stale_version(current: int) -> ConflictError:
    return ConflictError("stale triage version", reason="stale_version", current_version=current)
