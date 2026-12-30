"""The pure rules behind an exact undo of a review decision: what goes back and what is refused."""

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from sidekick.shared.cadence import parse_cadence
from sidekick.shared.errors import ConflictError, ValidationError
from sidekick.tasks.application.decisions import DecisionSnapshot
from sidekick.tasks.domain import OpenStep, Priority, ReviewSnapshot, Task, TaskStatus
from sidekick.tasks.domain.recurrence import RecurrenceRule
from sidekick.tasks.domain.review import ReviewDecision, require_reversible
from sidekick.work.domain import Action, ActionStatus, Performer, Step
from sidekick.work.domain.ai_spec import AiStepSpecV1
from sidekick.work.domain.task_closing import close_with_task, open_with_actions, restore_closed

NOW = datetime(2026, 5, 4, 12, 0, tzinfo=UTC)
EARLIER = NOW - timedelta(days=30)


def _task(**changes: object) -> Task:
    values: dict[str, object] = {
        "id": uuid4(),
        "owner_id": uuid4(),
        "project_id": None,
        "title": "Renew the passport",
        "description": None,
        "status": TaskStatus.BLOCKED,
        "priority": Priority.NORMAL,
        "due_at": NOW + timedelta(days=3),
        "completed_at": None,
        "created_at": EARLIER,
        "updated_at": EARLIER,
        "blocked_reminder_cadence": parse_cadence("weekly"),
        "blocked_reminder_snoozed_until": NOW + timedelta(days=1),
        "last_reviewed_at": EARLIER,
    }
    return Task(**{**values, **changes})  # type: ignore[arg-type]


def test_undo_gives_back_the_content_and_moves_the_version_forward() -> None:
    before = _task()
    done = before.update(now=NOW, status=TaskStatus.COMPLETED, last_reviewed_at=NOW)
    later = NOW + timedelta(minutes=1)

    restored = done.undo_review(before.review_snapshot(), applied_version=done.version, now=later)

    assert restored == replace(before, version=before.version + 2, updated_at=later)


def test_undoing_keep_leaves_updated_at_as_keep_did() -> None:
    before = _task()
    kept = before.mark_reviewed(now=NOW)

    restored = kept.undo_review(before.review_snapshot(), applied_version=kept.version, now=NOW)

    assert restored == replace(before, version=before.version + 2)


def test_undo_is_refused_once_the_task_has_a_newer_version() -> None:
    before = _task()
    flagged = before.update(now=NOW, attention_requested=True)
    edited = flagged.update(now=NOW, title="Renew both passports")

    with pytest.raises(ConflictError) as refused:
        edited.undo_review(before.review_snapshot(), applied_version=flagged.version, now=NOW)

    assert refused.value.reason == "changed_since_decision"
    assert "passport" not in str(refused.value)


def test_done_on_a_repeating_task_is_not_reversible_but_the_other_decisions_are() -> None:
    repeating = _task(recurrence=RecurrenceRule.from_data({"frequency": "weekly"}))

    with pytest.raises(ValidationError) as refused:
        require_reversible(repeating, ReviewDecision.DONE)

    assert refused.value.reason == "repeating_not_reversible"
    for decision in set(ReviewDecision) - {ReviewDecision.DONE}:
        require_reversible(repeating, decision)
    require_reversible(_task(), ReviewDecision.DONE)


def _step(status: TaskStatus, performer: Performer = Performer.OWNER, **changes: object) -> Step:
    step = Step(
        uuid4(),
        uuid4(),
        uuid4(),
        "Find the old one",
        status,
        0,
        None,
        False,
        EARLIER,
        EARLIER,
        performer=performer,
        ai_spec=AiStepSpecV1(goal="Look it up") if performer is Performer.AI else None,
    )
    return replace(step, **changes)  # type: ignore[arg-type]


def test_restoring_closed_steps_gives_back_status_and_the_attention_of_an_ai_step() -> None:
    started = _step(TaskStatus.IN_PROGRESS)
    waiting_ai = _step(TaskStatus.TODO, Performer.AI, attention_requested=True)
    done = _step(TaskStatus.COMPLETED, completed_at=EARLIER)
    action = Action(
        uuid4(), uuid4(), started.id, "Look", ActionStatus.OPEN, 0, None, False, EARLIER, EARLIER
    )
    steps = [started, waiting_ai, done]
    actions = {started.id: [action]}
    open_steps, open_actions = open_with_actions(steps, actions)
    states = tuple(
        OpenStep(
            step.id,
            step.status,
            step.completed_at,
            step.status_before_completion,
            step.attention_requested,
        )
        for step in open_steps
    )
    closed = close_with_task(steps, actions, now=NOW)
    after = {step.id: step for step in closed.steps}

    restored = restore_closed(
        [after.get(step.id, step) for step in steps],
        {started.id: list(closed.actions)},
        open_steps=states,
        open_action_ids=tuple(item.id for item in open_actions),
        now=NOW,
    )

    assert restored.steps == tuple(
        replace(step, version=step.version + 2, updated_at=NOW) for step in (started, waiting_ai)
    )
    assert [item.status for item in restored.actions] == [ActionStatus.OPEN]


def test_a_snapshot_survives_its_stored_form() -> None:
    previous = ReviewSnapshot(
        status=TaskStatus.BLOCKED,
        completed_at=None,
        due_at=NOW,
        not_before=EARLIER,
        waiting_since=EARLIER,
        follow_up_at=NOW,
        waiting_on_contact_id=uuid4(),
        attention_requested=True,
        ambition_since=None,
        blocked_reminder_cadence=parse_cadence("daily"),
        blocked_reminder_snoozed_until=NOW,
        last_reviewed_at=None,
        archived_at=None,
    )
    snapshot = DecisionSnapshot(
        task_id=uuid4(),
        previous=previous,
        applied_version=4,
        steps_digest="a" * 64,
        closed_steps=(OpenStep(uuid4(), TaskStatus.TODO, None, None, True),),
        closed_action_ids=(uuid4(),),
    )

    stored = json.loads(json.dumps(snapshot.to_data()))

    assert DecisionSnapshot.from_data(stored) == snapshot
