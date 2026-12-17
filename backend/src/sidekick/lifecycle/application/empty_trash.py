"""Operator sweep that empties the trash through the existing permanent-removal use case.

Run by whoever runs the server (`sidekick-admin empty-trash`; D-031: permanent removal is a server
command, never an MCP tool). It never deletes on its own: every record goes through
`RecordLifecycleService.permanently_remove`, which accepts only a trashed record, checks descendants
first, and writes an audit row. A dry run reads counts only. The result holds counts per record kind
and never a title, text or id.
"""

from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from uuid import UUID

from sidekick.lifecycle.application.service import LIFECYCLE_SCOPES, RecordLifecycleService
from sidekick.lifecycle.domain import RecordKind, TrashItem
from sidekick.shared.errors import ConflictError, NotFoundError, ValidationError
from sidekick.shared.types import Actor

#: Children before parents, so a trashed parent whose descendants are trashed too goes in one run.
REMOVAL_ORDER: tuple[RecordKind, ...] = (
    RecordKind.ACTION,
    RecordKind.STEP,
    RecordKind.TASK,
    RecordKind.PROCESS,
    RecordKind.PROJECT,
    RecordKind.DOMAIN,
    RecordKind.JOURNAL_SOURCE,
    RecordKind.CONTACT,
    RecordKind.JOURNAL_ATTACHMENT,
    RecordKind.COMMUNICATION_ITEM,
    RecordKind.LIBRARY_ITEM,
    RecordKind.LIBRARY_PAGE,
)
#: The application role holds no DELETE on the shopping or Journal entry tables (a Journal entry is
#: never erased by the runtime), so these are never removed here; the sweep counts them as kept.
#: The photos of a trashed entry are erased, though: see `_sweep_entry_photos`.
NOT_REMOVABLE: frozenset[RecordKind] = frozenset(
    {RecordKind.SHOPPING_ITEM, RecordKind.JOURNAL_ENTRY}
)

_PAGE = 100


@dataclass(frozen=True, slots=True)
class ExpectedTrashItem:
    """One trashed record the caller saw: its id and the version of its trash record."""

    id: UUID
    version: int


@dataclass(slots=True)
class EmptyTrashResult:
    """Counts per record kind; `removed` and `kept` are filled only by a real removal."""

    matched: Counter[RecordKind] = field(default_factory=Counter[RecordKind])
    removed: Counter[RecordKind] = field(default_factory=Counter[RecordKind])
    kept: Counter[RecordKind] = field(default_factory=Counter[RecordKind])


def empty_trash(
    lifecycle: RecordLifecycleService,
    *,
    remove: bool,
    older_than: timedelta | None = None,
    correlation_id: str | None = None,
) -> EmptyTrashResult:
    """Count (`remove=False`) or permanently remove every owner's trashed records.

    `older_than` keeps records trashed more recently than that. A record the removal rules refuse
    (it still has descendants or links, or it is a shopping item or a Journal entry) is counted as
    kept, not forced.
    Safe to run again: removed records are gone, and a record trashed or restored meanwhile is
    judged by its own version.
    """

    cutoff = None if older_than is None else lifecycle.clock.now() - older_than
    result = EmptyTrashResult()
    owner_ids = lifecycle.store.transaction(lifecycle.store.list_trash_owner_ids)
    for owner_id in owner_ids:
        _sweep_owner(
            lifecycle,
            Actor(owner_id, LIFECYCLE_SCOPES),
            result,
            remove=remove,
            kinds=None,
            cutoff=cutoff,
            correlation_id=correlation_id,
        )
    return result


def empty_owner_trash(
    lifecycle: RecordLifecycleService,
    actor: Actor,
    *,
    kinds: frozenset[RecordKind],
    expected: Collection[ExpectedTrashItem] | None = None,
    correlation_id: str | None = None,
) -> EmptyTrashResult:
    """Permanently remove one owner's trashed records of `kinds`, as the actor's scopes allow.

    The caller names the kinds and holds the scopes (`tasks:read` and `tasks:write` for Tasks); a
    record the removal rules refuse is counted as kept, exactly as in the operator sweep.

    `expected` is the list the caller saw (id and trash version of each record). When given, nothing
    is removed unless the owner's removable trash of `kinds` matches it exactly: a record added,
    restored or changed since is a `ConflictError` with reason `trash_changed`, raised before any
    removal. Without it the whole trash is emptied, as before.
    """

    result = EmptyTrashResult()
    _sweep_owner(
        lifecycle,
        actor,
        result,
        remove=True,
        kinds=kinds,
        cutoff=None,
        expected=expected,
        correlation_id=correlation_id,
    )
    return result


