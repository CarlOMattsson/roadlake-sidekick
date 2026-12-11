"""The PostgreSQL side of the vault pass. Every statement names the owner it is for."""

from collections.abc import Callable, Generator, Mapping, Sequence
from contextlib import contextmanager
from typing import Final
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session, sessionmaker

from sidekick.library.domain.reading import ReadingState
from sidekick.library.domain.records import (
    Processing,
    VaultFileState,
    VaultRecordKind,
)
from sidekick.library.vault.ports import ChangeMark
from sidekick.library.vault.records import (
    ROOT_DIRECTORY,
    CaptureOutcome,
    InboxClip,
    ManifestEntry,
    VaultItem,
    VaultLibrary,
    VaultPage,
    VaultSettings,
)
from sidekick.shared.locale import AppLocale
from sidekick.shared.persistence.models import UserRow
from sidekick.shared.persistence.models.library import (
    LibraryItemPageRow,
    LibraryItemRow,
    LibraryPageRow,
    LibrarySettingsRow,
    LibraryVaultFileRow,
)
from sidekick.shared.persistence.stores.base import StoreBase

Capture = Callable[[UUID, InboxClip, str], CaptureOutcome]
"""Saves one clip of an owner: `LibraryItemService.import_clip`."""

# The manifest names files from the vault, as the owner sees them; the mirror names them from here.
_PREFIX: Final = f"{ROOT_DIRECTORY}/"


