"""The priority board, read and written owner-filtered.

Every statement names the owner, and a row of another owner answers as not found, so no id reveals
whether a row exists. `title` and `note` are text the owner and Claude write; nothing here logs
them. The runtime role cannot delete (migration 128): an ended priority is a closed row.
"""

import logging
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import cast
from uuid import UUID

from sqlalchemy import ColumnElement, Integer, ScalarSelect, case, exists, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import InstrumentedAttribute, Session

from sidekick.priorities.domain import (
    EMPTY_VERSION,
    TIER_ORDER,
    Board,
    Ended,
    Link,
    LinkKind,
    LinkRef,
    LinkStatus,
    Priority,
    Tier,
    WrittenBy,
    ordered,
    tier_sort_rank,
)
from sidekick.shared.errors import ConflictError, NotFoundError
from sidekick.shared.persistence.models import (
    CommunicationItemRow,
    ContactRow,
    DomainRow,
    PriorityBoardRow,
    PriorityLinkRow,
    PriorityRow,
    ProcessRow,
    ProjectRow,
    TaskContactRow,
    TaskRow,
)
from sidekick.shared.persistence.stores.base import StoreBase

LOGGER = logging.getLogger("sidekick.priorities.persistence")

_SLOT_CONSTRAINT = "sidekick.uq_priorities_active_slot"

_LINK_COLUMNS: dict[LinkKind, str] = {
    LinkKind.DOMAIN: "domain_id",
    LinkKind.PROJECT: "project_id",
    LinkKind.PROCESS: "process_id",
    LinkKind.CONTACT: "contact_id",
    LinkKind.TASK: "task_id",
}
_LinkModel = (
    type[DomainRow] | type[ProjectRow] | type[ProcessRow] | type[ContactRow] | type[TaskRow]
)
_LINK_MODELS: dict[LinkKind, _LinkModel] = {
    LinkKind.DOMAIN: DomainRow,
    LinkKind.PROJECT: ProjectRow,
    LinkKind.PROCESS: ProcessRow,
    LinkKind.CONTACT: ContactRow,
    LinkKind.TASK: TaskRow,
}
_LINK_NAMES: dict[LinkKind, InstrumentedAttribute[str]] = {
    LinkKind.DOMAIN: DomainRow.name,
    LinkKind.PROJECT: ProjectRow.title,
    LinkKind.PROCESS: ProcessRow.name,
    LinkKind.CONTACT: ContactRow.display_name,
    LinkKind.TASK: TaskRow.title,
}


_LINK_INACTIVE: dict[LinkKind, ColumnElement[bool]] = {
    LinkKind.DOMAIN: DomainRow.status == "archived",
    LinkKind.PROJECT: or_(ProjectRow.status == "completed", ProjectRow.archived_at.is_not(None)),
    LinkKind.PROCESS: ProcessRow.status.in_(("completed", "archived")),
    LinkKind.CONTACT: ContactRow.archived.is_(True),
    LinkKind.TASK: or_(TaskRow.status == "completed", TaskRow.archived_at.is_not(None)),
}


def _sort_rank() -> ColumnElement[int]:
    """The tier of a priority row as `tier_sort_rank` numbers it, so the smallest is the best."""

    return case(
        *((PriorityRow.tier == tier.value, tier_sort_rank(tier)) for tier in TIER_ORDER),
        else_=tier_sort_rank(Tier.NOT_NOW),
    )


_KIND_OF_MODEL: dict[_LinkModel, LinkKind] = {model: kind for kind, model in _LINK_MODELS.items()}


def _alive(record: _LinkModel) -> list[ColumnElement[bool]]:
    """The conditions under which a record passes a tier on: not trashed, archived or completed."""

    return [record.trashed_at.is_(None), ~_LINK_INACTIVE[_KIND_OF_MODEL[record]]]


_Subject = type[TaskRow] | type[CommunicationItemRow]


