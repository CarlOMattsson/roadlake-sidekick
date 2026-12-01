"""The owner-scoped read behind `DayCommunications`. See `journal/domain/day_communications.py`.

One read of `communication_items`: a matter counts when it is not in the trash and any of these
moments falls inside the half-open day: it was created, its state changed or its fields were edited
(`updated_at`, `changed_at`, `resolved_at`), or a draft of it was saved (`updated_at` of its
drafts). The moments are the ones the rows already hold; no event log exists or is read.

A row carries the title, where the matter stands (open, deferred to a day, resolved) and the latest
moment it was touched inside the day. The state is the effective one the queue shows: a deferred
matter whose day has passed reads as open, and then carries no deferred day. The linked person, task
and project show by name only when the actor may read them (`contacts:read`, `tasks:read`,
`projects:read`); a link whose record is gone or in the trash shows no name. Never the note, a draft
or any text copied from elsewhere. The title is the owner's own and goes to the diary view only;
nothing here is sent to memory.
"""

from datetime import date, datetime, tzinfo

from sqlalchemy import and_, case, func, null, select
from sqlalchemy.orm import Session

from sidekick.communications.domain import ItemState, state_as_of
from sidekick.journal.domain.day_communications import (
    DAY_MATTER_LIMIT,
    DayCommunications,
    TouchedMatter,
)
from sidekick.journal.domain.day_done import day_bounds
from sidekick.shared.persistence.models import (
    CommunicationDraftRow,
    CommunicationItemRow,
    ContactRow,
    ProjectRow,
    TaskRow,
)
from sidekick.shared.types import Actor


def _day(moment: datetime | None, zone: tzinfo) -> date | None:
    return moment.astimezone(zone).date() if moment is not None else None


def read_day_communications(
    session: Session,
    actor: Actor,
    journal_date: date,
    zone: tzinfo,
    now: datetime,
    *,
    limit: int = DAY_MATTER_LIMIT,
) -> DayCommunications:
    """The owner's matters touched on the day, earliest first: at most `limit`, with the true
    counts of ongoing (open or deferred) and resolved matters, within one already-open transaction.
    `now` decides which deferred matters read as open again."""

    if "communications:read" not in actor.scopes:
        return DayCommunications()
    start, end = day_bounds(journal_date, zone)
    contacts = "contacts:read" in actor.scopes
    tasks = "tasks:read" in actor.scopes
    projects = "projects:read" in actor.scopes

    item = CommunicationItemRow
    draft_touched = (
        select(func.max(CommunicationDraftRow.updated_at))
        .where(
            CommunicationDraftRow.item_id == item.id,
            CommunicationDraftRow.owner_id == item.owner_id,
            CommunicationDraftRow.updated_at >= start,
            CommunicationDraftRow.updated_at < end,
        )
        .scalar_subquery()
    )
    moments = [
        case((and_(column >= start, column < end), column), else_=null())
        for column in (item.created_at, item.updated_at, item.changed_at, item.resolved_at)
    ]
    touched = func.greatest(*moments, draft_touched)
    scope = (item.owner_id == actor.user_id, item.trashed_at.is_(None), touched.is_not(None))

    counts = session.execute(
        select(
            func.count().filter(item.state != "resolved"),
            func.count().filter(item.state == "resolved"),
        ).where(*scope)
    ).one()

    query = select(
        item.id,
        item.title,
        item.state,
        item.deferred_until,
        touched.label("touched_at"),
        ContactRow.display_name if contacts else null(),
        TaskRow.title if tasks else null(),
        ProjectRow.title if projects else null(),
    ).select_from(item)
    # Each link is joined on the owner as well, and only for a record that is not in the trash.
    if contacts:
        query = query.outerjoin(
            ContactRow,
            and_(
                ContactRow.id == item.contact_id,
                ContactRow.owner_id == item.owner_id,
                ContactRow.trashed_at.is_(None),
            ),
        )
    if tasks:
        query = query.outerjoin(
            TaskRow,
            and_(
                TaskRow.id == item.task_id,
                TaskRow.owner_id == item.owner_id,
                TaskRow.trashed_at.is_(None),
            ),
        )
    if projects:
        query = query.outerjoin(
            ProjectRow,
            and_(
                ProjectRow.id == item.project_id,
                ProjectRow.owner_id == item.owner_id,
                ProjectRow.trashed_at.is_(None),
            ),
        )
    rows = session.execute(query.where(*scope).order_by(touched.asc(), item.id.asc()).limit(limit))
    matters: list[TouchedMatter] = []
    for row in rows:
        state = state_as_of(ItemState(row[2]), row[3], now)
        matters.append(
            TouchedMatter(
                id=row[0],
                title=row[1],
                state=state.value,
                deferred_on=_day(row[3], zone) if state is ItemState.DEFERRED else None,
                touched_at=row[4],
                contact_name=row[5],
                task_title=row[6],
                project_title=row[7],
            )
        )
    return DayCommunications(
        matters=tuple(matters),
        ongoing=counts[0],
        resolved=counts[1],
        truncated=counts[0] + counts[1] > limit,
    )
