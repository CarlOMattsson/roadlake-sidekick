"""Validation, the state machine, the merge rules, rejections and the digests."""

from __future__ import annotations

from dataclasses import replace
from datetime import timedelta, timezone
from functools import partial
from uuid import UUID, uuid4

import pytest

from sidekick.shared.errors import ConflictError
from sidekick.shared.types import new_uuid7
from sidekick.tasks.domain.task import Priority, TaskStatus
from sidekick.triage.domain.basis import source_digest, task_basis
from sidekick.triage.domain.codes import (
    DecisionKind,
    FinalVerdict,
    ItemState,
    RunState,
    Scope,
    Verdict,
)
from sidekick.triage.domain.errors import Refusal, TriageRefusedError
from sidekick.triage.domain.item import TriageItem, closing_task_ids, merge_links
from sidekick.triage.domain.run import RUN_TTL, TriageDecision, TriageRun
from sidekick.triage.domain.submission import (
    MergeTarget,
    RejectedProposal,
    VerdictInput,
    check_merge,
    previously_rejected,
)
from sidekick.work.domain.steps import Action, ActionStatus, Step
from tests.support.triage import (
    BASIS,
    KEYS,
    NOW,
    OWNER,
    assessment,
    item,
    proposed,
    source,
    task,
)


def _refused(refusal: Refusal, call: object) -> None:
    with pytest.raises(TriageRefusedError) as raised:
        call()  # type: ignore[operator]
    assert raised.value.refusal is refusal
    assert str(raised.value) == refusal.value


# --- what an assistant may write ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("changes", "refusal"),
    [
        ({"verdict": "finish"}, Refusal.UNKNOWN_VERDICT),
        ({"reason": "because"}, Refusal.UNKNOWN_REASON),
        ({"reason": None}, Refusal.REASON_REQUIRED),
        ({"verdict": "keep", "reason": "quiet"}, Refusal.REASON_NOT_ALLOWED),
        ({"doubts": ["unsure"]}, Refusal.UNKNOWN_DOUBT),
        ({"short": " \u200b "}, Refusal.TEXT_MISSING),
        ({"short": "x" * 121}, Refusal.TEXT_TOO_LONG),
        ({"evidence": "x" * 1201}, Refusal.TEXT_TOO_LONG),
        ({"person_label": "x" * 81}, Refusal.TEXT_TOO_LONG),
        ({"next_step": "x" * 201}, Refusal.TEXT_TOO_LONG),
        ({"sources": [source()] * 6}, Refusal.TOO_MANY_SOURCES),
        ({"sources": [source("http://example.com/a")]}, Refusal.BAD_SOURCE),
        ({"sources": [source("https://user:pw@example.com/")]}, Refusal.BAD_SOURCE),
        ({"sources": [source("https://example.com/?token=abc")]}, Refusal.BAD_SOURCE),
        ({"sources": [source("https://example.com/a b")]}, Refusal.BAD_SOURCE),
        ({"sources": [source("https://example.com/" + "a" * 500)]}, Refusal.BAD_SOURCE),
        ({"sources": [source("javascript:alert(1)")]}, Refusal.BAD_SOURCE),
        ({"sources": [source(kind="letter")]}, Refusal.BAD_SOURCE),
        ({"sources": [source(title="x" * 121)]}, Refusal.TEXT_TOO_LONG),
        ({"verdict": "merge", "reason": "replaced"}, Refusal.MERGE_TARGET_REQUIRED),
        ({"merge_into_task_id": uuid4()}, Refusal.MERGE_TARGET_NOT_ALLOWED),
        ({"waiting_contact_id": uuid4()}, Refusal.WAITING_FIELDS_NOT_ALLOWED),
    ],
)
def test_a_row_that_breaks_a_rule_is_refused_with_its_code(
    changes: dict[str, object], refusal: Refusal
) -> None:
    _refused(refusal, lambda: assessment(**changes))


