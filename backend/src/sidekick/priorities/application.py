"""The priorities use cases: read the board, and change it in a short list of changes.

Reading needs `priorities:read` and writing `priorities:write` (and the read scope, because a write
answers with the board). A link's name is looked up only when the actor may read that kind of
record. An automation runner holds neither scope, so it can neither read nor write the board; for
an automation whose approved spec asks for the priorities, the server puts the compact block in the
run's brief (`sidekick.automations.infrastructure.priorities`).

A write names the version of the board it read and an idempotency key. Nothing here logs or audits
a title or a note: the audit record carries the operation and ids, and a replay record holds ids
and numbers only.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, tzinfo
from typing import Any, Final, cast
from uuid import UUID

from sidekick.priorities.domain import (
    MAX_CHANGES_PER_CALL,
    MAX_HISTORY_ROWS,
    OPS,
    TIER_ORDER,
    Add,
    Applied,
    Board,
    Change,
    Link,
    LinkKind,
    LinkRef,
    LinkStatus,
    Priority,
    Relink,
    Tier,
    apply_changes,
    board_as_of,
    effective_status,
    op_of,
    written_by_of,
)
from sidekick.priorities.persistence import LinkInfo, PriorityTierLookup, SqlPriorityStore
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors import ValidationError
from sidekick.shared.observability import NoopTelemetryAdapter, TelemetryPort
from sidekick.shared.types import UNSET, Actor, Clock, TxSession, new_uuid7, validate_limit

READ_SCOPE: Final = "priorities:read"
WRITE_SCOPE: Final = "priorities:write"
CONTACTS_READ: Final = "contacts:read"
PROJECTS_READ: Final = "projects:read"
TASKS_READ: Final = "tasks:read"
"""The read scope of areas, projects and processes: they are all Work records."""


@dataclass(frozen=True, slots=True)
class LinkView:
    kind: LinkKind
    id: UUID
    label: str | None
    """The record's name; `None` when the actor may not read that kind or it is in the trash."""
    trashed: bool
    status: LinkStatus
    """`verified` only while the owner's confirmation still holds: the entry was not reworded
    since and the record is neither trashed nor archived nor completed."""


@dataclass(frozen=True, slots=True)
class PriorityView:
    priority: Priority
    links: tuple[LinkView, ...]


@dataclass(frozen=True, slots=True)
class BoardView:
    version: int
    reviewed_at: datetime | None
    top: tuple[PriorityView, ...]
    important: tuple[PriorityView, ...]
    not_now: tuple[PriorityView, ...]
    history: tuple[PriorityView, ...] | None = None


@dataclass(frozen=True, slots=True)
class BoardUpkeep:
    """Two counts about how the board is kept, for the one-line insight on Start: no titles."""

    days_since_reviewed: int
    """Whole days since the board was last changed or confirmed."""
    quiet_top: int
    """Top priorities with a confirmed link where no Task the confirmed links reach was completed
    within the quiet window. Zero when the caller may not read Tasks."""


@dataclass(frozen=True, slots=True)
class SavedBoard:
    board: BoardView
    applied: tuple[Applied, ...]


def _read_scope_of(kind: LinkKind) -> str:
    if kind is LinkKind.CONTACT:
        return CONTACTS_READ
    return TASKS_READ if kind is LinkKind.TASK else PROJECTS_READ


def _links_of(changes: Sequence[Change]) -> list[LinkRef]:
    links: list[LinkRef] = []
    for change in changes:
        if isinstance(change, Add | Relink):
            links.extend(change.links)
    return links


def _payload_of(change: Change) -> dict[str, Any]:
    """The change as plain values, for the idempotency fingerprint of the call."""

    values: dict[str, Any] = {"op": op_of(change)}
    for name in change.__dataclass_fields__:
        value: object = getattr(change, name)
        if value is UNSET:
            continue
        values[name] = _plain(value)
    return values


def _plain(value: object) -> object:
    if isinstance(value, LinkRef):
        return {"kind": value.kind.value, "id": str(value.id)}
    if isinstance(value, tuple):
        refs = cast("tuple[LinkRef, ...]", value)
        return [_plain(ref) for ref in refs]
    if isinstance(value, Tier):
        return value.value
    if isinstance(value, UUID):
        return str(value)
    return value


