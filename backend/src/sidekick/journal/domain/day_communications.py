"""The Communications matters touched on one calendar day: the diary's "Kommunikation" section.

A matter counts when it was created, changed or had a draft saved within the day (midnight to
midnight in the owner's zone, see `day_done.day_bounds`) and is not in the trash. Each one says
where it stands, so a matter that takes weeks shows on every day it moves: ongoing (open, or
deferred to a day) or resolved. The linked person, task and project are named only for an actor who
may read them.

The section is the owner's view of their own matters and is separate from "Gjort", which holds what
was completed. It needs `communications:read`; an instance that keeps the Communications room off
takes that scope from every actor, so nothing shows and the counts are zero. It is never read into
memory. The database read is in `journal/persistence/day_communications.py`; this module holds the
shape only.
"""

from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID

DAY_MATTER_LIMIT = 50


@dataclass(frozen=True, slots=True)
class TouchedMatter:
    id: UUID
    title: str
    state: str
    deferred_on: date | None
    touched_at: datetime
    contact_name: str | None = None
    task_title: str | None = None
    project_title: str | None = None


@dataclass(frozen=True, slots=True)
class DayCommunications:
    matters: tuple[TouchedMatter, ...] = ()
    ongoing: int = 0
    resolved: int = 0
    truncated: bool = False
