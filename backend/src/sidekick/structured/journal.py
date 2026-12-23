"""Journal entry and day records and structured results, shared by MCP and the companion API."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Annotated, Any, Literal
from uuid import UUID

from pydantic import Field

from sidekick.journal.application.models import RelationChange
from sidekick.journal.domain.day_done import owner_today
from sidekick.journal.domain.entry import (
    MAX_SUMMARY_LENGTH,
    JournalOrder,
    KeyPoint,
    KeyPointKind,
)
from sidekick.journal.domain.photo import PhotoSummary
from sidekick.journal.domain.records import DaySummaryStatus, EntryRelations, RelationLabels
from sidekick.journal.domain.source import SourceType
from sidekick.journal.domain.summary import DailySummary, SummaryContent
from sidekick.memory.application.settings import set_exclusion
from sidekick.memory.domain import MemoryKind
from sidekick.priorities.application import READ_SCOPE as PRIORITIES_READ
from sidekick.priorities.domain import Tier
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors import ValidationError
from sidekick.shared.priorities_context import THEN_MAX_CHARS, priorities_then_line
from sidekick.shared.text_guard import NoImageData
from sidekick.shared.types import MAX_CURSOR_LENGTH, Actor, TxSession
from sidekick.structured.base import Output
from sidekick.structured.journal_photos import PhotoAttachments, attachments_record
from sidekick.structured.tags import TagMatch
from sidekick.work.domain.planning import MAX_TAGS_PER_RECORD, normalize_tag_selection

if TYPE_CHECKING:
    from sidekick.composition import Container


class JournalKeyPoint(Output):
    kind: KeyPointKind
    text: Annotated[str, Field(min_length=1, max_length=2_000)]


class JournalEntryLink(Output):
    """One linked Project or Contact. The label is its name, left out without the read scope."""

    kind: Literal["project", "contact"]
    id: UUID
    label: Annotated[str, Field(min_length=1, max_length=200)] | None


class JournalEntryRecord(Output):
    id: UUID
    source_id: UUID
    journal_date: date
    occurred_at: datetime | None
    title: Annotated[str, Field(min_length=1, max_length=200)]
    summary: Annotated[str, Field(max_length=10_000)] | None
    # "you" when the summary holds the owner's own words (written or corrected in the app); absent
    # when Claude wrote it or the server did not record who did.
    summary_by: Literal["you"] | None = None
    # The owner keeps this entry out of memory (Claude's recall), so nothing of it is remembered.
    memory_excluded: bool = False
    key_points: Annotated[list[JournalKeyPoint], Field(max_length=50)]
    project_ids: Annotated[
        list[UUID], Field(max_length=25, json_schema_extra={"uniqueItems": True})
    ]
    task_ids: Annotated[list[UUID], Field(max_length=25, json_schema_extra={"uniqueItems": True})]
    contact_ids: Annotated[
        list[UUID], Field(max_length=25, json_schema_extra={"uniqueItems": True})
    ]
    # The Projects and Contacts above with their names, so a card or Claude can say who and what.
    links: Annotated[list[JournalEntryLink], Field(max_length=50)]
    # The entry's tags (slugs of the owner's tag vocabulary); they are the owner's own words.
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS_PER_RECORD)
    # The photos the owner added to the entry: how many and which. Read one with get_journal_photo.
    attachments: PhotoAttachments = Field(default_factory=PhotoAttachments)
    archived: bool
    version: Annotated[int, Field(ge=1)]


class JournalEntryResult(Output):
    entry: JournalEntryRecord


class JournalDayCount(Output):
    journal_date: date
    entry_count: Annotated[int, Field(ge=1)]


class JournalEntryPageResult(Output):
    entries: Annotated[list[JournalEntryRecord], Field(max_length=50)]
    next_cursor: Annotated[str, Field(max_length=MAX_CURSOR_LENGTH)] | None
    # The owner's IANA zone and calendar date now, so a room that has no meta (the phone) can
    # say "today" the way the server does.
    owner_timezone: Annotated[str, Field(min_length=1, max_length=64)]
    today: date
    # How many entries each day of the whole requested range holds, under the same filters and
    # whatever the page size or cursor: the calendar's dots and numbers. Days without an entry are
    # left out; oldest day first.
    day_counts: list[JournalDayCount] = Field(default_factory=list[JournalDayCount], max_length=366)


class JournalSourceRecord(Output):
    id: UUID
    source_type: SourceType
    journal_date: date
    occurred_at: datetime | None
    source_recorded_at: datetime | None
    language: str | None
    replaces_source_id: UUID | None
    content_fingerprint: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    created_at: datetime


class JournalSourceReadRecord(JournalSourceRecord):
    """Provenance of one owned source; `raw_text` is present unless include_content is false."""

    raw_text: Annotated[str, Field(min_length=1, max_length=100_000)] | None


class JournalSourceReadResult(Output):
    source: JournalSourceReadRecord


class JournalSummaryRecord(Output):
    journal_date: date
    exists: bool
    origin: Literal["manual", "ai_assisted"] | None
    status: Literal["current", "stale", "failed"] | None
    content: SummaryContent | None
    entry_ids: Annotated[
        list[UUID], Field(max_length=10_000, json_schema_extra={"uniqueItems": True})
    ]
    source_fingerprint: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")] | None
    version: Annotated[int, Field(ge=1)] | None
    changed_entry_count: Annotated[int, Field(ge=0)]


class DoneTaskRecord(Output):
    id: UUID
    title: str
    completed_at: datetime
    project_title: str | None
    recurring: bool


class DoneStepRecord(Output):
    id: UUID
    title: str
    task_id: UUID
    task_title: str
    completed_at: datetime


class DonePurchaseRecord(Output):
    id: UUID
    title: str
    list_id: UUID
    list_title: str
    purchased_at: datetime


class DoneCountsRecord(Output):
    tasks: Annotated[int, Field(ge=0)]
    steps: Annotated[int, Field(ge=0)]
    purchases: Annotated[int, Field(ge=0)]


class DayDoneRecord(Output):
    """What was completed or bought on the day (owner's zone), earliest first, 50 per list."""

    tasks: Annotated[list[DoneTaskRecord], Field(max_length=50)]
    steps: Annotated[list[DoneStepRecord], Field(max_length=50)]
    purchases: Annotated[list[DonePurchaseRecord], Field(max_length=50)]
    counts: DoneCountsRecord
    truncated: bool


class DayMatterRecord(Output):
    id: UUID
    title: str
    state: Literal["open", "deferred", "resolved"]
    # The day, in the owner's zone, a deferred matter waits until.
    deferred_on: date | None
    # The latest moment inside the day that the matter was created, changed or had a draft saved.
    touched_at: datetime
    # Named only when the actor may read contacts, tasks or projects; otherwise null.
    contact_name: str | None
    task_title: str | None
    project_title: str | None


class DayCommunicationsCountsRecord(Output):
    ongoing: Annotated[int, Field(ge=0)]
    resolved: Annotated[int, Field(ge=0)]


class DayCommunicationsRecord(Output):
    # Empty with zero counts without communications:read or with the Communications room off.
    matters: Annotated[list[DayMatterRecord], Field(max_length=50)]
    counts: DayCommunicationsCountsRecord
    truncated: bool


class JournalDayResult(Output):
    journal_date: date
    owner_timezone: Annotated[str, Field(min_length=1, max_length=64)]
    today: date
    entries: Annotated[list[JournalEntryRecord], Field(max_length=50)]
    next_cursor: Annotated[str, Field(max_length=MAX_CURSOR_LENGTH)] | None
    # Over all active entries of the day, not this page; the value set_daily_journal_summary needs.
    entry_fingerprint: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    summary: JournalSummaryRecord
    done: DayDoneRecord
    communications: DayCommunicationsRecord
    # The photos that hang on the day itself, not on one of its entries.
    day_attachments: PhotoAttachments = Field(default_factory=PhotoAttachments)
    # What ranked top or important on this past day, in one line of the owner's own titles. Only
    # with priorities:read, only for a day before today and only when the board held such a row.
    priorities_then: Annotated[str, Field(max_length=THEN_MAX_CHARS)] | None = None


class JournalKeyPointInput(Output):
    kind: KeyPointKind
    text: Annotated[str, Field(min_length=1, max_length=2_000), NoImageData]


def entry_record(
    entry: Any,
    relations: EntryRelations,
    *,
    include_content: bool,
    labels: RelationLabels | None = None,
    tags: Sequence[str] = (),
    summary_by: str | None = None,
    memory_excluded: bool = False,
    photos: PhotoSummary | None = None,
) -> JournalEntryRecord:
    names = labels or RelationLabels(projects={}, contacts={})
    links = [
        JournalEntryLink(
            kind="project",
            id=project_id,
            label=names.projects.get(project_id) if include_content else None,
        )
        for project_id in relations.project_ids
    ] + [
        JournalEntryLink(
            kind="contact",
            id=contact_id,
            label=names.contacts.get(contact_id) if include_content else None,
        )
        for contact_id in relations.contact_ids
    ]
    return JournalEntryRecord(
        id=entry.id,
        source_id=entry.source_id,
        journal_date=entry.journal_date,
        occurred_at=entry.occurred_at,
        title=entry.title,
        summary=entry.summary if include_content else None,
        summary_by="you" if include_content and entry.summary and summary_by == "you" else None,
        key_points=[JournalKeyPoint(kind=point.kind, text=point.text) for point in entry.key_points]
        if include_content
        else [],
        project_ids=list(relations.project_ids),
        task_ids=list(relations.task_ids),
        contact_ids=list(relations.contact_ids),
        links=links,
        tags=list(tags),
        attachments=attachments_record(photos),
        archived=entry.archived_at is not None,
        version=entry.version,
        memory_excluded=memory_excluded,
    )


def done_record(done: Any) -> DayDoneRecord:
    return DayDoneRecord(
        tasks=[
            DoneTaskRecord(
                id=item.id,
                title=item.title,
                completed_at=item.completed_at,
                project_title=item.project_title,
                recurring=item.recurring,
            )
            for item in done.tasks
        ],
        steps=[
            DoneStepRecord(
                id=item.id,
                title=item.title,
                task_id=item.task_id,
                task_title=item.task_title,
                completed_at=item.completed_at,
            )
            for item in done.steps
        ],
        purchases=[
            DonePurchaseRecord(
                id=item.id,
                title=item.title,
                list_id=item.list_id,
                list_title=item.list_title,
                purchased_at=item.purchased_at,
            )
            for item in done.purchases
        ],
        counts=DoneCountsRecord(
            tasks=done.counts.tasks, steps=done.counts.steps, purchases=done.counts.purchases
        ),
        truncated=done.truncated,
    )


def communications_record(communications: Any) -> DayCommunicationsRecord:
    return DayCommunicationsRecord(
        matters=[
            DayMatterRecord(
                id=item.id,
                title=item.title,
                state=item.state,
                deferred_on=item.deferred_on,
                touched_at=item.touched_at,
                contact_name=item.contact_name,
                task_title=item.task_title,
                project_title=item.project_title,
            )
            for item in communications.matters
        ],
        counts=DayCommunicationsCountsRecord(
            ongoing=communications.ongoing, resolved=communications.resolved
        ),
        truncated=communications.truncated,
    )


def summary_record(
    journal_date: date,
    summary: DailySummary | None,
    status: DaySummaryStatus,
) -> JournalSummaryRecord:
    if summary is None:
        return JournalSummaryRecord(
            journal_date=journal_date,
            exists=False,
            origin=None,
            status=None,
            content=None,
            entry_ids=[],
            source_fingerprint=None,
            version=None,
            changed_entry_count=status.changed_entry_count,
        )
    return JournalSummaryRecord(
        journal_date=journal_date,
        exists=True,
        origin=summary.origin.value,
        status=summary.state.value if summary.state.value != "missing" else None,
        content=summary.content,
        entry_ids=list(summary.entry_ids),
        source_fingerprint=summary.source_fingerprint,
        version=summary.version,
        changed_entry_count=status.changed_entry_count,
    )


def entry_with_relations(
    container: Container,
    actor: Actor,
    entry: Any,
    *,
    include_content: bool,
) -> JournalEntryRecord:
    relations = container.journal_relations.get_entry_relations(actor, entry.id)
    tags = [tag.slug for tag in container.work_tags.for_record(actor, "journal_entry", entry.id)]
    return labeled_entry_record(
        container, actor, entry, relations, tags, include_content=include_content
    )


def entry_records_with_relations(
    container: Container,
    actor: Actor,
    entries: Sequence[Any],
    *,
    include_content: bool,
) -> list[JournalEntryRecord]:
    """The entries' records with links, and with content their names: one batched read of
    every entry's links and names instead of one per entry."""

    relations = container.journal_relations.get_entries_relations(
        actor, tuple(entry.id for entry in entries), with_labels=include_content
    )
    tags = container.work_tags.slugs_for(actor, "journal_entry", [entry.id for entry in entries])
    ids = [entry.id for entry in entries]
    authors = _summary_authors(container, actor, ids, include_content)
    excluded = _memory_excluded(container, actor, ids)
    photos = container.journal_photos.summaries(actor, ids)
    return [
        entry_record(
            entry,
            relations[entry.id][0],
            include_content=include_content,
            labels=relations[entry.id][1],
            tags=tags.get(entry.id, ()),
            summary_by=authors.get(entry.id),
            memory_excluded=entry.id in excluded,
            photos=photos.get(entry.id),
        )
        for entry in entries
    ]


def labeled_entry_record(
    container: Container,
    actor: Actor,
    entry: Any,
    relations: EntryRelations,
    tags: Sequence[str],
    *,
    include_content: bool,
    written_by: str | None = None,
    kept_out_of_memory: bool = False,
) -> JournalEntryRecord:
    """The entry record with its links named; names need the kind's read scope (D-060: Claude reads
    the owner's own text within its scope).

    `tags` are the entry's tag slugs, which the caller already holds or has read. `written_by` is
    the change source of a write that just created the entry, which a write-only caller could not
    read back. `kept_out_of_memory` is that write's own exclusion, for the same reason.
    """

    labels = (
        container.journal_relations.get_relation_labels(actor, relations)
        if include_content
        else None
    )
    authors = (
        {entry.id: written_by}
        if written_by
        else _summary_authors(container, actor, [entry.id], include_content)
    )
    return entry_record(
        entry,
        relations,
        include_content=include_content,
        labels=labels,
        tags=tags,
        summary_by=authors.get(entry.id),
        memory_excluded=kept_out_of_memory
        or entry.id in _memory_excluded(container, actor, [entry.id]),
        photos=container.journal_photos.summaries(actor, [entry.id]).get(entry.id),
    )


def _keep_out_of_memory_with(
    container: Container, actor: Actor, correlation_id: str | None
) -> Callable[[TxSession, UUID], None]:
    """The step that keeps a new entry out of memory, to run in the transaction that creates it.

    It is the exclusion `exclude_from_memory` makes, written through the creating transaction's own
    session, so the entry and its marker are saved together or not at all.
    """

    key = container.settings.memory_id_derivation_key

    def keep_out(session: TxSession, entry_id: UUID) -> None:
        set_exclusion(
            container.memory_store,
            session,
            actor,
            kind=MemoryKind.JOURNAL_ENTRY,
            source_id=entry_id,
            excluded=True,
            id_key=key.get_secret_value().encode("utf-8") if key is not None else None,
            now=datetime.now(UTC),
            correlation_id=correlation_id,
        )

    return keep_out


def _is_excluded(container: Container, entry_id: UUID, actor: Actor) -> bool:
    """Whether the entry is kept out of memory now, for the caller that asked for it (its scope is
    not needed to be told what it asked for)."""

    with container.memory_store.begin() as session:
        return entry_id in container.memory_store.excluded_source_ids(
            session, actor.user_id, MemoryKind.JOURNAL_ENTRY, [entry_id]
        )


def _memory_excluded(container: Container, actor: Actor, entry_ids: Sequence[UUID]) -> set[UUID]:
    """The entries the owner keeps out of memory; none without the read scope."""

    if "journal:read" not in actor.scopes:
        return set()
    with container.memory_store.begin() as session:
        return container.memory_store.excluded_source_ids(
            session, actor.user_id, MemoryKind.JOURNAL_ENTRY, entry_ids
        )


def _summary_authors(
    container: Container, actor: Actor, entry_ids: Sequence[UUID], include_content: bool
) -> dict[UUID, str]:
    """Who wrote the summaries; empty without content or without the read scope (a write-only
    caller may not read an entry back)."""

    if not include_content or "journal:read" not in actor.scopes:
        return {}
    return container.journal.summary_authors(actor, entry_ids)


def _owner_today(container: Container) -> date:
    """The owner's calendar date by the journal's own clock, in `SIDEKICK_OWNER_TIMEZONE`."""

    return owner_today(container.journal.clock.now(), container.settings.owner_zone)


def _priorities_then(container: Container, actor: Actor, day: date, today: date) -> str | None:
    """The board's top and important titles as of a past `day`; None for today or later, without
    `priorities:read`, or when the board held neither."""

    if day >= today or PRIORITIES_READ not in actor.scopes:
        return None
    rows = container.priorities.rows_as_of(actor, day, container.settings.owner_zone)
    return priorities_then_line(
        [row.title for row in rows if row.tier is Tier.TOP],
        [row.title for row in rows if row.tier is Tier.IMPORTANT],
    )


def journal_entries_structured(
    container: Container,
    actor: Actor,
    *,
    from_date: date | None,
    to_date: date | None,
    include_archived: bool,
    include_content: bool,
    limit: int,
    cursor: str | None,
    tags: Sequence[str] = (),
    tag_match: TagMatch = "any",
    order: JournalOrder = "asc",
) -> JournalEntryPageResult:
    """The structured content of `list_journal_entries`; a missing bound is the other, or today."""

    today = _owner_today(container)
    start_date = from_date or to_date or today
    end_date = to_date or from_date or today
    page = container.journal.list_entries(
        actor,
        start_date=start_date,
        end_date=end_date,
        include_archived=include_archived,
        tags=tags,
        tag_match=tag_match,
        order=order,
        limit=limit,
        cursor=cursor,
    )
    day_counts = container.journal.count_entries_by_day(
        actor,
        start_date=start_date,
        end_date=end_date,
        include_archived=include_archived,
        tags=tags,
        tag_match=tag_match,
    )
    return JournalEntryPageResult(
        entries=entry_records_with_relations(
            container, actor, page.items, include_content=include_content
        ),
        next_cursor=page.next_cursor,
        owner_timezone=container.settings.owner_timezone,
        today=today,
        day_counts=[
            JournalDayCount(journal_date=day, entry_count=count)
            for day, count in sorted(day_counts.items())
        ],
    )


def source_record(source: Any) -> JournalSourceRecord:
    return JournalSourceRecord(
        id=source.id,
        source_type=source.source_type,
        journal_date=source.journal_date,
        occurred_at=source.occurred_at,
        source_recorded_at=source.source_recorded_at,
        language=source.language,
        replaces_source_id=source.replaces_source_id,
        content_fingerprint=source.content_fingerprint,
        created_at=source.created_at,
    )


def source_read_record(source: Any, *, include_content: bool) -> JournalSourceReadRecord:
    return JournalSourceReadRecord(
        **source_record(source).model_dump(),
        raw_text=source.raw_text if include_content else None,
    )


def journal_source_structured(
    container: Container, actor: Actor, source_id: UUID, *, include_content: bool
) -> JournalSourceReadResult:
    """The structured content of `get_journal_source`: one owned source with its immutable text."""

    source = container.journal_capture.get_source(actor, source_id)
    return JournalSourceReadResult(
        source=source_read_record(source, include_content=include_content)
    )


def journal_entry_structured(
    container: Container, actor: Actor, entry_id: UUID, *, include_content: bool
) -> JournalEntryResult:
    """The structured content of `get_journal_entry`."""

    entry = container.journal.get_entry(actor, entry_id)
    return JournalEntryResult(
        entry=entry_with_relations(container, actor, entry, include_content=include_content)
    )


def journal_day_structured(
    container: Container,
    actor: Actor,
    journal_date: date,
    *,
    include_archived: bool,
    include_content: bool,
    limit: int,
    cursor: str | None,
) -> JournalDayResult:
    """The structured content of `get_journal_day`: entries, summary status and `done`."""

    day = container.journal_day.get_day(
        actor,
        journal_date=journal_date,
        include_archived=include_archived,
        limit=limit,
        cursor=cursor,
    )
    today = _owner_today(container)
    return JournalDayResult(
        journal_date=day.journal_date,
        owner_timezone=container.settings.owner_timezone,
        today=today,
        entries=entry_records_with_relations(
            container, actor, day.entries, include_content=include_content
        ),
        next_cursor=day.next_cursor,
        entry_fingerprint=day.entry_fingerprint,
        summary=summary_record(day.journal_date, day.summary, day.summary_status),
        done=done_record(day.done),
        communications=communications_record(day.communications),
        day_attachments=attachments_record(
            container.journal_photos.day_summary(actor, day.journal_date)
        ),
        priorities_then=_priorities_then(container, actor, day.journal_date, today),
    )


def write_journal_entry_structured(
    container: Container,
    actor: Actor,
    *,
    journal_date: date,
    title: str,
    source_text: str,
    idempotency_key: str,
    summary: str | None = None,
    key_points: list[JournalKeyPointInput] | None = None,
    project_ids: list[UUID] | None = None,
    task_ids: list[UUID] | None = None,
    contact_ids: list[UUID] | None = None,
    occurred_at: datetime | None = None,
    language: str | None = None,
    tags: Sequence[str] | None = None,
    memory_excluded: bool = False,
    correlation_id: str | None = None,
) -> JournalEntryResult:
    """Save the owner's own words as a source and its entry in one step; the structured content
    of `write_journal_entry`. No AI runs.

    With `memory_excluded` the entry is kept out of memory from its first save: the exclusion is
    written in the transaction that creates the entry, so the entry never exists without it and a
    failure saves neither. The key is held to the choice (a retry that asks the opposite is a key
    reuse), and a replay changes nothing, so an entry the owner later took back into memory stays
    there.
    """

    relations = EntryRelations(
        project_ids=tuple(project_ids or ()),
        task_ids=tuple(task_ids or ()),
        contact_ids=tuple(contact_ids or ()),
    )
    if summary is None and not key_points and len(source_text) <= MAX_SUMMARY_LENGTH:
        # Only her own words were given: they are the entry's text, so the entry shows them.
        summary = source_text
    _, entry = container.journal_capture.write_entry(
        actor,
        source_type=SourceType.TRANSCRIPT_TEXT,
        journal_date=journal_date,
        occurred_at=occurred_at,
        raw_text=source_text,
        language=language,
        title=title,
        summary=summary,
        key_points=tuple(KeyPoint(point.kind, point.text) for point in key_points or ()),
        project_ids=relations.project_ids,
        task_ids=relations.task_ids,
        contact_ids=relations.contact_ids,
        tags=tuple(tags or ()),
        idempotency_key=idempotency_key,
        correlation_id=correlation_id,
        # Only when asked: a key from a client that never sent the field keeps its old payload.
        extra_entry_payload={"memory_excluded": True} if memory_excluded else None,
        on_entry_created=(
            _keep_out_of_memory_with(container, actor, correlation_id) if memory_excluded else None
        ),
    )
    # A write-only caller may not read the entry back, so the tags are the ones just written.
    written = normalize_tag_selection(list(tags or ()))
    return JournalEntryResult(
        entry=labeled_entry_record(
            container,
            actor,
            entry,
            relations,
            written,
            include_content=True,
            written_by=current_change_source(),
            kept_out_of_memory=memory_excluded and _is_excluded(container, entry.id, actor),
        )
    )


def update_journal_entry_structured(
    container: Container,
    actor: Actor,
    entry_id: UUID,
    *,
    expected_version: int,
    idempotency_key: str,
    title: str | None = None,
    summary: str | None = None,
    key_points: list[JournalKeyPointInput] | None = None,
    append_key_points: list[JournalKeyPointInput] | None = None,
    append_text: str | None = None,
    add_contact_ids: list[UUID] | None = None,
    remove_contact_ids: list[UUID] | None = None,
    add_project_ids: list[UUID] | None = None,
    remove_project_ids: list[UUID] | None = None,
    tags: Sequence[str] | None = None,
    correlation_id: str | None = None,
) -> tuple[JournalEntryResult, EntryRelations | None]:
    """Add to, replace, relink or retag one entry; the structured content of `update_journal_entry`.

    The second value is the entry's links before the write, set only when links changed (the MCP
    tool's summary line names the difference). Version check, idempotency and audit are the use
    case's own.
    """

    # Checked before the write: the relations are read back afterwards, so a write-only actor
    # would otherwise commit the edit and only then be refused.
    actor.require("journal:read")
    change = RelationChange(
        add_project_ids=tuple(add_project_ids or ()),
        remove_project_ids=tuple(remove_project_ids or ()),
        add_contact_ids=tuple(add_contact_ids or ()),
        remove_contact_ids=tuple(remove_contact_ids or ()),
    )
    before = (
        container.journal_relations.get_entry_relations(actor, entry_id)
        if not change.is_empty()
        else None
    )
    appended = tuple(KeyPoint(point.kind, point.text) for point in append_key_points or [])
    if appended or append_text is not None:
        # Add mode: nothing needs resending. Omitted title and summary stay as they are.
        if key_points is not None:
            raise ValidationError("send key_points to replace or append_key_points to add")
        entry = container.journal.append_to_entry(
            actor,
            entry_id=entry_id,
            expected_version=expected_version,
            append_key_points=appended,
            append_text=append_text,
            title=title,
            summary=summary,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            relation_change=change,
            tags=tags,
        )
    elif (
        title is None
        and key_points is None
        and summary is None
        and not (change.is_empty() and tags is None)
    ):
        # Links and tags only: the content stays and the entry gets a new version.
        entry = container.journal.change_entry_relations(
            actor,
            entry_id=entry_id,
            expected_version=expected_version,
            change=change,
            tags=tags,
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
        )
    else:
        # Replace mode: title and key_points are required, and a null or omitted summary clears it.
        if title is None or key_points is None:
            raise ValidationError(
                "send title and key_points to replace, append_key_points/append_text to add, "
                "or only link or tag changes"
            )
        entry = container.journal.update_entry(
            actor,
            entry_id=entry_id,
            expected_version=expected_version,
            title=title,
            summary=summary,
            key_points=tuple(KeyPoint(point.kind, point.text) for point in key_points),
            idempotency_key=idempotency_key,
            correlation_id=correlation_id,
            relation_change=change,
            tags=tags,
        )
    structured = JournalEntryResult(
        entry=entry_with_relations(container, actor, entry, include_content=True)
    )
    return structured, before
