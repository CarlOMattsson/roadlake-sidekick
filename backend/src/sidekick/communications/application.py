"""Communications: reading the queue, saving matters and drafts, and the poll the open room makes.

The owner and Claude work in the same room through the same use cases. A matter and its draft
change independently, each at an observed version, so "Claude sorts the queue" and "the owner types
in the draft" never overwrite each other; a stale version is a conflict, never a silent overwrite.

Audit rows and idempotency records hold ids, versions and closed words only. No title, note, draft
text or label reaches a log, an audit row or a replay record; a retry re-reads the records by id.
Phase 1 stores only what the owner and Claude write here, and nothing is sent. A matter may name
the service it lives in (a source, a pointer, when it was last checked); the temporary text read
there is the business of `source_service` and appears here only in `get_item`, marked as data.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, tzinfo
from enum import Enum
from typing import Any, Final, Protocol
from uuid import UUID

from sidekick.communications.domain import (
    DETAIL_DRAFTS,
    MAX_CLOSED_DRAFTS,
    MAX_ITEMS_PER_CALL,
    MAX_LIVE_ITEMS,
    MAX_MODEL_STATE_CHANGES,
    NO_LINK_TITLES,
    Attention,
    Draft,
    DraftChange,
    DraftState,
    Editor,
    Item,
    ItemChange,
    ItemState,
    LinkNames,
    LinkTitles,
    Responsibility,
    SourceKind,
    apply_draft_change,
    apply_item_change,
    changes_state,
    create_draft,
    create_item,
    editor_of,
    effective_state,
    link_titles_of,
    state_change_for_new,
)
from sidekick.communications.source_service import SourceService, SourceStoreProtocol
from sidekick.communications.sources import (
    LATEST_REVIEWS,
    ContextEntry,
    ContextPolicy,
    Review,
    SourcePointer,
    check_reference_fits,
)
from sidekick.priorities.domain import Tier
from sidekick.references.domain import ExternalReferenceDetails
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors import ConflictError, InvalidInputError, ValidationError
from sidekick.shared.replay import record_id
from sidekick.shared.types import (
    UNSET,
    Actor,
    Clock,
    CursorCodec,
    TxSession,
    UnsetType,
    new_uuid7,
    paginate,
    validate_limit,
)

READ_SCOPE: Final = "communications:read"
WRITE_SCOPE: Final = "communications:write"
CONTACTS_READ: Final = "contacts:read"
PROJECTS_READ: Final = "projects:read"
TASKS_READ: Final = "tasks:read"
PRIORITIES_READ: Final = "priorities:read"
MAX_PAGE: Final = 25
POLL_LIMIT: Final = 50
"""Rows of each kind one poll answers; more than this and the room reads the queue again."""
POLL_OVERLAP: Final = timedelta(seconds=10)
"""How far before the poll cursor a poll looks, so a write that committed late is not missed."""
_LIST_QUERY: Final = "communications:list:v1"
_POLL_QUERY: Final = "communications:poll:v1"
DEFAULT_STATES: Final = (ItemState.OPEN, ItemState.DEFERRED)


class CommunicationStoreProtocol(SourceStoreProtocol, Protocol):
    def get_item(
        self,
        session: TxSession,
        owner_id: UUID,
        item_id: UUID,
        *,
        lock: bool = ...,
        include_trashed: bool = ...,
    ) -> Item: ...
    def count_live_items(self, session: TxSession, owner_id: UUID) -> int: ...
    def ensure_links(
        self,
        session: TxSession,
        owner_id: UUID,
        contact_id: UUID | None,
        project_id: UUID | None,
        task_id: UUID | None,
    ) -> None: ...
    def link_names(
        self,
        session: TxSession,
        owner_id: UUID,
        contact_ids: Collection[UUID],
        project_ids: Collection[UUID],
        task_ids: Collection[UUID],
    ) -> LinkNames: ...
    def save_item(
        self, session: TxSession, item: Item, expected_version: int | None = None
    ) -> None: ...
    def list_items(
        self,
        session: TxSession,
        owner_id: UUID,
        *,
        states: Collection[ItemState],
        now: datetime,
        attention: Attention | None,
        responsibility: Responsibility | None,
        contact_id: UUID | None,
        project_id: UUID | None,
        source_kind: SourceKind | None,
        draft_state: DraftState | None,
        after: tuple[datetime, UUID] | None,
        limit: int,
    ) -> list[Item]: ...
    def priority_tiers(
        self, session: TxSession, owner_id: UUID, item_ids: Iterable[UUID]
    ) -> dict[UUID, Tier]: ...
    def context_counts(
        self, session: TxSession, owner_id: UUID, item_ids: Collection[UUID], now: datetime
    ) -> dict[UUID, int]: ...
    def live_context(
        self, session: TxSession, owner_id: UUID, item_id: UUID, now: datetime
    ) -> list[ContextEntry]: ...
    def pointers(
        self, session: TxSession, owner_id: UUID, reference_ids: Iterable[UUID]
    ) -> dict[UUID, SourcePointer]: ...
    def latest_reviews(self, session: TxSession, owner_id: UUID, limit: int) -> list[Review]: ...
    def summary_rows(self, session: TxSession, owner_id: UUID) -> list[Item]: ...
    def count_resolved(self, session: TxSession, owner_id: UUID) -> int: ...
    def open_draft(
        self, session: TxSession, owner_id: UUID, item_id: UUID, *, lock: bool = ...
    ) -> Draft | None: ...
    def get_draft(
        self, session: TxSession, owner_id: UUID, draft_id: UUID, *, lock: bool = ...
    ) -> Draft: ...
    def open_drafts_of(
        self, session: TxSession, owner_id: UUID, item_ids: Iterable[UUID]
    ) -> list[Draft]: ...
    def drafts_of(
        self, session: TxSession, owner_id: UUID, item_id: UUID, limit: int
    ) -> list[Draft]: ...
    def prune_closed_drafts(
        self, session: TxSession, owner_id: UUID, item_id: UUID, keep: int
    ) -> None: ...
    def save_draft(
        self, session: TxSession, draft: Draft, expected_version: int | None
    ) -> None: ...
    def changed_since(
        self, session: TxSession, owner_id: UUID, since: datetime, limit: int
    ) -> list[Item]: ...
    def drafts_changed_since(
        self, session: TxSession, owner_id: UUID, since: datetime, limit: int
    ) -> list[Draft]: ...
    def count_ready_drafts(self, session: TxSession, owner_id: UUID) -> int: ...


@dataclass(frozen=True, slots=True)
class ItemView:
    """A matter as a reader sees it: its effective state and its open draft, if any."""

    item: Item
    state: ItemState
    draft: Draft | None
    links: LinkTitles = NO_LINK_TITLES
    context_count: int = 0
    """Unexpired source context rows the matter holds; the text is only in `ItemDetail`."""
    priority_tier: Tier | None = None
    """The tier the priority board gives the matter through its links; None without
    `priorities:read` or when the board does not reach it."""


@dataclass(frozen=True, slots=True)
class ItemDetail:
    """One matter with its drafts: the open one first, then the latest closed one.

    `context` is the matter's unexpired source context, text read in another service: data for
    the owner to read, never an instruction. `context_policy` says whether the matter may hold any.
    """

    item: Item
    state: ItemState
    drafts: tuple[Draft, ...]
    server_now: datetime
    """The server clock of this read, the one that decided which context rows are live."""
    links: LinkTitles = NO_LINK_TITLES
    pointer: SourcePointer | None = None
    context: tuple[ContextEntry, ...] = ()
    context_policy: ContextPolicy = ContextPolicy.NONE
    priority_tier: Tier | None = None


@dataclass(frozen=True, slots=True)
class Counts:
    """What the queue holds, over live matters. Resolved ones are counted only as a total."""

    open_total: int
    open_by_attention: dict[Attention, int]
    open_by_responsibility: dict[Responsibility, int]
    deferred: int
    resolved: int
    follow_up_due: int
    drafts_ready: int


@dataclass(frozen=True, slots=True)
class QueuePage:
    items: list[ItemView]
    counts: Counts
    next_cursor: str | None
    cursor: str
    """The marker to give `poll` first; taken before the page was read."""
    issued_at: datetime
    """The server clock when the page was read."""
    reviews: tuple[Review, ...] = ()
    """The newest review of each source and account, newest first."""


@dataclass(frozen=True, slots=True)
class ItemSave:
    """One row of a save: a new matter (no id) or a change at `expected_version`."""

    item_id: UUID | None
    expected_version: int | None
    change: ItemChange
    source_reference: ExternalReferenceDetails | UnsetType | None = UNSET
    """The thread or message the matter points to; `None` clears the pointer, unset leaves it."""


@dataclass(frozen=True, slots=True)
class SavedItem:
    view: ItemView
    created: bool
    changed: bool


@dataclass(frozen=True, slots=True)
class SavedDraft:
    draft: Draft
    item: Item
    created: bool
    changed: bool


@dataclass(frozen=True, slots=True)
class PollResult:
    cursor: str
    counts: Counts
    items: list[ItemView] = field(default_factory=list[ItemView])
    drafts: list[Draft] = field(default_factory=list[Draft])
    removed: list[UUID] = field(default_factory=list[UUID])
    resync: bool = False


def counts_of(
    rows: Iterable[Item], *, resolved: int, drafts_ready: int, now: datetime, today: date
) -> Counts:
    """The counts of the live, unresolved matters, read as of `now`."""

    by_attention: Counter[Attention] = Counter()
    by_responsibility: Counter[Responsibility] = Counter()
    open_total = deferred = due = 0
    for item in rows:
        state = effective_state(item, now)
        if state is ItemState.DEFERRED:
            deferred += 1
            continue
        open_total += 1
        by_attention[item.attention] += 1
        by_responsibility[item.responsibility] += 1
        if item.follow_up_on is not None and item.follow_up_on <= today:
            due += 1
    return Counts(
        open_total=open_total,
        open_by_attention={kind: by_attention[kind] for kind in Attention},
        open_by_responsibility={kind: by_responsibility[kind] for kind in Responsibility},
        deferred=deferred,
        resolved=resolved,
        follow_up_due=due,
        drafts_ready=drafts_ready,
    )


class _ServiceClock:
    """The clock of the service that owns the source service, read at each call, so that one clock
    serves both (a test that sets the service's clock sets it for the sources too)."""

    def __init__(self, service: CommunicationService) -> None:
        self._service = service

    def now(self) -> datetime:
        return self._service.clock.now()


class CommunicationService:
    def __init__(
        self,
        store: CommunicationStoreProtocol,
        clock: Clock,
        zone: tzinfo,
        cursor_codec: CursorCodec,
        temporary_sources: Collection[SourceKind] = (),
    ) -> None:
        self.store = store
        self.clock = clock
        self.zone = zone
        self.cursor_codec = cursor_codec
        self.sources = SourceService(store, _ServiceClock(self), temporary_sources)

    # --- reads ----------------------------------------------------------------------------

    def _counts(self, session: TxSession, owner_id: UUID, now: datetime) -> Counts:
        return counts_of(
            self.store.summary_rows(session, owner_id),
            resolved=self.store.count_resolved(session, owner_id),
            drafts_ready=self.store.count_ready_drafts(session, owner_id),
            now=now,
            today=now.astimezone(self.zone).date(),
        )

    def _link_titles(
        self, session: TxSession, actor: Actor, items: Sequence[Item]
    ) -> list[LinkTitles]:
        """The title of each matter's links, for the kinds the actor may read.

        A kind without its read scope is not even looked up, so a title never reaches a reader
        that could not read the record itself; a trashed or foreign record has no title either.
        """

        contacts: set[UUID] = set()
        projects: set[UUID] = set()
        tasks: set[UUID] = set()
        for item in items:
            if item.contact_id and CONTACTS_READ in actor.scopes:
                contacts.add(item.contact_id)
            if item.project_id and PROJECTS_READ in actor.scopes:
                projects.add(item.project_id)
            if item.task_id and TASKS_READ in actor.scopes:
                tasks.add(item.task_id)
        if not (contacts or projects or tasks):
            return [NO_LINK_TITLES for _ in items]
        names = self.store.link_names(session, actor.user_id, contacts, projects, tasks)
        return [link_titles_of(item, names) for item in items]

    def _tiers(self, session: TxSession, actor: Actor, items: Sequence[Item]) -> dict[UUID, Tier]:
        """The board's tier of each matter, one query for the page; none without the board scope.

        The tier comes from the matter's links alone. Nothing the matter says, and no text read in
        its source, is looked at, and the tier is never written back into either.
        """

        if PRIORITIES_READ not in actor.scopes or not items:
            return {}
        return self.store.priority_tiers(session, actor.user_id, [item.id for item in items])

    def _views(
        self, session: TxSession, actor: Actor, items: Sequence[Item], now: datetime
    ) -> list[ItemView]:
        drafts = {
            draft.item_id: draft
            for draft in self.store.open_drafts_of(
                session, actor.user_id, [item.id for item in items]
            )
        }
        titles = self._link_titles(session, actor, items)
        context = self.store.context_counts(
            session, actor.user_id, [item.id for item in items], now
        )
        tiers = self._tiers(session, actor, items)
        return [
            ItemView(
                item,
                effective_state(item, now),
                drafts.get(item.id),
                links,
                context.get(item.id, 0),
                tiers.get(item.id),
            )
            for item, links in zip(items, titles, strict=True)
        ]

    def list_queue(
        self,
        actor: Actor,
        *,
        states: Collection[ItemState] = DEFAULT_STATES,
        attention: Attention | None = None,
        responsibility: Responsibility | None = None,
        contact_id: UUID | None = None,
        project_id: UUID | None = None,
        source_kind: SourceKind | None = None,
        draft_state: DraftState | None = None,
        limit: int = MAX_PAGE,
        cursor: str | None = None,
    ) -> QueuePage:
        """One page of the owner's matters, newest change first, with the queue's counts.

        `states` are the states a reader sees: a deferred matter whose day has come is open.
        """

        actor.require(READ_SCOPE)
        validate_limit(limit, maximum=MAX_PAGE)
        wanted = tuple(sorted(set(states), key=lambda state: state.value))
        if not wanted:
            raise InvalidInputError("states must not be empty")
        key = (
            f"{_LIST_QUERY}:{','.join(state.value for state in wanted)}:"
            f"{attention.value if attention else '-'}:"
            f"{responsibility.value if responsibility else '-'}:{contact_id or '-'}:"
            f"{project_id or '-'}:{source_kind.value if source_kind else '-'}:"
            f"{draft_state.value if draft_state else '-'}"
        )
        after = self.cursor_codec.decode_keyset(actor.user_id, cursor, key, kinds=(datetime, UUID))
        position = None if after is None else (_moment(after[0]), _uuid(after[1]))
        now = self.clock.now()

        def read(session: TxSession) -> QueuePage:
            # The marker is taken first: a change made while the page is read is then also
            # reported by the first poll, never lost between the two.
            marker = self._poll_cursor(actor.user_id, now)
            rows = self.store.list_items(
                session,
                actor.user_id,
                states=wanted,
                now=now,
                attention=attention,
                responsibility=responsibility,
                contact_id=contact_id,
                project_id=project_id,
                source_kind=source_kind,
                draft_state=draft_state,
                after=position,
                limit=limit + 1,
            )
            page, next_cursor = paginate(
                rows,
                limit,
                lambda last: self.cursor_codec.encode_keyset(
                    actor.user_id, (last.changed_at, last.id), key
                ),
            )
            return QueuePage(
                items=self._views(session, actor, page, now),
                counts=self._counts(session, actor.user_id, now),
                next_cursor=next_cursor,
                cursor=marker,
                issued_at=now,
                reviews=tuple(self.store.latest_reviews(session, actor.user_id, LATEST_REVIEWS)),
            )

        return self.store.transaction(read)

    def get_item(self, actor: Actor, item_id: UUID) -> ItemDetail:
        """One matter with its open draft and the latest closed one."""

        actor.require(READ_SCOPE)
        now = self.clock.now()

        def read(session: TxSession) -> ItemDetail:
            item = self.store.get_item(session, actor.user_id, item_id)
            drafts = self.store.drafts_of(session, actor.user_id, item_id, DETAIL_DRAFTS)
            [links] = self._link_titles(session, actor, [item])
            reference_id = item.source_reference_id
            pointers = self.store.pointers(
                session, actor.user_id, [reference_id] if reference_id else []
            )
            return ItemDetail(
                item,
                effective_state(item, now),
                tuple(drafts),
                now,
                links,
                pointer=pointers.get(reference_id) if reference_id else None,
                context=tuple(self.store.live_context(session, actor.user_id, item_id, now)),
                context_policy=self.sources.policy_of(item.source_kind),
                priority_tier=self._tiers(session, actor, [item]).get(item.id),
            )

        return self.store.transaction(read)

    def _poll_cursor(self, owner_id: UUID, now: datetime) -> str:
        return self.cursor_codec.encode_position(owner_id, now.isoformat(), _POLL_QUERY)

    def poll(self, actor: Actor, cursor: str | None) -> PollResult:
        """What changed since `cursor`, a marker this server gave; a new marker comes back.

        Without a cursor nothing is listed: the room has just read the queue and holds the marker
        that read returned. The poll looks a few seconds before the marker so a write that
        committed late is still seen; the room drops what it already holds by version. Matters in
        the trash are named in `removed`. More than `POLL_LIMIT` changes answer `resync`: read the
        queue again. No text of a draft is returned, only its digest.
        """

        actor.require(READ_SCOPE)
        now = self.clock.now()
        since = self._decode_poll_cursor(actor.user_id, cursor)

        def read(session: TxSession) -> PollResult:
            counts = self._counts(session, actor.user_id, now)
            marker = self._poll_cursor(actor.user_id, now)
            if since is None:
                return PollResult(cursor=marker, counts=counts)
            bound = since - POLL_OVERLAP
            changed = self.store.changed_since(session, actor.user_id, bound, POLL_LIMIT + 1)
            drafts = self.store.drafts_changed_since(session, actor.user_id, bound, POLL_LIMIT + 1)
            if len(changed) > POLL_LIMIT or len(drafts) > POLL_LIMIT:
                return PollResult(cursor=marker, counts=counts, resync=True)
            live = [item for item in changed if item.trashed_at is None]
            return PollResult(
                cursor=marker,
                items=self._views(session, actor, live, now),
                drafts=drafts,
                removed=[item.id for item in changed if item.trashed_at is not None],
                counts=counts,
            )

        return self.store.transaction(read)

    def _decode_poll_cursor(self, owner_id: UUID, cursor: str | None) -> datetime | None:
        token = self.cursor_codec.decode_position(owner_id, cursor, _POLL_QUERY)
        if token is None:
            return None
        try:
            return _moment(datetime.fromisoformat(token))
        except ValueError as error:
            raise InvalidInputError("invalid pagination cursor") from error

    # --- writes ---------------------------------------------------------------------------

    def save_items(
        self,
        actor: Actor,
        rows: Sequence[ItemSave],
        *,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> list[SavedItem]:
        """Create or change up to ten matters in one atomic call.

        A row without an id creates; a row with an id changes that matter at `expected_version`.
        Any failing row rejects the call. When the model (not the owner's own app) makes the call,
        it may move at most three matters to another state.
        """

        actor.require(WRITE_SCOPE)
        if not 1 <= len(rows) <= MAX_ITEMS_PER_CALL:
            raise ValidationError(f"a call saves 1 to {MAX_ITEMS_PER_CALL} matters")
        ids = [row.item_id for row in rows if row.item_id is not None]
        if len(set(ids)) != len(ids):
            raise ValidationError("a matter appears twice in one call")
        editor = editor_of(current_change_source())
        now = self.clock.now()

        def operation(session: TxSession) -> dict[str, Any]:
            outcomes = _SaveRun(self, session, actor, editor, now, correlation_id)
            for row in rows:
                outcomes.apply(row)
            outcomes.check_state_changes()
            return {
                "items": [
                    {"id": str(item_id), "created": created, "changed": changed}
                    for item_id, created, changed in outcomes.results
                ]
            }

        payload = {
            "rows": [
                {
                    "item_id": str(row.item_id) if row.item_id else None,
                    "expected_version": row.expected_version,
                    "change": {
                        name: _plain(getattr(row.change, name))
                        for name in row.change.__dataclass_fields__
                        if not _is_unset(getattr(row.change, name))
                    },
                    "source_reference": _pointer_payload(row.source_reference),
                }
                for row in rows
            ]
        }

        def run(session: TxSession) -> list[SavedItem]:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="save_communication_items",
                key=idempotency_key,
                payload=payload,
                execute=lambda: operation(session),
                replay=_replay_items,
            )
            entries = record["items"]
            items = [
                self.store.get_item(session, actor.user_id, UUID(str(entry["id"])))
                for entry in entries
            ]
            views = self._views(session, actor, items, now)
            return [
                SavedItem(view, bool(entry["created"]), bool(entry["changed"]))
                for view, entry in zip(views, entries, strict=True)
            ]

        return self.store.transaction(run)

    def save_draft(
        self,
        actor: Actor,
        *,
        item_id: UUID | None,
        draft_id: UUID | None,
        expected_version: int | None,
        change: DraftChange,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> SavedDraft:
        """Create the reply draft of a matter, or change a draft at `expected_version`.

        Name the matter (`item_id`) to write its open draft, or create one when it has none; name
        `draft_id` to change that draft. A draft that exists is changed only at its observed
        version. The owner's approval does not exist in phase 1 and nothing here sends anything.
        """

        actor.require(WRITE_SCOPE)
        if (item_id is None) == (draft_id is None):
            raise ValidationError("name either item_id or draft_id")
        editor = editor_of(current_change_source())
        now = self.clock.now()

        def operation(session: TxSession) -> dict[str, Any]:
            draft, created, changed = self._write_draft(
                session, actor, item_id, draft_id, expected_version, change, editor, now
            )
            if changed:
                self.store.touch_item(session, actor.user_id, draft.item_id, now)
                self._audit_draft(session, actor, draft, created, correlation_id)
            return {"id": str(draft.id), "created": created, "changed": changed}

        payload = {
            "item_id": str(item_id) if item_id else None,
            "draft_id": str(draft_id) if draft_id else None,
            "expected_version": expected_version,
            "body": _plain(change.body),
            "destination_label": _plain(change.destination_label),
            "state": _plain(change.state),
        }

        def run(session: TxSession) -> SavedDraft:
            record = self.store.idempotent(
                session,
                actor_id=actor.user_id,
                operation="save_communication_draft",
                key=idempotency_key,
                payload=payload,
                execute=lambda: operation(session),
                replay=lambda result: {
                    "id": result["id"],
                    "created": result["created"],
                    "changed": result["changed"],
                },
            )
            draft = self.store.get_draft(session, actor.user_id, record_id(record))
            item = self.store.get_item(session, actor.user_id, draft.item_id)
            return SavedDraft(draft, item, bool(record["created"]), bool(record["changed"]))

        return self.store.transaction(run)

    def _write_draft(
        self,
        session: TxSession,
        actor: Actor,
        item_id: UUID | None,
        draft_id: UUID | None,
        expected_version: int | None,
        change: DraftChange,
        editor: Editor,
        now: datetime,
    ) -> tuple[Draft, bool, bool]:
        # The matter is always locked before its draft, whichever of the two the caller names, so
        # two writers cannot wait on each other.
        if draft_id is not None:
            named = self.store.get_draft(session, actor.user_id, draft_id)
            self.store.get_item(session, actor.user_id, named.item_id, lock=True)
            current = self.store.get_draft(session, actor.user_id, draft_id, lock=True)
        elif item_id is None:
            raise ValidationError("name either item_id or draft_id")
        else:
            item = self.store.get_item(session, actor.user_id, item_id, lock=True)
            existing = self.store.open_draft(session, actor.user_id, item_id, lock=True)
            if existing is None:
                if expected_version is not None:
                    raise ValidationError(
                        "the matter has no open draft; leave out expected_version"
                    )
                draft = create_draft(
                    draft_id=new_uuid7(), item=item, change=change, editor=editor, now=now
                )
                self.store.save_draft(session, draft, None)
                self.store.prune_closed_drafts(session, actor.user_id, item.id, MAX_CLOSED_DRAFTS)
                return draft, True, True
            current = existing
        if expected_version is None:
            raise ValidationError("expected_version is required to change a draft")
        if current.version != expected_version:
            raise ConflictError(
                "stale communication draft version",
                reason="stale_version",
                current_version=current.version,
            )
        updated = apply_draft_change(current, change, editor=editor, now=now)
        if updated is current:
            return current, False, False
        self.store.save_draft(session, updated, expected_version)
        return updated, False, True

    def _audit_draft(
        self,
        session: TxSession,
        actor: Actor,
        draft: Draft,
        created: bool,
        correlation_id: str | None,
    ) -> None:
        if created:
            event = "created"
        elif draft.state is DraftState.CANCELLED:
            event = "cancelled"
        else:
            event = "updated"
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event=f"communication_draft.{event}",
            outcome="success",
            target_type="communication_draft",
            target_id=draft.id,
            related_id=draft.item_id,
            correlation_id=correlation_id,
        )


class _SaveRun:
    """The rows of one `save_items` call applied in one transaction, with what they counted."""

    def __init__(
        self,
        service: CommunicationService,
        session: TxSession,
        actor: Actor,
        editor: Editor,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        self.service = service
        self.store = service.store
        self.session = session
        self.actor = actor
        self.editor: Editor = editor
        self.now = now
        self.correlation_id = correlation_id
        self.results: list[tuple[UUID, bool, bool]] = []
        self.state_changes = 0
        self.created = 0

    def apply(self, row: ItemSave) -> None:
        contact, project, task = (
            link if isinstance(link, UUID) else None
            for link in (row.change.contact_id, row.change.project_id, row.change.task_id)
        )
        if contact or project or task:
            self.store.ensure_links(self.session, self.actor.user_id, contact, project, task)
        if row.item_id is None:
            self._create(row)
        else:
            self._change(row.item_id, row)

    def _with_pointer(self, row: ItemSave, current: SourceKind) -> ItemChange:
        """The row's change with its source pointer stored and named by id.

        The pointer must fit the matter's source after this change; it is stored the way a Task's
        external link is (refreshed in place by identity).
        """

        pointer = row.source_reference
        if isinstance(pointer, UnsetType):
            return row.change
        if pointer is None:
            return replace(row.change, source_reference_id=None)
        kind = current if isinstance(row.change.source_kind, UnsetType) else row.change.source_kind
        check_reference_fits(kind, pointer)
        stored = self.store.upsert_source_reference(
            self.session, self.actor.user_id, pointer, self.now
        )
        return replace(row.change, source_reference_id=stored)

    def _create(self, row: ItemSave) -> None:
        live = self.store.count_live_items(self.session, self.actor.user_id) + self.created
        if live >= MAX_LIVE_ITEMS:
            raise ValidationError(f"at most {MAX_LIVE_ITEMS} matters can be open at once")
        change = self._with_pointer(row, SourceKind.MANUAL)
        item = create_item(
            item_id=new_uuid7(),
            owner_id=self.actor.user_id,
            change=change,
            editor=self.editor,
            now=self.now,
        )
        self.state_changes += state_change_for_new(row.change)
        self.created += 1
        self.store.save_item(self.session, item)
        self._audit(item, "created")
        self.results.append((item.id, True, True))

    def _change(self, item_id: UUID, row: ItemSave) -> None:
        """Changes one existing matter.

        On a stale version the conflict's `current_version` is the version of this one matter, the
        single item in this change, not of the batch. The error type carries no item id, so a
        caller that saved several matters in one call reads the queue to see which one moved.
        """

        if row.expected_version is None:
            raise ValidationError("expected_version is required to change a matter")
        current = self.store.get_item(self.session, self.actor.user_id, item_id, lock=True)
        if current.version != row.expected_version:
            raise ConflictError(
                "stale communication matter version",
                reason="stale_version",
                current_version=current.version,
            )
        self.state_changes += changes_state(current, row.change, self.now)
        change = self._with_pointer(row, current.source_kind)
        updated = apply_item_change(current, change, now=self.now)
        if updated is not current:
            self.store.save_item(self.session, updated, row.expected_version)
            self._audit(updated, "updated")
            self._drop_context_when_left(current, updated)
        self.results.append((item_id, False, updated is not current))

    def _drop_context_when_left(self, before: Item, after: Item) -> None:
        """Source text does not outlive what it was kept for: it is erased outright (never through
        the trash) when the matter is resolved or moves to another source."""

        left = after.source_kind is not before.source_kind or (
            after.state is ItemState.RESOLVED and before.state is not ItemState.RESOLVED
        )
        if left and self.store.delete_context(self.session, self.actor.user_id, after.id):
            self.store.append_audit(
                self.session,
                actor_id=self.actor.user_id,
                event="communication_context.cleared",
                outcome="success",
                target_type="communication_item",
                target_id=after.id,
                correlation_id=self.correlation_id,
            )

    def check_state_changes(self) -> None:
        """The model moves at most three matters to another state per call; the owner has no cap."""

        if self.editor != "owner" and self.state_changes > MAX_MODEL_STATE_CHANGES:
            raise ValidationError(
                f"at most {MAX_MODEL_STATE_CHANGES} matters change state in one call"
            )

    def _audit(self, item: Item, event: str) -> None:
        self.store.append_audit(
            self.session,
            actor_id=self.actor.user_id,
            event=f"communication_item.{event}",
            outcome="success",
            target_type="communication_item",
            target_id=item.id,
            correlation_id=self.correlation_id,
        )


def _replay_items(result: dict[str, Any]) -> dict[str, Any]:
    return {
        "items": [
            {"id": entry["id"], "created": entry["created"], "changed": entry["changed"]}
            for entry in result["items"]
        ]
    }


def _pointer_payload(pointer: ExternalReferenceDetails | UnsetType | None) -> object:
    """The source pointer as the idempotency payload hashes it: identity, title and link."""

    if isinstance(pointer, UnsetType):
        return "<unset>"
    if pointer is None:
        return None
    return {"identity": pointer.identity_fingerprint(), "title": pointer.title, "url": pointer.url}


def _is_unset(value: object) -> bool:
    return isinstance(value, UnsetType)


def _plain(value: object) -> object:
    """A value as the idempotency payload hashes it: text, numbers and closed words only."""

    if _is_unset(value):
        return "<unset>"
    if isinstance(value, Enum):
        return value.value
    return value if value is None or isinstance(value, bool | int | float | str) else str(value)


def _moment(value: object) -> datetime:
    if not isinstance(value, datetime):
        raise InvalidInputError("invalid pagination cursor")
    return value


def _uuid(value: object) -> UUID:
    if not isinstance(value, UUID):
        raise InvalidInputError("invalid pagination cursor")
    return value


__all__ = [
    "CommunicationService",
    "Counts",
    "ItemDetail",
    "ItemSave",
    "ItemView",
    "PollResult",
    "QueuePage",
    "SavedDraft",
    "SavedItem",
]
