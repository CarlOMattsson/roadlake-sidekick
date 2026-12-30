"""Bodies and answers of the `/companion/v1/health/` routes: the contract the phone builds against.

Every model forbids unknown fields, so a time of day, a stage, a record id or free text cannot be
sent (ADR-018, section 2). Routes (all under `/companion/v1`):

- `GET    /health/consents` (`seen_instance`, `seen_sequence`) -> `ConsentsAnswer`
- `PUT    /health/consents/{purpose}` `GrantBody` -> `ConsentAnswer` (a new `consent_id`, bound
  to this device)
- `POST   /health/consents/{purpose}/pause` `PauseBody` -> `ConsentAnswer`
- `DELETE /health/consents/{purpose}` -> `ErasedAnswer` (withdraw: a category's data goes too)
- `DELETE /health/categories/{category}/data` -> `ErasedAnswer` (delete, keep collecting)
- `PUT    /health/summaries/{category}` `SummaryBatchBody` + `Idempotency-Key` -> `BatchAnswer`
- `GET    /health/summaries/{category}` (`from`, `to`) -> `SummariesAnswer`
- `GET    /health/questions` -> `QuestionsAnswer`
- `PUT    /health/check-ins` `CheckinBody` + `Idempotency-Key` -> `CheckinRecordedAnswer`
- `GET    /health/check-ins` (`from`, `to`) -> `CheckinsAnswer`
- `DELETE /health/check-ins/{day}` -> `ErasedAnswer`
- `POST   /health/held` `HeldBody` -> `ConsentsAnswer`

Capabilities: reads `companion:health:read`, writes `companion:health:write`, every `DELETE` and
`/health/held` `companion:health:erase`. Refusals are 409 `conflict` with `reason`
`consent_changed` (drop the queued upload), `not_shared` or `held`. With the health features off
(`SIDEKICK_HEALTH_ENABLED=false`) none of these routes exists and `GET /device` says
`health_enabled: false`.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from sidekick.checkins.domain.instruments import Slot
from sidekick.health.domain.categories import (
    MAX_BATCH_DAYS,
    MAX_SESSIONS,
    MAX_SOURCE_LENGTH,
    Basis,
    Category,
    ExerciseKind,
    Purpose,
)

ConsentState = Literal["off", "active", "paused", "outdated"]
"""`outdated`: granted for an earlier consent text; counts as off until granted again."""


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Seen(_Body):
    """The highest deletion sequence this phone has seen, and of which instance (section 6)."""

    instance_id: UUID
    sequence: Annotated[int, Field(ge=0, le=2**53)]


class GrantBody(_Body):
    version: Annotated[int, Field(ge=1)]
    """The consent text version the owner was shown; anything but the current one is refused."""


class PauseBody(_Body):
    paused: bool


class SummaryRow(_Body):
    """One day of one measured category. Leave a day without a value out; never send zero."""

    day: date
    """The owner's calendar day; for sleep, the day the owner woke up."""
    value: Annotated[int, Field(ge=1)]
    """Minutes, steps, metres, bpm or ms, by category."""
    basis: Basis
    source: Annotated[str, Field(max_length=MAX_SOURCE_LENGTH)]
    """The package of the app the records came from."""
    read_at: AwareDatetime
    """When the phone read it; of two uploads for a day the later reading wins."""
    sessions: Annotated[int, Field(ge=1, le=MAX_SESSIONS)] | None = None
    """`exercise` only, and required there."""
    kinds: Annotated[list[ExerciseKind], Field(min_length=1, max_length=6)] | None = None
    """`exercise` only, and required there."""


class SummaryBatchBody(_Body):
    consent_id: UUID
    rows: Annotated[list[SummaryRow], Field(max_length=MAX_BATCH_DAYS)] = []
    removed: Annotated[list[date], Field(max_length=MAX_BATCH_DAYS)] = []
    """Days whose data disappeared at the source; they are deleted."""
    seen: Seen | None = None