def test_text_is_stored_inert_and_without_invisible_characters() -> None:
    built = assessment(
        short="Done \u202e<b>now</b>", evidence="line one\n![x](https://example.com/p.png)"
    )

    assert built.short is not None and built.evidence is not None
    assert "<" not in built.short and "\u202e" not in built.short
    assert "![" not in built.evidence
    assert built.instruction_like, "a bidirectional override is a way to hide text"


def test_the_doubts_are_a_set_in_a_fixed_order() -> None:
    built = assessment(doubts=["other", "old_evidence", "other"])

    assert [doubt.value for doubt in built.doubts] == ["old_evidence", "other"]


def test_still_open_and_doubts_have_no_default() -> None:
    with pytest.raises(TypeError):
        VerdictInput(verdict="keep", short="a", evidence="b")  # type: ignore[call-arg]


# --- merge --------------------------------------------------------------------------------------


def test_the_merge_rules() -> None:
    task_id, other = uuid4(), uuid4()
    target = MergeTarget(other, completed=False, archived=False, trashed=False)

    def check(
        target: MergeTarget | None, *, merging: set = frozenset(), merged_into: set = frozenset()
    ) -> None:
        check_merge(task_id, target, merging=merging, merged_into=merged_into)

    check(target)
    _refused(Refusal.MERGE_TARGET_UNAVAILABLE, lambda: check(None))
    _refused(Refusal.MERGE_INTO_SELF, lambda: check(replace(target, task_id=task_id)))
    for closed in ("completed", "archived", "trashed"):
        gone = replace(target, **{closed: True})
        _refused(Refusal.MERGE_TARGET_UNAVAILABLE, partial(check, gone))
    _refused(Refusal.MERGE_TARGET_MERGING, lambda: check(target, merging={other}))
    _refused(Refusal.MERGE_SOURCE_IS_TARGET, lambda: check(target, merged_into={task_id}))


def test_the_links_of_a_run_count_standing_merges_only() -> None:
    a, b = uuid4(), uuid4()
    merging = proposed(verdict="merge", reason="replaced", merge_into_task_id=b)
    rejected = _reject(proposed(verdict="merge", reason="replaced", merge_into_task_id=a))
    closing = proposed()

    rows = [merging, rejected, closing]

    assert merge_links(rows, excluding=a) == ({merging.task_id}, {b})
    assert merge_links(rows, excluding=merging.task_id) == (set(), set())
    assert closing_task_ids(rows) == {merging.task_id, closing.task_id}


# --- rejections ---------------------------------------------------------------------------------


def _rejection(**changes: object) -> RejectedProposal:
    built = assessment()
    values: dict[str, object] = {
        "task_id": uuid4(),
        "verdict": Verdict.DONE,
        "target_id": None,
        "source_digests": frozenset(built.source_digests),
        "task_basis": BASIS,
    }
    values.update(changes)
    return RejectedProposal(**values)  # type: ignore[arg-type]


def test_a_rejected_proposal_does_not_come_back_unchanged() -> None:
    no = [_rejection()]

    assert previously_rejected(assessment(), no, task_basis=BASIS)
    assert previously_rejected(assessment(sources=[]), no, task_basis=BASIS)
    assert not previously_rejected(assessment(), [], task_basis=BASIS)


def test_a_new_source_or_changed_content_lets_it_through() -> None:
    no = [_rejection()]
    fresh = [source(), source("https://mail.example.com/message/2")]

    assert not previously_rejected(assessment(sources=fresh), no, task_basis=BASIS)
    assert not previously_rejected(assessment(), no, task_basis="b" * 64)


def test_a_card_moved_on_the_board_does_not_bring_it_back() -> None:
    def basis(**changes: object) -> str:
        return task_basis(KEYS.basis, task(**changes), trashed=False, steps=[], actions=[])

    no = [_rejection(task_basis=basis())]
    moved = basis(board_rank=7, version=3, updated_at=NOW + timedelta(days=2))

    assert previously_rejected(assessment(), no, task_basis=moved)
    assert not previously_rejected(assessment(), no, task_basis=basis(title="Order two frames"))


