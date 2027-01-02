"""The automation worker with every step of an iteration stubbed to succeed.

Unit tests of the loop start from here and break the step they are about, so a failed
iteration can only come from that step.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from sidekick.automations.retention import RetentionCounts
from sidekick.communications.retention import PurgeCounts
from sidekick.triage.retention import TriageCounts
from sidekick.work import worker

_STEPS: dict[str, object] = {
    "create_session_factory": lambda _url, **_kw: object(),
    "StoreBase": lambda _factory: object(),
    "SqlCommunicationStore": lambda _factory: object(),
    "SqlTriageStore": lambda _factory: object(),
    "SqlAutomationStore": lambda _factory: object(),
    "prune_idempotency_records": lambda _store: 0,
    "purge_communications": lambda _store: PurgeCounts(0, 0),
    "settle_silent_attempts": lambda *_args: 0,
    "purge_sent_texts": lambda *_args: 0,
    "purge_triage": lambda _store: TriageCounts(0, 0, 0),
    "purge_automations": lambda _store: RetentionCounts(0, 0),
    "build_vault_pass": lambda _container: None,
}


def stub_automation_worker(
    monkeypatch: pytest.MonkeyPatch, *, settings: object, process_runs: object
) -> SimpleNamespace:
    """Replace what `worker.run_worker` reaches for; returns the container it will get."""

    sources = SimpleNamespace(policy_of=lambda _source: None)
    container = SimpleNamespace(
        process_runs=process_runs,
        communications=SimpleNamespace(sources=sources),
        day_pace=SimpleNamespace(prune=lambda: 0),
        health=SimpleNamespace(retention=SimpleNamespace(prune=lambda: 0)),
        open_view=SimpleNamespace(prune=lambda: 0),
    )
    monkeypatch.setattr(worker, "get_settings", lambda: settings)
    monkeypatch.setattr(worker, "create_container", lambda _settings: container)
    for name, replacement in _STEPS.items():
        monkeypatch.setattr(worker, name, replacement)
    return container
