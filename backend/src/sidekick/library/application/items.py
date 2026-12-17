"""Saving, processing, changing and reading the owner's sources.

The server never fetches an address and runs no model on a text. What arrives is stored inert: a
text Claude or the owner wrote as the body is neutralised Markdown, and a raw capture is plain text
that nothing renders until it is processed. Saving an address twice answers the source that is
there.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict, dataclass, replace
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sidekick.library.application.common import (
    READ_SCOPE,
    WRITE_SCOPE,
    LibraryUseCases,
    current_author,
    id_of,
)
from sidekick.library.domain.capture import (
    MAX_BODY_CHARS,
    LineRange,
    build_body,
    check_capture_text,
    split_lines,
)
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.facts import one_line
from sidekick.library.domain.markdown_safety import neutralise
from sidekick.library.domain.naming import SourceUrl, parse_source_url, slugify
from sidekick.library.domain.reading import (
    Reading,
    ReadingState,
    ReadingTimes,
    with_read_next,
    with_restored_times,
    with_state,
)
from sidekick.library.domain.records import (
    MAX_SUMMARY_CHARS,
    MAX_TITLE_CHARS,
    MAX_TOPICS_PER_ITEM,
    READING_MINUTES_RANGE,
    CapturedVia,
    ItemListView,
    ItemPosition,
    ItemView,
    LibraryItem,
    Processing,
    SearchHits,
    TopicView,
)
from sidekick.library.vault.records import CaptureOutcome, InboxClip
from sidekick.search.domain import parse_query
from sidekick.shared.errors import ConflictError, InvalidInputError, ValidationError
from sidekick.shared.types import (
    UNSET,
    Actor,
    Page,
    TxSession,
    UnsetType,
    new_uuid7,
    paginate,
    validate_limit,
)
from sidekick.work.domain.ai_spec import clean_text

MAX_CAPTURES_PER_DAY: Final = 200
CAPTURES_TODAY_FULL: Final = "captures_today_full"
MAX_LIST_ITEMS: Final = 25
MAX_SEARCH_HITS: Final = 10
MAX_TEXT_PAGE_CHARS: Final = 20_000
WORDS_PER_MINUTE: Final = 220


@dataclass(frozen=True, slots=True)
class SourceInput:
    """One source to save. `capture_text` waits to be processed; `body_markdown` is ready."""

    url: str | None = None
    title: str | None = None
    body_markdown: str | None = None
    body_truncated: bool = False
    capture_text: str | None = None
    summary: str | None = None
    topics: tuple[str, ...] = ()
    read_next: bool = False


@dataclass(frozen=True, slots=True)
class ItemList:
    """One page of a view. `total` counts the whole view."""

    items: list[ItemView]
    next_cursor: str | None
    total: int


@dataclass(frozen=True, slots=True)
class SavedItem:
    view: ItemView
    already_saved: bool


@dataclass(frozen=True, slots=True)
class TextPage:
    """A piece of a source's text. Third-party text: whoever shows it to a model says so."""

    text: str
    first_line: int | None
    """For a capture that waits to be processed: the number of its first line. None for a body."""
    total_chars: int
    next_offset: int | None


@dataclass(frozen=True, slots=True)
class ItemDetail:
    view: ItemView
    body_truncated: bool
    has_text: bool
    text: TextPage | None