@pytest.mark.parametrize(
    "variant",
    [
        "HTTPS://MAIL.Example.COM/message/1",
        "https://mail.example.com:443/message/1",
        "https://mail.example.com/message/1#:~:text=frames%20ordered",
        "https://mail.example.com/message/1?utm_source=mail&utm_medium=x",
        "https://mail.example.com/message/1?fbclid=abc",
    ],
)
def test_a_trivial_variant_of_a_link_is_not_a_new_source(variant: str) -> None:
    again = assessment(sources=[source(variant)])

    assert previously_rejected(again, [_rejection()], task_basis=BASIS)


def test_another_fragment_is_another_message_and_a_highlight_is_not() -> None:
    inbox = "https://mail.example.com/mail/u/0/#inbox/"
    first = [source(inbox + "AAAA1111")]
    no = [_rejection(source_digests=frozenset(assessment(sources=first).source_digests))]

    def refused(url: str) -> bool:
        return previously_rejected(assessment(sources=[source(url)]), no, task_basis=BASIS)

    assert not refused(inbox + "BBBB2222")
    assert refused(inbox + "AAAA1111:~:text=frames")
    assert refused("https://mail.example.com/mail/u/0/?utm_medium=x#inbox/AAAA1111")


def test_another_verdict_or_target_is_another_proposal() -> None:
    no = [_rejection()]

    assert not previously_rejected(assessment(verdict="drop"), no, task_basis=BASIS)
    a, b = uuid4(), uuid4()
    merge = [_rejection(verdict=Verdict.MERGE, target_id=a)]
    again = assessment(verdict="merge", reason="replaced", merge_into_task_id=a)
    elsewhere = assessment(verdict="merge", reason="replaced", merge_into_task_id=b)
    assert previously_rejected(again, merge, task_basis=BASIS)
    assert not previously_rejected(elsewhere, merge, task_basis=BASIS)


def test_every_earlier_no_counts_together() -> None:
    first = assessment(sources=[source()])
    second = assessment(sources=[source("https://mail.example.com/message/2")])
    no = [
        _rejection(source_digests=frozenset(first.source_digests)),
        _rejection(source_digests=frozenset(second.source_digests), task_basis="b" * 64),
    ]
    both = assessment(sources=[source(), source("https://mail.example.com/message/2")])

    assert previously_rejected(both, no, task_basis=BASIS)
    assert previously_rejected(both, no, task_basis="b" * 64)
    assert not previously_rejected(both, no, task_basis="c" * 64)


# --- the state machine --------------------------------------------------------------------------


def _ready(row: TriageItem) -> TriageRun:
    run = replace(_run(), id=row.run_id)
    return run.mark_ready(now=NOW, expected_version=1)


def _approve(row: TriageItem, run: TriageRun | None = None) -> TriageItem:
    return row.approve(
        run=run or _ready(row),
        now=NOW,
        decision_id=new_uuid7(),
        expected_version=row.version,
        applied_task_version=4,
    )


def _reject(row: TriageItem, run: TriageRun | None = None) -> TriageItem:
    return row.reject(
        run=run or _ready(row),
        now=NOW,
        decision_id=new_uuid7(),
        expected_version=row.version,
        task_basis=BASIS,
    )


def test_a_row_is_proposed_decided_and_taken_back() -> None:
    row = proposed()
    run = _ready(row)

    approved = _approve(row, run)
    back = approved.undo(run=run, expected_version=3)

    assert (approved.state, approved.final_verdict) == (ItemState.APPROVED, FinalVerdict.DONE)
    assert approved.standing_verdict == "done" and approved.closing
    assert (back.state, back.final_verdict, back.decision_id) == (ItemState.PROPOSED, None, None)
    assert back.assessment == row.assessment and back.version == 4

    rejected = _reject(back, run)
    assert (rejected.state, rejected.rejected_at) == (ItemState.REJECTED, NOW)
    assert rejected.rejected_basis == BASIS
    again = rejected.undo(run=run, expected_version=5)
    assert (again.rejected_at, again.rejected_basis) == (None, None)


