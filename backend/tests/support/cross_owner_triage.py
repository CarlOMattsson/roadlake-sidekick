"""The triage records of the two-owner sweep, and the run state each triage tool needs.

An owner has one open run at a time, and it is either investigated or decided on. So a tool that
needs the other state gets a new run of each owner before it is called. The records a slot points
at are `triage_run`, `triage_item` (a row of that run), `triage_item_2` (a second row of a ready
run, for the tools that take a group) and `triage_decision` (of an earlier run, which can still be
undone); `values` holds the digest or the `seen` that goes with the row.
"""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID, uuid4

from sidekick.api.app import Container
from sidekick.triage.application.decisions import OwnerChoice
from sidekick.triage.application.investigation import SubmittedRow
from sidekick.triage.domain.codes import Chapter, Scope
from sidekick.triage.domain.submission import SourceInput, VerdictInput

if TYPE_CHECKING:
    from tests.support.cross_owner_support import OwnerSeed

# The state the run is in when the tool is called; a tool not named works on either.
TRIAGE_STATE: dict[str, str] = {
    "approve_triage_group": "ready",
    "decide_triage_item": "ready",
    "finish_triage_run": "ready",
    "get_triage_batch": "investigating",
    "get_triage_chapter": "ready",
    "get_triage_item": "ready",
    "submit_triage_verdicts": "investigating",
}


def _key(seed: OwnerSeed) -> str:
    return f"sweep-triage-{seed.name}-{uuid4().hex}"


def _done(seed: OwnerSeed) -> VerdictInput:
    """A closing verdict judged once, so its row is in the first chapter a view asks for. Each has
    a source of its own, so an earlier no does not refuse it."""

    return VerdictInput(
        verdict="done",
        reason="already_answered",
        short=f"{seed.marker} triage short",
        evidence=f"{seed.marker} triage evidence",
        still_open=False,
        doubts=[],
        sources=[
            SourceInput(
                title=f"{seed.marker} triage source",
                url=f"https://example.test/{uuid4().hex}",
                kind="web",
            )
        ],
    )


def _judge_every_row(container: Container, seed: OwnerSeed) -> None:
    investigation = container.triage.investigation
    run = container.triage.review.overview(seed.actor).run
    assert run is not None
    while rows := investigation.batch(seed.actor, run.run.id, pass_number=1).rows:
        answer = investigation.submit(
            seed.actor,
            run.run.id,
            [SubmittedRow(row.item.id, row.seen, _done(seed)) for row in rows],
            pass_number=1,
            finish=False,
            idempotency_key=_key(seed),
        )
        assert all(result.refusal is None for result in answer.results), answer.results
    finished = investigation.submit(
        seed.actor, run.run.id, [], pass_number=1, finish=True, idempotency_key=_key(seed)
    )
    assert finished.finish_refused is None


def triage_in(container: Container, seed: OwnerSeed, state: str) -> None:
    """Leave the owner with a run in `state` and name its records in the seed."""

    triage = container.triage
    view = triage.review.overview(seed.actor).run
    if view is None or view.state.value != state:
        if view is not None and view.state.value in ("investigating", "ready"):
            triage.decisions.finish(
                seed.actor,
                view.run.id,
                "cancelled",
                view.run.version,
                review=triage.review,
                idempotency_key=_key(seed),
            )
        triage.investigation.start(seed.actor, scope=Scope.ALL_OPEN, idempotency_key=_key(seed))
        if state == "ready":
            _judge_every_row(container, seed)
    _name_records(container, seed)


def _name_records(container: Container, seed: OwnerSeed) -> None:
    triage = container.triage
    view = triage.review.overview(seed.actor).run
    assert view is not None
    seed.name_record("triage_run", view.run.id, view.run.version)
    if view.state.value == "ready":
        rows = triage.review.chapter(seed.actor, view.run.id, Chapter.CHECK_YOURSELF).rows
        row, second = [row for row in rows if row.item.state.value == "proposed"][:2]
        seed.name_record("triage_item", row.item.id)
        seed.name_record("triage_item_2", second.item.id)
        seed.values["triage_digest"] = row.digest
    else:
        first = triage.investigation.batch(seed.actor, view.run.id, pass_number=1).rows[0]
        seed.name_record("triage_item", first.item.id)
        seed.values["triage_seen"] = first.seen


def seed_triage(container: Container, seed: OwnerSeed) -> None:
    """A ready run with one row the owner said no to: the decision an undo names."""

    triage_in(container, seed, "ready")
    decided = container.triage.decisions.decide(
        seed.actor,
        UUID(seed.records["triage_item"].id),
        seed.values["triage_digest"],
        OwnerChoice("reject"),
        idempotency_key=_key(seed),
    )
    seed.name_record("triage_decision", decided.decision.id, decided.decision.version)
    _name_records(container, seed)
