"""Small PostgreSQL-backed worker that materializes due process runs into tasks."""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
import socket
import sys
import time
from collections.abc import Callable
from functools import partial
from uuid import uuid4

from sidekick.automations.persistence import SqlAutomationStore
from sidekick.automations.retention import RetentionCounts
from sidekick.automations.retention import purge as purge_automation_texts
from sidekick.communications.persistence import SqlCommunicationStore
from sidekick.communications.retention import (
    PURGE_SECONDS,
    PurgeCounts,
    purge,
    purge_sent_texts,
    settle_silent_attempts,
)
from sidekick.composition import Container, create_container
from sidekick.library.vault.vault_pass import VaultPass
from sidekick.shared.cli_errors import EXIT_FAILED, run_guarded
from sidekick.shared.config import get_settings
from sidekick.shared.db_timeouts import database_timeout_reason
from sidekick.shared.observability import configure_worker_logging, log_failure
from sidekick.shared.persistence import create_session_factory
from sidekick.shared.persistence.stores.base import IDEMPOTENCY_RETENTION, StoreBase
from sidekick.shared.types import utc_now
from sidekick.shared.worker_health import WorkerHeartbeat
from sidekick.triage.persistence import SqlTriageStore
from sidekick.triage.retention import TriageCounts
from sidekick.triage.retention import purge as purge_triage_runs

LOGGER = logging.getLogger("sidekick.work.worker")
POLL_SECONDS = 30
IDEMPOTENCY_PRUNE_SECONDS = 3600


def purge_communications(store: SqlCommunicationStore) -> PurgeCounts:
    """Erase expired Communications source context and old reviews; returns the counts."""

    return purge(store, utc_now)


def purge_triage(store: SqlTriageStore) -> TriageCounts:
    """Expire triage runs left open and erase the text of ended ones; returns the counts."""

    return purge_triage_runs(store, utc_now)


def tend_triage(store: SqlTriageStore) -> None:
    """The timed step of triage (`triage.retention`). Logs counts only."""

    counts = purge_triage(store)
    if counts.runs_expired or counts.runs_purged:
        LOGGER.info(
            "triage runs tended",
            extra={
                "triage_runs_expired": counts.runs_expired,
                "triage_runs_purged": counts.runs_purged,
                "triage_items_purged": counts.items_purged,
            },
        )


def purge_automations(store: SqlAutomationStore) -> RetentionCounts:
    """Empty the text of old datapoints and suggestions; returns the counts."""

    return purge_automation_texts(store, utc_now)


def tend_automations(store: SqlAutomationStore) -> None:
    """The timed step of automations (`automations.retention`). Logs counts only."""

    counts = purge_automations(store)
    if counts.datapoints or counts.suggestions:
        LOGGER.info(
            "automation texts purged",
            extra={
                "automation_datapoints_purged": counts.datapoints,
                "automation_suggestions_purged": counts.suggestions,
            },
        )


def prune_idempotency_records(store: StoreBase) -> int:
    """Delete replay records older than `IDEMPOTENCY_RETENTION`; returns how many were removed."""

    cutoff = utc_now() - IDEMPOTENCY_RETENTION
    return store.transaction(lambda session: store.prune_idempotency(session, cutoff))


def build_vault_pass(container: Container) -> VaultPass | None:
    """The mirror of the library to the operator's folder, or None when no folder is configured."""

    folder = container.settings.library_vault_dir
    return None if folder is None else VaultPass(folder, container.library.vault)


def _succeeds(step: str, failure: str, work: Callable[[], object]) -> bool:
    """Run one step of the iteration. A failure is logged by class and never stops the loop."""

    try:
        work()
    except Exception as error:
        # The next poll can recover. Database details are deliberately not logged by this process.
        if (reason := database_timeout_reason(error)) is not None:
            LOGGER.warning(
                "database timeout; retrying next cycle",
                extra={"db_timeout": reason, "worker_step": step},
            )
        else:
            log_failure(LOGGER, failure, error)
        return False
    return True


