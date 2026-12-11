"""A trashed library title is third-party text and says so; other labels and hidden ones do not."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from sidekick.lifecycle import RecordKind, TrashItem
from sidekick.structured.trash import trash_item_record


def _item(kind: RecordKind) -> TrashItem:
    return TrashItem(kind, uuid4(), "A title", datetime(2026, 12, 1, tzinfo=UTC), 1)


@pytest.mark.parametrize(
    ("kind", "scope", "untrusted"),
    [
        (RecordKind.LIBRARY_ITEM, "library:read", True),
        (RecordKind.LIBRARY_PAGE, "library:read", True),
        (RecordKind.TASK, "tasks:read", False),
        (RecordKind.CONTACT, "contacts:read", False),
    ],
)
def test_only_a_library_label_is_marked_untrusted(
    kind: RecordKind, scope: str, untrusted: bool
) -> None:
    shown = trash_item_record(_item(kind), frozenset({scope}))
    assert shown.label == "A title" and shown.untrusted_label is untrusted


def test_a_label_the_caller_may_not_read_is_neither_shown_nor_marked() -> None:
    hidden = trash_item_record(_item(RecordKind.LIBRARY_ITEM), frozenset({"tasks:read"}))
    assert hidden.label is None and hidden.untrusted_label is False