def _sweep_owner(
    lifecycle: RecordLifecycleService,
    actor: Actor,
    result: EmptyTrashResult,
    *,
    remove: bool,
    kinds: frozenset[RecordKind] | None,
    cutoff: datetime | None,
    correlation_id: str | None,
    expected: Collection[ExpectedTrashItem] | None = None,
) -> None:
    items = _trashed_items(lifecycle, actor, kinds, cutoff)
    if expected is not None:
        _require_expected(items, expected)
    covered = _sweep_entry_photos(
        lifecycle, actor, items, result, remove=remove, kinds=kinds, correlation_id=correlation_id
    )
    for item in _ordered(items):
        if item.kind is RecordKind.JOURNAL_ATTACHMENT and item.id in covered:
            continue  # went with its entry, and is counted there
        result.matched[item.kind] += 1
        if not remove:
            continue
        if item.kind in NOT_REMOVABLE or not _remove(
            lifecycle, actor, item, correlation_id=correlation_id
        ):
            result.kept[item.kind] += 1
        else:
            result.removed[item.kind] += 1


def _require_expected(items: Iterable[TrashItem], expected: Collection[ExpectedTrashItem]) -> None:
    """Refuse, before anything is removed, when the removable trash is not what the caller saw."""

    current = {
        ExpectedTrashItem(item.id, item.version) for item in items if item.kind not in NOT_REMOVABLE
    }
    if current != set(expected):
        raise ConflictError("the trash changed since it was listed", reason="trash_changed")


def _sweep_entry_photos(
    lifecycle: RecordLifecycleService,
    actor: Actor,
    items: Iterable[TrashItem],
    result: EmptyTrashResult,
    *,
    remove: bool,
    kinds: frozenset[RecordKind] | None,
    correlation_id: str | None,
) -> set[UUID]:
    """Count or erase the photos of the trashed entries; the ids of the photos they cover.

    A Journal entry is never erased by the runtime, but its photos are: they are the one part of an
    entry that can leave. The entry row stays.
    """

    if kinds is not None and RecordKind.JOURNAL_ATTACHMENT not in kinds:
        return set()
    covered: set[UUID] = set()
    for entry in (item for item in items if item.kind is RecordKind.JOURNAL_ENTRY):
        photo_ids = lifecycle.entry_photo_ids(actor, entry.id)
        covered.update(photo_ids)
        result.matched[RecordKind.JOURNAL_ATTACHMENT] += len(photo_ids)
        if remove and photo_ids:
            erased = lifecycle.erase_entry_photos(
                actor,
                entry.id,
                idempotency_key=f"empty-trash-photos-{entry.id}-{entry.version}",
                correlation_id=correlation_id,
            )
            result.removed[RecordKind.JOURNAL_ATTACHMENT] += erased
    return covered


def _trashed_items(
    lifecycle: RecordLifecycleService,
    actor: Actor,
    kinds: frozenset[RecordKind] | None,
    cutoff: datetime | None,
) -> list[TrashItem]:
    """The owner's whole trash, read before any removal so paging never shifts under it."""

    items: list[TrashItem] = []
    cursor: str | None = None
    while True:
        page = lifecycle.list_trash(actor, limit=_PAGE, within=kinds, cursor=cursor)
        items.extend(
            item
            for item in page.items
            if cutoff is None or (item.trashed_at is not None and item.trashed_at <= cutoff)
        )
        if page.next_cursor is None:
            return items
        cursor = page.next_cursor


def _ordered(items: Iterable[TrashItem]) -> list[TrashItem]:
    rank = {kind: position for position, kind in enumerate((*REMOVAL_ORDER, *NOT_REMOVABLE))}
    return sorted(items, key=lambda item: rank[item.kind])


def _remove(
    lifecycle: RecordLifecycleService,
    actor: Actor,
    item: TrashItem,
    *,
    correlation_id: str | None,
) -> bool:
    try:
        lifecycle.permanently_remove(
            actor,
            item.kind,
            item.id,
            version=item.version,
            idempotency_key=f"empty-trash-{item.id}-{item.version}",
            correlation_id=correlation_id,
        )
    except (ConflictError, ValidationError, NotFoundError):
        return False
    return True
