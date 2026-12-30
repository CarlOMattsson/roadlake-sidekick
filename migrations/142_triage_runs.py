"""Triage: runs in which an AI's verdicts about Tasks wait for the owner.

Three tables. `triage_runs` is one investigation, `triage_items` one Task of it with the proposed
verdict and what the owner made of it, and `triage_decisions` one yes or no of the owner, which is
what one undo takes back. An owner has at most one run that is investigating or ready.

`verdict` and `final_verdict` have no CHECK on their values: one of the codes is also a SQL keyword
that the migration policy scan refuses in an expand step. The closed lists are enforced by
`sidekick.triage.domain.codes`, on every write and on every read.

A row leaves only with its Task, its run or its owner; the runtime role holds no DELETE. A
reference to a Task, Contact, Project or Area names the owner too, so it cannot point at another
owner's record. The text of a row is erased 30 days after its run ended (the automation worker).

Expand only: three new tables, no change to an existing one. Rolling back drops them, which loses
the runs and what was proposed; decisions already applied to Tasks stay on the Tasks.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"141_audit_communication_turn_index"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.triage_runs (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            state character varying(16) NOT NULL,
            scope character varying(8) NOT NULL,
            project_id uuid,
            domain_id uuid,
            task_total integer NOT NULL,
            rules_version integer NOT NULL,
            based_on_run_id uuid,
            investigated_at timestamp with time zone,
            ready_at timestamp with time zone,
            closed_at timestamp with time zone,
            expires_at timestamp with time zone NOT NULL,
            purged_at timestamp with time zone,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            CONSTRAINT triage_runs_pkey PRIMARY KEY (id),
            CONSTRAINT uq_triage_runs_id_owner UNIQUE (id, owner_id),
            CONSTRAINT triage_runs_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_triage_runs_project_owner FOREIGN KEY (project_id, owner_id)
                REFERENCES sidekick.projects(id, owner_id) ON DELETE SET NULL (project_id),
            CONSTRAINT fk_triage_runs_domain_owner FOREIGN KEY (domain_id, owner_id)
                REFERENCES sidekick.domains(id, owner_id) ON DELETE SET NULL (domain_id),
            CONSTRAINT fk_triage_runs_based_on_owner FOREIGN KEY (based_on_run_id, owner_id)
                REFERENCES sidekick.triage_runs(id, owner_id),
            CONSTRAINT ck_triage_runs_state
                CHECK (state IN ('investigating', 'ready', 'closed', 'cancelled', 'expired')),
            CONSTRAINT ck_triage_runs_scope CHECK (scope IN ('due', 'all_open')),
            CONSTRAINT ck_triage_runs_counts
                CHECK (task_total >= 0 AND rules_version >= 1 AND version >= 1),
            CONSTRAINT ck_triage_runs_closed
                CHECK ((closed_at IS NULL) = (state IN ('investigating', 'ready'))),
            CONSTRAINT ck_triage_runs_ready CHECK (state <> 'ready' OR ready_at IS NOT NULL)
        );
        CREATE UNIQUE INDEX uq_triage_runs_open ON sidekick.triage_runs (owner_id)
            WHERE state IN ('investigating', 'ready');
        CREATE INDEX ix_triage_runs_owner_created
            ON sidekick.triage_runs (owner_id, created_at, id);
        CREATE INDEX ix_triage_runs_expiry ON sidekick.triage_runs (expires_at)
            WHERE state IN ('investigating', 'ready');
        CREATE INDEX ix_triage_runs_purge ON sidekick.triage_runs (closed_at)
            WHERE closed_at IS NOT NULL AND purged_at IS NULL;

        CREATE TABLE sidekick.triage_decisions (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            run_id uuid NOT NULL,
            kind character varying(8) NOT NULL,
            item_count integer NOT NULL,
            group_digest character(64),
            decided_at timestamp with time zone NOT NULL,
            undone_at timestamp with time zone,
            version integer NOT NULL,
            CONSTRAINT triage_decisions_pkey PRIMARY KEY (id),
            CONSTRAINT uq_triage_decisions_id_run_owner UNIQUE (id, run_id, owner_id),
            CONSTRAINT triage_decisions_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_triage_decisions_run_owner FOREIGN KEY (run_id, owner_id)
                REFERENCES sidekick.triage_runs(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT ck_triage_decisions_kind CHECK (
                (kind = 'single' AND item_count = 1 AND group_digest IS NULL)
                OR (kind = 'group' AND item_count BETWEEN 1 AND 25 AND group_digest IS NOT NULL)
            ),
            CONSTRAINT ck_triage_decisions_version CHECK (version >= 1)
        );
        CREATE INDEX ix_triage_decisions_run ON sidekick.triage_decisions (run_id, decided_at);

        CREATE TABLE sidekick.triage_items (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            run_id uuid NOT NULL,
            task_id uuid NOT NULL,
            task_version integer NOT NULL,
            task_basis character(64) NOT NULL,
            queue_position integer NOT NULL,
            state character varying(16) NOT NULL,
            verdict character varying(16),
            reason character varying(24),
            short character varying(120),
            evidence character varying(1200),
            evidence_on date,
            still_open boolean,
            doubts character varying(24)[] DEFAULT '{}' NOT NULL,
            person_label character varying(80),
            contact_id uuid,
            merge_into_task_id uuid,
            waiting_contact_id uuid,
            follow_up_on date,
            next_step character varying(200),
            sources jsonb DEFAULT '[]'::jsonb NOT NULL,
            source_digests character(64)[] DEFAULT '{}' NOT NULL,
            passes jsonb DEFAULT '[]'::jsonb NOT NULL,
            chapter character varying(24),
            part smallint,
            position smallint,
            example character varying(12),
            final_verdict character varying(16),
            final_merge_into_task_id uuid,
            decision_id uuid,
            previous jsonb,
            applied_task_version integer,
            rejected_at timestamp with time zone,
            rejected_basis character(64),
            version integer NOT NULL,
            CONSTRAINT triage_items_pkey PRIMARY KEY (id),
            CONSTRAINT uq_triage_items_run_task UNIQUE (run_id, task_id),
            CONSTRAINT triage_items_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_triage_items_run_owner FOREIGN KEY (run_id, owner_id)
                REFERENCES sidekick.triage_runs(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_triage_items_task_owner FOREIGN KEY (task_id, owner_id)
                REFERENCES sidekick.tasks(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_triage_items_contact_owner FOREIGN KEY (contact_id, owner_id)
                REFERENCES sidekick.contacts(id, owner_id) ON DELETE SET NULL (contact_id),
            CONSTRAINT fk_triage_items_waiting_contact_owner
                FOREIGN KEY (waiting_contact_id, owner_id)
                REFERENCES sidekick.contacts(id, owner_id)
                ON DELETE SET NULL (waiting_contact_id),
            CONSTRAINT fk_triage_items_merge_owner FOREIGN KEY (merge_into_task_id, owner_id)
                REFERENCES sidekick.tasks(id, owner_id) ON DELETE SET NULL (merge_into_task_id),
            CONSTRAINT fk_triage_items_final_merge_owner
                FOREIGN KEY (final_merge_into_task_id, owner_id)
                REFERENCES sidekick.tasks(id, owner_id)
                ON DELETE SET NULL (final_merge_into_task_id),
            CONSTRAINT fk_triage_items_decision_run_owner
                FOREIGN KEY (decision_id, run_id, owner_id)
                REFERENCES sidekick.triage_decisions(id, run_id, owner_id),
            CONSTRAINT ck_triage_items_state
                CHECK (state IN ('open', 'proposed', 'approved', 'changed', 'rejected')),
            CONSTRAINT ck_triage_items_proposal CHECK (
                (state = 'open') = (verdict IS NULL) AND (verdict IS NULL) = (still_open IS NULL)
            ),
            CONSTRAINT ck_triage_items_reason CHECK (reason IN
                ('already_answered', 'replaced', 'moment_passed', 'quiet', 'someone_else',
                 'no_longer_relevant')),
            CONSTRAINT ck_triage_items_doubts CHECK (
                doubts <@ ARRAY['no_direct_evidence', 'conflicting_evidence',
                    'inferred_from_silence', 'old_evidence', 'identity_unclear', 'other']
                    ::character varying[]
            ),
            CONSTRAINT ck_triage_items_outcome CHECK (
                (state IN ('approved', 'changed')) = (final_verdict IS NOT NULL)
                AND (state IN ('approved', 'changed', 'rejected')) = (decision_id IS NOT NULL)
                AND (state = 'rejected') = (rejected_at IS NOT NULL)
                AND (state = 'rejected') = (rejected_basis IS NOT NULL)
            ),
            CONSTRAINT ck_triage_items_sources CHECK (
                CASE WHEN jsonb_typeof(sources) = 'array'
                    THEN jsonb_array_length(sources) <= 5 ELSE false END
                AND cardinality(source_digests) <= 5
            ),
            CONSTRAINT ck_triage_items_passes CHECK (
                CASE WHEN jsonb_typeof(passes) = 'array'
                    THEN jsonb_array_length(passes) <= 3 ELSE false END
            ),
            CONSTRAINT ck_triage_items_chapter CHECK (chapter IN
                ('check_yourself', 'already_answered', 'replaced', 'moment_passed', 'quiet',
                 'someone_else', 'no_longer_relevant', 'stays')),
            CONSTRAINT ck_triage_items_placement CHECK (
                (chapter IS NULL) = (part IS NULL) AND (chapter IS NULL) = (position IS NULL)
                AND (example IS NULL OR chapter IS NOT NULL)
                AND (example IS NULL OR example IN ('strongest', 'typical', 'weakest'))
            ),
            CONSTRAINT ck_triage_items_basis CHECK (
                task_basis ~ '^[0-9a-f]{64}$'
                AND (rejected_basis IS NULL OR rejected_basis ~ '^[0-9a-f]{64}$')
            ),
            CONSTRAINT ck_triage_items_counts CHECK (version >= 1 AND queue_position >= 0)
        );
        CREATE INDEX ix_triage_items_queue
            ON sidekick.triage_items (run_id, state, queue_position);
        CREATE INDEX ix_triage_items_chapter
            ON sidekick.triage_items (run_id, chapter, part, position);
        CREATE INDEX ix_triage_items_owner_task ON sidekick.triage_items (owner_id, task_id);
        CREATE INDEX ix_triage_items_decision ON sidekick.triage_items (decision_id)
            WHERE decision_id IS NOT NULL;

        GRANT SELECT, INSERT, UPDATE ON TABLE
            sidekick.triage_runs, sidekick.triage_decisions, sidekick.triage_items
        TO sidekick_app;
        REVOKE DELETE ON TABLE
            sidekick.triage_runs, sidekick.triage_decisions, sidekick.triage_items
        FROM sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS
            sidekick.triage_items, sidekick.triage_decisions, sidekick.triage_runs;
        """,
    )
]