def test_a_change_keeps_the_proposal() -> None:
    row = proposed(verdict="merge", reason="replaced", merge_into_task_id=uuid4())

    changed = row.change(
        run=_ready(row),
        now=NOW,
        decision_id=uuid4(),
        expected_version=2,
        final_verdict=FinalVerdict.MOVE,
        applied_task_version=2,
    )

    assert changed.state is ItemState.CHANGED
    assert changed.assessment == row.assessment
    assert changed.final_merge_into_task_id is None
    assert not changed.closing


def test_a_row_is_decided_only_while_its_own_run_is_ready() -> None:
    row = proposed()
    ready = _ready(row)
    investigating = replace(_run(), id=row.run_id)
    closed = ready.close(now=NOW, expected_version=2)
    other = _ready(proposed())

    for run in (investigating, closed, other):
        _refused(Refusal.WRONG_RUN_STATE, partial(_approve, row, run))
        _refused(Refusal.WRONG_RUN_STATE, partial(_reject, row, run))
        _refused(
            Refusal.WRONG_RUN_STATE,
            partial(
                row.change,
                run=run,
                now=NOW,
                decision_id=uuid4(),
                expected_version=2,
                final_verdict=FinalVerdict.KEEP,
                applied_task_version=1,
            ),
        )
    _refused(
        Refusal.WRONG_RUN_STATE,
        partial(
            row.approve,
            run=ready,
            now=NOW + RUN_TTL,
            decision_id=uuid4(),
            expected_version=2,
            applied_task_version=1,
        ),
    )


def test_a_decision_is_undone_after_the_run_closed_but_not_after_the_purge() -> None:
    row = proposed()
    ready = _ready(row)
    approved = _approve(row, ready)
    closed = ready.close(now=NOW, expected_version=2)
    purged = replace(closed, purged_at=NOW)
    decision = TriageDecision(uuid4(), row.run_id, OWNER, DecisionKind.SINGLE, 1, NOW)

    approved.undo(run=closed, expected_version=3)
    decision.undo(run=closed, now=NOW, expected_version=1)

    for run in (purged, _ready(proposed())):
        _refused(Refusal.WRONG_RUN_STATE, partial(approved.undo, run=run, expected_version=3))
        _refused(
            Refusal.WRONG_RUN_STATE,
            partial(decision.undo, run=run, now=NOW, expected_version=1),
        )


def test_a_question_cannot_be_approved() -> None:
    row = proposed(verdict="question")

    _refused(Refusal.QUESTION_NOT_APPROVABLE, partial(_approve, row))
    _reject(row)


def test_a_merge_whose_target_is_gone_cannot_be_approved() -> None:
    row = proposed(verdict="merge", reason="replaced", merge_into_task_id=uuid4())
    assert row.assessment is not None
    gone = replace(row, assessment=replace(row.assessment, merge_into_task_id=None))

    _refused(Refusal.MERGE_TARGET_UNAVAILABLE, partial(_approve, gone))


def test_a_row_takes_three_passes_and_moves_only_along_the_machine() -> None:
    row = proposed()
    third = row.propose(assessment(), now=NOW).propose(assessment(), now=NOW)

    assert [record.number for record in third.passes] == [1, 2, 3]
    _refused(Refusal.TOO_MANY_PASSES, lambda: third.propose(assessment(), now=NOW))
    _refused(Refusal.WRONG_ITEM_STATE, partial(row.undo, run=_ready(row), expected_version=2))
    _refused(Refusal.WRONG_ITEM_STATE, partial(_reject, item()))
    with pytest.raises(ConflictError) as stale:
        row.reject(
            run=_ready(row),
            now=NOW,
            decision_id=uuid4(),
            expected_version=1,
            task_basis=BASIS,
        )
    assert (stale.value.reason, stale.value.current_version) == ("stale_version", 2)


