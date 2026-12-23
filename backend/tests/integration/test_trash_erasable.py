"""The trash list says, for each Task, whether permanent removal would take it and why not.

The verdict comes from the rules permanent removal itself uses, so a question like "1 can be
deleted, 1 stays" is true when it is asked. The list carries an enumerated reason, never text.
"""

from datetime import UTC, date, datetime

import pytest
from sqlalchemy import ForeignKeyConstraint

from sidekick.api.app import create_container
from sidekick.contacts.application.models import CreateContactCommand
from sidekick.journal.domain.entry import KeyPoint, KeyPointKind
from sidekick.journal.domain.source import SourceType
from sidekick.lifecycle.application.empty_trash import empty_owner_trash
from sidekick.lifecycle.domain import RecordKind
from sidekick.lifecycle.persistence import TASK_LINK_TABLES
from sidekick.shared.persistence.models import Base
from sidekick.shared.types import Actor
from sidekick.shopping.application.schemas import BatchItem
from sidekick.structured.trash import list_trash_structured
from tests.db import database_factory
from tests.support.settings import make_settings

SCOPES = frozenset(
    {
        "tasks:read",
        "tasks:write",
        "contacts:read",
        "contacts:write",
        "journal:read",
        "journal:write",
        "shopping:read",
        "shopping:write",
    }
)


@pytest.mark.integration
def test_each_trashed_task_says_whether_removal_takes_it_and_the_verdict_holds() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("trash-verdict", "Owner")
    actor = Actor(owner, SCOPES)
    lifecycle = container.lifecycle

    loose = container.tasks.create(actor, title="Loose", idempotency_key="verdict-loose")
    with_step = container.tasks.create(actor, title="With step", idempotency_key="verdict-step")
    container.steps.create_step(actor, with_step.id, title="A step", idempotency_key="verdict-s")
    linked = container.tasks.create(actor, title="Linked", idempotency_key="verdict-linked")
    container.journal_capture.write_entry(
        actor,
        source_type=SourceType.TRANSCRIPT_TEXT,
        journal_date=date(2026, 7, 21),
        occurred_at=datetime(2026, 7, 21, 9, tzinfo=UTC),
        raw_text="Synthetic source text",
        language="sv",
        title="Synthetic entry",
        summary=None,
        key_points=(KeyPoint(KeyPointKind.FACT, "A synthetic fact."),),
        task_ids=(linked.id,),
        idempotency_key="verdict-entry",
    )
    for task in (loose, with_step, linked):
        current = container.tasks.get(actor, task.id)
        lifecycle.trash(
            actor,
            RecordKind.TASK,
            task.id,
            version=current.version,
            idempotency_key=f"trash-{task.id}",
        )

    listed = list_trash_structured(container, actor)
    by_id = {item.id: item for item in listed.items}

    assert (by_id[loose.id].erasable, by_id[loose.id].kept_reason) == (True, None)
    assert (by_id[with_step.id].erasable, by_id[with_step.id].kept_reason) == (
        False,
        "has_descendants",
    )
    assert (by_id[linked.id].erasable, by_id[linked.id].kept_reason) == (False, "linked")
    dumped = listed.model_dump(mode="json")["items"]
    assert {"erasable", "kept_reason"} <= set(dumped[0])

    # What the list promised is what removal then does.
    result = empty_owner_trash(lifecycle, actor, kinds=frozenset({RecordKind.TASK}))
    assert result.removed[RecordKind.TASK] == 1
    assert result.kept[RecordKind.TASK] == 2
    remaining = {item.id for item in list_trash_structured(container, actor).items}
    assert remaining == {with_step.id, linked.id}


@pytest.mark.integration
def test_never_removed_kinds_say_so_and_other_kinds_are_not_judged() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("trash-never", "Owner")
    actor = Actor(owner, SCOPES)
    lifecycle = container.lifecycle
    _, entry = container.journal_capture.write_entry(
        actor,
        source_type=SourceType.TRANSCRIPT_TEXT,
        journal_date=date(2026, 7, 21),
        occurred_at=None,
        raw_text="Synthetic source text",
        language="sv",
        title="Never erased",
        summary=None,
        key_points=(),
        idempotency_key="never-entry",
    )
    contact = container.contacts.create(
        actor, CreateContactCommand(display_name="Somebody"), "never-contact"
    )
    shopping_list = container.shopping.create_list(
        actor, "List", idempotency_key="never-list"
    ).shopping_list
    item = (
        container.shopping.add_items(
            actor,
            shopping_list.id,
            [BatchItem(name="Milk", client_ref="m")],
            idempotency_key="never-item",
        )
        .items[0]
        .item
    )
    for kind, record_id, version in (
        (RecordKind.JOURNAL_ENTRY, entry.id, entry.version),
        (RecordKind.SHOPPING_ITEM, item.id, item.version),
        (RecordKind.CONTACT, contact.id, contact.version),
    ):
        lifecycle.trash(
            actor, kind, record_id, version=version, idempotency_key=f"trash-never-{record_id}"
        )

    by_kind = {item.kind: item for item in list_trash_structured(container, actor).items}

    for kind in ("journal_entry", "shopping_item"):
        assert (by_kind[kind].erasable, by_kind[kind].kept_reason) == (False, "never_removed")
    # A kind the list does not judge makes no promise either way.
    assert (by_kind["contact"].erasable, by_kind["contact"].kept_reason) == (None, None)


def test_every_foreign_key_that_stops_a_task_removal_is_one_the_verdict_checks() -> None:
    """A new table that restricts the deletion of a Task must be added to the verdict's checks."""

    restricting = {
        table.name
        for table in Base.metadata.tables.values()
        for constraint in table.constraints
        if isinstance(constraint, ForeignKeyConstraint)
        and constraint.referred_table.name == "tasks"
        and constraint.ondelete in (None, "RESTRICT", "NO ACTION")
    }

    assert restricting == {row.__tablename__ for row in TASK_LINK_TABLES}