def _record_of(version: int, applied: Sequence[Applied]) -> dict[str, Any]:
    """The replay record: the version reached and what each change did, as ids and numbers."""

    return {
        "version": version,
        "applied": [
            [
                OPS.index(entry.op),
                str(entry.id) if entry.id else None,
                TIER_ORDER.index(entry.tier) if entry.tier else None,
                str(entry.succeeded_by) if entry.succeeded_by else None,
            ]
            for entry in applied
        ],
    }


def _applied_entry(entry: list[Any]) -> Applied:
    op = cast("int", entry[0])
    row_id = cast("str | None", entry[1])
    tier = cast("int | None", entry[2])
    successor = cast("str | None", entry[3])
    return Applied(
        OPS[op],
        UUID(row_id) if row_id else None,
        TIER_ORDER[tier] if tier is not None else None,
        UUID(successor) if successor else None,
    )


def _applied_from(record: dict[str, Any]) -> tuple[Applied, ...]:
    entries = cast("list[list[Any]]", record["applied"])
    return tuple(_applied_entry(entry) for entry in entries)


class PriorityService:
    def __init__(
        self,
        store: SqlPriorityStore,
        clock: Clock,
        telemetry: TelemetryPort | None = None,
    ) -> None:
        self.store = store
        self.clock = clock
        self.telemetry = telemetry or NoopTelemetryAdapter()

    # --- reads ----------------------------------------------------------------------------

    def get_board(
        self, actor: Actor, *, include_history: bool = False, limit: int = MAX_HISTORY_ROWS
    ) -> BoardView:
        """The owner's board, with up to `limit` ended priorities when asked."""

        actor.require(READ_SCOPE)
        validate_limit(limit, maximum=MAX_HISTORY_ROWS)

        def read(session: TxSession) -> BoardView:
            return self._view(session, actor, include_history, limit)

        return self.store.transaction(read)

    def rows_as_of(self, actor: Actor, day: date, zone: tzinfo) -> tuple[Priority, ...]:
        """The priorities in force at the end of `day` in `zone`, best first (history included)."""

        actor.require(READ_SCOPE)
        return self.store.transaction(
            lambda session: board_as_of(self.store.all_rows(session, actor.user_id), day, zone)
        )

    def upkeep(self, actor: Actor, *, now: datetime, quiet_days: int) -> BoardUpkeep | None:
        """How the board is kept as of `now`, or `None` when nothing is ranked.

        A top priority counts as quiet when it has a confirmed link to a record that is alive and
        no Task those links reach was completed in the last `quiet_days` days. The count needs
        `tasks:read`, because it is read from the Tasks.
        """

        actor.require(READ_SCOPE)
        since = now - timedelta(days=quiet_days)

        def read(session: TxSession) -> BoardUpkeep | None:
            board = self.store.read_board(session, actor.user_id)
            if not board.active:
                return None
            reviewed = board.reviewed_at
            idle = max(0, (now - reviewed).days) if reviewed is not None else 0
            quiet = 0
            if TASKS_READ in actor.scopes:
                top = board.tier(Tier.TOP)
                info = self.store.link_info(
                    session, actor.user_id, [link.ref for row in top for link in row.links]
                )
                for row in top:
                    confirmed = [
                        link.ref
                        for link in row.links
                        if (known := info.get(link.ref)) is not None
                        and effective_status(link, live=not known.inactive) == "verified"
                    ]
                    if confirmed and not self.store.completed_since(
                        session, actor.user_id, confirmed, since
                    ):
                        quiet += 1
            return BoardUpkeep(idle, quiet)

        return self.store.transaction(read)

    def tiers_for_tasks(self, actor: Actor, task_ids: Collection[UUID]) -> dict[UUID, Tier]:
        """The tier each Task takes from the board; only the Tasks the board reaches have one.

        Empty, not an error, for a caller without `priorities:read`: the tier is an extra on a
        Task row, and a row never fails because the caller may not read the board.
        """

        if READ_SCOPE not in actor.scopes or not task_ids:
            return {}
        return self.store.transaction(
            lambda session: PriorityTierLookup.for_tasks(session, actor.user_id, task_ids)
        )

    def _view(
        self, session: TxSession, actor: Actor, include_history: bool, limit: int
    ) -> BoardView:
        board = self.store.read_board(session, actor.user_id)
        history = self.store.history(session, actor.user_id, limit) if include_history else None
        return self._build(session, actor, board, history)

    def _build(
        self,
        session: TxSession,
        actor: Actor,
        board: Board,
        history: Sequence[Priority] | None,
    ) -> BoardView:
        rows = [*board.active, *(history or ())]
        wanted = [link.ref for row in rows for link in row.links]
        info: dict[LinkRef, LinkInfo] = (
            self.store.link_info(session, actor.user_id, wanted) if wanted else {}
        )

        def link_view(link: Link) -> LinkView:
            known = info.get(link.ref)
            if known is None or _read_scope_of(link.kind) not in actor.scopes:
                # Without the read scope of the linked room the record's state is not shown
                # either (not its name, not whether it is trashed or done): only the pointer.
                return LinkView(link.kind, link.id, None, False, "unverified")
            return LinkView(
                link.kind,
                link.id,
                known.label,
                known.trashed,
                effective_status(link, live=not known.inactive),
            )

        def view(row: Priority) -> PriorityView:
            return PriorityView(row, tuple(link_view(link) for link in row.links))

        return BoardView(
            version=board.version,
            reviewed_at=board.reviewed_at,
            top=tuple(view(row) for row in board.tier(Tier.TOP)),
            important=tuple(view(row) for row in board.tier(Tier.IMPORTANT)),
            not_now=tuple(view(row) for row in board.tier(Tier.NOT_NOW)),
            history=None if history is None else tuple(view(row) for row in history),
        )

    # --- writes ---------------------------------------------------------------------------

    def set_board(
        self,
        actor: Actor,
        *,
        expected_version: int,
        changes: Sequence[Change],
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> SavedBoard:
        """Change the board in 1 to `MAX_CHANGES_PER_CALL` changes, all or none.

        The call names the version it read; a board that moved on is refused with the version it
        has now. The same key with the same changes answers the first answer again.
        """

        actor.require(WRITE_SCOPE)
        actor.require(READ_SCOPE)
        if not 1 <= len(changes) <= MAX_CHANGES_PER_CALL:
            raise ValidationError(f"a call makes 1 to {MAX_CHANGES_PER_CALL} changes")
        now = self.clock.now()
        written_by = written_by_of(current_change_source())
        # What the owner links in the app is confirmed by doing it; what the assistant links is
        # an assumption until the owner says yes.
        link_status: LinkStatus = "verified" if written_by == "you" else "unverified"
        payload = {
            "expected_version": expected_version,
            "changes": [_payload_of(change) for change in changes],
        }

        def operation(session: TxSession) -> dict[str, Any]:
            board = self.store.lock_board(session, actor.user_id, now)
            self.store.check_version(board, expected_version)
            self.store.ensure_links(session, actor.user_id, _links_of(changes))
            outcome = apply_changes(
                self.store.active_rows(session, actor.user_id),
                changes,
                now=now,
                written_by=written_by,
                new_id=new_uuid7,
                owner_id=actor.user_id,
                link_status=link_status,
            )
            self.store.save_rows(session, actor.user_id, outcome.rows)
            version = self.store.touch_board(session, board, now)
            self._audit(session, actor, outcome.applied, correlation_id)
            return _record_of(version, outcome.applied)

        def run(session: TxSession) -> SavedBoard:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="set_priorities",
                key=idempotency_key,
                payload=payload,
                execute=lambda: operation(session),
                replay=lambda result: result,
            )
            return SavedBoard(self._view(session, actor, False, 0), _applied_from(record))

        return self.store.transaction(run)

    def _audit(
        self,
        session: TxSession,
        actor: Actor,
        applied: Sequence[Applied],
        correlation_id: str | None,
    ) -> None:
        """One audit record per change: its operation and row id, never a title or a note."""

        for entry in applied:
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event=f"priority.{entry.op}",
                outcome="success",
                target_type="priority" if entry.id else "priority_board",
                target_id=entry.id or actor.user_id,
                related_id=entry.succeeded_by,
                correlation_id=correlation_id,
            )
            self.telemetry.count(
                "sidekick.priorities.changes",
                {"kind": entry.op, "outcome": entry.tier.value if entry.tier else "board"},
            )