def _best_through(
    link_column: InstrumentedAttribute[UUID | None],
    reached: ColumnElement[bool],
    target: _LinkModel | None,
    subject: _Subject,
) -> ScalarSelect[int]:
    """The best tier among the verified links in force whose `link_column` record `reached` holds
    for, as a value correlated to the `subject` row (a Task, or a Communications matter). `target`
    is the linked record, which has to be alive; None when that record is the Task itself, whose
    own state the caller already reads; only a Task has such a link."""

    if target is None and subject is not TaskRow:
        raise ValueError("a null target is the Task itself, so the subject has to be a Task")
    live = _alive(target if target is not None else TaskRow)
    statement = (
        select(func.min(_sort_rank()))
        .select_from(PriorityLinkRow)
        .join(
            PriorityRow,
            (PriorityRow.id == PriorityLinkRow.priority_id)
            & (PriorityRow.owner_id == PriorityLinkRow.owner_id),
        )
    )
    if target is not None:
        statement = statement.join(
            target,
            (target.id == link_column) & (target.owner_id == PriorityLinkRow.owner_id),
        )
    return (
        statement.where(
            PriorityLinkRow.owner_id == subject.owner_id,
            PriorityLinkRow.status == "verified",
            PriorityRow.active_until.is_(None),
            reached,
            *live,
        )
        .correlate(subject)
        .scalar_subquery()
    )


def _task_area(*, through_alive: bool) -> ColumnElement[UUID | None]:
    """The area of a Task as the board reads it: its own, else its project's, else its process's.

    With `through_alive` a project or process that is trashed, archived or completed leads to no
    area, so it passes no tier on. Correlated to `TaskRow` of the enclosing statement."""

    project_area = (
        select(ProjectRow.domain_id)
        .where(
            ProjectRow.id == TaskRow.project_id,
            *(_alive(ProjectRow) if through_alive else ()),
        )
        .correlate(TaskRow)
        .scalar_subquery()
    )
    process_area = (
        select(ProcessRow.domain_id)
        .where(
            ProcessRow.id == TaskRow.process_id,
            *(_alive(ProcessRow) if through_alive else ()),
        )
        .correlate(TaskRow)
        .scalar_subquery()
    )
    return func.coalesce(TaskRow.domain_id, project_area, process_area)


def _task_reached_by(link: LinkRef) -> ColumnElement[bool]:
    """Whether the Task row of the enclosing statement is one the linked record reaches."""

    if link.kind is LinkKind.TASK:
        return TaskRow.id == link.id
    if link.kind is LinkKind.PROJECT:
        return TaskRow.project_id == link.id
    if link.kind is LinkKind.PROCESS:
        return TaskRow.process_id == link.id
    if link.kind is LinkKind.DOMAIN:
        # Work that was done counts for the area also after its project was closed.
        return _task_area(through_alive=False) == link.id
    return exists(
        select(1)
        .where(
            TaskContactRow.task_id == TaskRow.id,
            TaskContactRow.owner_id == TaskRow.owner_id,
            TaskContactRow.contact_id == link.id,
        )
        .correlate(TaskRow)
    )


def task_tier_rank() -> ColumnElement[int]:
    """The best tier a Task takes from the board, as `tier_sort_rank` numbers it, or NULL.

    Correlated to `TaskRow` of the enclosing statement, which names the owner. Only a verified
    link of a priority in force counts, and only while the linked record is alive (not trashed,
    archived or completed), the rule a read applies to a link's own status. A Task takes the best
    tier among priorities that link it directly, its project, its process, its area (its own, or
    its project's or process's while that one is alive too) or one of its contacts.
    """

    area = _task_area(through_alive=True)
    of_contact = exists(
        select(1)
        .where(
            TaskContactRow.task_id == TaskRow.id,
            TaskContactRow.owner_id == TaskRow.owner_id,
            TaskContactRow.contact_id == PriorityLinkRow.contact_id,
        )
        .correlate(TaskRow, PriorityLinkRow)
    )
    return func.least(
        _best_through(
            PriorityLinkRow.task_id, PriorityLinkRow.task_id == TaskRow.id, None, TaskRow
        ),
        _best_through(
            PriorityLinkRow.project_id,
            PriorityLinkRow.project_id == TaskRow.project_id,
            ProjectRow,
            TaskRow,
        ),
        _best_through(
            PriorityLinkRow.process_id,
            PriorityLinkRow.process_id == TaskRow.process_id,
            ProcessRow,
            TaskRow,
        ),
        _best_through(
            PriorityLinkRow.domain_id, PriorityLinkRow.domain_id == area, DomainRow, TaskRow
        ),
        _best_through(PriorityLinkRow.contact_id, of_contact, ContactRow, TaskRow),
        type_=Integer,
    )


