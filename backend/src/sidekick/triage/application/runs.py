"""A run as it is read: its state now and how far its rows have come."""

from __future__ import annotations

from datetime import datetime

from sidekick.shared.types import TxSession
from sidekick.triage.application.ports import TriageStorePort
from sidekick.triage.application.views import RunView
from sidekick.triage.domain.run import TriageRun


def run_view(session: TxSession, store: TriageStorePort, run: TriageRun, now: datetime) -> RunView:
    return RunView(
        run=run,
        state=run.effective_state(now),
        counts=store.state_counts(session, run.owner_id, run.id),
    )
