"""The questions the owner can be asked, as versioned data, and the check that an answer fits.

`questions.json` holds every instrument: a closed, versioned set of questions with their texts,
scale, labels and the part of the day they belong to. Stored answers are keyed by
`(instrument id, instrument version, question key)`, so a changed wording, scale or set of
questions is a new version (a new entry in the file) and never a reinterpretation of old rows:
keep every old version. Changing the wording needs no code and no migration.

The wording is written for Sidekick and is not taken from any published questionnaire. The
instrument says of itself that it is not validated; that text is shown wherever it is asked.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from importlib import resources
from typing import Any, Final, Literal, cast

from sidekick.shared.errors.core import ValidationError
from sidekick.shared.locale import LocalizedText

DEFAULT_INSTRUMENT_ID: Final = "own"
KEY_LENGTH_LIMIT: Final = 24
"""Longest instrument id and question key the tables hold (`varchar(24)`)."""

Slot = Literal["morning", "midday", "evening"]
SLOTS: Final[tuple[Slot, ...]] = ("morning", "midday", "evening")
Frequency = Literal["daily", "weekly"]
HigherIs = Literal["better", "worse"]


@dataclass(frozen=True, slots=True)
class Anchors:
    """What the two ends of a scale mean, in words."""

    low: LocalizedText
    high: LocalizedText


@dataclass(frozen=True, slots=True)
class Question:
    key: str
    name: LocalizedText
    """A short name for a list or a line in a chart."""
    text: LocalizedText
    anchors: Anchors
    minimum: int = 1
    maximum: int = 5
    labels: tuple[LocalizedText, ...] = ()
    """One label per step of the scale, lowest first; empty when only the ends are named."""
    higher_is: HigherIs = "better"
    """`worse` for a scale that runs the other way (stress): never shown as something good."""


@dataclass(frozen=True, slots=True)
class Instrument:
    id: str
    version: int
    questions: tuple[Question, ...]
    validated: bool
    """True only for an instrument with published evidence; the own questions are not."""
    disclaimer: LocalizedText
    """Shown with the questions: what the answers are and are not."""
    slot: Slot | None = None
    """The part of the day a daily pair belongs to; None for a set asked now and then."""
    frequency: Frequency = "weekly"
    default_on: bool = False
    """Whether the phone asks it once the owner has turned questions on."""

    def question(self, key: str) -> Question | None:
        return next((item for item in self.questions if item.key == key), None)


def _question(data: Mapping[str, Any]) -> Question:
    labels = tuple(cast(list[LocalizedText], data.get("labels", [])))
    minimum, maximum = int(data["minimum"]), int(data["maximum"])
    if labels and len(labels) != maximum - minimum + 1:
        raise ValueError(f"question {data['key']} needs one label per step")
    anchors = Anchors(
        low=labels[0] if labels else data["low"],
        high=labels[-1] if labels else data["high"],
    )
    return Question(
        key=data["key"],
        name=data["name"],
        text=data["text"],
        anchors=anchors,
        minimum=minimum,
        maximum=maximum,
        labels=labels,
        higher_is=data["higher_is"],
    )


def _load() -> tuple[Instrument, ...]:
    source = resources.files(__package__).joinpath("questions.json")
    data = cast(dict[str, Any], json.loads(source.read_text(encoding="utf-8")))
    return tuple(
        Instrument(
            id=item["id"],
            version=int(item["version"]),
            questions=tuple(_question(question) for question in item["questions"]),
            validated=False,
            disclaimer=data["disclaimer"],
            slot=item["slot"],
            frequency=item["frequency"],
            default_on=item["default_on"],
        )
        for item in data["instruments"]
    )


CATALOGUE: Final[tuple[Instrument, ...]] = _load()
"""Every instrument version ever offered. A version is never edited or removed once answered."""


def find_instrument(instrument_id: str, version: int | None = None) -> Instrument | None:
    """The instrument of that id and version, or the newest version when `version` is None."""

    versions = [item for item in CATALOGUE if item.id == instrument_id]
    if version is not None:
        versions = [item for item in versions if item.version == version]
    return max(versions, key=lambda item: item.version, default=None)


def offered_instruments() -> tuple[Instrument, ...]:
    """The newest version of each instrument, in the file's order."""

    newest = {item.id: find_instrument(item.id) for item in CATALOGUE}
    return tuple(item for item in newest.values() if item is not None)


OWN_V1: Final = cast(Instrument, find_instrument(DEFAULT_INSTRUMENT_ID, 1))


class AnswerProblem(StrEnum):
    """Why an answer set was refused. Closed, and never carries a key or a value."""

    NO_ANSWERS = "no_answers"
    UNKNOWN_QUESTION = "unknown_question"
    NOT_AN_INTEGER = "not_an_integer"
    OUT_OF_RANGE = "out_of_range"


class InvalidAnswerError(ValidationError):
    """An answer set that does not fit the instrument. The text is the problem code alone: a
    value or a question key would put health data into a log line. `allowed` names the
    instrument's own questions and their scales, so that a caller can correct the call; it never
    holds anything the caller sent."""

    code = "invalid_answer"
    safe_title = "Invalid answer"

    def __init__(self, problem: AnswerProblem, instrument: Instrument) -> None:
        super().__init__(problem.value)
        self.problem = problem
        self.allowed = tuple(
            f"{item.key} {item.minimum}-{item.maximum}" for item in instrument.questions
        )


def _whole_number(value: object) -> int | None:
    """`value` when it is an integer (a bool is not one), else None."""

    return value if isinstance(value, int) and not isinstance(value, bool) else None


def validate_answers(instrument: Instrument, answers: Mapping[str, object]) -> dict[str, int]:
    """The answers as integers in question order, or `InvalidAnswerError`.

    A check-in may skip questions, but must answer at least one. Total over string keys: any
    values either give a result or this error, never another exception.
    """

    if not answers:
        raise InvalidAnswerError(AnswerProblem.NO_ANSWERS, instrument)
    for key in answers:
        if instrument.question(key) is None:
            raise InvalidAnswerError(AnswerProblem.UNKNOWN_QUESTION, instrument)
    checked: dict[str, int] = {}
    for question in instrument.questions:
        if question.key not in answers:
            continue
        value = _whole_number(answers[question.key])
        if value is None:
            raise InvalidAnswerError(AnswerProblem.NOT_AN_INTEGER, instrument)
        if not question.minimum <= value <= question.maximum:
            raise InvalidAnswerError(AnswerProblem.OUT_OF_RANGE, instrument)
        checked[question.key] = value
    return checked
