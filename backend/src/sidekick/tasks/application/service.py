"""Transport-neutral Task commands and queries."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, tzinfo
from uuid import UUID

from sidekick.shared.cadence import Cadence, parse_cadence
from sidekick.shared.config import DEFAULT_OWNER_TIMEZONE, parse_owner_timezone
from sidekick.shared.errors import ConflictError, InvalidInputError
from sidekick.shared.replay import id_replay_record
from sidekick.shared.types import (
    TIMED_KEY,
    UNSET,
    Actor,
    Clock,
    CursorCodec,
    Page,
    TxSession,
    UnsetType,
    new_uuid7,
    paginate,
    validate_limit,
)
from sidekick.tasks.application.models import TaskDetailRead, TaskUpdate, UpdateTaskCommand
from sidekick.tasks.application.store import TaskStore
from sidekick.tasks.application.update_rules import (
    Moved,
    completed_a_cycle,
    moved_evidence,
    recurrence_rule,
    require_uuid,
    with_ai_possible,
    with_ambition,
)
from sidekick.tasks.domain import (
    NewTaskPayload,
    Priority,
    RecurrenceRule,
    Task,
    TaskActivityRecorder,
    TaskStatus,
    TaskStatusHistory,
    TaskStepCloser,
    derive_domain_id,
)
from sidekick.tasks.domain.recurrence import RecurrenceData
from sidekick.work.domain.tag_assignment import apply_record_tags

DEFAULT_OWNER_ZONE = parse_owner_timezone(DEFAULT_OWNER_TIMEZONE)


class TaskService:
    def __init__(
        self,
        store: TaskStore,
        clock: Clock,
        cursor_codec: CursorCodec,
        activity_ledger: TaskActivityRecorder | None = None,
        *,
        owner_timezone: tzinfo = DEFAULT_OWNER_ZONE,
        step_closer: TaskStepCloser | None = None,
    ) -> None:
        self.store = store
        self.clock = clock
        self.cursor_codec = cursor_codec
        self.activity_ledger = activity_ledger
        self.owner_timezone = owner_timezone
        self.step_closer = step_closer

    def _replayed_task(
        self, session: TxSession, actor: Actor, record: Mapping[str, object]
    ) -> Task:
        """The Task a (possibly replayed) write refers to, re-read by id.

        The idempotency record keeps only the id, so a retry returns the Task as it is now,
        archived or not, and also while its parent is in the trash.
        """

        task = self.store.get_task(
            session,
            actor.user_id,
            UUID(str(record["id"])),
            include_archived=True,
            include_hidden=True,
        )
        return self._with_derived_domain(session, actor, task)

    def replayed_tasks(
        self, session: TxSession, actor: Actor, records: Sequence[Mapping[str, object]]
    ) -> list[Task]:
        """Several (possibly replayed) Tasks re-read by id, their Domains looked up together."""

        tasks = [
            self.store.get_task(
                session,
                actor.user_id,
                UUID(str(record["id"])),
                include_archived=True,
                include_hidden=True,
            )
            for record in records
        ]
        return self.with_derived_domains(session, actor, tasks)

    def _write(
        self,
        session: TxSession,
        actor: Actor,
        operation: str,
        key: str,
        payload: Mapping[str, object],
        execute: Callable[[], Task],
    ) -> Task:
        """Run one idempotent Task write; only the Task's id is kept, the Task is re-read by it."""

        record = self.store.idempotent(
            session,
            actor_id=actor.user_id,
            operation=operation,
            key=key,
            payload=dict(payload),
            execute=lambda: {"id": str(execute().id)},
            replay=id_replay_record,
        )
        return self._replayed_task(session, actor, record)

    def list(
        self,
        actor: Actor,
        *,
        limit: int = 25,
        project_id: UUID | None = None,
        process_id: UUID | None = None,
        status: TaskStatus | None = None,
        cursor: str | None = None,
        unsorted: bool = False,
        ambitions: bool | None = None,
    ) -> Page[Task]:
        actor.require("tasks:read")
        validate_limit(limit, maximum=100)
        # The cursor is bound to the whole filter set, so adding the Process context
        # invalidates a cursor issued for another one. The unsorted and ambition suffixes are
        # added only when set, so cursors issued before they existed stay valid.
        query_key = (
            f"tasks:v1:project={project_id or '*'}:process={process_id or '*'}"
            f":status={status.value if status else '*'}"
            + (":unsorted" if unsorted else "")
            + ("" if ambitions is None else f":ambitions={str(ambitions).lower()}")
        )
        after = self.cursor_codec.decode_keyset(actor.user_id, cursor, query_key, kinds=TIMED_KEY)
        tasks = self.store.transaction(
            lambda session: self.with_derived_domains(
                session,
                actor,
                self.store.list_tasks(
                    session,
                    actor.user_id,
                    limit + 1,
                    project_id,
                    status,
                    after,
                    process_id=process_id,
                    unsorted=unsorted,
                    ambitions=ambitions,
                ),
            )
        )
        return Page(
            *paginate(
                tasks,
                limit,
                lambda last: self.cursor_codec.encode_keyset(
                    actor.user_id, (last.updated_at, last.id), query_key
                ),
            )
        )

    def get(self, actor: Actor, task_id: UUID) -> Task:
        actor.require("tasks:read")
        return self.store.transaction(
            lambda session: self._with_derived_domain(
                session, actor, self.store.get_task(session, actor.user_id, task_id)
            )
        )

    def get_detail(self, actor: Actor, task_id: UUID, *, step_limit: int) -> TaskDetailRead:
        """The Task, its tags, Project title, Step counts and first Steps in one transaction.

        Needs the same scopes the separate reads did: `tasks:read` and `projects:read` (tags).
        """

        actor.require("tasks:read")
        actor.require("projects:read")

        def read(session: TxSession) -> TaskDetailRead:
            task = self._with_derived_domain(
                session, actor, self.store.get_task(session, actor.user_id, task_id)
            )
            tags = self.store.list_record_tags(session, actor.user_id, "task", task_id)
            title = None
            if task.project_id is not None:
                title = self.store.project_titles(session, actor.user_id, (task.project_id,)).get(
                    task.project_id
                )
            return TaskDetailRead(
                task=task,
                tags=tags,
                project_title=title,
                step_counts=self.store.task_step_counts(session, actor.user_id, task_id=task_id),
                steps=self.store.list_steps(session, actor.user_id, task_id, step_limit),
            )

        return self.store.transaction(read)

    def _with_derived_domain(self, session: TxSession, actor: Actor, task: Task) -> Task:
        return self.with_derived_domains(session, actor, [task])[0]

    def with_derived_domains(
        self, session: TxSession, actor: Actor, tasks: Sequence[Task]
    ) -> list[Task]:
        """Expose ancestry without duplicating it in the exclusive Task context.

        The Domains of all the Tasks' Processes and Projects are read together, so the number of
        queries is the same however many Tasks there are (none when none names a parent).
        """
        process_ids = tuple({t.process_id for t in tasks if t.process_id is not None})
        project_ids = tuple({t.project_id for t in tasks if t.project_id is not None})
        process_domains = self.store.process_domain_ids(session, actor.user_id, process_ids)
        project_domains = self.store.project_domain_ids(session, actor.user_id, project_ids)
        return [
            replace(
                task, derived_domain_id=derive_domain_id(task, process_domains, project_domains)
            )
            for task in tasks
        ]

    def create(
        self,
        actor: Actor,
        *,
        title: str,
        idempotency_key: str,
        project_id: UUID | None = None,
        domain_id: UUID | None = None,
        process_id: UUID | None = None,
        description: str | None = None,
        priority: Priority = Priority.NORMAL,
        due_at: datetime | None = None,
        not_before: datetime | None = None,
        estimated_minutes: int | None = None,
        flexible: bool | None = None,
        blocked_reminder_cadence: Cadence | None = None,
        blocked_reminder_snoozed_until: datetime | None = None,
        recurrence: RecurrenceData | None = None,
        tags: tuple[str, ...] | None = None,
        contact_ids: tuple[UUID, ...] = (),
        correlation_id: str | None = None,
    ) -> Task:
        actor.require("tasks:write")
        if contact_ids:
            actor.require("contacts:write")
        payload: NewTaskPayload = {
            "title": title,
            "project_id": str(project_id) if project_id else None,
            "domain_id": str(domain_id) if domain_id else None,
            "process_id": str(process_id) if process_id else None,
            "description": description,
            "priority": priority.value,
            "due_at": due_at,
            "not_before": not_before,
            "estimated_minutes": estimated_minutes,
            "blocked_reminder_cadence": blocked_reminder_cadence.value
            if blocked_reminder_cadence
            else None,
            "blocked_reminder_snoozed_until": blocked_reminder_snoozed_until,
            "recurrence": recurrence,
            "tags": list(tags or ()),
        }
        if contact_ids:
            # Only present when used, so retries of existing create keys keep their payload hash.
            payload["contact_ids"] = [str(contact_id) for contact_id in contact_ids]
        if flexible is not None:
            payload["flexible"] = flexible

        return self.store.transaction(
            lambda session: self._write(
                session,
                actor,
                "create_task",
                idempotency_key,
                payload,
                lambda: self._create(session, actor, payload, correlation_id),
            )
        )

    def create_in_session(
        self,
        session: TxSession,
        actor: Actor,
        payload: NewTaskPayload,
        correlation_id: str | None,
        actor_type: str = "user",
    ) -> Task:
        """Create a task inside the caller's open transaction and return it.

        For callers that must write a Task together with other rows in one transaction
        (process-run materialisation). Same contract as `_create`, which it delegates to.
        """

        return self._create(session, actor, payload, correlation_id, actor_type)

    def _create(
        self,
        session: TxSession,
        actor: Actor,
        payload: NewTaskPayload,
        correlation_id: str | None,
        actor_type: str = "user",
    ) -> Task:
        project_id = UUID(payload["project_id"]) if payload["project_id"] else None
        domain_id = UUID(payload["domain_id"]) if payload["domain_id"] else None
        process_id = UUID(payload["process_id"]) if payload["process_id"] else None
        if project_id:
            self.store.get_project(session, actor.user_id, project_id)
        if domain_id:
            self.store.get_domain(session, actor.user_id, domain_id)
        if process_id:
            self.store.get_process(session, actor.user_id, process_id)
        now = self.clock.now()
        task = Task(
            id=new_uuid7(),
            owner_id=actor.user_id,
            project_id=project_id,
            domain_id=domain_id,
            process_id=process_id,
            title=payload["title"],
            description=payload["description"],
            status=TaskStatus.TODO,
            priority=Priority(payload["priority"]),
            due_at=payload["due_at"],
            completed_at=None,
            created_at=now,
            updated_at=now,
            not_before=payload.get("not_before"),
            estimated_minutes=payload.get("estimated_minutes"),
            flexible=payload.get("flexible"),
            blocked_reminder_cadence=parse_cadence(payload.get("blocked_reminder_cadence")),
            blocked_reminder_snoozed_until=payload.get("blocked_reminder_snoozed_until"),
            recurrence=RecurrenceRule.from_data(payload.get("recurrence")),
        )
        self.store.save_task(session, task)
        self.store.append_task_status_history(
            session,
            owner_id=actor.user_id,
            task_id=task.id,
            from_status=None,
            to_status=task.status,
            changed_at=now,
            source="created",
        )
        for raw_contact_id in payload.get("contact_ids") or ():
            contact_id = UUID(raw_contact_id)
            # Owner-scoped check first. A missing Contact raises not-found, which rolls back the
            # Task row, its history and the idempotency record, all in this one transaction.
            self.store.get_contact(session, actor.user_id, contact_id)
            linked_at = self.store.link_task_contact(session, actor.user_id, task.id, contact_id)
            if linked_at is not None:
                self.store.append_audit(
                    session,
                    actor_id=actor.user_id,
                    event="contact.task_linked",
                    outcome="success",
                    target_type="task_contact",
                    target_id=contact_id,
                    related_id=task.id,
                    correlation_id=correlation_id,
                )
        if payload.get("tags"):
            apply_record_tags(
                self.store,
                session,
                owner_id=actor.user_id,
                kind="task",
                record_id=task.id,
                values=tuple(payload["tags"]),
                now=now,
            )
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="task.created",
            outcome="success",
            target_type="task",
            target_id=task.id,
            correlation_id=correlation_id,
        )
        if self.activity_ledger is not None:
            self.activity_ledger.record_task(
                session,
                task=task,
                operation="create_task",
                actor_id=actor.user_id,
                actor_type=actor_type,
                occurred_at=now,
                correlation_id=correlation_id,
            )
        return task

    def update_with_steps(
        self,
        actor: Actor,
        task_id: UUID,
        *,
        version: int,
        idempotency_key: str,
        command: UpdateTaskCommand,
        correlation_id: str | None = None,
        only_if_status: TaskStatus | None = None,
        open_steps: int | None = None,
    ) -> TaskUpdate:
        """Update one Task under optimistic concurrency and an idempotency key.

        `only_if_status` is a guard on the Task's current status, checked on the row locked in the
        same transaction as the write (a reopen is only for a completed Task). It runs only when
        the key is not a replay, so a replay still answers with the stored result.

        `open_steps` is how many open Steps the caller saw: a completion that would close more is
        a stale write, since adding a Step does not raise the Task's version. It guards the write
        and is no part of the request's identity: a replay answers with the stored result.

        Also reports the Steps a completion closed or a reopening opened again, for the caller's
        undo. A replay is not re-run and reports none.
        """

        actor.require("tasks:write")
        changes = command.changes()
        if "blocked_reminder_cadence" in changes:
            changes["blocked_reminder_cadence"] = parse_cadence(changes["blocked_reminder_cadence"])
        if "recurrence" in changes:
            changes["recurrence"] = recurrence_rule(changes["recurrence"])
        if not command.has_changes():
            raise InvalidInputError("at least one change is required")
        payload: dict[str, object] = {"task_id": str(task_id), "version": version, **changes}
        recurrence = changes.get("recurrence")
        if isinstance(recurrence, RecurrenceRule):
            payload["recurrence"] = recurrence.to_data()
        if command.tags is not UNSET:
            payload["tags"] = list(command.tags)

        ran: list[Moved | None] = []

        def run(session: TxSession) -> Task:
            task, moved = self._update_in_session(
                session,
                actor,
                task_id,
                version,
                command,
                correlation_id,
                only_if_status=only_if_status,
                open_steps=open_steps,
            )
            ran.append(moved)
            return task

        task = self.store.transaction(
            lambda session: self._write(
                session, actor, "update_task", idempotency_key, payload, lambda: run(session)
            )
        )
        # A replay never ran, so nothing was moved by this call.
        moved = ran[-1] if ran else None
        return TaskUpdate(
            task,
            steps_closed=moved.moved.step_ids if moved and moved.verb == "closed" else (),
            steps_reopened=moved.moved.step_ids if moved and moved.verb == "reopened" else (),
        )

    def update(
        self,
        actor: Actor,
        task_id: UUID,
        *,
        version: int,
        idempotency_key: str,
        command: UpdateTaskCommand,
        correlation_id: str | None = None,
        only_if_status: TaskStatus | None = None,
    ) -> Task:
        """`update_with_steps`, answering with the Task alone."""

        return self.update_with_steps(
            actor,
            task_id,
            version=version,
            idempotency_key=idempotency_key,
            command=command,
            correlation_id=correlation_id,
            only_if_status=only_if_status,
        ).task

    def update_in_session(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        command: UpdateTaskCommand,
        correlation_id: str | None,
        actor_type: str = "user",
        only_if_status: TaskStatus | None = None,
    ) -> Task:
        """Update a Task inside the caller's open transaction and return it.

        The body of `update`, also run per item by the bulk reschedule.
        """

        return self._update_in_session(
            session,
            actor,
            task_id,
            version,
            command,
            correlation_id,
            actor_type,
            only_if_status,
        )[0]

    def _update_in_session(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        command: UpdateTaskCommand,
        correlation_id: str | None,
        actor_type: str = "user",
        only_if_status: TaskStatus | None = None,
        open_steps: int | None = None,
    ) -> tuple[Task, Moved | None]:
        guarded = only_if_status is not None
        task = self.store.get_task(session, actor.user_id, task_id, for_update=guarded)
        if guarded and task.status is not only_if_status:
            raise ConflictError("task is not in the required status", reason="not_completed")
        changes = command.changes()
        if "blocked_reminder_cadence" in changes:
            changes["blocked_reminder_cadence"] = parse_cadence(changes["blocked_reminder_cadence"])
        if "recurrence" in changes:
            changes["recurrence"] = recurrence_rule(changes["recurrence"])
        if "project_id" in changes and changes["project_id"] is not None:
            project_id = changes["project_id"]
            project_id = require_uuid(project_id)
            self.store.get_project(session, actor.user_id, project_id)
        if "domain_id" in changes and changes["domain_id"] is not None:
            domain_id = changes["domain_id"]
            domain_id = require_uuid(domain_id)
            self.store.get_domain(session, actor.user_id, domain_id)
        if "process_id" in changes and changes["process_id"] is not None:
            process_id = changes["process_id"]
            process_id = require_uuid(process_id)
            self.store.get_process(session, actor.user_id, process_id)
        if "waiting_on_contact_id" in changes and changes["waiting_on_contact_id"] is not None:
            contact_id = changes["waiting_on_contact_id"]
            contact_id = require_uuid(contact_id)
            # Owner check first, so a cross-owner Contact is a safe not-found.
            self.store.get_contact(session, actor.user_id, contact_id)
        now = self.clock.now()
        tags_changed = command.tags is not UNSET
        ambition = changes.pop("ambition", UNSET)
        # A review that keeps a Task as an ambition stamps it reviewed in the same version; the
        # stamp alone is no Task change, so it rides along with the ambition's.
        reviewed_at = (
            changes.pop("last_reviewed_at", UNSET) if isinstance(ambition, bool) else UNSET
        )
        ai_possible = changes.pop("ai_possible", UNSET)
        if isinstance(ambition, bool):
            updated = with_ambition(task, ambition, changes, now, reviewed_at)
        else:
            updated = task.update(now=now, **changes) if changes else task
        if isinstance(ai_possible, bool):
            updated = with_ai_possible(task, updated, ai_possible, changes, now)
        if (
            updated.status is TaskStatus.COMPLETED
            and updated.recurrence is not None
            and task.status is not TaskStatus.COMPLETED
        ):
            updated = updated.reopen_for_recurrence(now=now, zone=self.owner_timezone)
        # Tags are relations, but they are part of a Task's optimistic-concurrency
        # surface. A tags-only update therefore advances the Task generation before
        # replacing links, under the caller's original expected version. This also gives
        # a later undo an exact version to protect against the owner's newer tag edit.
        if tags_changed and updated is task:
            updated = replace(task, version=task.version + 1, updated_at=now)
        if changes or tags_changed:
            self.store.save_task(session, updated, expected_version=version)
        self.record_status_transition(session, actor, task, updated, now, source="updated")
        moved = self._move_steps_with_status(session, actor, task, updated, now, correlation_id)
        self._require_seen_steps(task, moved, open_steps)
        if tags_changed:
            tags = command.tags
            if isinstance(tags, UnsetType):
                raise RuntimeError("tags_changed without tags")
            apply_record_tags(
                self.store,
                session,
                owner_id=actor.user_id,
                kind="task",
                record_id=task_id,
                values=tags,
                now=now,
            )
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="task.updated",
            outcome="success",
            target_type="task",
            target_id=task.id,
            correlation_id=correlation_id,
        )
        if self.activity_ledger is not None:
            self.activity_ledger.record_task(
                session,
                task=updated,
                before=task,
                operation="update_task",
                actor_id=actor.user_id,
                actor_type=actor_type,
                occurred_at=now,
                correlation_id=correlation_id,
                changed_fields=frozenset(changes) | ({"tags"} if tags_changed else set[str]()),
                evidence=moved_evidence(moved),
            )
        return updated, moved

    def history(self, actor: Actor, task_id: UUID, *, limit: int = 100) -> list[TaskStatusHistory]:
        actor.require("tasks:read")
        validate_limit(limit, maximum=100, message="history limit must be between 1 and 100")
        return self.store.transaction(
            lambda session: self.store.list_task_status_history(
                session, actor.user_id, task_id, limit
            )
        )

    def _move_steps_with_status(
        self,
        session: TxSession,
        actor: Actor,
        before: Task,
        after: Task,
        now: datetime,
        correlation_id: str | None,
    ) -> Moved | None:
        """Carry the Task's Steps and Actions along when it becomes completed or leaves it.

        A repeating Task that is completed is open again for its next run, so its Steps and
        Actions start over. Returns what moved, for the activity entry, or None when nothing did.
        Call with the Task's row locked, by having saved it.
        """

        if self.step_closer is None:
            return None
        cycle = completed_a_cycle(before, after, now)
        was_completed = before.status is TaskStatus.COMPLETED
        if not cycle and was_completed == (after.status is TaskStatus.COMPLETED):
            return None
        # The Task's row first, then its Steps and Actions, as `lock_for_decisions` does: none of
        # them can then be added or changed between the read and the write below.
        self.step_closer.lock(session, task=after)
        if cycle:
            moved = self.step_closer.reset(
                session,
                actor_id=actor.user_id,
                task=after,
                now=now,
                correlation_id=correlation_id,
            )
            return Moved("reset", moved) if moved else None
        if was_completed:
            moved = self.step_closer.reopen(
                session,
                actor_id=actor.user_id,
                task=before,
                now=now,
                correlation_id=correlation_id,
            )
            return Moved("reopened", moved) if moved else None
        moved = self.step_closer.close(
            session,
            actor_id=actor.user_id,
            task=after,
            now=now,
            correlation_id=correlation_id,
        )
        return Moved("closed", moved) if moved else None

    def record_status_transition(
        self,
        session: TxSession,
        actor: Actor,
        before: Task,
        after: Task,
        changed_at: datetime,
        *,
        source: str,
    ) -> None:
        if completed_a_cycle(before, after, changed_at):
            # A recurring completion is represented as two visible lifecycle events,
            # even though the row is immediately reopened for its next occurrence.
            self.store.append_task_status_history(
                session,
                owner_id=actor.user_id,
                task_id=after.id,
                from_status=before.status,
                to_status=TaskStatus.COMPLETED,
                changed_at=changed_at,
                source="recurrence_completed",
            )
            self.store.append_task_status_history(
                session,
                owner_id=actor.user_id,
                task_id=after.id,
                from_status=TaskStatus.COMPLETED,
                to_status=TaskStatus.TODO,
                changed_at=changed_at,
                source="recurrence_next_occurrence",
            )
            return
        if before.status is after.status:
            return
        self.store.append_task_status_history(
            session,
            owner_id=actor.user_id,
            task_id=after.id,
            from_status=before.status,
            to_status=after.status,
            changed_at=changed_at,
            source=source,
        )

    def complete(
        self,
        actor: Actor,
        task_id: UUID,
        *,
        version: int,
        idempotency_key: str,
        correlation_id: str | None = None,
        open_steps: int | None = None,
    ) -> Task:
        """Complete one Task; `open_steps` as in `update_with_steps`."""

        actor.require("tasks:write")
        payload = {"task_id": str(task_id), "version": version}

        return self.store.transaction(
            lambda session: self._write(
                session,
                actor,
                "complete_task",
                idempotency_key,
                payload,
                lambda: self._complete(
                    session, actor, task_id, version, correlation_id, open_steps=open_steps
                ),
            )
        )

    def restore(
        self,
        actor: Actor,
        task_id: UUID,
        *,
        version: int,
        idempotency_key: str,
        correlation_id: str | None = None,
    ) -> Task:
        """Bring an archived Task back, at the version the caller read; the undo of archive."""

        actor.require("tasks:write")
        payload = {"task_id": str(task_id), "version": version}

        return self.store.transaction(
            lambda session: self._write(
                session,
                actor,
                "restore_task",
                idempotency_key,
                payload,
                lambda: self.restore_in_session(session, actor, task_id, version, correlation_id),
            )
        )

    def _complete(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        correlation_id: str | None,
        actor_type: str = "user",
        *,
        open_steps: int | None = None,
    ) -> Task:
        task = self.store.get_task(session, actor.user_id, task_id)
        # Checked before the already-completed shortcut: a stale caller must learn that the
        # Task changed since it read it, not receive a silent success.
        if task.version != version:
            raise self.stale_error(task)
        now = self.clock.now()
        completed = task.complete(now=now, zone=self.owner_timezone)
        if completed is not task:
            self.store.save_task(session, completed, expected_version=version)
            self.record_status_transition(session, actor, task, completed, now, source="completed")
            moved = self._move_steps_with_status(
                session, actor, task, completed, now, correlation_id
            )
            self._require_seen_steps(task, moved, open_steps)
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event="task.completed",
                outcome="success",
                target_type="task",
                target_id=task.id,
                correlation_id=correlation_id,
            )
            if self.activity_ledger is not None:
                self.activity_ledger.record_task(
                    session,
                    task=completed,
                    before=task,
                    operation="complete_task",
                    actor_id=actor.user_id,
                    actor_type=actor_type,
                    occurred_at=now,
                    correlation_id=correlation_id,
                    changed_fields=frozenset({"status"}),
                    evidence=moved_evidence(moved),
                )
        return completed

    def _require_seen_steps(self, task: Task, moved: Moved | None, open_steps: int | None) -> None:
        """Refuse, and roll back, a completion that closed more Steps than the caller saw."""

        if open_steps is None or moved is None or moved.verb != "closed":
            return
        if moved.moved.steps > open_steps:
            raise self.stale_error(task)

    @staticmethod
    def stale_error(task: Task) -> ConflictError:
        return ConflictError(
            "stale task version",
            reason="stale_version",
            subject=task.title,
            subject_kind="task",
        )

    def mark_reviewed_in_session(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        correlation_id: str | None,
    ) -> Task:
        """Record a review decision that changes nothing else, in the caller's transaction.

        A new version under optimistic concurrency and an audit row, but no activity entry of its
        own: the caller records one summary for all the Tasks it kept.
        """

        task = self.store.get_task(session, actor.user_id, task_id)
        if task.version != version:
            raise self.stale_error(task)
        reviewed = task.mark_reviewed(now=self.clock.now())
        self.store.save_task(session, reviewed, expected_version=version)
        self.store.append_audit(
            session,
            actor_id=actor.user_id,
            event="task.reviewed",
            outcome="success",
            target_type="task",
            target_id=task.id,
            correlation_id=correlation_id,
        )
        return reviewed

    def archive_in_session(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        correlation_id: str | None,
        *,
        reviewed: bool = False,
        actor_type: str = "user",
    ) -> Task:
        """Archive a Task in the caller's transaction; `reviewed` marks a review decision.

        An archived Task is hidden, not deleted, and keeps its data. Already archived is a no-op
        at the current version.
        """

        task = self.store.get_task(session, actor.user_id, task_id, include_archived=True)
        if task.version != version:
            raise self.stale_error(task)
        now = self.clock.now()
        archived = task.archive(now=now, reviewed=reviewed)
        if archived is not task:
            self.store.save_task(session, archived, expected_version=version)
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event="task.archived",
                outcome="success",
                target_type="task",
                target_id=task.id,
                correlation_id=correlation_id,
            )
            if self.activity_ledger is not None:
                self.activity_ledger.record_task(
                    session,
                    task=archived,
                    before=task,
                    operation="archive_task",
                    actor_id=actor.user_id,
                    actor_type=actor_type,
                    occurred_at=now,
                    correlation_id=correlation_id,
                    changed_fields=frozenset({"archived_at"}),
                )
        return archived

    def restore_in_session(
        self,
        session: TxSession,
        actor: Actor,
        task_id: UUID,
        version: int,
        correlation_id: str | None,
        *,
        actor_type: str = "user",
    ) -> Task:
        """Restore an archived Task in the caller's transaction. Not archived is a no-op at the
        current version, so a retried undo after a later restore changes nothing."""

        task = self.store.get_task(session, actor.user_id, task_id, include_archived=True)
        if task.version != version:
            raise self.stale_error(task)
        now = self.clock.now()
        restored = task.restore(now=now)
        if restored is not task:
            self.store.save_task(session, restored, expected_version=version)
            self.store.append_audit(
                session,
                actor_id=actor.user_id,
                event="task.restored",
                outcome="success",
                target_type="task",
                target_id=task.id,
                correlation_id=correlation_id,
            )
            if self.activity_ledger is not None:
                self.activity_ledger.record_task(
                    session,
                    task=restored,
                    before=task,
                    operation="restore_task",
                    actor_id=actor.user_id,
                    actor_type=actor_type,
                    occurred_at=now,
                    correlation_id=correlation_id,
                    changed_fields=frozenset({"archived_at"}),
                )
        return restored
