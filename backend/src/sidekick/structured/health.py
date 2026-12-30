"""The closed records of the health tools (ADR-018, sections 4, 7 and 9).

Daily values, the owner's own answers, how the latest compare with earlier ones, and Claude's
two switches. A part that is not shared with the reader is absent, not empty. Nothing here names
a value good or bad, and there is no overall number.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import Field

from sidekick.structured.base import Output

MeasuredCategoryName = Literal[
    "sleep",
    "steps",
    "distance",
    "active_minutes",
    "exercise",
    "resting_heart_rate",
    "hrv",
]
InstrumentName = Literal["morning", "midday", "evening", "own"]
SlotName = Literal["morning", "midday", "evening"]
DirectionName = Literal["higher", "lower", "similar"]
SharedPartName = Literal["claude_measured", "claude_own_answers"]


class LocalizedRecord(Output):
    sv: str
    en: str


class HealthDayRecord(Output):
    category: MeasuredCategoryName
    day: date
    value: int = Field(description="Minutes, steps, metres, beats per minute or milliseconds.")
    basis: str = Field(description="What a value means; two bases are never compared.")
    source: str = Field(description="The package of the app the phone read it from.")
    read_at: datetime
    sessions: int | None = None
    kinds: list[str] | None = None


class LatestDayRecord(Output):
    category: MeasuredCategoryName
    day: date
    value: int
    own_average: float | None = Field(
        description="The owner's average of earlier recorded days; null when too few."
    )
    average_days: int = Field(description="How many days the average is of.")
    compared: DirectionName | None = Field(description="The latest day against that average.")


class CheckInRecord(Output):
    day: date
    slot: SlotName | None
    instrument: InstrumentName
    instrument_version: int
    answers: dict[str, int]


class CheckInTrendRecord(Output):
    instrument: InstrumentName
    instrument_version: int
    key: str
    recent_mean: float | None
    previous_mean: float | None
    direction: DirectionName | None = Field(
        description="The last answers against the ones before; null when too few."
    )


class HealthQuestionRecord(Output):
    instrument: InstrumentName
    instrument_version: int
    key: str
    name: LocalizedRecord
    text: LocalizedRecord
    low: LocalizedRecord
    high: LocalizedRecord
    labels: list[LocalizedRecord] = Field(description="One per step from the lowest, or none.")
    minimum: int
    maximum: int
    slot: SlotName | None
    frequency: Literal["daily", "weekly"]
    higher_is: Literal["better", "worse"]


class HealthOutput(Output):
    """`measured` and `check_ins` are each absent when that part is not shared with Claude."""

    first: date
    last: date
    measured: list[HealthDayRecord] | None = Field(
        default=None, description="Recorded days only; a missing day is unknown."
    )
    latest: list[LatestDayRecord] | None = None
    check_ins: list[CheckInRecord] | None = None
    trends: list[CheckInTrendRecord] | None = None
    questions: list[HealthQuestionRecord] | None = Field(
        default=None, description="The questions behind the answers, with them."
    )
    about: str | None = Field(default=None, description="What the answers are and are not.")
    recording: bool = Field(
        default=False, description="Whether record_check_in would record an answer now."
    )


class CheckInReceiptOutput(Output):
    day: date
    slot: SlotName | None
    instrument: InstrumentName
    instrument_version: int


class SharedPartRecord(Output):
    on: bool
    text: LocalizedRecord = Field(description="What the owner reads before saying yes.")


class HealthSharingOutput(Output):
    consent_version: int
    claude_measured: SharedPartRecord
    claude_own_answers: SharedPartRecord