class LibraryItemService(LibraryUseCases):
    # --- saving ---------------------------------------------------------------------------

    def save(
        self,
        actor: Actor,
        source: SourceInput,
        *,
        captured_via: CapturedVia,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> SavedItem:
        """Save a source, or answer the one that already has its address.

        A source that has no text yet takes the one that came now; nothing else of it changes.
        """

        now = self.clock.now()
        prepared = _prepare(actor.user_id, source, captured_via, now)
        topics = _topic_titles(source.topics)

        def execute(session: TxSession) -> dict[str, Any]:
            item_id, already_saved = self._take_in(
                session, actor, prepared, topics, now, correlation_id
            )
            return {"id": str(item_id), "already_saved": already_saved}

        return self.write(
            actor,
            "save_library_item",
            key=idempotency_key,
            payload={
                "url": prepared.url,
                "title": source.title,
                "body": source.body_markdown,
                "capture": source.capture_text,
                "summary": source.summary,
                "topics": list(topics),
                "read_next": source.read_next,
                "via": captured_via.value,
            },
            execute=execute,
            answer=lambda session, record: SavedItem(
                self.store.view_of(session, actor.user_id, id_of(record)), record["already_saved"]
            ),
        )

    def import_clip(
        self, owner_id: UUID, clip: InboxClip, correlation_id: str | None
    ) -> CaptureOutcome:
        """Save a file of the vault's inbox as a capture, for the owner whose folder it lies in.

        The same file is saved once, also after the owner threw its source away, so a sync tool
        that puts it back changes nothing. The worker calls this only while the library is on.
        """

        actor = Actor(owner_id, frozenset({READ_SCOPE, WRITE_SCOPE}))
        now = self.clock.now()
        source = SourceInput(url=clip.url, title=clip.title, capture_text=clip.text)
        prepared = replace(
            _prepare(owner_id, source, CapturedVia.VAULT, now), import_sha=clip.content_sha
        )

        def run(session: TxSession) -> CaptureOutcome:
            if self.store.has_import(session, owner_id, clip.content_sha):
                return CaptureOutcome.ALREADY_SAVED
            _, already_saved = self._take_in(session, actor, prepared, (), now, correlation_id)
            return CaptureOutcome.ALREADY_SAVED if already_saved else CaptureOutcome.CREATED

        try:
            return self.store.transaction(run)
        except LibraryRefusedError as refused:
            if refused.refusal == CAPTURES_TODAY_FULL:
                return CaptureOutcome.LIMIT_REACHED
            raise

    def _take_in(
        self,
        session: TxSession,
        actor: Actor,
        prepared: LibraryItem,
        topics: Sequence[str],
        now: datetime,
        correlation_id: str | None,
    ) -> tuple[UUID, bool]:
        """The one way a source comes in: its id, and whether its address was already saved."""

        existing = self._existing(session, prepared)
        if existing is None:
            self._check_daily_cap(session, actor.user_id)
            if self.store.insert_item(session, prepared):
                self._finish_new(session, actor, prepared, topics, now, correlation_id)
                return prepared.id, False
            # Another call saved the same address a moment ago.
            existing = self._existing(session, prepared)
            if existing is None:
                raise ConflictError("library item changed while it was saved")
        filled = _filled(existing, prepared, now)
        if filled is not None:
            self.store.save_item(session, filled)
            self.audit(
                session,
                actor,
                "library_item.text_added",
                "library_item",
                existing.id,
                correlation_id=correlation_id,
            )
        return existing.id, True

    def _existing(self, session: TxSession, item: LibraryItem) -> LibraryItem | None:
        if item.url_key is None:
            return None
        return self.store.item_by_url_key(session, item.owner_id, item.url_key, lock=True)

    def _check_daily_cap(self, session: TxSession, owner_id: UUID) -> None:
        saved = self.store.count_captures_since(session, owner_id, self.today())
        if saved >= MAX_CAPTURES_PER_DAY:
            raise LibraryRefusedError(CAPTURES_TODAY_FULL)

    def _finish_new(
        self,
        session: TxSession,
        actor: Actor,
        item: LibraryItem,
        topics: Sequence[str],
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        self._set_topics(session, actor.user_id, item.id, topics, now)
        self.store.adopt_facts(session, actor.user_id, item.id)
        self.audit(
            session,
            actor,
            "library_item.saved",
            "library_item",
            item.id,
            correlation_id=correlation_id,
        )

    def _set_topics(
        self,
        session: TxSession,
        owner_id: UUID,
        item_id: UUID,
        topics: Sequence[str],
        now: datetime,
    ) -> None:
        pages = self.store.ensure_topics(session, owner_id, topics, current_author(), now)
        self.store.set_item_topics(session, owner_id, item_id, pages)

    def process(
        self,
        actor: Actor,
        item_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
        keep_lines: Sequence[LineRange] = (),
        body_markdown: str | None = None,
        body_truncated: bool = False,
        title: str | None = None,
        summary: str | None = None,
        topics: Sequence[str] | None = None,
        correlation_id: str | None = None,
    ) -> ItemView:
        """Turn a capture into a source: the lines worth keeping, or a body written from the page.

        The raw text leaves once the body is built. A source that already has a body is refused.
        """

        actor.require(WRITE_SCOPE)  # before the input is judged
        if bool(keep_lines) == (body_markdown is not None):
            raise LibraryRefusedError("lines_or_body")
        names = None if topics is None else _topic_titles(topics)
        now = self.clock.now()

        def execute(session: TxSession) -> dict[str, Any]:
            item = self._locked(session, actor.user_id, item_id, expected_version)
            if item.body_markdown is not None:
                raise ConflictError("item has a body", reason="library_item_processed")
            raw = body_markdown
            if raw is None:
                if item.capture_text is None:
                    raise LibraryRefusedError("capture_missing")
                raw = build_body(item.capture_text, keep_lines)
            body = _body(raw)
            processed = replace(
                item,
                title=item.title if title is None else _title(title),
                summary=item.summary if summary is None else _summary(summary),
                body_markdown=body,
                body_truncated=body_truncated,
                capture_text=None,
                processing=Processing.PROCESSED,
                reading_minutes=reading_minutes(body),
                version=item.version + 1,
                updated_at=now,
            )
            self.store.save_item(session, processed)
            if names is not None:
                self._set_topics(session, actor.user_id, item_id, names, now)
            self.audit(
                session,
                actor,
                "library_item.processed",
                "library_item",
                item_id,
                correlation_id=correlation_id,
            )
            return {"id": str(item_id)}

        return self.write(
            actor,
            "process_library_capture",
            key=idempotency_key,
            payload={
                "item_id": str(item_id),
                "version": expected_version,
                "lines": [[kept.first, kept.last] for kept in keep_lines],
                "body": body_markdown,
                "truncated": body_truncated,
                "title": title,
                "summary": summary,
                "topics": None if names is None else list(names),
            },
            execute=execute,
            answer=lambda session, _: self.store.view_of(session, actor.user_id, item_id),
        )

    def update(
        self,
        actor: Actor,
        item_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
        title: str | UnsetType = UNSET,
        summary: str | UnsetType | None = UNSET,
        topics: Sequence[str] | UnsetType | None = UNSET,
        reading_state: ReadingState | UnsetType = UNSET,
        read_next: bool | UnsetType = UNSET,
        restore: ReadingTimes | None = None,
        correlation_id: str | None = None,
    ) -> ItemView:
        """Change the fields that were sent. Marking a source read takes it out of "read next".

        `restore` is the undo of such a change: the times the source had before, given back with
        the state and the place they belong to, so it keeps its exact place in "read next".
        """

        names = UNSET if isinstance(topics, UnsetType) else _topic_titles(topics or ())
        fields = (title, summary, topics, reading_state, read_next)
        if all(isinstance(value, UnsetType) for value in fields):
            raise ValidationError("a change names at least one field")
        restored = restore or ReadingTimes()
        _check_restore_is_named(restored, reading_state, read_next)
        now = self.clock.now()

        def execute(session: TxSession) -> dict[str, Any]:
            item = self._locked(session, actor.user_id, item_id, expected_version)
            reading = item.reading
            if not isinstance(reading_state, UnsetType):
                reading = with_state(reading, reading_state, now)
            if not isinstance(read_next, UnsetType):
                reading = with_read_next(reading, read_next, now)
            reading = with_restored_times(reading, restored, now)
            changed = replace(
                item,
                title=item.title if isinstance(title, UnsetType) else _title(title),
                summary=item.summary if isinstance(summary, UnsetType) else _summary(summary),
                reading=reading,
                version=item.version + 1,
                updated_at=now,
            )
            self.store.save_item(session, changed)
            if not isinstance(names, UnsetType):
                self._set_topics(session, actor.user_id, item_id, names, now)
            self.audit(
                session,
                actor,
                "library_item.updated",
                "library_item",
                item_id,
                correlation_id=correlation_id,
            )
            return {"id": str(item_id)}

        sent = {"title": title, "summary": summary, "topics": names, "reading_state": reading_state}
        payload: dict[str, Any] = {
            name: value for name, value in sent.items() if not isinstance(value, UnsetType)
        }
        if not isinstance(read_next, UnsetType):
            payload["read_next"] = read_next
        if not restored.empty:
            payload["restore"] = {
                name: value.isoformat()
                for name, value in asdict(restored).items()
                if value is not None
            }
        return self.write(
            actor,
            "update_library_item",
            key=idempotency_key,
            payload={"item_id": str(item_id), "version": expected_version, **payload},
            execute=execute,
            answer=lambda session, _: self.store.view_of(session, actor.user_id, item_id),
        )

    def _locked(
        self, session: TxSession, owner_id: UUID, item_id: UUID, expected_version: int
    ) -> LibraryItem:
        item = self.store.get_item(session, owner_id, item_id, lock=True)
        if item.version != expected_version:
            raise ConflictError(
                "stale library item version", reason="stale_version", current_version=item.version
            )
        return item

    # --- reading --------------------------------------------------------------------------

    def list_items(
        self,
        actor: Actor,
        view: ItemListView,
        *,
        topic_id: UUID | None = None,
        limit: int = MAX_LIST_ITEMS,
        cursor: str | None = None,
    ) -> ItemList:
        """One page of the sources of a view, without their texts, and how many it holds."""

        validate_limit(limit, maximum=MAX_LIST_ITEMS)
        query_key = f"library:v1:{view.value}:{topic_id or ''}"
        token = self.cursors.decode_position(actor.user_id, cursor, query_key)
        after = None if token is None else _position(token)

        def operation(session: TxSession) -> tuple[list[tuple[ItemPosition, ItemView]], int]:
            owner_id = actor.user_id
            rows = self.store.list_items(
                session, owner_id, view, topic_id=topic_id, limit=limit + 1, after=after
            )
            return rows, self.store.count_items(session, owner_id, view, topic_id=topic_id)

        listed, total = self.read(actor, operation)
        page, next_cursor = paginate(
            listed,
            limit,
            lambda last: self.cursors.encode_position(actor.user_id, last[0].to_token(), query_key),
        )
        return ItemList([entry for _, entry in page], next_cursor, total)

    def list_topics(
        self, actor: Actor, *, limit: int = MAX_LIST_ITEMS, cursor: str | None = None
    ) -> Page[TopicView]:
        """One page of the owner's wiki pages by title, each with its number of sources."""

        validate_limit(limit, maximum=MAX_LIST_ITEMS)
        query_key = "library:v1:topics"
        after = self.cursors.decode_position(actor.user_id, cursor, query_key)
        topics = self.read(
            actor,
            lambda session: self.store.list_topics(
                session, actor.user_id, limit=limit + 1, after=after
            ),
        )
        return Page(
            *paginate(
                topics,
                limit,
                lambda last: self.cursors.encode_position(actor.user_id, last.title_key, query_key),
            )
        )

    def search(self, actor: Actor, query: str, *, limit: int = MAX_SEARCH_HITS) -> SearchHits:
        """Sources and pages that match the words of `query`."""

        validate_limit(limit, maximum=MAX_SEARCH_HITS)
        try:
            terms = parse_query(query).terms
        except ValueError as error:
            raise LibraryRefusedError("query_too_short") from error
        return self.read(
            actor, lambda session: self.store.search(session, actor.user_id, terms, limit=limit)
        )

    def get(
        self, actor: Actor, item_id: UUID, *, include_body: bool = False, offset: int = 0
    ) -> ItemDetail:
        """One source, with a piece of its text from character `offset` when asked."""

        if offset < 0:
            raise InvalidInputError("offset must not be negative")

        def operation(session: TxSession) -> ItemDetail:
            item = self.store.get_item(session, actor.user_id, item_id)
            return ItemDetail(
                view=self.store.view_of(session, actor.user_id, item_id),
                body_truncated=item.body_truncated,
                has_text=item.body_markdown is not None or item.capture_text is not None,
                text=_text_page(item, offset) if include_body else None,
            )

        return self.read(actor, operation)


# --- what is stored ------------------------------------------------------------------------


def reading_minutes(body: str) -> int:
    """How long the text takes to read, in whole minutes."""

    low, high = READING_MINUTES_RANGE
    return min(high, max(low, round(len(body.split()) / WORDS_PER_MINUTE)))


def _prepare(
    owner_id: UUID, source: SourceInput, captured_via: CapturedVia, now: datetime
) -> LibraryItem:
    """The source as a new row, with everything in it checked and made inert."""

    address = parse_source_url(source.url) if source.url is not None else None
    if source.body_markdown is not None and source.capture_text is not None:
        raise LibraryRefusedError("body_or_capture")
    body = None if source.body_markdown is None else _body(source.body_markdown)
    capture = None if source.capture_text is None else _capture(source.capture_text)
    if address is None and body is None and capture is None:
        raise LibraryRefusedError("source_empty")
    summary = _summary(source.summary)
    title = _title_for(source.title, address, body or capture)
    ready = capture is None and (body is not None or summary is not None)
    return LibraryItem(
        id=new_uuid7(),
        owner_id=owner_id,
        title=title,
        url=address.url if address else None,
        url_key=address.key if address else None,
        source_domain=address.domain if address else None,
        capture_text=capture,
        import_sha=None,
        body_markdown=body,
        body_truncated=source.body_truncated and body is not None,
        summary=summary,
        processing=Processing.PROCESSED if ready else Processing.UNPROCESSED,
        captured_via=captured_via,
        reading=with_read_next(Reading(), source.read_next, now),
        reading_minutes=None if body is None else reading_minutes(body),
        vault_slug=slugify(title),
        version=1,
        created_at=now,
        updated_at=now,
    )


def _filled(existing: LibraryItem, new: LibraryItem, now: datetime) -> LibraryItem | None:
    """`existing` with the text that came now, when it had none; else None."""

    if existing.body_markdown is not None or existing.capture_text is not None:
        return None
    if new.body_markdown is None and new.capture_text is None:
        return None
    return replace(
        existing,
        capture_text=new.capture_text,
        import_sha=existing.import_sha or new.import_sha,
        body_markdown=new.body_markdown,
        body_truncated=new.body_truncated,
        processing=new.processing,
        reading_minutes=new.reading_minutes,
        version=existing.version + 1,
        updated_at=now,
    )


def _check_restore_is_named(
    restored: ReadingTimes, reading_state: ReadingState | UnsetType, read_next: bool | UnsetType
) -> None:
    """An undo gives times back together with the state or the place they belong to."""

    names_state = not isinstance(reading_state, UnsetType)
    if restored.skimmed_at and not names_state:
        raise ValidationError("restoring a reading time names the reading state")
    if restored.read_next_at and read_next is not True:
        raise ValidationError("restoring a read next time names read_next as true")


def _body(value: str) -> str:
    body = neutralise(value, max_chars=MAX_BODY_CHARS)
    if not body.strip():
        raise LibraryRefusedError("body_empty")
    return body


def _capture(value: str) -> str:
    return check_capture_text(clean_text(value, multiline=True))


def _title(value: str) -> str:
    return one_line(value, MAX_TITLE_CHARS, "title_invalid")


def _title_for(title: str | None, address: SourceUrl | None, text: str | None) -> str:
    """The title that was given, else the first line of the text, else where it came from."""

    if title is not None and title.strip():
        return _title(title)
    for line in split_lines(text or ""):
        plain = " ".join(clean_text(line).strip("#*_> \t").split())
        if plain:
            return plain[:MAX_TITLE_CHARS].rstrip()
    if address is None:
        raise LibraryRefusedError("title_invalid")
    return address.domain[:MAX_TITLE_CHARS]


def _summary(value: str | None) -> str | None:
    """A summary as plain text with its line breaks; empty means none."""

    if value is None:
        return None
    text = clean_text(value, multiline=True).strip()
    if len(text) > MAX_SUMMARY_CHARS:
        raise LibraryRefusedError("summary_too_long")
    return text or None


def _topic_titles(values: Sequence[str]) -> tuple[str, ...]:
    if len(values) > MAX_TOPICS_PER_ITEM:
        raise LibraryRefusedError("too_many_topics")
    return tuple(topic_title(value) for value in values)


def topic_title(value: str) -> str:
    """A page title that a `[[link]]` can name: one line without brackets, `|` or `#`."""

    title = one_line(value, MAX_TITLE_CHARS, "topic_invalid")
    if any(character in title for character in "[]|#"):
        raise LibraryRefusedError("topic_invalid")
    return title


# --- what is read --------------------------------------------------------------------------


def _position(token: str) -> ItemPosition:
    try:
        return ItemPosition.from_token(token)
    except ValueError as error:
        raise InvalidInputError("invalid pagination cursor") from error


def _text_page(item: LibraryItem, offset: int) -> TextPage | None:
    """A piece of at most `MAX_TEXT_PAGE_CHARS`, cut at a line break when there is one."""

    raw = item.body_markdown is None
    text = item.capture_text if raw else item.body_markdown
    if text is None:
        return None
    if offset > len(text):
        raise InvalidInputError("offset is past the end of the text")
    end = min(len(text), offset + MAX_TEXT_PAGE_CHARS)
    if end < len(text):
        line_break = text.rfind("\n", offset, end)
        if line_break > offset:
            end = line_break + 1
    return TextPage(
        text=text[offset:end],
        first_line=text.count("\n", 0, offset) + 1 if raw else None,
        total_chars=len(text),
        next_offset=end if end < len(text) else None,
    )
