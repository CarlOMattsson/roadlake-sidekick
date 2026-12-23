"""What the idempotency records of Communications writes hash, and what they keep for a retry.

The payload is hashed and never stored, so it may name text, recipients and files. A replay record
holds ids and flags only.
"""

from __future__ import annotations

from enum import Enum
from typing import Any

from sidekick.communications.domain import DraftChange
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.types import UnsetType


def replay_items(result: dict[str, Any]) -> dict[str, Any]:
    return {
        "items": [
            {"id": entry["id"], "created": entry["created"], "changed": entry["changed"]}
            for entry in result["items"]
        ]
    }


def pointer_payload(pointer: ExternalReferenceDetails | UnsetType | None) -> object:
    """The source pointer as the idempotency payload hashes it: identity, title and link."""

    if isinstance(pointer, UnsetType):
        return "<unset>"
    if pointer is None:
        return None
    return {"identity": pointer.identity_fingerprint(), "title": pointer.title, "url": pointer.url}


def destination_payload(change: DraftChange) -> dict[str, object]:
    """The destination fields the change names, as the idempotency payload hashes them. One that is
    not named is left out, so a call without any hashes as it did before they existed."""

    fields: dict[str, object] = {
        "provider": change.provider,
        "account_label": change.account_label,
        "subject": change.subject,
        "delivery_mode": change.delivery_mode,
    }
    named = {name: plain(value) for name, value in fields.items() if not _is_unset(value)}
    if not isinstance(change.recipients, UnsetType):
        named["recipients"] = list(change.recipients)
    if not isinstance(change.attachments, UnsetType):
        named["attachments"] = [attachment.covered for attachment in change.attachments]
    return named


def _is_unset(value: object) -> bool:
    return isinstance(value, UnsetType)


def plain(value: object) -> object:
    """A value as the idempotency payload hashes it: text, numbers and closed words only."""

    if _is_unset(value):
        return "<unset>"
    if isinstance(value, Enum):
        return value.value
    return value if value is None or isinstance(value, bool | int | float | str) else str(value)
