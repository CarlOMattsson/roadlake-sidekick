"""An approval and an attempt through the store, against the real database as the runtime role.

The domain decides first; these tests are about what happens when two callers get past it, when a
row or a pointer changed underneath an approval, and what trash, pruning and a purge leave behind.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from threading import Barrier, Thread
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from sidekick.communications.delivery import (
    Delivery,
    DeliveryReport,
    Evidence,
    Outcome,
    approval_is_valid,
    approve,
    begin_delivery,
    may_hand_out_text,
    purge_sent_text,
    record_outcome,
    reopen,
)
from sidekick.communications.domain import (
    DeliveryMode,
    Draft,
    DraftChange,
    DraftState,
    Item,
    RecipientChange,
    SourceKind,
    apply_draft_change,
    create_draft,
    draft_digest,
)
from sidekick.communications.domain.attachments import Attachment
from sidekick.communications.persistence import CommunicationStore
from sidekick.lifecycle.domain import RecordKind
from sidekick.lifecycle.persistence import LifecycleStore
from sidekick.shared.auth import AuthService
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from tests.db import database_factory
from tests.support.communication_rows import insert_item, insert_reference

BODY = "Thanks, I will pay on Friday."
SENT = DeliveryReport(Outcome.SENT, Evidence.AGENT_REPORTED)


class World:
    def __init__(self) -> None:
        # The database takes an attempt only with a start near its own clock.
        self.now = datetime.now(UTC)
        self.factory = database_factory()
        auth = AuthService(self.factory, "pepper" * 8)
        self.owner = auth.provision_user("delivery-owner", "Owner")
        self.other = auth.provision_user("delivery-other", "Other")
        with self.factory.begin() as session:
            connection = session.connection()
            self.reference = UUID(insert_reference(connection, str(self.owner)))
            self.item = UUID(insert_item(connection, str(self.owner), source_kind="gmail"))

    def read(self, draft_id: UUID, **options: bool) -> Draft:
        with self.factory.begin() as session:
            return CommunicationStore.get_draft(session, self.owner, draft_id, **options)

    def attempts(self, draft_id: UUID) -> list[Delivery]:
        with self.factory.begin() as session:
            return CommunicationStore.attempts_of(session, self.owner, draft_id)

    def execute(self, statement: str, **values: object) -> None:
        with self.factory.begin() as session:
            session.execute(text(statement), values)

    def save(self, draft: Draft, expected_version: int | None = None) -> Draft:
        with self.factory.begin() as session:
            CommunicationStore.save_draft(session, draft, expected_version)
        return self.read(draft.id)

    def ready(self) -> Draft:
        """A draft that answers a message, ready for the owner's review."""

        with self.factory.begin() as session:
            item: Item = CommunicationStore.get_item(session, self.owner, self.item)
            draft = create_draft(
                draft_id=uuid4(),
                item=item,
                change=DraftChange(
                    body=BODY,
                    provider=SourceKind.GMAIL,
                    recipients=("landlord@example.test", "anna@example.test"),
                    subject="Rent",
                    state=DraftState.READY_FOR_REVIEW,
                ),
                editor="assistant",
                now=self.now,
            )
            CommunicationStore.save_draft(session, draft, None)
            session.execute(
                text(
                    "UPDATE sidekick.communication_drafts SET reply_reference_id = :ref "
                    "WHERE id = :id"
                ),
                {"ref": self.reference, "id": draft.id},
            )
        return self.read(draft.id)

    def approved(self) -> Draft:
        draft = self.ready()
        approved = approve(draft, shown_digest=draft_digest(draft), by="owner", now=self.now)
        return self.save(approved, draft.version)

    def begin(self, draft: Draft) -> Delivery:
        with self.factory.begin() as session:
            return self._begin(session, draft.id, draft_digest(draft))

    def _begin(self, session: Session, draft_id: UUID, shown: str) -> Delivery:
        current = CommunicationStore.get_draft(session, self.owner, draft_id, lock=True)
        pending, attempt = begin_delivery(
            current,
            CommunicationStore.attempts_of(session, self.owner, draft_id),
            attempt_id=uuid4(),
            shown_digest=shown,
            source_checked=True,
            client_id="client-1",
            by="assistant",
            now=self.now,
        )
        CommunicationStore.add_attempt(session, attempt)
        CommunicationStore.save_draft(session, pending, current.version)
        return attempt

    def report(self, attempt: Delivery, report: DeliveryReport) -> tuple[Draft, Delivery]:
        with self.factory.begin() as session:
            draft = CommunicationStore.get_draft(
                session, self.owner, attempt.draft_id, lock=True, include_trashed=True
            )
            stored = CommunicationStore.get_attempt(session, self.owner, attempt.id, lock=True)
            after, settled = record_outcome(draft, stored, report, by="assistant", now=self.now)
            CommunicationStore.save_outcome(session, settled)
            if after is not draft:
                CommunicationStore.save_draft(session, after, draft.version)
            return after, settled

    def trash(self, *, restore: bool = False) -> None:
        with self.factory.begin() as session:
            item = CommunicationStore.get_item(session, self.owner, self.item, include_trashed=True)
            LifecycleStore.set_trashed(
                session,
                self.owner,
                RecordKind.COMMUNICATION_ITEM,
                self.item,
                version=item.version,
                trashed=not restore,
                now=self.now,
            )