class CheckinBody(_Body):
    """One check-in: the pair of a part of the day, or the weekly questions."""

    consent_id: UUID
    instrument: Annotated[str, Field(min_length=1, max_length=24)]
    # Strict: `true` is not the number 1.
    instrument_version: Annotated[int, Field(ge=1, strict=True)]
    day: date
    slot: Slot | None = None
    """The instrument's own part of the day; absent for `own`."""
    answers: Annotated[
        dict[str, Annotated[int, Field(strict=True)]], Field(min_length=1, max_length=12)
    ]
    """Question key to whole number within that question version's scale."""
    seen: Seen | None = None


class HeldBody(_Body):
    answer: Literal["keep", "delete"]
    seen: Seen | None = None


class GuardInfo(BaseModel):
    """Send `instance_id` and `sequence` back as `seen`, the highest sequence ever seen."""

    instance_id: UUID
    sequence: int
    file_ok: bool
    """False while the deletion record could not be written outside the database."""


class ConsentItem(BaseModel):
    purpose: Purpose
    state: ConsentState
    consent_id: UUID | None = None
    """Told only to the device that supplies the category."""
    this_device: bool = False
    granted_at: datetime | None = None


class Text(BaseModel):
    sv: str
    en: str


class ConsentTexts(BaseModel):
    """What the owner reads before saying yes; shown as written, at `consent_version`."""

    intended_purpose: Text
    measured: list[Text]
    check_ins: list[Text]
    claude_measured: Text
    claude_own_answers: Text


class HeldInfo(BaseModel):
    """Data from a restore (or from a time with the features off) waits for the owner's answer."""

    newest_day: date | None
    categories: list[Category]
    rows: int
    claude: list[Purpose]
    """The Claude consents that `keep` leaves off; the owner grants them again."""


class ConsentsAnswer(BaseModel):
    consent_version: int
    purposes: list[ConsentItem]
    texts: ConsentTexts
    held: HeldInfo | None
    guard: GuardInfo


class ConsentAnswer(BaseModel):
    consent: ConsentItem
    guard: GuardInfo


class ErasedAnswer(BaseModel):
    consent: ConsentItem | None
    """The consent after the deletion (a new `consent_id`); None after a withdrawal."""
    guard: GuardInfo


class BatchAnswer(BaseModel):
    """Days only, also for a retry: a recorded first attempt writes nothing."""

    category: Category
    days: list[date]
    removed: list[date]
    guard: GuardInfo


class SummaryItem(BaseModel):
    day: date
    value: int
    basis: Basis
    source: str
    read_at: datetime
    sessions: int | None = None
    kinds: list[ExerciseKind] | None = None


class SummariesAnswer(BaseModel):
    category: Category
    rows: list[SummaryItem]
    guard: GuardInfo


class QuestionItem(BaseModel):
    """One question of one instrument version, as data: show it, never hard-code it.

    The daily pairs are one instrument per part of the day (`morning`, `midday`, `evening`); each
    item of a pair can be skipped. `own` holds the four questions asked now and then. Answers to
    different instruments or versions are never compared."""

    instrument: str
    instrument_version: int
    slot: Slot | None
    """The part of the day this pair belongs to; None for a question without one."""
    frequency: Literal["daily", "weekly"]
    default_on: bool
    """Whether the phone asks it once the owner has turned questions on."""
    key: str
    name: Text
    text: Text
    low: Text
    high: Text
    labels: list[Text]
    """One label per step from `minimum` to `maximum`; empty when only the ends are named."""
    minimum: int
    maximum: int
    higher_is: Literal["better", "worse"]
    """`worse` (stress): never colour or sort a high value as good."""


class QuestionsAnswer(BaseModel):
    questions: list[QuestionItem]
    disclaimer: Text


class CheckinItem(BaseModel):
    instrument: str
    instrument_version: int
    day: date
    slot: Slot | None
    answers: dict[str, int]


class CheckinsAnswer(BaseModel):
    check_ins: list[CheckinItem]
    guard: GuardInfo


class CheckinRecordedAnswer(BaseModel):
    """What was recorded, without the answers."""

    instrument: str
    day: date
    slot: Slot | None
    guard: GuardInfo
