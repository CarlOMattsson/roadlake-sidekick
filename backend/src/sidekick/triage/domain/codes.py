"""The closed lists of a triage run. A new meaning is a new code, never a change of an old one."""

from enum import StrEnum


class Scope(StrEnum):
    DUE = "due"
    ALL_OPEN = "all_open"


class RunState(StrEnum):
    INVESTIGATING = "investigating"
    READY = "ready"
    CLOSED = "closed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


OPEN_RUN_STATES = frozenset({RunState.INVESTIGATING, RunState.READY})
"""An owner has at most one run in these states."""


class ItemState(StrEnum):
    OPEN = "open"
    PROPOSED = "proposed"
    APPROVED = "approved"
    CHANGED = "changed"
    REJECTED = "rejected"


class Verdict(StrEnum):
    """What the assistant proposes for one Task."""

    DONE = "done"
    DROP = "drop"
    LET_GO = "let_go"
    MERGE = "merge"
    KEEP = "keep"
    WAITING = "waiting"
    QUESTION = "question"
    """Only the owner can say: never approved, only changed or rejected."""


class FinalVerdict(StrEnum):
    """What the owner decided. `MOVE` (a new date) is the owner's own choice only."""

    DONE = "done"
    DROP = "drop"
    LET_GO = "let_go"
    MERGE = "merge"
    KEEP = "keep"
    WAITING = "waiting"
    MOVE = "move"


CLOSING_VERDICTS = frozenset({Verdict.DONE, Verdict.DROP, Verdict.LET_GO, Verdict.MERGE})
"""Verdicts that take the Task out of the open work."""


class Reason(StrEnum):
    """Why a closing verdict: the pattern the owner checks. No other verdict has one."""

    ALREADY_ANSWERED = "already_answered"
    REPLACED = "replaced"
    MOMENT_PASSED = "moment_passed"
    QUIET = "quiet"
    SOMEONE_ELSE = "someone_else"
    NO_LONGER_RELEVANT = "no_longer_relevant"


class Doubt(StrEnum):
    NO_DIRECT_EVIDENCE = "no_direct_evidence"
    CONFLICTING_EVIDENCE = "conflicting_evidence"
    INFERRED_FROM_SILENCE = "inferred_from_silence"
    OLD_EVIDENCE = "old_evidence"
    IDENTITY_UNCLEAR = "identity_unclear"
    OTHER = "other"


class DecisionKind(StrEnum):
    SINGLE = "single"
    GROUP = "group"


class DecisionSurface(StrEnum):
    """The desktop a decision is known to come from."""

    CLAUDE_DESKTOP = "claude_desktop"
    BROWSER = "browser"


class Chapter(StrEnum):
    """Where a row is reviewed, in the order the chapters are shown."""

    CHECK_YOURSELF = "check_yourself"
    ALREADY_ANSWERED = "already_answered"
    REPLACED = "replaced"
    MOMENT_PASSED = "moment_passed"
    QUIET = "quiet"
    SOMEONE_ELSE = "someone_else"
    NO_LONGER_RELEVANT = "no_longer_relevant"
    STAYS = "stays"


class Example(StrEnum):
    STRONGEST = "strongest"
    TYPICAL = "typical"
    WEAKEST = "weakest"