def _run() -> TriageRun:
    return TriageRun.start(owner_id=OWNER, scope=Scope.DUE, task_total=2, rules_version=1, now=NOW)


def test_the_run_goes_from_investigating_to_ready_to_closed() -> None:
    run = _run().record_investigation(NOW)
    ready = run.mark_ready(now=NOW + timedelta(days=1), expected_version=2)
    closed = ready.close(now=NOW + timedelta(days=2), expected_version=3)

    assert (run.state, run.investigated_at) == (RunState.INVESTIGATING, NOW)
    assert ready.expires_at == NOW + timedelta(days=1) + RUN_TTL
    assert (closed.state, closed.closed_at) == (RunState.CLOSED, NOW + timedelta(days=2))
    _refused(Refusal.WRONG_RUN_STATE, lambda: closed.cancel(now=NOW, expected_version=4))
    _refused(Refusal.WRONG_RUN_STATE, lambda: _run().close(now=NOW, expected_version=1))
    _refused(Refusal.WRONG_RUN_STATE, lambda: ready.record_investigation(NOW))


def test_a_run_past_its_time_is_expired_at_once() -> None:
    run = _run()
    later = NOW + RUN_TTL

    assert run.effective_state(later - timedelta(seconds=1)) is RunState.INVESTIGATING
    assert run.effective_state(later) is RunState.EXPIRED
    _refused(Refusal.WRONG_RUN_STATE, lambda: run.mark_ready(now=later, expected_version=1))


def test_an_expired_run_is_written_down_as_ended_when_its_time_passed() -> None:
    run = _run()
    later = NOW + RUN_TTL + timedelta(days=2)

    expired = run.expire(now=later)

    assert (expired.state, expired.closed_at, expired.version) == (
        RunState.EXPIRED,
        run.expires_at,
        2,
    )
    _refused(Refusal.WRONG_RUN_STATE, lambda: run.expire(now=NOW))
    _refused(Refusal.WRONG_RUN_STATE, lambda: expired.expire(now=later))


def test_a_decision_is_undone_once() -> None:
    run = _run()
    decision = TriageDecision(
        new_uuid7(), run.id, OWNER, DecisionKind.GROUP, 25, NOW, group_digest="b" * 64
    )

    undone = decision.undo(run=run, now=NOW, expected_version=1)

    assert (undone.undone_at, undone.version) == (NOW, 2)
    _refused(Refusal.ALREADY_UNDONE, partial(undone.undo, run=run, now=NOW, expected_version=2))
    for kind, count, digest in (
        (DecisionKind.GROUP, 26, "b" * 64),
        (DecisionKind.GROUP, 3, None),
        (DecisionKind.SINGLE, 2, None),
    ):
        build = partial(
            TriageDecision, new_uuid7(), new_uuid7(), OWNER, kind, count, NOW, group_digest=digest
        )
        _refused(Refusal.BAD_DECISION, build)


# --- the digests --------------------------------------------------------------------------------


def _step(**changes: object) -> Step:
    values: dict[str, object] = {
        "id": new_uuid7(),
        "owner_id": OWNER,
        "task_id": task().id,
        "title": "Measure",
        "status": TaskStatus.TODO,
        "position": 0,
        "due_at": None,
        "attention_requested": False,
        "created_at": NOW,
        "updated_at": NOW,
    }
    values.update(changes)
    return Step(**values)  # type: ignore[arg-type]


def test_a_new_or_ticked_step_changes_the_basis_although_the_version_stays() -> None:
    step = _step()
    empty = task_basis(KEYS.basis, task(), trashed=False, steps=[], actions=[])
    one = task_basis(KEYS.basis, task(), trashed=False, steps=[step], actions=[])
    done = task_basis(
        KEYS.basis,
        task(),
        trashed=False,
        steps=[replace(step, status=TaskStatus.COMPLETED)],
        actions=[],
    )

    assert len({empty, one, done}) == 3


