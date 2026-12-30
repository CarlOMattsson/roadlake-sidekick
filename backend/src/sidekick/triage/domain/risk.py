"""How risky a row is: a pure function of plain signals, with no model involved.

What the assistant claims can only raise the score. A doubt or a "still open" from any pass
stays, and so does a `let_go` or a warning about the text, however a later pass reads. A closing
verdict counts as double-checked only once a second pass was accepted on the same Task content:
until then the row is `judged_once`, however the run ended. Changing the table or a condition
means a new `RULES_VERSION`.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum

from sidekick.tasks.domain.task import Priority

from .codes import CLOSING_VERDICTS, Verdict
from .item import Assessment, PassRecord

RULES_VERSION = 2
CHECK_YOURSELF_AT = 3
"""A row with this score or more is read by the owner on its own, whatever its verdict."""


class RiskFlag(StrEnum):
    LET_GO = "let_go"
    REVERSED_TO_CLOSE = "reversed_to_close"
    MERGE_TARGET_CLOSING = "merge_target_closing"
    SAYS_STILL_OPEN = "says_still_open"
    INSTRUCTION_LIKE_TEXT = "instruction_like_text"
    VERDICT_CHANGED = "verdict_changed"
    NO_SOURCE = "no_source"
    JUDGED_ONCE = "judged_once"
    HIGH_PRIORITY = "high_priority"
    ON_PRIORITY_BOARD = "on_priority_board"
    FUTURE_DATE = "future_date"
    DOUBT = "doubt"
    EARLIER_OPEN = "earlier_open"


POINTS: dict[RiskFlag, int] = {
    RiskFlag.LET_GO: 3,
    RiskFlag.REVERSED_TO_CLOSE: 3,
    RiskFlag.MERGE_TARGET_CLOSING: 3,
    RiskFlag.SAYS_STILL_OPEN: 3,
    RiskFlag.INSTRUCTION_LIKE_TEXT: 3,
    RiskFlag.VERDICT_CHANGED: 1,
    RiskFlag.NO_SOURCE: 1,
    RiskFlag.JUDGED_ONCE: 3,
    RiskFlag.HIGH_PRIORITY: 1,
    RiskFlag.ON_PRIORITY_BOARD: 1,
    RiskFlag.FUTURE_DATE: 1,
    RiskFlag.DOUBT: 1,
    RiskFlag.EARLIER_OPEN: 1,
}
SEVERAL_DOUBTS_POINTS = 2


@dataclass(frozen=True, slots=True)
class RiskFacts:
    """What the server knows about the Task, read anew each time the score is computed."""

    high_priority: bool = False
    on_priority_board: bool = False
    future_date: bool = False
    """One of the Task's own dates (due, not before, follow-up) is still to come."""
    merge_target_closing: bool = False
    """The Task this one would be merged into is being closed in the same run."""
    earlier_open: bool = False
    """An earlier run read this Task as still open or waiting."""


@dataclass(frozen=True, slots=True)
class RiskSignal:
    flag: RiskFlag
    points: int


@dataclass(frozen=True, slots=True)
class Risk:
    """The score and why: each row shows the signals that raised it."""

    signals: tuple[RiskSignal, ...]
    rules_version: int = RULES_VERSION

    @property
    def score(self) -> int:
        return sum(signal.points for signal in self.signals)


def is_high_priority(priority: Priority) -> bool:
    return priority in (Priority.HIGH, Priority.URGENT)


def has_future_date(dates: Iterable[datetime | None], *, now: datetime) -> bool:
    return any(value is not None and value > now for value in dates)


def _claim_flags(assessment: Assessment, passes: Sequence[PassRecord]) -> set[RiskFlag]:
    closing = assessment.verdict in CLOSING_VERDICTS
    verdicts = [record.verdict for record in passes] or [assessment.verdict]
    found = {
        RiskFlag.LET_GO: closing and Verdict.LET_GO in verdicts,
        RiskFlag.REVERSED_TO_CLOSE: closing
        and any(verdict not in CLOSING_VERDICTS for verdict in verdicts[:-1]),
        RiskFlag.SAYS_STILL_OPEN: closing
        and (assessment.still_open or any(record.still_open for record in passes)),
        RiskFlag.INSTRUCTION_LIKE_TEXT: assessment.instruction_like
        or any(record.instruction_like for record in passes),
        RiskFlag.NO_SOURCE: not assessment.sources,
        # No passes at all means they were erased with the run's text: nothing to say then.
        RiskFlag.JUDGED_ONCE: closing and bool(passes) and not passes[-1].same_content,
    }
    changed = len(set(verdicts)) > 1
    found[RiskFlag.VERDICT_CHANGED] = changed and not found[RiskFlag.REVERSED_TO_CLOSE]
    return {flag for flag, present in found.items() if present}


def assess_risk(assessment: Assessment, passes: Sequence[PassRecord], facts: RiskFacts) -> Risk:
    flags = _claim_flags(assessment, passes)
    closing = assessment.verdict in CLOSING_VERDICTS
    server = {
        RiskFlag.MERGE_TARGET_CLOSING: closing and facts.merge_target_closing,
        RiskFlag.HIGH_PRIORITY: facts.high_priority,
        RiskFlag.ON_PRIORITY_BOARD: facts.on_priority_board,
        RiskFlag.FUTURE_DATE: facts.future_date,
        RiskFlag.EARLIER_OPEN: facts.earlier_open,
    }
    flags |= {flag for flag, present in server.items() if present}
    doubts = set(assessment.doubts).union(*(record.doubts for record in passes))
    if doubts:
        flags.add(RiskFlag.DOUBT)
    several = len(doubts) > 1
    return Risk(
        tuple(
            RiskSignal(
                flag,
                SEVERAL_DOUBTS_POINTS if flag is RiskFlag.DOUBT and several else POINTS[flag],
            )
            for flag in RiskFlag
            if flag in flags
        )
    )


def needs_own_check(verdict: Verdict, risk: Risk) -> bool:
    """Whether the owner reads this row on its own: it is never approved in a group."""

    return verdict is Verdict.QUESTION or risk.score >= CHECK_YOURSELF_AT
