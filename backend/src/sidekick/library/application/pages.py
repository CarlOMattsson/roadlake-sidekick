"""The wiki: pages Claude writes from the sources, with revisions and `[[links]]` between them.

A page is found by its title, so a link names a title and works as soon as the page exists. Every
save is a new revision and the earlier ones stay readable for a while.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any, Final
from uuid import UUID

from sidekick.library.application.common import READ_SCOPE, LibraryUseCases, current_author, id_of
from sidekick.library.application.items import topic_title
from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.markdown_safety import MarkdownKind, neutralise
from sidekick.library.domain.naming import slugify, title_key
from sidekick.library.domain.records import (
    MAX_PAGE_CHARS,
    Author,
    ItemView,
    LibraryPage,
    TopicRef,
)
from sidekick.library.pages_store import new_page
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.types import Actor, TxSession

MAX_LINKED_ITEMS: Final = 20
MAX_LISTED_SOURCES: Final = 25
MAX_LISTED_LINKS: Final = 50

_LINK = re.compile(r"\[\[([^\[\]|#\n]{1,200})(?:#[^\[\]|\n]{0,200})?(?:\|[^\[\]\n]{0,200})?\]\]")


@dataclass(frozen=True, slots=True)
class RevisionInfo:
    revision: int
    written_by: Author
    created_at: datetime


@dataclass(frozen=True, slots=True)
class PageDetail:
    page: LibraryPage
    links: tuple[TopicRef, ...]
    """The pages the text's `[[links]]` lead to."""
    missing_links: tuple[str, ...]
    """Linked titles no page has yet."""
    linked_from: tuple[TopicRef, ...]
    sources: tuple[ItemView, ...]
    revisions: tuple[RevisionInfo, ...]
    shown_revision: int
    """The revision `page.title` and `page.body_markdown` are of."""


def linked_titles(body: str) -> tuple[str, ...]:
    """The titles a text links to, each once, in order."""

    titles: dict[str, str] = {}
    for found in _LINK.finditer(body):
        title = " ".join(found.group(1).split())
        if title:
            titles.setdefault(title_key(title), title)
    return tuple(titles.values())


class LibraryPageService(LibraryUseCases):
    def save(
        self,
        actor: Actor,
        *,
        title: str,
        body_markdown: str,
        idempotency_key: str,
        page_id: UUID | None = None,
        expected_version: int | None = None,
        item_ids: Sequence[UUID] = (),
        correlation_id: str | None = None,
    ) -> PageDetail:
        """Write a new page, or the next revision of `page_id`. `item_ids` are added as sources.

        A title another live page has is refused, so two pages never answer to one link.
        """

        if (page_id is None) != (expected_version is None):
            raise LibraryRefusedError("page_and_version")
        if len(item_ids) > MAX_LINKED_ITEMS:
            raise LibraryRefusedError("too_many_sources")
        name = topic_title(title)
        body = neutralise(body_markdown, kind=MarkdownKind.PAGE, max_chars=MAX_PAGE_CHARS)
        now = self.clock.now()

        def execute(session: TxSession) -> dict[str, Any]:
            if page_id is None:
                page = new_page(actor.user_id, name, body, current_author(), now)
                self.store.insert_page(session, page)
            else:
                page = self._next_revision(session, actor, page_id, expected_version, name, body)
                self.store.save_page(session, page)
            self.store.add_page_items(session, actor.user_id, page.id, item_ids)
            self.audit(
                session,
                actor,
                "library_page.created" if page_id is None else "library_page.updated",
                "library_page",
                page.id,
                correlation_id=correlation_id,
            )
            return {"id": str(page.id)}

        return self.write(
            actor,
            "save_library_page",
            key=idempotency_key,
            payload={
                "page_id": str(page_id) if page_id else None,
                "version": expected_version,
                "title": name,
                "body": body_markdown,
                "items": [str(item_id) for item_id in item_ids],
            },
            execute=execute,
            answer=lambda session, record: self._detail(session, actor.user_id, id_of(record)),
        )

    def _next_revision(
        self,
        session: TxSession,
        actor: Actor,
        page_id: UUID,
        expected_version: int | None,
        title: str,
        body: str,
    ) -> LibraryPage:
        page = self.store.get_page(session, actor.user_id, page_id, lock=True)
        if page.version != expected_version:
            raise ConflictError(
                "stale library page version", reason="stale_version", current_version=page.version
            )
        return replace(
            page,
            title=title,
            title_key=title_key(title),
            body_markdown=body,
            written_by=current_author(),
            revision=page.revision + 1,
            # The slug names a file in the owner's folder, so it stays while the name does.
            vault_slug=page.vault_slug if title == page.title else slugify(title),
            version=page.version + 1,
            updated_at=self.clock.now(),
        )

    def get(
        self,
        actor: Actor,
        *,
        page_id: UUID | None = None,
        title: str | None = None,
        revision: int | None = None,
    ) -> PageDetail:
        """A page by id or by the title a link names, as it is now or as one kept revision was."""

        actor.require(READ_SCOPE)  # before the input is judged
        if (page_id is None) == (title is None):
            raise LibraryRefusedError("page_or_title")

        def operation(session: TxSession) -> PageDetail:
            found = page_id
            if found is None:
                key = title_key(title or "")
                ref = self.store.pages_by_title_key(session, actor.user_id, [key]).get(key)
                if ref is None:
                    raise NotFoundError("library page not found")
                found = ref.id
            return self._detail(session, actor.user_id, found, revision)

        return self.read(actor, operation)

    def _detail(
        self, session: TxSession, owner_id: UUID, page_id: UUID, revision: int | None = None
    ) -> PageDetail:
        page = self.store.get_page(session, owner_id, page_id)
        linked_from = [
            TopicRef(other.id, other.title)
            for other in self.store.linking_pages(session, owner_id, page)
            if page.title_key in map(title_key, linked_titles(other.body_markdown))
        ]
        if revision is not None and revision != page.revision:
            old_title, old_body = self.store.revision_text(session, owner_id, page_id, revision)
            page = replace(page, title=old_title, body_markdown=old_body)
        titles = linked_titles(page.body_markdown)[:MAX_LISTED_LINKS]
        known = self.store.pages_by_title_key(session, owner_id, map(title_key, titles))
        targets = [known.get(title_key(title)) for title in titles]
        return PageDetail(
            page=page,
            links=tuple(target for target in targets if target is not None),
            missing_links=tuple(
                title for title, target in zip(titles, targets, strict=True) if target is None
            ),
            linked_from=tuple(linked_from[:MAX_LISTED_LINKS]),
            sources=tuple(
                self.store.page_items(session, owner_id, page_id, limit=MAX_LISTED_SOURCES)
            ),
            revisions=tuple(
                RevisionInfo(*entry)
                for entry in self.store.list_revisions(session, owner_id, page_id)
            ),
            shown_revision=revision or page.revision,
        )