def tend_communications(container: Container, store: SqlCommunicationStore) -> bool:
    """The timed steps of Communications (`communications.retention`), each on its own, so a failure
    in one never keeps the others from running. Logs counts only: never a row, a title or text."""

    def purge_sources() -> None:
        counts = purge_communications(store)
        if counts.context_rows or counts.reviews:
            LOGGER.info(
                "communications purged",
                extra={
                    "communications_context_purged": counts.context_rows,
                    "communications_reviews_purged": counts.reviews,
                },
            )

    def settle_attempts() -> None:
        correlation_id = str(uuid4())
        settled = settle_silent_attempts(store, utc_now, correlation_id)
        if settled:
            LOGGER.info(
                "communications attempts settled as unknown",
                extra={
                    "communications_attempts_settled": settled,
                    "correlation_id": correlation_id,
                },
            )

    def purge_sent() -> None:
        # The policy of the container's own service: what the setting keeps is never erased here.
        policy_of = container.communications.sources.policy_of
        purged = purge_sent_texts(store, utc_now, policy_of)
        if purged:
            LOGGER.info(
                "communications sent texts purged",
                extra={"communications_sent_texts_purged": purged},
            )

    steps: tuple[tuple[str, str, Callable[[], None]], ...] = (
        ("communications_purge", "communications purge failed", purge_sources),
        ("communications_attempts", "communications attempts failed", settle_attempts),
        ("communications_sent_texts", "communications sent text purge failed", purge_sent),
    )
    return all([_succeeds(step, failure, work) for step, failure, work in steps])


async def run_worker(*, once: bool = False) -> bool:
    """Run the worker loop. With `once`, return whether the single iteration succeeded.

    A failed iteration never stops the long-running loop, but `--once` is a one-shot, so a failure
    there must reach the exit status. A vault folder that cannot be used is the operator's to fix:
    the pass logs why, and the process runs go on as a success.
    """

    settings = get_settings()
    container = create_container(settings)
    worker_id = f"{socket.gethostname()}:{os.getpid()}:{uuid4().hex[:12]}"
    store = StoreBase(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    next_prune = time.monotonic()
    next_purge = time.monotonic()
    communications_store = SqlCommunicationStore(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    triage_store = SqlTriageStore(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    automation_store = SqlAutomationStore(
        create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    )
    heartbeat = WorkerHeartbeat("automation")
    vault = build_vault_pass(container)
    if vault is not None:
        vault.check()

    def prune() -> None:
        # Only the fact is logged: replay records hold request data, so their number stays out too.
        if prune_idempotency_records(store):
            LOGGER.info("idempotency records pruned")

    def run_processes() -> None:
        container.process_runs.recover_stalled_outbox()
        created = container.process_runs.run_due(worker_id)
        if created:
            LOGGER.info("process runs materialized", extra={"process_run_count": len(created)})

    while True:
        heartbeat.beat(POLL_SECONDS)
        succeeded = True
        if time.monotonic() >= next_prune:
            next_prune = time.monotonic() + IDEMPOTENCY_PRUNE_SECONDS
            succeeded &= _succeeds("idempotency_prune", "idempotency prune failed", prune)
            # Yesterday's pace goes even if nobody opens Start; nothing about it is logged.
            pace_step = container.day_pace.prune
            succeeded &= _succeeds("day_pace_prune", "day pace prune failed", pace_step)
            # Health data older than a year goes, whether or not anybody reads it (ADR-018).
            health_step = container.health.retention.prune
            succeeded &= _succeeds("health_retention", "health retention failed", health_step)
            # What a browser had open goes once it is too old to be read (ADR-019).
            open_step = container.open_view.prune
            succeeded &= _succeeds("open_view_prune", "open view prune failed", open_step)
        if time.monotonic() >= next_purge:
            next_purge = time.monotonic() + PURGE_SECONDS
            succeeded &= tend_communications(container, communications_store)
            triage_step = partial(tend_triage, triage_store)
            succeeded &= _succeeds("triage_retention", "triage retention failed", triage_step)
            automation_step = partial(tend_automations, automation_store)
            succeeded &= _succeeds(
                "automation_retention", "automation retention failed", automation_step
            )
        succeeded &= _succeeds("iteration", "automation worker iteration failed", run_processes)
        if vault is not None:
            run_vault = partial(vault.run, partial(heartbeat.beat, POLL_SECONDS))
            succeeded &= _succeeds("library_vault", "library vault pass failed", run_vault)
        if succeeded:
            heartbeat.succeeded()
        if once:
            return succeeded
        await asyncio.sleep(POLL_SECONDS)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run Sidekick's process-run worker")
    parser.add_argument("--once", action="store_true", help="run one scheduling iteration")
    return parser


def main() -> None:
    args = build_parser().parse_args()
    configure_worker_logging()
    try:
        outcome: list[bool] = []
        code = run_guarded(
            "sidekick-automation-worker",
            lambda: outcome.append(asyncio.run(run_worker(once=args.once))),
        )
    except KeyboardInterrupt:
        # SIGINT is the normal shutdown signal for a local stack. Exit quietly instead of
        # printing a traceback.
        return
    if code:
        sys.exit(code)
    if not outcome[0]:
        sys.exit(EXIT_FAILED)


if __name__ == "__main__":
    main()
