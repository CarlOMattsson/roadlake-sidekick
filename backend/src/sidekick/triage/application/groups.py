"""One yes over several rows: which rows may be approved at once, and what the yes is bound to.

A group is the rows of one part that could each be approved and need no reading of their own.
The server picks them; the digest covers exactly those rows, their order, the examples to show
and whether the owner has already said no twice in the chapter. A row with risk, a question, a
blocked or a stale row is never in a group, and `check_yourself` never has one.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sidekick.automations.domain.fingerprints import keyed_hash
from sidekick.shared.errors import ValidationError
from sidekick.triage.application.common import RunContext
from sidekick.triage.domain.basis import TriageKeys
from sidekick.triage.domain.chapters import chapter_row, pick_examples
from sidekick.triage.domain.codes import Chapter, ItemState, RunState
from sidekick.triage.domain.item import TriageItem
from sidekick.triage.domain.risk import needs_own_check
from sidekick.triage.domain.run import MAX_GROUP_SIZE

MIN_GROUP_SIZE = 2
REJECTED_WARNING_AT = 2
"""From this many rejected rows in a chapter, the group warns and its digest says so."""


@dataclass(frozen=True, slots=True)
class GroupApproval:
    """The owner's yes to a group, as the app sends it."""

    run_id: UUID
    chapter: Chapter
    part: int
    group_digest: str
    rows: tuple[tuple[UUID, str], ...]
    """(row id, row digest) in the order shown."""
    confirmed_count: int
    shown_example_ids: tuple[UUID, ...]

    @property
    def item_ids(self) -> list[UUID]:
        return [item_id for item_id, _ in self.rows]

    def check(self) -> None:
        # Refused by the chapter, not by the score: a row keeps its place when its risk falls.
        if self.chapter is Chapter.CHECK_YOURSELF:
            raise ValidationError("the rows of check_yourself are decided one by one")
        if not MIN_GROUP_SIZE <= len(self.rows) <= MAX_GROUP_SIZE:
            raise ValidationError(f"a group is {MIN_GROUP_SIZE} to {MAX_GROUP_SIZE} rows")
        if len(set(self.item_ids)) != len(self.rows):
            raise ValidationError("a row appears twice in the group")
        if self.confirmed_count != len(self.rows):
            raise ValidationError("confirmed_count is not the number of rows")
        if not set(self.shown_example_ids) <= set(self.item_ids):
            raise ValidationError("shown_example_ids are not rows of the group")


@dataclass(frozen=True, slots=True)
class GroupOffer:
    digest: str
    item_ids: tuple[UUID, ...]
    """In the order shown."""
    example_ids: tuple[UUID, ...]
    """To be shown in full before the group is approved, in the order shown."""
    left_out_ids: tuple[UUID, ...]
    """Waiting rows of the part that are decided one by one."""
    rejected_warning: bool


def stop_reason(context: RunContext, item: TriageItem, now: datetime) -> str | None:
    """Why a row cannot be part of a group now, or None."""

    if item.state is not ItemState.PROPOSED or item.assessment is None:
        return "decided"
    if context.stale(item):
        return "task_changed"
    if needs_own_check(item.assessment.verdict, context.risk(item, now)):
        return "check_yourself"
    return None if context.block(item, now) is None else "blocked"


def example_ids(context: RunContext, items: Sequence[TriageItem], now: datetime) -> list[UUID]:
    """The strongest, a typical and the weakest of these rows, in the order given."""

    chosen = pick_examples([chapter_row(item, context.risk(item, now)) for item in items])
    return [item.id for item in items if item.id in chosen]


def group_digest(
    keys: TriageKeys,
    run_id: UUID,
    chapter: Chapter,
    part: int,
    rows: Sequence[tuple[UUID, str]],
    examples: Sequence[UUID],
    rejected_warning: bool,
) -> str:
    """What a group ticket is bound to. `rows` are (row id, row digest) in the order shown."""

    shown = [
        str(run_id),
        chapter.value,
        part,
        [[str(item_id), digest] for item_id, digest in rows],
        [str(item_id) for item_id in examples],
        rejected_warning,
    ]
    return keyed_hash(keys.basis, "triage_group", json.dumps(shown, separators=(",", ":")))


def group_offer(
    context: RunContext,
    chapter: Chapter,
    part_rows: Sequence[TriageItem],
    chapter_rows: Sequence[TriageItem],
    now: datetime,
) -> GroupOffer | None:
    """The group of one part (`part_rows` in reading order), or None when there is none."""

    run = context.run
    if (
        chapter is Chapter.CHECK_YOURSELF
        or run.purged_at is not None
        or run.effective_state(now) is not RunState.READY
    ):
        return None
    waiting = [item for item in part_rows if item.state is ItemState.PROPOSED]
    group = [item for item in waiting if stop_reason(context, item, now) is None]
    if len(group) < MIN_GROUP_SIZE or group[0].placement is None:
        return None
    rejected = sum(item.state is ItemState.REJECTED for item in chapter_rows)
    warning = rejected >= REJECTED_WARNING_AT
    examples = example_ids(context, group, now)
    digest = group_digest(
        context.keys,
        run.id,
        chapter,
        group[0].placement.part,
        [(item.id, context.digest(item, now)) for item in group],
        examples,
        warning,
    )
    ids = tuple(item.id for item in group)
    return GroupOffer(
        digest=digest,
        item_ids=ids,
        example_ids=tuple(examples),
        left_out_ids=tuple(item.id for item in waiting if item.id not in ids),
        rejected_warning=warning,
    )