def matter_tier_rank() -> ColumnElement[int]:
    """The best tier a Communications matter takes from the board, as `tier_sort_rank` numbers
    it, or NULL.

    Correlated to `CommunicationItemRow` of the enclosing statement, which names the owner. The
    rule is the Task's, over the links the matter holds: its contact, its project (or the area of
    that project while it is alive) and its task (with everything the task itself takes). Only a
    verified link of a priority in force counts, and only while the linked record is alive.
    Nothing of the matter's text, and nothing a source says about it, is read.
    """

    matter = CommunicationItemRow
    project_area = (
        select(ProjectRow.domain_id)
        .where(
            ProjectRow.id == matter.project_id,
            ProjectRow.owner_id == matter.owner_id,
            *_alive(ProjectRow),
        )
        .correlate(matter)
        .scalar_subquery()
    )
    task_rank = (
        select(task_tier_rank())
        .where(
            TaskRow.id == matter.task_id,
            TaskRow.owner_id == matter.owner_id,
            TaskRow.trashed_at.is_(None),
        )
        .correlate(matter)
        .scalar_subquery()
    )
    return func.least(
        task_rank,
        _best_through(
            PriorityLinkRow.project_id,
            PriorityLinkRow.project_id == matter.project_id,
            ProjectRow,
            matter,
        ),
        _best_through(
            PriorityLinkRow.domain_id, PriorityLinkRow.domain_id == project_area, DomainRow, matter
        ),
        _best_through(
            PriorityLinkRow.contact_id,
            PriorityLinkRow.contact_id == matter.contact_id,
            ContactRow,
            matter,
        ),
        type_=Integer,
    )


def _tiers_by_rank(rows: Iterable[tuple[UUID, int | None]]) -> dict[UUID, Tier]:
    ranks = {tier_sort_rank(tier): tier for tier in TIER_ORDER}
    return {row_id: ranks[rank] for row_id, rank in rows if rank in ranks}  # NULL: no tier


class PriorityTierLookup:
    """The tier each Task or matter of a page takes from the board, one query for the page."""

    @staticmethod
    def for_tasks(session: Session, owner_id: UUID, task_ids: Iterable[UUID]) -> dict[UUID, Tier]:
        """Owner-scoped: another owner's board never applies, and a Task of another owner or one
        the board does not reach has no entry."""

        ids = set(task_ids)
        if not ids:
            return {}
        return _tiers_by_rank(
            session.execute(
                select(TaskRow.id, task_tier_rank()).where(
                    TaskRow.owner_id == owner_id, TaskRow.id.in_(ids)
                )
            ).tuples()
        )

    @staticmethod
    def for_matters(session: Session, owner_id: UUID, item_ids: Iterable[UUID]) -> dict[UUID, Tier]:
        """As `for_tasks`, for the Communications matters of the owner."""

        ids = set(item_ids)
        if not ids:
            return {}
        return _tiers_by_rank(
            session.execute(
                select(CommunicationItemRow.id, matter_tier_rank()).where(
                    CommunicationItemRow.owner_id == owner_id, CommunicationItemRow.id.in_(ids)
                )
            ).tuples()
        )


@dataclass(frozen=True, slots=True)
class LinkInfo:
    """What a link points at now: its name while the record is live, and why it may not count."""

    label: str | None
    trashed: bool
    inactive: bool
    """The record is trashed, or archived or completed: a confirmation of it no longer holds."""


def _tier(value: str, row_id: UUID) -> Tier:
    try:
        return Tier(value)
    except ValueError:
        # A value a later build wrote. The row reads as the tier that holds nothing back, and
        # only its id is logged, never its text.
        LOGGER.warning("priority row holds an unknown tier", extra={"priority_row_id": str(row_id)})
        return Tier.NOT_NOW


def _link_of(row: PriorityLinkRow) -> Link:
    status = cast("LinkStatus", row.status)
    for kind, column in _LINK_COLUMNS.items():
        value = getattr(row, column)
        if value is not None:
            return Link(kind, value, status)
    raise ValueError("a link row names no record")  # the database holds exactly one


