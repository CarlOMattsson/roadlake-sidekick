"""What an edit that took the owner's approval away changed: the parts, and who came and went.

The room says it to the owner, who approved something else than what now stands. It is a trace for
the app only: it is never exported, and the next approval clears it.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Final, Literal

WithdrawnField = Literal[
    "recipients", "account", "subject", "thread", "body", "attachments", "delivery_mode"
]
WITHDRAWN_FIELDS: Final[tuple[WithdrawnField, ...]] = (
    "recipients",
    "account",
    "subject",
    "thread",
    "body",
    "attachments",
    "delivery_mode",
)
"""The parts of a reply whose change takes an approval away, in the order a reader is told them:
who it goes to, which service and account (and the destination label) it goes through, the
subject, the message it answers, the text, the files that go with it and whether it is sent or
left as a draft."""
WITHDRAWING_UPDATE: Final[Mapping[str, WithdrawnField]] = {
    "recipients": "recipients",
    "provider": "account",
    "account_label": "account",
    "destination_label": "account",
    "subject": "subject",
    "reply_target": "thread",
    "body": "body",
    "attachments": "attachments",
    "delivery_mode": "delivery_mode",
}


@dataclass(frozen=True, slots=True)
class RecipientChange:
    """Recipients added to and removed from a reply, each as written, in the order they came."""

    added: tuple[str, ...] = ()
    removed: tuple[str, ...] = ()


_ADDRESS: Final = re.compile(r"<([^<>\s]+)>\s*$")


def _recipient_key(recipient: str) -> str:
    """The address a recipient goes to, compared without case: `Anna <a@x>` and `a@x` are one."""

    found = _ADDRESS.search(recipient)
    return (found.group(1) if found else recipient).strip().lower()


def net_recipient_change(
    earlier: RecipientChange | None, before: tuple[str, ...], after: tuple[str, ...]
) -> RecipientChange:
    """`earlier` with the move from `before` to `after` laid on top. Who an earlier edit added and
    this one removes (or the other way round) drops out, so the result always compares the
    recipients at the approval with the recipients now."""

    added = list((earlier or RecipientChange()).added)
    removed = list((earlier or RecipientChange()).removed)
    kept_before = {_recipient_key(one) for one in before}
    kept_after = {_recipient_key(one) for one in after}
    for one in after:
        key = _recipient_key(one)
        if key in kept_before:
            continue
        if any(_recipient_key(gone) == key for gone in removed):
            removed = [gone for gone in removed if _recipient_key(gone) != key]
        elif all(_recipient_key(came) != key for came in added):
            added.append(one)
    for one in before:
        key = _recipient_key(one)
        if key in kept_after:
            continue
        if any(_recipient_key(came) == key for came in added):
            added = [came for came in added if _recipient_key(came) != key]
        elif all(_recipient_key(gone) != key for gone in removed):
            removed.append(one)
    return RecipientChange(added=tuple(added), removed=tuple(removed))


def withdrawn_union(
    earlier: Iterable[WithdrawnField], later: Iterable[WithdrawnField]
) -> tuple[WithdrawnField, ...]:
    """The parts named in either trace, each once, in `WITHDRAWN_FIELDS` order."""

    parts = {*earlier, *later}
    return tuple(part for part in WITHDRAWN_FIELDS if part in parts)
