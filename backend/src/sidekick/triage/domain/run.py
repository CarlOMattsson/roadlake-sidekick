"""A triage run and the owner's decisions in it: the state machine of a run.

`investigating -> ready -> closed`, with `cancelled` from both open states and `expired` when an
open run passes `expires_at`. A run that expired counts as expired at once (`effective_state`),
whether or not the timer has written it down.
"""

from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sidekick.shared.types import new_uuid7

from .codes import OPEN_RUN_STATES, DecisionKind, DecisionSurface, RunState, Scope
from .errors import Refusal, TriageRefusedError, stale_version

RUN_TTL = timedelta(days=30)
"""How long an open run lives: from its start, and anew from the moment it is ready."""
PURGE_AFTER = timedelta(days=30)
"""How long after a run ended its text, links and passes are kept."""
MAX_GROUP_SIZE = 25


@dataclass(frozen=True, slots=True)
class TriageRun:
    id: UUID
    owner_id: UUID
    state: RunState
    scope: Scope
    project_id: UUID | None
    domain_id: UUID | None
    task_total: int
    rules_version: int
    expires_at: datetime
    created_at: datetime
    updated_at: datetime
    based_on_run_id: UUID | None = None
    investigated_at: datetime | None = None
    ready_at: datetime | None = None
    closed_at: datetime | None = None
    purged_at: datetime | None = None
    version: int = 1

    @classmethod
    def start(
        cls,
        *,
        owner_id: UUID,
        scope: Scope,
        task_total: int,
        rules_version: int,
        now: datetime,
        project_id: UUID | None = None,
        domain_id: UUID | None = None,
        based_on_run_id: UUID | None = None,
    ) -> "TriageRun":
        return cls(
            id=new_uuid7(),
            owner_id=owner_id,
            state=RunState.INVESTIGATING,
            scope=scope,
            project_id=project_id,
            domain_id=domain_id,
            task_total=task_total,
            rules_version=rules_version,
            based_on_run_id=based_on_run_id,
            expires_at=now + RUN_TTL,
            created_at=now,
            updated_at=now,
        )

    def effective_state(self, now: datetime) -> RunState:
        if self.state in OPEN_RUN_STATES and self.expires_at <= now:
            return RunState.EXPIRED
        return self.state

    def require(self, now: datetime, *allowed: RunState) -> None:
        """Refuse unless the run is in one of `allowed` at `now`."""

        if self.effective_state(now) not in allowed:
            raise TriageRefusedError(Refusal.WRONG_RUN_STATE)

    def require_decision(self, row_run_id: UUID, now: datetime) -> None:
        """Refuse to approve, change or reject a row unless it is this run's and it is ready."""

        if row_run_id != self.id:
            raise TriageRefusedError(Refusal.WRONG_RUN_STATE)
        self.require(now, RunState.READY)

    def require_undo(self, row_run_id: UUID) -> None:
        """Refuse an undo for another run's row, or once the run is purged: what the undo would
        restore is gone."""

        if row_run_id != self.id or self.purged_at is not None:
            raise TriageRefusedError(Refusal.WRONG_RUN_STATE)

    def record_investigation(self, now: datetime) -> "TriageRun":
        """Note that rows were written: the age of the evidence starts here."""

        self.require(now, RunState.INVESTIGATING)
        return self._next(now, investigated_at=now)

    def mark_ready(self, *, now: datetime, expected_version: int) -> "TriageRun":
        self._expect(expected_version)
        self.require(now, RunState.INVESTIGATING)
        return self._next(now, state=RunState.READY, ready_at=now, expires_at=now + RUN_TTL)

    def close(self, *, now: datetime, expected_version: int) -> "TriageRun":
        self._expect(expected_version)
        self.require(now, RunState.READY)
        return self._next(now, state=RunState.CLOSED, closed_at=now)

    def cancel(self, *, now: datetime, expected_version: int) -> "TriageRun":
        self._expect(expected_version)
        self.require(now, *OPEN_RUN_STATES)
        return self._next(now, state=RunState.CANCELLED, closed_at=now)

    def expire(self, *, now: datetime) -> "TriageRun":
        """Write down that the time of an open run is over, without waiting for the timer.
        The run ended when the time passed, not now."""

        if self.state not in OPEN_RUN_STATES or self.effective_state(now) is not RunState.EXPIRED:
            raise TriageRefusedError(Refusal.WRONG_RUN_STATE)
        return self._next(now, state=RunState.EXPIRED, closed_at=self.expires_at)

    def _expect(self, expected_version: int) -> None:
        if expected_version != self.version:
            raise stale_version(self.version)

    def _next(self, now: datetime, **changes: Any) -> "TriageRun":
        return replace(self, updated_at=now, version=self.version + 1, **changes)


@dataclass(frozen=True, slots=True)
class TriageDecision:
    """One yes (or no) of the owner, over one row or a group, and what one undo takes back."""

    id: UUID
    run_id: UUID
    owner_id: UUID
    kind: DecisionKind
    item_count: int
    decided_at: datetime
    group_digest: str | None = None
    undone_at: datetime | None = None
    version: int = 1
    surface: DecisionSurface | None = None
    """None where the server cannot know it (a single row decided in Claude or on a phone)."""

    def __post_init__(self) -> None:
        group = self.kind is DecisionKind.GROUP
        limit = MAX_GROUP_SIZE if group else 1
        if not 1 <= self.item_count <= limit or group != (self.group_digest is not None):
            raise TriageRefusedError(Refusal.BAD_DECISION)

    def undo(self, *, run: TriageRun, now: datetime, expected_version: int) -> "TriageDecision":
        run.require_undo(self.run_id)
        if expected_version != self.version:
            raise stale_version(self.version)
        if self.undone_at is not None:
            raise TriageRefusedError(Refusal.ALREADY_UNDONE)
        return replace(self, undone_at=now, version=self.version + 1)