class SqlVaultStore(StoreBase):
    """Implements `VaultStore`. The language and the time zone are the instance's settings."""

    def __init__(
        self,
        session_factory: sessionmaker[Session],
        *,
        locale: AppLocale,
        zone: ZoneInfo,
        capture: Capture,
    ) -> None:
        super().__init__(session_factory)
        self._locale: AppLocale = locale
        self._zone = zone
        self._capture = capture

    def mirrored_owners(self) -> Sequence[UUID]:
        statement = (
            select(LibrarySettingsRow.owner_id)
            .join(UserRow, UserRow.id == LibrarySettingsRow.owner_id)
            .where(
                LibrarySettingsRow.enabled.is_(True),
                LibrarySettingsRow.vault_mirror.is_(True),
                UserRow.active.is_(True),
            )
            .order_by(LibrarySettingsRow.owner_id)
        )
        return self.transaction(lambda session: session.scalars(statement).all())

    @contextmanager
    def exclusive(self, owner_id: UUID) -> Generator[bool]:
        """A session lock on a connection of its own, outside any transaction.

        The connection is thrown away afterwards instead of unlocked: closing it drops the lock
        whatever state it is in, so a lock can never go back to the pool with it.
        """

        with self._session_factory() as session:
            engine = session.get_bind()
        if not isinstance(engine, Engine):
            raise TypeError("the vault pass needs a session factory bound to an engine")
        key = func.hashtextextended(f"sidekick:library-vault:{owner_id}", 0)
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
            alone = bool(connection.scalar(select(func.pg_try_advisory_lock(key))))
            try:
                yield alone
            finally:
                connection.invalidate()

    def change_mark(self, owner_id: UUID) -> ChangeMark:
        def read(session: Session) -> ChangeMark:
            moments = [
                session.scalar(
                    select(func.max(LibrarySettingsRow.updated_at)).where(
                        LibrarySettingsRow.owner_id == owner_id
                    )
                )
            ]
            records = 0
            for row in (LibraryItemRow, LibraryPageRow):
                # `greatest` passes over a NULL `trashed_at`.
                latest, live = session.execute(
                    select(
                        func.max(func.greatest(row.updated_at, row.trashed_at)),
                        func.count().filter(row.trashed_at.is_(None)),
                    ).where(row.owner_id == owner_id)
                ).one()
                moments.append(latest)
                records += live
            links = session.scalar(
                select(func.count()).where(LibraryItemPageRow.owner_id == owner_id)
            )
            known = [moment for moment in moments if moment is not None]
            return ChangeMark(max(known, default=None), records + (links or 0))

        return self.snapshot_transaction(read)

    def read_library(self, owner_id: UUID) -> VaultLibrary:
        return self.snapshot_transaction(
            lambda session: VaultLibrary(
                settings=self._settings(session, owner_id),
                items=self._items(session, owner_id),
                pages=self._pages(session, owner_id),
            )
        )

    def _settings(self, session: Session, owner_id: UUID) -> VaultSettings:
        note = session.scalar(
            select(LibrarySettingsRow.guide_note).where(LibrarySettingsRow.owner_id == owner_id)
        )
        return VaultSettings(locale=self._locale, guide_note=note)

    def _items(self, session: Session, owner_id: UUID) -> tuple[VaultItem, ...]:
        topics: dict[UUID, list[UUID]] = {}
        links = session.execute(
            select(LibraryItemPageRow.item_id, LibraryItemPageRow.page_id)
            .join(LibraryPageRow, LibraryPageRow.id == LibraryItemPageRow.page_id)
            .where(LibraryItemPageRow.owner_id == owner_id, LibraryPageRow.owner_id == owner_id)
            .order_by(LibraryPageRow.title_key, LibraryPageRow.id)
        )
        for item_id, page_id in links:
            topics.setdefault(item_id, []).append(page_id)
        row = LibraryItemRow
        found = session.execute(
            select(
                row.id,
                row.vault_slug,
                row.title,
                row.created_at,
                row.reading_state,
                row.read_next,
                row.url,
                row.summary,
                row.processing,
                row.body_truncated,
            )
            .where(row.owner_id == owner_id, row.trashed_at.is_(None))
            .order_by(row.created_at.desc(), row.id.desc())
        )
        return tuple(
            VaultItem(
                id=item.id,
                slug=item.vault_slug,
                title=item.title,
                saved=item.created_at.astimezone(self._zone).date(),
                reading_state=ReadingState(item.reading_state),
                read_next=item.read_next,
                source_url=item.url,
                summary=item.summary,
                topic_ids=tuple(topics.get(item.id, ())),
                processed=item.processing == Processing.PROCESSED.value,
                body_truncated=item.body_truncated,
            )
            for item in found
        )

    def _pages(self, session: Session, owner_id: UUID) -> tuple[VaultPage, ...]:
        row = LibraryPageRow
        found = session.execute(
            select(row.id, row.vault_slug, row.title, row.created_at)
            .where(row.owner_id == owner_id, row.trashed_at.is_(None))
            .order_by(row.title_key, row.id)
        )
        return tuple(
            VaultPage(
                page.id,
                page.vault_slug,
                page.title,
                page.created_at.astimezone(self._zone).date(),
            )
            for page in found
        )

    def read_bodies(
        self, owner_id: UUID, kind: VaultRecordKind, record_ids: Sequence[UUID]
    ) -> Mapping[UUID, str]:
        row = LibraryItemRow if kind is VaultRecordKind.ITEM else LibraryPageRow
        statement = select(row.id, row.body_markdown).where(
            row.owner_id == owner_id,
            row.id.in_(record_ids),
            row.trashed_at.is_(None),
            row.body_markdown.is_not(None),
        )
        return self.transaction(
            lambda session: {found: body or "" for found, body in session.execute(statement)}
        )

    def read_manifest(self, owner_id: UUID) -> Mapping[str, ManifestEntry]:
        def read(session: Session) -> dict[str, ManifestEntry]:
            entries: dict[str, ManifestEntry] = {}
            for row in self._files(session, owner_id):
                path = row.rel_path.removeprefix(_PREFIX)
                entries[path] = ManifestEntry(
                    path=path,
                    kind=VaultRecordKind(row.record_kind),
                    record_id=row.record_id,
                    sha=row.written_sha,
                    written_at=row.written_at,
                    state=VaultFileState(row.state),
                )
            return entries

        return self.transaction(read)

    def replace_manifest(self, owner_id: UUID, entries: Sequence[ManifestEntry]) -> None:
        def replace(session: Session) -> None:
            stored = {row.rel_path: row for row in self._files(session, owner_id)}
            for entry in entries:
                path = f"{_PREFIX}{entry.path}"
                row = stored.pop(path, None)
                if row is None:
                    row = LibraryVaultFileRow(owner_id=owner_id, rel_path=path)
                    session.add(row)
                row.record_kind = entry.kind.value
                row.record_id = entry.record_id
                row.written_sha = entry.sha
                row.written_at = entry.written_at
                row.state = entry.state.value
            for row in stored.values():
                session.delete(row)

        self.transaction(replace)

    @staticmethod
    def _files(session: Session, owner_id: UUID) -> Sequence[LibraryVaultFileRow]:
        return session.scalars(
            select(LibraryVaultFileRow).where(LibraryVaultFileRow.owner_id == owner_id)
        ).all()

    def capture(self, owner_id: UUID, clip: InboxClip, correlation_id: str) -> CaptureOutcome:
        """Save a clip through the use case every other capture goes through."""

        return self._capture(owner_id, clip, correlation_id)