def _action(step: Step, **changes: object) -> Action:
    values: dict[str, object] = {
        "id": uuid4(),
        "owner_id": step.owner_id,
        "step_id": step.id,
        "title": "Call",
        "status": ActionStatus.OPEN,
        "position": 0,
        "due_at": None,
        "attention_requested": False,
        "created_at": NOW,
        "updated_at": NOW,
    }
    values.update(changes)
    return Action(**values)  # type: ignore[arg-type]


def test_titles_and_actions_are_in_the_basis_and_their_order_is_not() -> None:
    first, second = _step(), _step(position=1)
    call, write = _action(first), _action(first, title="Write", position=1)

    def basis(steps: list[Step], actions: list[Action]) -> str:
        return task_basis(KEYS.basis, task(), trashed=False, steps=steps, actions=actions)

    base = basis([first, second], [call, write])
    changed = {
        basis([replace(first, title="Other"), second], [call, write]),
        basis([first, second], [call]),
        basis([first, second], [call, write, _action(second)]),
        basis([first, second], [replace(call, title="Ring"), write]),
        basis([first, second], [replace(call, status=ActionStatus.COMPLETED), write]),
    }
    assert base not in changed and len(changed) == 5
    moved = basis(
        [replace(second, position=0), replace(first, position=1, version=4)],
        [replace(write, position=0, version=4), replace(call, position=1)],
    )
    assert moved == base


def test_a_card_dragged_on_the_board_keeps_the_basis() -> None:
    moved = task(
        board_rank=4,
        version=9,
        updated_at=NOW + timedelta(days=1),
        last_reviewed_at=NOW,
        attention_requested=True,
    )

    assert task_basis(KEYS.basis, moved, trashed=False, steps=[], actions=[]) == task_basis(
        KEYS.basis, task(), trashed=False, steps=[], actions=[]
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"title": "Order the doors"},
        {"description": None},
        {"status": TaskStatus.IN_PROGRESS},
        {"priority": Priority.HIGH},
        {"due_at": NOW},
        {"waiting_since": NOW},
        {"domain_id": uuid4()},
        {"archived_at": NOW},
    ],
)
def test_content_changes_the_basis(changes: dict[str, object]) -> None:
    changed = task_basis(KEYS.basis, task(**changes), trashed=False, steps=[], actions=[])

    assert changed != task_basis(KEYS.basis, task(), trashed=False, steps=[], actions=[])


def test_the_basis_is_keyed_and_does_not_depend_on_the_time_zone_of_a_read() -> None:
    utc = task(due_at=NOW)
    local = task(due_at=NOW.astimezone(timezone(timedelta(hours=2))))
    base = task_basis(KEYS.basis, utc, trashed=False, steps=[], actions=[])

    assert task_basis(KEYS.basis, local, trashed=False, steps=[], actions=[]) == base
    assert task_basis(KEYS.basis, utc, trashed=True, steps=[], actions=[]) != base
    assert task_basis(KEYS.source, utc, trashed=False, steps=[], actions=[]) != base
    assert "Order" not in base and len(base) == 64


def test_a_source_digest_tells_pages_apart_and_owners_apart() -> None:
    def digest(url: str, owner: UUID = OWNER) -> str:
        return source_digest(KEYS.source, owner, url)

    page = "https://mail.example.com/message/1?id=7"
    assert digest("HTTPS://Mail.Example.com/message/1?id=7&utm_source=a#:~:text=a") == digest(page)
    assert digest(page + "#top:~:text=a") == digest(page + "#top")
    assert digest(page + "#top") != digest(page)
    assert digest("https://mail.example.com/message/1?id=8") != digest(page)
    assert digest("https://mail.example.com/Message/1?id=7") != digest(page)
    assert digest(page, uuid4()) != digest(page)
