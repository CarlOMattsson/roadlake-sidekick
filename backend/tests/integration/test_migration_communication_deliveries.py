"""Migration 132 adds where a reply goes, the owner's approval of it and the attempts to send it.

The upgrade keeps every draft without a destination or an approval, the rollback returns the schema
to exactly what migration 131 built, and the constraints and guards hold whoever writes: an approval
is not rewritten, an attempt needs a valid one, and an outcome is not changed afterwards. The row
tests run as the runtime role in a transaction that is rolled back.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.exc import DataError, IntegrityError
from yoyo import get_backend, read_migrations

from tests.db import database_factory, require_test_database_url
from tests.support.automation_rows import Sql, insert_owner
from tests.support.communication_rows import (
    DIGEST,
    approve_draft,
    insert_delivery,
    insert_draft,
    insert_item,
    insert_reference,
)
from tests.support.migration_baseline import (
    COMMUNICATION_DELIVERIES,
    PAIRING_REQUESTS,
    _admin_url,
    _applied_ids,
    _apply,
    _migration_url,
    _reset_schema,
    _run,
    _snapshot,
    chain_through,
    ids_through,
    rebuilt_schema,  # noqa: F401  (a fixture, used through `usefixtures`)
)

OWNER = "00000000-0000-4000-8000-000000000001"
OTHER_DIGEST = "b" * 64
DRAFT_GUARD = "trg_communication_drafts_guard_approval"
DELIVERY_GUARD = "trg_communication_deliveries_guard"
LATER_STATES = ("approved", "delivery_pending", "delivery_unknown", "failed", "sent")


# --- the migration itself ------------------------------------------------------------------


@contextmanager
def _admin() -> Iterator[Connection]:
    engine = create_engine(_admin_url())
    try:
        with engine.begin() as connection:
            yield connection
    finally:
        engine.dispose()


def _insert_owner_and_draft() -> str:
    _run(
        "INSERT INTO sidekick.users (id, username, display_name, created_at) "
        "VALUES (:id, 'kept', 'Kept', now())",
        {"id": OWNER},
    )
    with _admin() as connection:
        return insert_draft(connection, OWNER, insert_item(connection, OWNER))


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_the_upgrade_keeps_a_draft_without_a_destination_or_an_approval(tmp_path: Path) -> None:
    _reset_schema()
    _apply(chain_through(tmp_path, PAIRING_REQUESTS))
    draft = _insert_owner_and_draft()

    _apply(chain_through(tmp_path, COMMUNICATION_DELIVERIES))

    assert _applied_ids() == ids_through(COMMUNICATION_DELIVERIES)
    with _admin() as connection:
        row = connection.execute(
            text(
                "SELECT body, state, version, provider, account_label, recipients, subject, "
                "reply_reference_id, approved_digest, approved_at, body_purged_at "
                "FROM sidekick.communication_drafts WHERE id = :id"
            ),
            {"id": draft},
        ).one()
        attempts = connection.scalar(text("SELECT count(*) FROM sidekick.communication_deliveries"))
    assert tuple(row) == (
        "Thanks, I will pay on Friday.",
        "editing",
        1,
        None,
        None,
        [],
        None,
        None,
        None,
        None,
        None,
    )
    assert attempts == 0


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
def test_a_rollback_returns_the_schema_and_no_draft_is_left_approved(tmp_path: Path) -> None:
    """A failed attempt says that nothing went out, so it does not stand in the way."""

    _reset_schema()
    _apply(chain_through(tmp_path, PAIRING_REQUESTS))
    expected = _snapshot()
    through = chain_through(tmp_path, COMMUNICATION_DELIVERIES)
    _apply(through)
    _insert_owner_and_draft()
    drafts: dict[str, str] = {}
    with _admin() as connection:
        for state in ("approved", "delivery_pending", "delivery_unknown", "failed", "sent"):
            drafts[state] = _draft_in(connection, OWNER, state)
        tried = _draft_in(connection, OWNER, "approved")
        _set_delivery(connection, insert_delivery(connection, OWNER, tried), SETTLE["failed"])

    _roll_back(through)

    assert _snapshot() == expected
    with _admin() as connection:
        states = {
            state: connection.scalar(
                text("SELECT state FROM sidekick.communication_drafts WHERE id = :id"), {"id": id_}
            )
            for state, id_ in drafts.items()
        }
    assert states == {
        "approved": "ready_for_review",
        "delivery_pending": "ready_for_review",
        "delivery_unknown": "ready_for_review",
        "failed": "ready_for_review",
        "sent": "cancelled",
    }
    _apply(through)


def _roll_back(chain: Path) -> None:
    backend = get_backend(_migration_url())
    migration = next(
        entry for entry in read_migrations(str(chain)) if entry.id == COMMUNICATION_DELIVERIES
    )
    with backend.lock():
        backend.rollback_one(migration)


@pytest.mark.integration
@pytest.mark.xdist_group("migrations")
@pytest.mark.usefixtures("rebuilt_schema")
@pytest.mark.parametrize("outcome", ["pending", "unknown", "sent"])
def test_a_rollback_never_loses_a_reply_that_went_out_or_may_have(
    outcome: str, tmp_path: Path
) -> None:
    _reset_schema()
    through = chain_through(tmp_path, COMMUNICATION_DELIVERIES)
    _apply(through)
    _insert_owner_and_draft()
    with _admin() as connection:
        attempt = insert_delivery(connection, OWNER, _draft_in(connection, OWNER, "approved"))
        if outcome != "pending":
            _set_delivery(connection, attempt, SETTLE[outcome])

    with pytest.raises(Exception, match="may have been sent"):
        _roll_back(through)

    with _admin() as connection:
        kept = connection.scalar(text("SELECT outcome FROM sidekick.communication_deliveries"))
    assert kept == outcome
    assert _applied_ids() == ids_through(COMMUNICATION_DELIVERIES)


# --- rows, as the runtime role -------------------------------------------------------------


@contextmanager
def _owner() -> Iterator[tuple[Connection, str]]:
    """An owner written by the runtime role; nothing is committed."""

    database_factory()
    engine = create_engine(require_test_database_url())
    owner = str(uuid4())
    try:
        with engine.connect() as connection:
            try:
                assert connection.scalar(text("SELECT current_user")) == "sidekick_app"
                insert_owner(connection, owner)
                yield connection, owner
            finally:
                connection.rollback()
    finally:
        engine.dispose()


def _set(connection: Connection, table: str, row_id: str, assignments: str, **values: Any) -> None:
    connection.execute(
        text(f"UPDATE sidekick.{table} SET {assignments} WHERE id = :id"),  # noqa: S608
        {"id": row_id, **values},
    )


def _set_draft(connection: Connection, row_id: str, assignments: str, **values: Any) -> None:
    _set(connection, "communication_drafts", row_id, assignments, **values)


def _set_delivery(connection: Connection, row_id: str, assignments: str, **values: Any) -> None:
    _set(connection, "communication_deliveries", row_id, assignments, **values)


def _draft_in(connection: Connection, owner: str, state: str, **overrides: Any) -> str:
    """A draft taken to `state` by the steps the guard allows, on a matter of its own."""

    draft = insert_draft(
        connection,
        owner,
        insert_item(connection, owner),
        **{
            "provider": "gmail",
            "recipients": Sql("""'["landlord@example.test"]'::jsonb"""),
            **overrides,
        },
    )
    if state == "editing":
        return draft
    approve_draft(connection, draft)
    if state != "approved":
        _set_draft(connection, draft, "state = 'delivery_pending'")
    if state == "sent":
        _set_draft(connection, draft, "state = 'sent', closed_at = now()")
    elif state in {"failed", "delivery_unknown"}:
        _set_draft(connection, draft, f"state = '{state}'")
    return draft


@contextmanager
def _refused(connection: Connection, constraint: str) -> Iterator[None]:
    """The block is refused by that constraint or guard; the transaction goes on."""

    savepoint = connection.begin_nested()
    with pytest.raises(IntegrityError) as refused:
        yield
    savepoint.rollback()
    assert getattr(refused.value.orig, "diag").constraint_name == constraint  # noqa: B009


@pytest.mark.integration
@pytest.mark.parametrize("state", LATER_STATES)
@pytest.mark.parametrize(
    "assignment",
    [
        "approved_digest = repeat('b', 64)",
        "approved_at = approved_at + interval '1 hour'",
        "body = 'Another text'",
        "destination_label = 'Someone else'",
        "provider = 'outlook'",
        "account_label = 'Gmail work'",
        """recipients = '["other@example.test"]'::jsonb""",
        "subject = 'Another subject'",
    ],
)
def test_the_runtime_role_cannot_rewrite_an_approval_or_what_it_covers(
    state: str, assignment: str
) -> None:
    with _owner() as (connection, owner):
        draft = _draft_in(connection, owner, state)

        with _refused(connection, DRAFT_GUARD):
            _set_draft(connection, draft, assignment)


@pytest.mark.integration
def test_an_approved_draft_cannot_move_to_another_matter_or_answer_another_message() -> None:
    with _owner() as (connection, owner):
        first, second = insert_reference(connection, owner), insert_reference(connection, owner)
        draft = _draft_in(connection, owner, "approved", reply_reference_id=first)
        other_item = insert_item(connection, owner)

        with _refused(connection, DRAFT_GUARD):
            _set_draft(connection, draft, "item_id = :item", item=other_item)
        with _refused(connection, DRAFT_GUARD):
            _set_draft(connection, draft, "reply_reference_id = :other", other=second)
        # Erasing the reference clears the pointer, which must not be blocked by the approval.
        connection.execute(
            text("DELETE FROM sidekick.external_references WHERE id = :id"), {"id": first}
        )
        assert (
            connection.scalar(
                text("SELECT reply_reference_id FROM sidekick.communication_drafts WHERE id = :id"),
                {"id": draft},
            )
            is None
        )


@pytest.mark.integration
def test_a_purged_draft_keeps_the_record_of_what_was_approved() -> None:
    with _owner() as (connection, owner):
        draft = _draft_in(connection, owner, "sent")
        _set_draft(connection, draft, "body = '', approved_digest = NULL, body_purged_at = now()")

        for assignment in (
            "approved_at = approved_at - interval '1 hour'",
            """recipients = '["other@example.test"]'::jsonb""",
            "body_purged_at = NULL, approved_digest = repeat('b', 64)",
        ):
            with _refused(connection, DRAFT_GUARD):
                _set_draft(connection, draft, assignment)
        with _refused(connection, "ck_communication_drafts_purged"):
            _set_draft(connection, draft, "body = 'Another text'")


@pytest.mark.integration
def test_a_text_is_purged_only_after_it_was_sent_and_with_its_digest() -> None:
    with _owner() as (connection, owner):
        approved = _draft_in(connection, owner, "approved")
        with _refused(connection, "ck_communication_drafts_purged"):
            _set_draft(
                connection, approved, "body = '', approved_digest = NULL, body_purged_at = now()"
            )
        sent = _draft_in(connection, owner, "sent")
        with _refused(connection, "ck_communication_drafts_approval"):
            _set_draft(connection, sent, "body = '', body_purged_at = now()")


STATES = ("editing", "ready_for_review", *LATER_STATES, "cancelled")
# Every step between two different states the guard allows; it is wider than the domain's table
# where a rule needs no lock on the past (a cancelled draft may have been in any open state).
GUARDED = {
    "approved": {"ready_for_review"},
    "delivery_pending": {"approved"},
    "delivery_unknown": {"delivery_pending"},
    "failed": {"delivery_pending", "delivery_unknown"},
    "sent": {"delivery_pending", "delivery_unknown"},
}


@pytest.mark.integration
def test_the_guard_allows_a_later_state_only_from_the_step_before_it() -> None:
    columns = {
        "closed_at": {"sent": "now()", "cancelled": "now()"},
        "approved_at": dict.fromkeys(LATER_STATES, "coalesce(approved_at, now())"),
        "approved_digest": dict.fromkeys(
            LATER_STATES, "coalesce(approved_digest, repeat('a', 64))"
        ),
    }
    seen: dict[str, set[str]] = {state: set() for state in GUARDED}
    with _owner() as (connection, owner):
        for old in STATES:
            for new in GUARDED:
                if new == old:
                    continue
                if old in {"ready_for_review", "cancelled"}:
                    draft = _draft_in(connection, owner, "editing")
                    closed = "now()" if old == "cancelled" else "NULL"
                    _set_draft(connection, draft, f"state = '{old}', closed_at = {closed}")
                else:
                    draft = _draft_in(connection, owner, old)
                assignments = ", ".join(
                    [f"state = '{new}'"]
                    + [f"{column} = {by.get(new, 'NULL')}" for column, by in columns.items()]
                )
                savepoint = connection.begin_nested()
                try:
                    _set_draft(connection, draft, assignments)
                except IntegrityError as error:
                    savepoint.rollback()
                    assert getattr(error.orig, "diag").constraint_name == DRAFT_GUARD  # noqa: B009
                else:
                    savepoint.rollback()
                    seen[new].add(old)

    assert seen == GUARDED


@pytest.mark.integration
@pytest.mark.parametrize("old", ["sent", "cancelled"])
def test_a_closed_draft_is_not_opened_again(old: str) -> None:
    with _owner() as (connection, owner):
        draft = _draft_in(connection, owner, "editing" if old == "cancelled" else old)
        if old == "cancelled":
            _set_draft(connection, draft, "state = 'cancelled', closed_at = now()")

        with _refused(connection, DRAFT_GUARD):
            _set_draft(
                connection,
                draft,
                "state = 'editing', closed_at = NULL, approved_at = NULL, approved_digest = NULL",
            )


@pytest.mark.integration
@pytest.mark.parametrize("state", ["approved", "delivery_pending"])
def test_a_draft_is_not_created_approved(state: str) -> None:
    with _owner() as (connection, owner):
        item = insert_item(connection, owner)

        with _refused(connection, DRAFT_GUARD):
            insert_draft(
                connection,
                owner,
                item,
                state=state,
                approved_digest=DIGEST,
                approved_at=Sql("now()"),
            )


@pytest.mark.integration
@pytest.mark.parametrize(
    ("overrides", "constraint"),
    [
        ({"provider": "manual"}, "ck_communication_drafts_service"),
        ({"provider": None}, "ck_communication_drafts_service"),
        ({"account_label": " "}, "ck_communication_drafts_account_label"),
        ({"subject": " "}, "ck_communication_drafts_subject"),
        ({"recipients": Sql("""'"one"'::jsonb""")}, "ck_communication_drafts_recipients"),
        ({"recipients": Sql("""'[1]'::jsonb""")}, "ck_communication_drafts_recipients"),
        ({"recipients": Sql("""'[["a"]]'::jsonb""")}, "ck_communication_drafts_recipients"),
        (
            {"recipients": Sql("(SELECT jsonb_agg('a'::text) FROM generate_series(1, 21))")},
            "ck_communication_drafts_recipients",
        ),
        ({"approved_at": Sql("now()")}, "ck_communication_drafts_approval"),
        ({"approved_digest": DIGEST}, "ck_communication_drafts_approval"),
    ],
)
def test_a_draft_that_breaks_a_rule_of_the_table_is_refused(
    overrides: dict[str, Any], constraint: str
) -> None:
    with _owner() as (connection, owner), _refused(connection, constraint):
        _draft_in(connection, owner, "editing", **overrides)


@pytest.mark.integration
def test_a_draft_cannot_answer_a_message_of_another_owner() -> None:
    with _owner() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        theirs = insert_reference(connection, stranger)

        with _refused(connection, "fk_communication_drafts_reply_reference_owner"):
            _draft_in(connection, owner, "editing", reply_reference_id=theirs)


# --- attempts ------------------------------------------------------------------------------


@pytest.mark.integration
@pytest.mark.parametrize("state", [s for s in (*LATER_STATES, "editing") if s != "approved"])
def test_an_attempt_needs_an_approved_draft(state: str) -> None:
    with _owner() as (connection, owner):
        draft = _draft_in(connection, owner, state)

        with _refused(connection, DELIVERY_GUARD):
            insert_delivery(connection, owner, draft)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("age", "overrides"),
    [
        ("1 hour", {"digest": OTHER_DIGEST}),
        ("24 hours 1 second", {}),
        ("0 seconds", {"started_at": Sql("now() - interval '1 second'")}),
        # A start that is not now cannot be placed inside an approval that has lapsed.
        ("30 hours", {"started_at": Sql("now() - interval '7 hours'")}),
        ("1 hour", {"started_at": Sql("now() + interval '6 minutes'")}),
    ],
    ids=["another text", "too late", "before the approval", "dated back", "dated ahead"],
)
def test_an_attempt_needs_the_approval_of_that_text_that_still_holds(
    age: str, overrides: dict[str, Any]
) -> None:
    with _owner() as (connection, owner):
        draft = insert_draft(connection, owner, insert_item(connection, owner))
        approve_draft(connection, draft, age=age)

        with _refused(connection, DELIVERY_GUARD):
            insert_delivery(connection, owner, draft, **overrides)


@pytest.mark.integration
def test_an_attempt_starts_until_the_end_of_the_approval() -> None:
    with _owner() as (connection, owner):
        draft = insert_draft(connection, owner, insert_item(connection, owner))
        approve_draft(connection, draft, age="23 hours 59 minutes")

        insert_delivery(connection, owner, draft)


@pytest.mark.integration
def test_an_attempt_on_the_draft_of_another_owner_is_refused() -> None:
    with _owner() as (connection, owner):
        stranger = str(uuid4())
        insert_owner(connection, stranger)
        draft = _draft_in(connection, stranger, "approved")

        with _refused(connection, DELIVERY_GUARD):
            insert_delivery(connection, owner, draft)
        with _refused(connection, "fk_communication_deliveries_draft_owner"):
            insert_delivery(
                connection,
                owner,
                draft,
                outcome="failed",
                outcome_at=Sql("now()"),
                evidence="agent_reported",
                error_code="other",
            )


SETTLE = {
    "sent": "outcome = 'sent', outcome_at = now(), evidence = 'agent_reported'",
    "failed": "outcome = 'failed', outcome_at = now(), evidence = 'agent_reported', "
    "error_code = 'other'",
    "unknown": "outcome = 'unknown', outcome_at = now(), error_code = 'timeout'",
}


@pytest.mark.integration
@pytest.mark.parametrize(
    ("outcome", "blocked"),
    [("pending", True), ("unknown", True), ("sent", True), ("failed", False)],
)
def test_a_draft_has_one_attempt_that_is_not_failed(outcome: str, blocked: bool) -> None:
    with _owner() as (connection, owner):
        draft = _draft_in(connection, owner, "approved")
        attempt = insert_delivery(connection, owner, draft)
        if outcome != "pending":
            _set_delivery(connection, attempt, SETTLE[outcome])

        if blocked:
            with _refused(connection, "uq_communication_deliveries_live"):
                insert_delivery(connection, owner, draft)
        else:
            insert_delivery(connection, owner, draft)


@pytest.mark.integration
@pytest.mark.parametrize("old", ["sent", "failed"])
def test_a_final_outcome_is_not_rewritten(old: str) -> None:
    with _owner() as (connection, owner):
        reference = insert_reference(connection, owner)
        attempt = insert_delivery(connection, owner, _draft_in(connection, owner, "approved"))
        _set_delivery(connection, attempt, SETTLE[old])

        others = [assignments for outcome, assignments in SETTLE.items() if outcome != old]
        for assignments in (
            *(
                f"error_code = NULL, {other}" if "error_code" not in other else other
                for other in others
            ),
            "outcome_at = outcome_at + interval '1 hour'",
            "evidence = 'source_verified'",
            "outcome = 'pending', outcome_at = NULL, evidence = NULL, error_code = NULL",
        ):
            with _refused(connection, DELIVERY_GUARD):
                _set_delivery(connection, attempt, assignments)
        with _refused(connection, DELIVERY_GUARD):
            _set_delivery(connection, attempt, "message_reference_id = :ref", ref=reference)


@pytest.mark.integration
def test_an_unknown_outcome_can_be_settled_but_never_becomes_pending() -> None:
    with _owner() as (connection, owner):
        attempt = insert_delivery(connection, owner, _draft_in(connection, owner, "approved"))
        _set_delivery(connection, attempt, SETTLE["unknown"])

        with _refused(connection, DELIVERY_GUARD):
            _set_delivery(
                connection, attempt, "outcome = 'pending', outcome_at = NULL, error_code = NULL"
            )
        _set_delivery(
            connection,
            attempt,
            "outcome = 'sent', evidence = 'source_verified', error_code = NULL",
        )


@pytest.mark.integration
def test_the_digest_of_an_attempt_is_cleared_but_never_replaced() -> None:
    with _owner() as (connection, owner):
        attempt = insert_delivery(connection, owner, _draft_in(connection, owner, "approved"))

        with _refused(connection, DELIVERY_GUARD):
            _set_delivery(connection, attempt, "digest = :digest", digest=OTHER_DIGEST)
        with _refused(connection, "ck_communication_deliveries_digest"):
            _set_delivery(connection, attempt, "digest = NULL")
        _set_delivery(connection, attempt, SETTLE["sent"])
        _set_delivery(connection, attempt, "digest = NULL")
        with _refused(connection, DELIVERY_GUARD):
            _set_delivery(connection, attempt, "digest = :digest", digest=DIGEST)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("assignments", "constraint"),
    [
        ("outcome = 'sent', evidence = 'agent_reported'", "ck_communication_deliveries_outcome_at"),
        ("outcome_at = now()", "ck_communication_deliveries_outcome_at"),
        ("outcome = 'sent', outcome_at = now()", "ck_communication_deliveries_evidence"),
        (
            "outcome = 'unknown', outcome_at = now(), evidence = 'source_verified'",
            "ck_communication_deliveries_evidence",
        ),
        (
            "outcome = 'failed', outcome_at = now(), evidence = 'agent_reported'",
            "ck_communication_deliveries_error",
        ),
        (
            "outcome = 'sent', outcome_at = now(), evidence = 'agent_reported', "
            "error_code = 'other'",
            "ck_communication_deliveries_error",
        ),
    ],
)
def test_an_outcome_that_contradicts_itself_is_refused(assignments: str, constraint: str) -> None:
    with _owner() as (connection, owner):
        attempt = insert_delivery(connection, owner, _draft_in(connection, owner, "approved"))

        with _refused(connection, constraint):
            _set_delivery(connection, attempt, assignments)


@pytest.mark.integration
def test_an_attempt_has_no_column_that_could_hold_the_text() -> None:
    with _owner() as (connection, _):
        widths = dict(
            connection.execute(
                text(
                    "SELECT column_name, character_maximum_length "
                    "FROM information_schema.columns WHERE table_schema = 'sidekick' "
                    "AND table_name = 'communication_deliveries' "
                    "AND data_type IN ('text', 'jsonb', 'character varying')"
                )
            )
            .tuples()
            .all()
        )

    assert widths == {
        "digest": 64,
        "client_id": 500,
        "outcome": 8,
        "evidence": 16,
        "error_code": 24,
    }


@pytest.mark.integration
def test_a_label_longer_than_its_column_is_refused() -> None:
    for overrides in ({"account_label": "a" * 61}, {"subject": "a" * 201}):
        with _owner() as (connection, owner), pytest.raises(DataError):
            _draft_in(connection, owner, "editing", **overrides)