@pytest.fixture
def world() -> World:
    return World()


@pytest.mark.integration
def test_an_approval_survives_the_database_and_covers_the_message_it_answers(world: World) -> None:
    draft = world.approved()

    assert approval_is_valid(draft, world.now)
    assert draft.recipients == ("landlord@example.test", "anna@example.test")
    assert draft.reply_target is not None
    assert draft.reply_target.reference_id == world.reference


@pytest.mark.integration
def test_one_attempt_is_taken_and_reported_and_the_draft_is_sent(world: World) -> None:
    attempt = world.begin(world.approved())
    pending = world.read(attempt.draft_id)
    assert pending.state is DraftState.DELIVERY_PENDING
    assert may_hand_out_text(pending, world.attempts(attempt.draft_id)[0], world.now)

    world.report(attempt, replace(SENT, message_reference_id=world.reference))

    sent = world.read(attempt.draft_id)
    assert (sent.state, sent.closed_at) == (DraftState.SENT, world.now)
    [stored] = world.attempts(attempt.draft_id)
    assert (stored.outcome, stored.message_reference_id) == (Outcome.SENT, world.reference)


@pytest.mark.integration
def test_a_pointer_that_was_refreshed_in_place_is_not_what_was_approved(world: World) -> None:
    draft = world.approved()
    world.execute(
        "UPDATE sidekick.external_references SET external_id = 'another-thread' WHERE id = :id",
        id=world.reference,
    )

    assert not approval_is_valid(world.read(draft.id), world.now)
    with pytest.raises(ConflictError):
        world.begin(draft)
    assert world.attempts(draft.id) == []


@pytest.mark.integration
def test_an_approval_does_not_outlive_the_message_it_answers(world: World) -> None:
    draft = world.approved()
    world.execute("DELETE FROM sidekick.external_references WHERE id = :id", id=world.reference)

    after = world.read(draft.id)
    assert after.reply_target is None
    assert not approval_is_valid(after, world.now)


@pytest.mark.integration
def test_a_changed_draft_loses_its_approval_in_the_database_too(world: World) -> None:
    draft = world.approved()
    changed = apply_draft_change(
        draft, DraftChange(body="Another"), editor="assistant", now=world.now
    )

    after = world.save(changed, draft.version)

    assert (after.state, after.approved_digest) == (DraftState.EDITING, None)
    with pytest.raises(ConflictError):
        world.begin(after)


@pytest.mark.integration
def test_the_trace_of_a_withdrawn_approval_is_stored_and_cleared_by_the_next_approval(
    world: World,
) -> None:
    draft = world.approved()
    assert (draft.approval_withdrawn_at, draft.approval_withdrawn_fields) == (None, ())
    changed = apply_draft_change(
        draft,
        DraftChange(body="Another", recipients=("someone@example.test",)),
        editor="owner",
        now=world.now,
    )

    after = world.save(changed, draft.version)

    assert after.approval_withdrawn_at == world.now
    assert after.approval_withdrawn_fields == ("recipients", "body")
    ready = world.save(
        apply_draft_change(
            after, DraftChange(state=DraftState.READY_FOR_REVIEW), editor="owner", now=world.now
        ),
        after.version,
    )
    assert ready.approval_withdrawn_fields == ("recipients", "body")
    again = approve(ready, shown_digest=draft_digest(ready), by="owner", now=world.now)
    stored = world.save(again, ready.version)
    assert stored.state is DraftState.APPROVED
    assert (stored.approval_withdrawn_at, stored.approval_withdrawn_fields) == (None, ())


