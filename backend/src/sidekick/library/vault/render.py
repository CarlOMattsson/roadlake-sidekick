"""The library as Markdown files for Obsidian. Pure: records in, file contents out.

The same files are mirrored to the owner's folder and packed in the zip. The output depends only on
the library, so an unchanged library renders to the same bytes and the mirror has nothing to write.

Every text from a record is made inert here as well, although it was when it was stored
(`neutralise` is idempotent): this is the last step before another program reads it. Sidekick's own
links are added afterwards, and only from file names that the naming rules accept.
"""

import io
import re
import zipfile
from collections.abc import Iterable, Iterator, Mapping, Sequence
from datetime import datetime
from itertools import batched
from uuid import UUID

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.markdown_safety import (
    MarkdownKind,
    MarkdownRefusedError,
    neutralise,
)
from sidekick.library.domain.naming import is_vault_filename, parse_source_url, title_key
from sidekick.library.vault.front_matter import Value, compose, one_line
from sidekick.library.vault.records import (
    GUIDE_FILE,
    INDEX_FILE,
    ROOT_DIRECTORY,
    SOURCES_DIRECTORY,
    WIKI_DIRECTORY,
    ManifestEntry,
    ReadBodies,
    ReadingState,
    VaultFile,
    VaultFileState,
    VaultItem,
    VaultLibrary,
    VaultPage,
    VaultRecordKind,
)
from sidekick.library.vault.words import WORDS

BODY_BATCH = 50
MAX_INDEX_BYTES = 400 * 1024
"""Room for the front matter below `MAX_FILE_BYTES`; records that do not fit are counted."""
MAX_LINKS_PER_PAGE = 2_000
"""Links beyond this stay text, so a page of nothing but links keeps under `MAX_FILE_BYTES`."""
MAX_LISTED_SOURCES = 500

_ZIP_TIME = (2026, 1, 1, 0, 0, 0)
_CODE_FENCE = re.compile(r"`{3,}")
_CODE_SPAN_OR_LINK = re.compile(
    r"(?P<code>(?<!`)(?P<ticks>`+)(?!`).*?(?<!`)(?P=ticks)(?!`))"
    r"|(?<!\\)\[\[(?P<inner>[^\[\]]{1,400})\]\]"
)
_LINK_SYNTAX = re.compile(r"[\[\]|`\\]")
"""What may not stand in the shown text of a link: it would end the link or start a code span."""
_OWN_HEADING = re.compile(r"\n*[ ]{0,3}# \S")
"""A body that opens with a first-level heading of its own: Sidekick then writes no second one."""
_KIND_DIRECTORIES = {
    VaultRecordKind.ITEM: SOURCES_DIRECTORY,
    VaultRecordKind.PAGE: WIKI_DIRECTORY,
}


def kept_file_names(manifest: Mapping[str, ManifestEntry]) -> dict[UUID, str]:
    """The file name that each record was first written under, from the manifest.

    A file name is decided once. A page that is renamed keeps the name of its file, so the links
    that the owner has written to it go on working; only a record whose file is gone from the
    manifest (removed, or never written) gets a name from its present slug.
    """

    found: dict[UUID, tuple[tuple[bool, datetime, str], str]] = {}
    for path, entry in manifest.items():
        directory = _KIND_DIRECTORIES.get(entry.kind)
        parent, _, name = path.rpartition("/")
        if (
            directory is None
            or entry.record_id is None
            or parent != directory
            or not is_vault_filename(name)
            or name[-11:-3] != entry.record_id.hex[-8:]
        ):
            continue
        rank = (entry.state is VaultFileState.ORPHAN, entry.written_at, path)
        known = found.get(entry.record_id)
        if known is None or rank < known[0]:
            found[entry.record_id] = (rank, name)
    return {record_id: name for record_id, (_, name) in found.items()}


