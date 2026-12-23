"""What the worker does about deliveries, as the runtime role against the real database.

It writes a silent attempt down as unknown, exactly as reads already showed it, and erases the text
of a sent reply 24 hours later when the matter's source is reference only. Both are bounded, count
only what changed, and leave one result when two workers run at once.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from threading import Barrier, Thread
from uuid import UUID, uuid4

import pytest
from sqlalchemy import Row, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from sidekick.api.app import Container, create_container
from sidekick.communications import retention
from sidekick.communications.delivery import (
    ATTEMPT_TIMEOUT,
    SENT_TEXT_TTL,
    Delivery,
    DeliveryError,
    DeliveryReport,
    Evidence,
    Outcome,
)
from sidekick.communications.delivery_service import Decision
from sidekick.communications.domain import DraftChange, DraftState, SourceKind, draft_digest
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import purge_sent_texts, settle_silent_attempts
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.change_source import change_source
from sidekick.shared.errors import ValidationError
from sidekick.shared.types import Actor
from sidekick.work import worker
from tests.db import database_factory
from tests.support.communication_rows import insert_item
from tests.support.mcp_logging import (
    _all_logs,  # noqa: F401  (the `all_logs` fixture)
    _Collector,
)
from tests.support.settings import make_settings

BODY = "SENTINEL-BODY thank you, we accept the offer"
RECIPIENT = "sentinel-recipient@example.test"
SECOND = timedelta(seconds=1)
SCOPES = frozenset({"communications:read", "communications:write", "communications:deliver"})


class ShiftedClock:
    """The real time plus `offset`: the database takes an attempt only with a start that is now."""

    offset = timedelta(0)

    def now(self) -> datetime:
        return datetime.now(UTC) + self.offset


@dataclass(frozen=True, slots=True)
class Taken:
    item: UUID
    draft: UUID
    attempt: UUID


class World:
    def __init__(self, temporary: str) -> None:
        settings = make_settings().model_copy(update={"communications_context": temporary})
        self.container: Container = create_container(settings, database_factory())
        self.clock = ShiftedClock()
        self.container.communications.clock = self.clock
        self.store = SqlCommunicationStore(self.container.session_factory)
        owner = self.container.auth.provision_user("retention-owner", "Owner")
        other = self.container.auth.provision_user("retention-other", "Other")
        self.owner, self.other = Actor(owner, SCOPES), Actor(other, SCOPES)

    def take(self, source: str = "slack", actor: Actor | None = None) -> Taken:
        """A matter with a reply the owner approved and the assistant took."""

        actor = actor or self.owner
        service = self.container.communications
        with self.container.session_factory.begin() as session:
            item = UUID(insert_item(session.connection(), str(actor.user_id), source_kind=source))
        with change_source("claude"):
            saved = service.save_draft(
                actor,
                item_id=item,
                draft_id=None,
                expected_version=None,
                change=DraftChange(
                    body=BODY,
                    provider=SourceKind.GMAIL,
                    recipients=(RECIPIENT,),
                    state=DraftState.READY_FOR_REVIEW,
                ),
                idempotency_key=uuid4().hex,
            )
        draft = saved.draft.draft
        with change_source("you"):
            service.delivery.decide(
                actor,
                draft_id=draft.id,
                digest=draft_digest(draft),
                decision=Decision.APPROVE,
                idempotency_key=uuid4().hex,
            )
        with change_source("claude"):
            begun = service.delivery.begin(
                actor,
                draft_id=draft.id,
                digest=draft_digest(draft),
                source_checked=True,
                client_id="client-1",
                idempotency_key=uuid4().hex,
            )
        return Taken(item, draft.id, begun.delivery.id)

    def report(self, taken: Taken, outcome: Outcome = Outcome.SENT) -> Taken:
        with change_source("claude"):
            self.container.communications.delivery.record(
                self.owner,
                delivery_id=taken.attempt,
                report=DeliveryReport(outcome, Evidence.AGENT_REPORTED),
                message=None,
                idempotency_key=uuid4().hex,
            )
        return taken

    def settle(self, correlation_id: str = "run-1") -> int:
        return settle_silent_attempts(self.store, self.clock.now, correlation_id)

    def purge(self) -> int:
        policy_of = self.container.communications.sources.policy_of
        return purge_sent_texts(self.store, self.clock.now, policy_of)

    def seen(self, taken: Taken, actor: Actor | None = None) -> tuple[DraftState, Delivery]:
        """What a reader is told."""

        detail = self.container.communications.get_item(actor or self.owner, taken.item)
        [draft] = detail.drafts
        [attempt] = draft.deliveries
        return draft.view.state, attempt

    def row(self, statement: str, **values: object) -> Row[tuple[object, ...]]:
        with self.container.session_factory.begin() as session:
            return session.execute(text(statement), values).one()

    def stored(self, taken: Taken) -> tuple[object, ...]:
        return tuple(
            self.row(
                "SELECT d.state, a.outcome FROM sidekick.communication_drafts d "
                "JOIN sidekick.communication_deliveries a ON a.draft_id = d.id WHERE d.id = :id",
                id=taken.draft,
            )
        )

    def kept(self, taken: Taken) -> tuple[object, ...]:
        """The text, the two digests, and whether the purge is written down."""

        return tuple(
            self.row(
                "SELECT d.body, d.approved_digest IS NOT NULL, a.digest IS NOT NULL, "
                "d.body_purged_at IS NOT NULL FROM sidekick.communication_drafts d "
                "JOIN sidekick.communication_deliveries a ON a.draft_id = d.id WHERE d.id = :id",
                id=taken.draft,
            )
        )

    def changed_at(self, taken: Taken) -> object:
        return self.row(
            "SELECT changed_at FROM sidekick.communication_items WHERE id = :id", id=taken.item
        )[0]

    def trash(self, taken: Taken) -> None:
        with self.container.session_factory.begin() as session:
            session.execute(
                text("UPDATE sidekick.communication_items SET trashed_at = now() WHERE id = :id"),
                {"id": taken.item},
            )

    def timeouts(self) -> list[tuple[object, ...]]:
        """The audit rows of outcomes nobody reported."""

        with self.container.session_factory.begin() as session:
            rows = session.execute(
                text(
                    "SELECT actor_id, target_id, related_id, source, correlation_id "
                    "FROM sidekick.audit_events WHERE event = 'communication_delivery.unknown' "
                    "ORDER BY occurred_at, id"
                )
            )
            return [tuple(row) for row in rows]


@pytest.fixture
def world() -> World:
    return World(temporary="")


pytestmark = pytest.mark.integration
ERASED = ("", False, False, True)
KEPT = (BODY, True, True, False)


# --- silent attempts ----------------------------------------------------------------------------


def test_a_silent_attempt_is_written_down_exactly_as_it_was_read(world: World) -> None:
    taken = world.take()
    world.clock.offset = ATTEMPT_TIMEOUT + timedelta(minutes=3)
    read, moved = world.seen(taken), world.changed_at(taken)
    assert read[0] is DraftState.DELIVERY_UNKNOWN
    assert world.stored(taken) == ("delivery_pending", "pending")

    assert world.settle() == 1

    assert world.stored(taken) == ("delivery_unknown", "unknown")
    assert world.seen(taken) == read
    assert world.timeouts() == [
        (world.owner.user_id, taken.attempt, taken.draft, None, "run-1"),
    ]
    assert world.changed_at(taken) > moved, "the open room hears of it"  # type: ignore[operator]
    assert world.settle() == 0
    assert len(world.timeouts()) == 1


def test_only_an_attempt_that_is_open_and_late_is_settled(world: World) -> None:
    waiting, reported = world.take(), world.report(world.take())
    world.clock.offset = ATTEMPT_TIMEOUT - timedelta(minutes=1)
    assert world.settle() == 0
    assert world.stored(waiting) == ("delivery_pending", "pending")

    world.clock.offset = ATTEMPT_TIMEOUT + SECOND
    assert world.settle() == 1
    assert world.stored(reported) == ("sent", "sent")


def test_it_settles_for_every_owner_and_in_the_trash(world: World) -> None:
    theirs, trashed = world.take(actor=world.other), world.take()
    world.trash(trashed)
    world.clock.offset = ATTEMPT_TIMEOUT + SECOND

    assert world.settle() == 2

    assert world.stored(theirs) == world.stored(trashed) == ("delivery_unknown", "unknown")
    assert {row[0] for row in world.timeouts()} == {world.owner.user_id, world.other.user_id}


def test_a_run_is_bounded_and_the_next_one_takes_the_rest(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(retention, "DRAFT_BATCH", 2)
    sent = [world.report(world.take()) for _ in range(3)]
    for _ in range(3):
        world.take()
    world.clock.offset = SENT_TEXT_TTL + SECOND

    assert [world.settle() for _ in range(3)] == [2, 1, 0]
    assert [world.purge() for _ in range(3)] == [2, 1, 0]
    assert [world.kept(one) for one in sent] == [ERASED] * 3


def test_one_that_is_refused_does_not_keep_the_others_waiting(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken, whole = world.take(), world.take()
    world.clock.offset = ATTEMPT_TIMEOUT + SECOND
    save = world.store.save_outcome

    def refuse_one(session: Session, attempt: Delivery) -> None:
        if attempt.id == broken.attempt:
            raise ValidationError("the attempt breaks a rule of its table")
        save(session, attempt)

    monkeypatch.setattr(world.store, "save_outcome", refuse_one)

    with pytest.raises(ValidationError):
        world.settle()

    assert world.stored(whole) == ("delivery_unknown", "unknown")
    assert world.stored(broken) == ("delivery_pending", "pending")


# --- the text of a sent reply -------------------------------------------------------------------


def test_a_sent_text_is_erased_after_a_day_and_the_record_stays(world: World) -> None:
    taken = world.report(world.take())
    moved = world.changed_at(taken)
    world.clock.offset = SENT_TEXT_TTL - timedelta(minutes=1)
    assert world.purge() == 0
    assert world.kept(taken) == KEPT

    world.clock.offset = SENT_TEXT_TTL + SECOND
    assert world.purge() == 1

    assert world.kept(taken) == ERASED
    assert world.changed_at(taken) == moved, "the matter keeps its place in the queue"
    state, attempt = world.seen(taken)
    assert (state, attempt.outcome, attempt.evidence) == (
        DraftState.SENT,
        Outcome.SENT,
        Evidence.AGENT_REPORTED,
    )
    assert world.purge() == 0


@pytest.mark.parametrize(
    ("temporary", "source", "expected"),
    [
        ("", "slack", ERASED),
        ("", "gmail", ERASED),
        ("", "other", ERASED),
        ("", "manual", KEPT),
        ("gmail", "gmail", KEPT),
        ("gmail", "outlook", ERASED),
        ("gmail", "slack", ERASED),
    ],
)
def test_the_policy_of_the_matters_source_decides(
    temporary: str, source: str, expected: tuple[object, ...]
) -> None:
    world = World(temporary)
    taken = world.report(world.take(source))
    world.clock.offset = SENT_TEXT_TTL + SECOND

    assert world.purge() == int(expected == ERASED)

    assert world.kept(taken) == expected


def test_only_a_sent_text_is_erased_also_in_the_trash(world: World) -> None:
    trashed = world.report(world.take())
    unknown = world.report(world.take(), Outcome.UNKNOWN)
    open_one = world.take()
    world.trash(trashed)
    world.clock.offset = SENT_TEXT_TTL + SECOND

    assert world.purge() == 1

    assert world.kept(trashed) == ERASED
    assert world.kept(unknown) == world.kept(open_one) == KEPT


# --- two workers, and the log -------------------------------------------------------------------


def _both(run: Callable[[], int]) -> list[int]:
    barrier = Barrier(2)
    counts: list[int] = []

    def turn() -> None:
        barrier.wait()
        counts.append(run())

    threads = [Thread(target=turn) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    return counts


def test_two_workers_at_once_do_everything_once(world: World) -> None:
    sent = [world.report(world.take()) for _ in range(4)]
    silent = [world.take() for _ in range(4)]
    world.clock.offset = SENT_TEXT_TTL + SECOND

    settled, purged = _both(world.settle), _both(world.purge)

    assert (len(settled), sum(settled)) == (2, 4)
    assert (len(purged), sum(purged)) == (2, 4)
    assert len(world.timeouts()) == 4
    assert {world.stored(one) for one in silent} == {("delivery_unknown", "unknown")}
    assert {world.kept(one) for one in sent} == {ERASED}


def test_the_workers_log_holds_counts_and_no_text(
    world: World, all_logs: _Collector, monkeypatch: pytest.MonkeyPatch
) -> None:
    taken = world.report(world.take())
    silent = world.take()
    digests = world.row("SELECT string_agg(digest, ' ') FROM sidekick.communication_deliveries")[0]
    world.clock.offset = SENT_TEXT_TTL + SECOND
    monkeypatch.setattr(worker, "utc_now", world.clock.now)

    assert worker.tend_communications(world.container, world.store)

    assert world.kept(taken) == ERASED
    assert world.stored(silent) == ("delivery_unknown", "unknown")
    counts = {
        name: getattr(record, name)
        for record in all_logs.records
        for name in ("communications_attempts_settled", "communications_sent_texts_purged")
        if hasattr(record, name)
    }
    assert counts == {
        "communications_attempts_settled": 1,
        "communications_sent_texts_purged": 1,
    }
    logged = all_logs.rendered().lower()
    for secret in ("sentinel", *str(digests).split(), str(taken.draft), str(silent.draft)):
        assert secret not in logged


def _drafted(world: World, source: str = "slack") -> Taken:
    taken = world.take(source)
    with change_source("claude"):
        world.container.communications.delivery.record(
            world.owner,
            delivery_id=taken.attempt,
            report=DeliveryReport(Outcome.DRAFTED, Evidence.AGENT_REPORTED),
            message=ExternalReferenceDetails(
                kind="mail",
                provider="google_gmail",
                account_ref="owner@example.test",
                external_id="provider-draft-1",
                title="Saved draft",
            ),
            idempotency_key=uuid4().hex,
        )
    return taken


def test_the_text_of_a_saved_draft_is_erased_a_day_after_it_was_saved(world: World) -> None:
    taken = _drafted(world)
    world.clock.offset = SENT_TEXT_TTL - timedelta(minutes=1)
    assert world.purge() == 0

    world.clock.offset = SENT_TEXT_TTL + SECOND
    assert world.purge() == 1

    assert world.kept(taken) == ERASED
    assert world.stored(taken) == ("provider_draft", "drafted")
    assert world.purge() == 0


def test_a_discarded_draft_is_erased_and_a_source_that_keeps_text_keeps_it() -> None:
    world = World("gmail")
    discarded = _drafted(world)
    kept = _drafted(world, "gmail")
    with change_source("claude"):
        world.container.communications.delivery.record(
            world.owner,
            delivery_id=discarded.attempt,
            report=DeliveryReport(
                Outcome.FAILED, Evidence.SOURCE_VERIFIED, DeliveryError.DRAFT_DISCARDED
            ),
            message=None,
            idempotency_key=uuid4().hex,
        )
    world.clock.offset = SENT_TEXT_TTL + SECOND

    assert world.purge() == 1

    assert world.kept(discarded) == ERASED
    assert world.stored(discarded) == ("failed", "failed")
    assert world.kept(kept) == KEPT


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE sidekick.communication_deliveries SET outcome = 'sent', "
        "evidence = 'agent_reported' WHERE id = :attempt",
        "UPDATE sidekick.communication_deliveries SET outcome = 'unknown' WHERE id = :attempt",
        "UPDATE sidekick.communication_deliveries SET outcome = 'failed', "
        "evidence = 'source_verified', error_code = 'provider_error' WHERE id = :attempt",
        "UPDATE sidekick.communication_deliveries SET drafted_at = now() WHERE id = :attempt",
        "UPDATE sidekick.communication_drafts SET state = 'approved' WHERE id = :draft",
        "UPDATE sidekick.communication_drafts SET state = 'editing', approved_at = NULL, "
        "approved_digest = NULL WHERE id = :draft",
        "UPDATE sidekick.communication_drafts SET delivery_mode = 'provider_draft' "
        "WHERE id = :draft",
    ],
)
def test_the_database_refuses_another_step_from_a_saved_draft(world: World, statement: str) -> None:
    taken = _drafted(world)
    values = {"attempt": taken.attempt, "draft": taken.draft}

    refusal = r"not rewritten|does not take this step"
    with pytest.raises(DBAPIError, match=refusal), world.container.session_factory.begin() as db:
        db.execute(text(statement), values)

    assert world.stored(taken) == ("provider_draft", "drafted")
