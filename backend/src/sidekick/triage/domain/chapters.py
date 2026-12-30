"""Sorting a ready run into chapters, parts and three examples per part.

The result is a function of the rows alone, in any order, and is stored when the run becomes
ready, so what the owner has seen does not move while deciding. A part holds at most
`MAX_PART_SIZE` rows, the rows of one person together where they fit.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from uuid import UUID

from .codes import Chapter, Example, Verdict
from .errors import Refusal, TriageRefusedError
from .item import Placement, TriageItem
from .risk import Risk, needs_own_check
from .run import MAX_GROUP_SIZE

MAX_PART_SIZE = MAX_GROUP_SIZE


@dataclass(frozen=True, slots=True)
class ChapterRow:
    """What placing one row needs."""

    item_id: UUID
    chapter: Chapter
    score: int
    doubt_count: int
    source_count: int
    person: str | None

    @property
    def strength(self) -> tuple[int, int, int, UUID]:
        """Lowest first: little risk, few doubts, many sources."""

        return (self.score, self.doubt_count, -self.source_count, self.item_id)


def chapter_row(item: TriageItem, risk: Risk) -> ChapterRow:
    """The row of a proposed `item` with its risk at this moment."""

    assessment = item.assessment
    if assessment is None:
        raise TriageRefusedError(Refusal.WRONG_ITEM_STATE)
    if needs_own_check(assessment.verdict, risk):
        chapter = Chapter.CHECK_YOURSELF
    elif assessment.reason is None:
        chapter = Chapter.STAYS
    else:
        chapter = Chapter(assessment.reason.value)
    return ChapterRow(
        item_id=item.id,
        chapter=chapter,
        score=risk.score,
        doubt_count=len(assessment.doubts),
        source_count=len(assessment.sources),
        person=person_of(assessment.verdict, assessment.contact_id, assessment.person_label),
    )


def person_of(verdict: Verdict, contact_id: UUID | None, label: str | None) -> str | None:
    """The key that keeps one person's rows together: the Contact, else the name as written."""

    if contact_id is not None:
        return f"contact:{contact_id}"
    return None if label is None else f"name:{label.casefold()}"


def _chunks(rows: Sequence[ChapterRow]) -> list[list[ChapterRow]]:
    """One person's rows, cut to the part size. A row without a person stands alone."""

    groups: dict[str, list[ChapterRow]] = {}
    for row in sorted(rows, key=lambda item: item.strength):
        groups.setdefault(row.person or f"row:{row.item_id}", []).append(row)
    return [
        group[start : start + MAX_PART_SIZE]
        for group in groups.values()
        for start in range(0, len(group), MAX_PART_SIZE)
    ]


def _reading_order(chunk: list[ChapterRow]) -> tuple[bool, str, UUID]:
    first = chunk[0]
    return (first.person is None, first.person or "", first.item_id)


def _parts(rows: Sequence[ChapterRow]) -> list[list[ChapterRow]]:
    """First fit, largest first: whole persons stay together and parts fill up."""

    parts: list[list[list[ChapterRow]]] = []
    for chunk in sorted(_chunks(rows), key=lambda item: (-len(item), _reading_order(item))):
        room = next(
            (part for part in parts if sum(map(len, part)) + len(chunk) <= MAX_PART_SIZE), None
        )
        if room is None:
            parts.append([chunk])
        else:
            room.append(chunk)
    return [[row for chunk in sorted(part, key=_reading_order) for row in chunk] for part in parts]


def pick_examples(rows: Sequence[ChapterRow]) -> dict[UUID, Example]:
    """The strongest, the weakest and the one in the middle; fewer when there are fewer rows."""

    ranked = sorted(rows, key=lambda item: item.strength)
    if not ranked:
        return {}
    chosen = {ranked[(len(ranked) - 1) // 2].item_id: Example.TYPICAL}
    chosen[ranked[-1].item_id] = Example.WEAKEST
    chosen[ranked[0].item_id] = Example.STRONGEST
    return chosen


def plan_chapters(rows: Sequence[ChapterRow]) -> list[Placement]:
    """Every row's place, in reading order: chapter, then part (from 1), then position (from 0)."""

    placements: list[Placement] = []
    for chapter in Chapter:
        parts = _parts([row for row in rows if row.chapter is chapter])
        for number, part in enumerate(parts, start=1):
            examples = pick_examples(part)
            placements.extend(
                Placement(row.item_id, chapter, number, position, examples.get(row.item_id))
                for position, row in enumerate(part)
            )
    return placements