class VaultRenderer:
    """Renders one library. Build a new one when the library has changed."""

    def __init__(
        self, library: VaultLibrary, manifest: Mapping[str, ManifestEntry] | None = None
    ) -> None:
        self._library = library
        self._names = kept_file_names(manifest or {})
        self._words = WORDS[library.settings.locale]
        self._pages = {page.id: page for page in library.pages}
        self._pages_by_title = {title_key(page.title): page for page in library.pages}
        self._items_by_title: dict[str, VaultItem | None] = {}
        for item in library.items:
            key = title_key(item.title)
            self._items_by_title[key] = None if key in self._items_by_title else item
        self._sources: dict[UUID, list[VaultItem]] = {}
        for item in library.items:
            for topic in item.topic_ids:
                self._sources.setdefault(topic, []).append(item)

    def _name(self, record: VaultItem | VaultPage) -> str:
        """The file name of a record: the one it was written under, else from its slug."""

        return self._names.get(record.id) or record.file_name

    def _link(self, record: VaultItem | VaultPage) -> str:
        """A link by file name alone: it is unique and works wherever the vault is opened."""

        title = " ".join(_LINK_SYNTAX.sub(" ", _inline(record.title).replace("\\", "")).split())
        return f"[[{self._name(record)[:-3]}|{title or record.slug}]]"

    def files(self, read_bodies: ReadBodies) -> Iterator[VaultFile]:
        """Every file of the folder, the index last so that it never names a file before it exists.

        Bodies are asked for in batches and not kept, so a large library does not fill the memory.
        """

        yield self._guide()
        for pages in batched(self._library.pages, BODY_BATCH, strict=False):
            bodies = read_bodies(VaultRecordKind.PAGE, [page.id for page in pages])
            for page in pages:
                yield self._page(page, bodies.get(page.id, ""))
        for items in batched(self._library.items, BODY_BATCH, strict=False):
            bodies = read_bodies(VaultRecordKind.ITEM, [item.id for item in items])
            for item in items:
                yield self._item(item, bodies.get(item.id, ""))
        yield self._index()

    # --- one source ------------------------------------------------------------------------------

    def _item(self, item: VaultItem, body: str) -> VaultFile:
        words = self._words
        topics = [self._pages[topic] for topic in item.topic_ids if topic in self._pages]
        blocks = [f"# {_inline(item.title)}"]
        url = _safe_url(item.source_url)
        if url is not None:
            blocks.append(f"[{url[1]}]({url[0]})")
        if topics:
            blocks.append(f"{words.topics}: " + ", ".join(self._link(topic) for topic in topics))
        if item.summary and item.summary.strip():
            blocks += [f"## {words.summary}", self._safe(item.summary, MarkdownKind.SOURCE)]
        if not item.processed:
            blocks.append(f"*{words.unprocessed}*")
        elif body.strip():
            blocks += [f"## {words.text}", self._safe(body, MarkdownKind.SOURCE)]
            if item.body_truncated:
                blocks.append(f"*{words.truncated}*")
        fields: list[tuple[str, Value]] = [
            ("sidekick_id", str(item.id)),
            ("sidekick_kind", VaultRecordKind.ITEM.value),
            ("title", item.title),
            *([("source_url", url[0])] if url is not None else []),
            ("saved", item.saved.isoformat()),
            ("reading_state", item.reading_state.value),
            ("read_next", item.read_next),
            ("topics", [self._link(topic) for topic in topics]),
        ]
        path = f"{SOURCES_DIRECTORY}/{self._name(item)}"
        return _file(path, VaultRecordKind.ITEM, item.id, fields, blocks)

    # --- one wiki page ---------------------------------------------------------------------------

    def _page(self, page: VaultPage, body: str) -> VaultFile:
        text = self._resolve_links(self._safe(body, MarkdownKind.PAGE)) if body.strip() else ""
        # A body that opens with its own title shows that one, and Sidekick adds none.
        blocks = [] if _OWN_HEADING.match(text) else [f"# {_inline(page.title)}"]
        if text:
            blocks.append(text)
        sources = self._sources.get(page.id, [])
        if sources:
            lines = [f"- {self._link(item)}" for item in sources[:MAX_LISTED_SOURCES]]
            if len(sources) > MAX_LISTED_SOURCES:
                lines.append(self._more(len(sources) - MAX_LISTED_SOURCES))
            blocks += [f"## {self._words.sources}", "\n".join(lines)]
        fields: list[tuple[str, Value]] = [
            ("sidekick_id", str(page.id)),
            ("sidekick_kind", VaultRecordKind.PAGE.value),
            ("title", page.title),
            ("saved", page.saved.isoformat()),
        ]
        path = f"{WIKI_DIRECTORY}/{self._name(page)}"
        return _file(path, VaultRecordKind.PAGE, page.id, fields, blocks)

    def _resolve_links(self, text: str) -> str:
        """`[[Title]]` as a link to that page's file; a title that no page has becomes text.

        `text` comes from `neutralise`, whose code blocks always open and close with a fence at
        the start of a line, so a fence line is enough to tell code from prose.
        """

        remaining = MAX_LINKS_PER_PAGE
        fence: str | None = None
        lines: list[str] = []
        for line in text.split("\n"):
            run = _CODE_FENCE.match(line)
            if fence is not None:
                fence = None if line == fence else fence
                lines.append(line)
                continue
            if run is not None:
                fence = run.group()
                lines.append(line)
                continue
            in_table = line.lstrip().startswith("|")

            def replace(found: re.Match[str], in_table: bool = in_table) -> str:
                nonlocal remaining
                inner = found.group("inner")
                if inner is None:
                    return found.group()
                target, _, alias = inner.partition("|")
                key = title_key(target.split("#", 1)[0])
                linked = self._pages_by_title.get(key) or self._items_by_title.get(key)
                if linked is None or remaining <= 0:
                    return f"\\[\\[{inner}\\]\\]"
                remaining -= 1
                shown = alias.strip() or target.strip()
                return f"[[{self._name(linked)[:-3]}{'\\|' if in_table else '|'}{shown}]]"

            lines.append(_CODE_SPAN_OR_LINK.sub(replace, line))
        return "\n".join(lines)

    # --- the index and the guide -----------------------------------------------------------------

    def _index(self) -> VaultFile:
        words = self._words
        items = self._library.items
        sections: list[tuple[str, Sequence[VaultItem | VaultPage]]] = [
            (f"## {words.read_next}", [item for item in items if item.read_next]),
            (
                f"## {words.wiki}",
                sorted(self._library.pages, key=lambda page: title_key(page.title)),
            ),
        ]
        sections += [
            (
                f"## {words.sources}: {words.states[state].lower()}",
                [item for item in items if item.reading_state is state],
            )
            for state in ReadingState
        ]
        blocks = [f"# {words.index_title}", words.index_intro]
        budget = MAX_INDEX_BYTES
        for heading, records in sections:
            lines: list[str] = []
            for position, record in enumerate(records):
                line = f"- {self._link(record)}"
                budget -= len(line.encode()) + 1
                if budget < 0:
                    lines.append(self._more(len(records) - position))
                    break
                lines.append(line)
            blocks += [heading, "\n".join(lines) or f"*{words.nothing_yet}*"]
        fields: list[tuple[str, Value]] = [("sidekick_kind", VaultRecordKind.INDEX.value)]
        return _file(INDEX_FILE, VaultRecordKind.INDEX, None, fields, blocks)

    def _guide(self) -> VaultFile:
        words = self._words
        blocks = [f"# {words.guide_title}", words.guide]
        note = self._library.settings.guide_note
        if note and note.strip():
            blocks += [f"## {words.guide_note_heading}", self._safe(note, MarkdownKind.SOURCE)]
        fields: list[tuple[str, Value]] = [("sidekick_kind", VaultRecordKind.GUIDE.value)]
        return _file(GUIDE_FILE, VaultRecordKind.GUIDE, None, fields, blocks)

    def _more(self, count: int) -> str:
        return f"- {self._words.more.format(count=count)}"

    def _safe(self, text: str, kind: MarkdownKind) -> str:
        try:
            return neutralise(text, kind=kind)
        except MarkdownRefusedError:
            return f"*{self._words.unreadable}*"


def vault_zip(files: Iterable[VaultFile]) -> bytes:
    """The files as a zip with the same layout as the folder. The same files give the same bytes."""

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in files:
            entry = zipfile.ZipInfo(f"{ROOT_DIRECTORY}/{file.path}", date_time=_ZIP_TIME)
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o600 << 16
            archive.writestr(entry, file.content)
    return buffer.getvalue()


def _file(
    path: str,
    kind: VaultRecordKind,
    record_id: UUID | None,
    fields: Sequence[tuple[str, Value]],
    blocks: Sequence[str],
) -> VaultFile:
    content, sha = compose(fields, "\n\n".join(blocks))
    return VaultFile(path=path, kind=kind, record_id=record_id, content=content, sha=sha)


def _inline(text: str) -> str:
    """A title inside a line of Markdown. The leading word keeps it from starting a block."""

    return neutralise(f"x {one_line(text)}")[2:].strip()


def _safe_url(raw: str | None) -> tuple[str, str] | None:
    """The address and its domain when the library's rules still accept it."""

    if not raw:
        return None
    try:
        source = parse_source_url(raw)
    except LibraryRefusedError:
        return None
    return source.url, source.domain