@pytest.mark.integration
def test_the_recipients_of_a_withdrawn_approval_are_stored_netted_and_cleared_by_the_next_one(
    world: World,
) -> None:
    draft = world.approved()
    first = apply_draft_change(
        draft,
        DraftChange(recipients=("landlord@example.test", "bo@example.test")),
        editor="owner",
        now=world.now,
    )
    after = world.save(first, draft.version)
    assert after.approval_withdrawn_recipients == RecipientChange(
        added=("bo@example.test",), removed=("anna@example.test",)
    )
    undone = apply_draft_change(
        after,
        DraftChange(recipients=("landlord@example.test", "anna@example.test")),
        editor="owner",
        now=world.now,
    )
    netted = world.save(undone, after.version)
    assert netted.approval_withdrawn_recipients == RecipientChange()
    ready = world.save(
        apply_draft_change(
            netted, DraftChange(state=DraftState.READY_FOR_REVIEW), editor="owner", now=world.now
        ),
        netted.version,
    )
    again = approve(ready, shown_digest=draft_digest(ready), by="owner", now=world.now)

    assert world.save(again, ready.version).approval_withdrawn_recipients is None


@pytest.mark.integration
def test_the_newest_attempt_is_read_per_draft_and_never_across_owners(
    world: World,
) -> None:
    sent = world.begin(world.approved())
    world.report(sent, replace(SENT, evidence=Evidence.SOURCE_VERIFIED))
    waiting = world.begin(_second_draft(world))
    with world.factory.begin() as session:
        found = CommunicationStore.latest_attempts(
            session, world.owner, [sent.draft_id, waiting.draft_id, uuid4()]
        )
        hidden = CommunicationStore.latest_attempts(session, world.other, [sent.draft_id])
        nothing = CommunicationStore.latest_attempts(session, world.owner, [])

    assert {key: (attempt.id, attempt.evidence) for key, attempt in found.items()} == {
        sent.draft_id: (sent.id, Evidence.SOURCE_VERIFIED),
        waiting.draft_id: (waiting.id, None),
    }
    assert hidden == {}
    assert nothing == {}


def _second_draft(world: World) -> Draft:
    """An approved draft of another matter of the owner whose attempt has no outcome yet."""

    with world.factory.begin() as session:
        item_id = UUID(insert_item(session.connection(), str(world.owner), source_kind="gmail"))
    world.item = item_id
    return world.approved()


@pytest.mark.integration
def test_code_that_skips_the_domain_cannot_rewrite_an_approved_text(world: World) -> None:
    draft = world.approved()
    rewritten = replace(draft, body="Another text", version=draft.version + 1)
    rebound = replace(rewritten, approved_digest=draft_digest(rewritten))

    for forged in (rewritten, rebound):
        with pytest.raises(ConflictError):
            world.save(forged, draft.version)
    assert world.read(draft.id) == draft