def priority_from_row(row: PriorityRow, links: Sequence[PriorityLinkRow] = ()) -> Priority:
    return Priority(
        id=row.id,
        owner_id=row.owner_id,
        tier=_tier(row.tier, row.id),
        position=row.position,
        title=row.title,
        note=row.note,
        links=tuple(_link_of(link) for link in sorted(links, key=lambda link: link.position)),
        written_by=cast("WrittenBy", row.written_by),
        active_from=row.active_from,
        interpretation=row.interpretation,
        active_until=row.active_until,
        ended_reason=cast("Ended | None", row.ended_reason),
        succeeded_by=row.succeeded_by,
    )


def _apply(row: PriorityRow, priority: Priority) -> None:
    row.tier = priority.tier.value
    row.position = priority.position
    row.title = priority.title
    row.note = priority.note
    row.interpretation = priority.interpretation
    row.written_by = priority.written_by
    row.active_from = priority.active_from
    row.active_until = priority.active_until
    row.ended_reason = priority.ended_reason
    row.succeeded_by = priority.succeeded_by


def _link_row(priority: Priority, position: int, link: Link) -> PriorityLinkRow:
    row = PriorityLinkRow(
        priority_id=priority.id, position=position, owner_id=priority.owner_id, status=link.status
    )
    setattr(row, _LINK_COLUMNS[link.kind], link.id)
    return row


def _with_links(session: Session, rows: Sequence[PriorityRow]) -> list[Priority]:
    """The rows as values, each with its links, read in one more statement."""

    if not rows:
        return []
    by_priority: dict[UUID, list[PriorityLinkRow]] = {}
    for link in session.scalars(
        select(PriorityLinkRow).where(PriorityLinkRow.priority_id.in_([row.id for row in rows]))
    ):
        by_priority.setdefault(link.priority_id, []).append(link)
    return [priority_from_row(row, by_priority.get(row.id, ())) for row in rows]


def save_links(
    session: Session, priorities: Collection[Priority], existing: dict[UUID, PriorityRow]
) -> None:
    """A new priority brings its links; one that was there only changes the status of a link
    (a link is never added to or taken from a row: that ends the row and opens another)."""

    stored: dict[UUID, list[PriorityLinkRow]] = {}
    old = [priority.id for priority in priorities if priority.id in existing]
    if old:
        for link_row in session.scalars(
            select(PriorityLinkRow).where(PriorityLinkRow.priority_id.in_(old))
        ):
            stored.setdefault(link_row.priority_id, []).append(link_row)
    for priority in priorities:
        if priority.id not in existing:
            session.add_all(
                _link_row(priority, position, link)
                for position, link in enumerate(priority.links, start=1)
            )
            continue
        wanted = {link.ref: link.status for link in priority.links}
        for link_row in stored.get(priority.id, ()):
            ref = _link_of(link_row).ref
            if ref in wanted:
                link_row.status = wanted[ref]
    session.flush()


