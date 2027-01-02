"""One row per web session in `web_open_views`, overwritten by each report."""

from __future__ import annotations

from datetime import datetime
from typing import cast
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from sidekick.open_view.domain import ObjectKind, OpenObject, OpenView, Room, SeenView, View
from sidekick.shared.auth import TOKEN_PURPOSE_WEB, WEB_SESSION_IDLE_LIMIT
from sidekick.shared.persistence.models import PersonalAccessTokenRow, UserRow, WebOpenViewRow
from sidekick.shared.persistence.stores.base import StoreBase


class SqlOpenViewStore(StoreBase):
    def put(
        self, session: Session, owner_id: UUID, session_id: UUID, view: OpenView, now: datetime
    ) -> None:
        # Locked until this write commits, so a revocation under way waits and then deletes the row.
        live = session.scalar(
            select(PersonalAccessTokenRow.id)
            .where(
                PersonalAccessTokenRow.id == session_id,
                PersonalAccessTokenRow.user_id == owner_id,
                PersonalAccessTokenRow.purpose == TOKEN_PURPOSE_WEB,
                PersonalAccessTokenRow.revoked_at.is_(None),
            )
            .with_for_update(read=True)
        )
        if live is None:
            return
        values = {
            "owner_id": owner_id,
            "room": view.room,
            "view": view.view,
            "object_kind": view.object.kind if view.object else None,
            "object_id": view.object.id if view.object else None,
            "marked_task_ids": list(view.marked_task_ids),
            "seen_at": now,
        }
        session.execute(
            insert(WebOpenViewRow)
            .values(session_id=session_id, **values)
            .on_conflict_do_update(index_elements=[WebOpenViewRow.session_id], set_=values)
        )

    def remove(self, session: Session, session_id: UUID) -> None:
        session.execute(delete(WebOpenViewRow).where(WebOpenViewRow.session_id == session_id))

    def latest(
        self, session: Session, owner_id: UUID, *, seen_after: datetime, now: datetime
    ) -> SeenView | None:
        row = session.scalar(
            select(WebOpenViewRow)
            .join(PersonalAccessTokenRow, PersonalAccessTokenRow.id == WebOpenViewRow.session_id)
            .join(UserRow, UserRow.id == PersonalAccessTokenRow.user_id)
            .where(
                WebOpenViewRow.owner_id == owner_id,
                WebOpenViewRow.seen_at > seen_after,
                PersonalAccessTokenRow.user_id == owner_id,
                PersonalAccessTokenRow.purpose == TOKEN_PURPOSE_WEB,
                PersonalAccessTokenRow.revoked_at.is_(None),
                PersonalAccessTokenRow.expires_at > now,
                PersonalAccessTokenRow.last_used_at > now - WEB_SESSION_IDLE_LIMIT,
                UserRow.active.is_(True),
            )
            .order_by(WebOpenViewRow.seen_at.desc(), WebOpenViewRow.session_id)
            .limit(1)
        )
        if row is None:
            return None
        opened = None
        if row.object_kind is not None and row.object_id is not None:
            opened = OpenObject(cast("ObjectKind", row.object_kind), row.object_id)
        view = OpenView(
            cast("Room", row.room), cast("View", row.view), opened, tuple(row.marked_task_ids)
        )
        return SeenView(view, row.seen_at)

    def remove_seen_before(self, session: Session, before: datetime) -> int:
        removed = session.scalars(
            delete(WebOpenViewRow)
            .where(WebOpenViewRow.seen_at <= before)
            .returning(WebOpenViewRow.session_id)
        )
        return len(removed.all())