@pytest.mark.integration
def test_two_sessions_that_begin_at_once_give_one_attempt(world: World) -> None:
    draft = world.approved()
    shown = draft_digest(draft)
    barrier = Barrier(2)
    results: list[str] = []

    def take() -> None:
        barrier.wait()
        try:
            with world.factory.begin() as session:
                world._begin(session, draft.id, shown)
        except ConflictError:
            results.append("refused")
        else:
            results.append("taken")

    threads = [Thread(target=take) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert sorted(results) == ["refused", "taken"]
    assert len(world.attempts(draft.id)) == 1


@pytest.mark.integration
def test_a_second_attempt_past_the_domain_is_a_conflict(world: World) -> None:
    draft = world.approved()
    assert draft.approved_digest is not None
    first = Delivery(uuid4(), world.owner, draft.id, draft.approved_digest, "client-1", world.now)

    with world.factory.begin() as session:
        CommunicationStore.add_attempt(session, first)
        with pytest.raises(ConflictError):
            CommunicationStore.add_attempt(session, replace(first, id=uuid4()))
        # The refusal leaves the transaction usable.
        assert len(CommunicationStore.attempts_of(session, world.owner, draft.id)) == 1


@pytest.mark.integration
def test_an_attempt_without_an_approval_is_a_conflict_whoever_asks(world: World) -> None:
    draft = world.ready()
    attempt = Delivery(uuid4(), world.owner, draft.id, draft_digest(draft), "client-1", world.now)

    with world.factory.begin() as session, pytest.raises(ConflictError):
        CommunicationStore.add_attempt(session, attempt)


@pytest.mark.integration
def test_another_owner_sees_no_attempt(world: World) -> None:
    attempt = world.begin(world.approved())

    with world.factory.begin() as session:
        assert CommunicationStore.attempts_of(session, world.other, attempt.draft_id) == []
        with pytest.raises(NotFoundError):
            CommunicationStore.get_attempt(session, world.other, attempt.id)
        with pytest.raises(NotFoundError):
            CommunicationStore.save_outcome(session, replace(attempt, owner_id=world.other))


@pytest.mark.integration
def test_the_trash_takes_an_approval_and_a_restore_does_not_give_it_back(world: World) -> None:
    draft = world.approved()

    world.trash()
    trashed = world.read(draft.id, include_trashed=True)
    world.trash(restore=True)
    restored = world.read(draft.id)

    for after in (trashed, restored):
        assert after.state is DraftState.READY_FOR_REVIEW
        assert (after.approved_digest, after.approved_at) == (None, None)
        assert after.version == draft.version + 1


@pytest.mark.integration
def test_the_outcome_is_recorded_also_when_the_matter_went_to_the_trash(world: World) -> None:
    attempt = world.begin(world.approved())
    world.trash()

    world.report(attempt, SENT)

    after = world.read(attempt.draft_id, include_trashed=True)
    assert after.state is DraftState.SENT
    with pytest.raises(NotFoundError):
        world.read(attempt.draft_id)


@pytest.mark.integration
def test_a_purge_takes_the_text_and_every_digest(world: World) -> None:
    attempt = world.begin(world.approved())
    draft, _ = world.report(attempt, SENT)

    with world.factory.begin() as session:
        purged = purge_sent_text(draft, now=world.now + timedelta(days=1))
        CommunicationStore.save_purged_draft(session, purged, draft.version)

    after = world.read(draft.id)
    assert (after.body, after.approved_digest, after.state) == ("", None, DraftState.SENT)
    assert [stored.digest for stored in world.attempts(draft.id)] == [None]


@pytest.mark.integration
def test_pruning_never_takes_a_draft_that_was_sent_or_tried(world: World) -> None:
    attempt = world.begin(world.approved())
    world.report(attempt, SENT)
    cancelled = world.ready()
    world.save(
        apply_draft_change(
            cancelled, DraftChange(state=DraftState.CANCELLED), editor="owner", now=world.now
        ),
        cancelled.version,
    )

    with world.factory.begin() as session:
        CommunicationStore.prune_closed_drafts(session, world.owner, world.item, keep=0)

    assert world.read(attempt.draft_id).state is DraftState.SENT
    with pytest.raises(NotFoundError):
        world.read(cancelled.id)


@pytest.mark.integration
def test_pruning_never_takes_a_discarded_draft_of_unknown_outcome(world: World) -> None:
    """The matter says that the reply may have been sent for as long as this draft stands."""

    attempt = world.begin(world.approved())
    world.report(attempt, DeliveryReport(Outcome.UNKNOWN, Evidence.AGENT_REPORTED))
    unknown = world.read(attempt.draft_id)
    again = world.save(reopen(unknown, by="owner", now=world.now), unknown.version)
    world.save(
        apply_draft_change(
            again, DraftChange(state=DraftState.CANCELLED), editor="owner", now=world.now
        ),
        again.version,
    )

    with world.factory.begin() as session:
        CommunicationStore.prune_closed_drafts(session, world.owner, world.item, keep=0)

    assert world.read(attempt.draft_id).state is DraftState.CANCELLED
    assert [stored.outcome for stored in world.attempts(attempt.draft_id)] == [Outcome.UNKNOWN]


@pytest.mark.integration
def test_no_refusal_or_log_repeats_the_text_the_recipients_or_a_digest(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    draft = world.approved()
    digest = draft_digest(draft)
    forged = replace(draft, body="Forged text", version=draft.version + 1)

    def add_twice() -> None:
        attempt = Delivery(uuid4(), world.owner, draft.id, "0" * 64, "client-1", world.now)
        with world.factory.begin() as session:
            CommunicationStore.add_attempt(session, attempt)

    tries: tuple[Callable[[], object], ...] = (
        lambda: world.save(forged, draft.version),
        add_twice,
    )
    with caplog.at_level(logging.DEBUG, logger="sidekick"):
        for attempt in tries:
            with pytest.raises(ConflictError) as refused:
                attempt()
            message = str(refused.value)
            for secret in (BODY, "Forged", "example.test", digest, "0" * 64):
                assert secret not in message
            assert refused.value.__cause__ is None
            assert refused.value.__suppress_context__
    for secret in (BODY, "Forged", "example.test", digest):
        assert secret not in caplog.text


@pytest.mark.integration
def test_a_row_the_table_refuses_is_a_validation_error_without_the_drivers_detail(
    world: World, caplog: pytest.LogCaptureFixture
) -> None:
    """PostgreSQL quotes the failing row in its message: the text and every recipient."""

    draft = world.ready()
    broken = replace(draft, recipients=("secret@example.test",) * 21, version=draft.version + 1)

    with (
        caplog.at_level(logging.DEBUG, logger="sidekick"),
        pytest.raises(ValidationError) as refused,
    ):
        world.save(broken, draft.version)

    assert refused.value.__cause__ is None
    assert refused.value.__suppress_context__
    for secret in (BODY, "example.test", "Failing row"):
        assert secret not in str(refused.value)
        assert secret not in caplog.text


FILE = Attachment("page.html", "text/html", 8_800_000, "a" * 64)


def _approved_with_file(world: World) -> Draft:
    draft = world.ready()
    with_file = world.save(
        apply_draft_change(
            draft,
            DraftChange(attachments=(FILE,), state=DraftState.READY_FOR_REVIEW),
            editor="assistant",
            now=world.now,
        ),
        draft.version,
    )
    approved = approve(with_file, shown_digest=draft_digest(with_file), by="owner", now=world.now)
    return world.save(approved, with_file.version)


def test_the_files_and_the_delivery_mode_survive_the_database(world: World) -> None:
    draft = _approved_with_file(world)

    assert draft.attachments == (FILE,)
    assert draft.delivery_mode is DeliveryMode.SEND
    assert draft_digest(draft) == draft.approved_digest
    assert approval_is_valid(draft, world.now)


@pytest.mark.parametrize(
    "rewrite",
    [
        "attachments = '[]'::jsonb",
        "attachments = jsonb_set(attachments, '{0,size_bytes}', '1'::jsonb)",
        "delivery_mode = 'provider_draft'",
    ],
)
def test_the_files_and_mode_under_a_standing_approval_are_not_rewritten(
    world: World, rewrite: str
) -> None:
    draft = _approved_with_file(world)

    with pytest.raises(DBAPIError, match="not rewritten"):
        world.execute(
            f"UPDATE sidekick.communication_drafts SET {rewrite} WHERE id = :id",  # noqa: S608
            id=draft.id,
        )


@pytest.mark.parametrize(
    "stored",
    [
        '{"file_name": "a.pdf"}',
        '[{"file_name": "a.pdf"}]',
        '[{"file_name": 1, "media_type": "a/b", "size_bytes": 1, "sha256": null}]',
    ],
)
def test_the_table_refuses_an_attachment_list_out_of_form(world: World, stored: str) -> None:
    draft = world.ready()

    with pytest.raises(DBAPIError, match="ck_communication_drafts_attachments"):
        world.execute(
            "UPDATE sidekick.communication_drafts SET attachments = CAST(:stored AS jsonb) "
            "WHERE id = :id",
            stored=stored,
            id=draft.id,
        )


def test_a_purge_takes_the_attachments_in_the_database_too(world: World) -> None:
    draft = _approved_with_file(world)
    attempt = world.begin(draft)
    sent, _ = world.report(attempt, SENT)
    purged = purge_sent_text(sent, now=world.now + timedelta(days=2))

    with world.factory.begin() as session:
        CommunicationStore.save_purged_draft(session, purged, sent.version)

    stored = world.read(draft.id)
    assert (stored.body, stored.attachments, stored.approved_digest) == ("", (), None)