class SqlPriorityStore(StoreBase):
    # --- reads ----------------------------------------------------------------------------

    @staticmethod
    def read_board(session: Session, owner_id: UUID) -> Board:
        """The owner's board; one who never wrote has an empty one at `EMPTY_VERSION`."""

        board = session.get(PriorityBoardRow, owner_id)
        rows = session.scalars(
            select(PriorityRow).where(
                PriorityRow.owner_id == owner_id, PriorityRow.active_until.is_(None)
            )
        ).all()
        active = ordered(_with_links(session, rows))
        if board is None:
            return Board(EMPTY_VERSION, None, active)
        return Board(board.version, board.reviewed_at, active)

    @staticmethod
    def history(session: Session, owner_id: UUID, limit: int) -> list[Priority]:
        """The closed rows, the one that ended last first."""

        rows = session.scalars(
            select(PriorityRow)
            .where(PriorityRow.owner_id == owner_id, PriorityRow.active_until.is_not(None))
            .order_by(PriorityRow.active_until.desc(), PriorityRow.id)
            .limit(limit)
        ).all()
        return _with_links(session, rows)

    @staticmethod
    def all_rows(session: Session, owner_id: UUID) -> list[Priority]:
        """Every row of the owner, in force or closed, for reading back a past day."""

        rows = session.scalars(select(PriorityRow).where(PriorityRow.owner_id == owner_id)).all()
        return _with_links(session, rows)

    @staticmethod
    def link_info(
        session: Session, owner_id: UUID, links: Iterable[LinkRef]
    ) -> dict[LinkRef, LinkInfo]:
        """Name, trash state and liveness of each linked record. A record gone has no entry."""

        wanted: dict[LinkKind, set[UUID]] = {}
        for link in links:
            wanted.setdefault(link.kind, set()).add(link.id)
        found: dict[LinkRef, LinkInfo] = {}
        for kind, ids in wanted.items():
            model = _LINK_MODELS[kind]
            for row_id, name, trashed_at, archived in session.execute(
                select(model.id, _LINK_NAMES[kind], model.trashed_at, _LINK_INACTIVE[kind]).where(
                    model.owner_id == owner_id, model.id.in_(ids)
                )
            ):
                trashed = trashed_at is not None
                found[LinkRef(kind, row_id)] = LinkInfo(
                    None if trashed else name, trashed, trashed or bool(archived)
                )
        return found

    @staticmethod
    def completed_since(
        session: Session, owner_id: UUID, links: Sequence[LinkRef], since: datetime
    ) -> bool:
        """Whether a Task that any of `links` reaches was completed at or after `since`.

        Owner-scoped; a Task in the trash does not count. A recurring Task counts by its last
        completion, which it keeps while it stays open."""

        if not links:
            return False
        return bool(
            session.scalar(
                select(
                    exists().where(
                        TaskRow.owner_id == owner_id,
                        TaskRow.trashed_at.is_(None),
                        or_(TaskRow.completed_at >= since, TaskRow.last_completed_at >= since),
                        or_(*(_task_reached_by(link) for link in links)),
                    )
                )
            )
        )

    # --- writes ---------------------------------------------------------------------------

    @staticmethod
    def lock_board(session: Session, owner_id: UUID, now: datetime) -> PriorityBoardRow:
        """The owner's board row, created at `EMPTY_VERSION` when there is none, locked."""

        session.execute(
            insert(PriorityBoardRow)
            .values(
                owner_id=owner_id,
                version=EMPTY_VERSION,
                reviewed_at=now,
                created_at=now,
                updated_at=now,
            )
            .on_conflict_do_nothing(index_elements=["owner_id"])
        )
        return session.execute(
            select(PriorityBoardRow)
            .where(PriorityBoardRow.owner_id == owner_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        ).scalar_one()

    @staticmethod
    def check_version(board: PriorityBoardRow, expected_version: int) -> None:
        if board.version != expected_version:
            raise ConflictError(
                "stale priority board version",
                reason="stale_version",
                current_version=board.version,
            )

    @staticmethod
    def active_rows(session: Session, owner_id: UUID) -> list[Priority]:
        rows = session.scalars(
            select(PriorityRow).where(
                PriorityRow.owner_id == owner_id, PriorityRow.active_until.is_(None)
            )
        ).all()
        return _with_links(session, rows)

    @staticmethod
    def save_rows(session: Session, owner_id: UUID, priorities: Collection[Priority]) -> None:
        """Insert the new rows and update the changed ones, in one go.

        The one-per-slot rule is deferred to the end of the transaction, so a swap of two
        positions or a move into a slot a closed row frees is not refused half-way.
        """

        if not priorities:
            return
        session.execute(text(f"SET CONSTRAINTS {_SLOT_CONSTRAINT} DEFERRED"))
        existing = {
            row.id: row
            for row in session.scalars(
                select(PriorityRow).where(
                    PriorityRow.owner_id == owner_id,
                    PriorityRow.id.in_([priority.id for priority in priorities]),
                )
            )
        }
        for priority in priorities:
            row = existing.get(priority.id)
            if row is None:
                row = PriorityRow(id=priority.id, owner_id=owner_id)
                _apply(row, priority)
                session.add(row)
            else:
                _apply(row, priority)
        session.flush()
        save_links(session, priorities, existing)

    @staticmethod
    def touch_board(session: Session, board: PriorityBoardRow, now: datetime) -> int:
        """Raise the version by one and stamp the board as seen right now; returns the new one."""

        board.version += 1
        board.reviewed_at = now
        board.updated_at = now
        session.flush()
        return board.version

    @staticmethod
    def ensure_links(session: Session, owner_id: UUID, links: Iterable[LinkRef]) -> None:
        """Each link names one of the owner's own live records, else it is as good as missing."""

        for link in links:
            model = _LINK_MODELS[link.kind]
            found = session.scalar(
                select(model.id).where(
                    model.id == link.id, model.owner_id == owner_id, model.trashed_at.is_(None)
                )
            )
            if found is None:
                raise NotFoundError("linked record not found", reason="link_not_found")
