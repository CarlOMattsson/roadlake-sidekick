"""Add the priority board: what matters most to the owner right now, in three tiers of three.

`priority_boards` is one row per owner and the version of the whole board as one aggregate: every
write names the version it read (`expected_version`), so two writers never overwrite each other.
`reviewed_at` is when the owner last changed or confirmed the board.

`priorities` holds one row per period a priority was in force. A priority is a short free `title`
(the source: what the owner wrote), an optional `note` (what it means in practice) and an optional
`interpretation` (one short line: what the assistant reads the entry as). `tier` is `top`,
`important` or `not_now`; `position` is 1 to 3 within the tier. A row is in force while
`active_until IS NULL`. Ending a priority (removing it, moving it to another tier, relinking it)
closes the row (`active_until`, `ended_reason`, `succeeded_by`) and, for a move or a relink, opens a
new one, so the table is also the history: what the board said on a past day is a query. Rewording
and reordering happen in place and leave no history.

`priority_links` holds the links of a priority to an area, project, process, contact or task:
none, or up to three (`position` 1 to 3, one row per link). A link is a guess until the owner confirms it:
`status` is `unverified` (proposed by the assistant, an assumption) or `verified` (confirmed). The
rows of a priority are written with it and only their `status` changes afterwards; a link that is
erased with its record goes away with it (the foreign key cascades), and the priority stays as free
text.

The limit of three per tier is a database rule: `position` is 1 to 3 and an exclusion constraint
allows one in-force row per owner, tier and position. It is deferrable (initially immediate) so a
reorder that swaps two rows is not refused half-way; it is checked at the end of the statement. A
fourth in-force row in a tier is therefore refused whoever writes it. The limit of three links is
the same kind of rule: `position` is 1 to 3 and is part of the primary key.

`title`, `note` and `interpretation` are the owner's and Claude's own words about what matters to
the owner. They are never logged, never part of an audit event, change feed or activity entry, and
never read into memory.

Expand only: three new tables with their indexes. The runtime role may read, insert and update
them and may not delete (the schema's default privileges would also grant DELETE, so the migration
takes it away): a priority is ended, never erased. Rows leave with the owner's account through the
foreign keys. The rollback drops the tables, which loses only the priorities written since.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"127_communications_sources"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.priority_boards (
            owner_id uuid NOT NULL,
            version integer NOT NULL,
            reviewed_at timestamp with time zone NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            CONSTRAINT priority_boards_pkey PRIMARY KEY (owner_id),
            CONSTRAINT priority_boards_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_priority_boards_version CHECK (version >= 1)
        );

        CREATE TABLE sidekick.priorities (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            tier character varying(10) NOT NULL,
            "position" smallint NOT NULL,
            title character varying(80) NOT NULL,
            note character varying(280),
            interpretation character varying(120),
            written_by character varying(8) NOT NULL,
            active_from timestamp with time zone NOT NULL,
            active_until timestamp with time zone,
            ended_reason character varying(10),
            succeeded_by uuid,
            CONSTRAINT priorities_pkey PRIMARY KEY (id),
            CONSTRAINT uq_priorities_id_owner UNIQUE (id, owner_id),
            CONSTRAINT priorities_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.priority_boards(owner_id) ON DELETE CASCADE,
            CONSTRAINT ck_priorities_tier CHECK (tier IN ('top', 'important', 'not_now')),
            CONSTRAINT ck_priorities_position CHECK ("position" BETWEEN 1 AND 3),
            CONSTRAINT ck_priorities_title
                CHECK (char_length(title) BETWEEN 1 AND 80 AND length(btrim(title)) > 0),
            CONSTRAINT ck_priorities_note
                CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 280),
            CONSTRAINT ck_priorities_interpretation
                CHECK (interpretation IS NULL OR char_length(interpretation) BETWEEN 1 AND 120),
            CONSTRAINT ck_priorities_written_by CHECK (written_by IN ('you', 'claude')),
            CONSTRAINT ck_priorities_period
                CHECK (active_until IS NULL OR active_until > active_from),
            CONSTRAINT ck_priorities_ended CHECK (
                (active_until IS NULL AND ended_reason IS NULL AND succeeded_by IS NULL)
                OR (active_until IS NOT NULL AND ended_reason IS NOT NULL
                    AND ended_reason IN ('removed', 'moved', 'relinked'))
            ),
            CONSTRAINT ck_priorities_succeeded CHECK (
                succeeded_by IS NULL OR ended_reason IN ('moved', 'relinked')
            ),
            CONSTRAINT uq_priorities_active_slot EXCLUDE USING btree (
                owner_id WITH =, tier WITH =, "position" WITH =
            ) WHERE (active_until IS NULL) DEFERRABLE INITIALLY IMMEDIATE
        );
        CREATE INDEX ix_priorities_owner_period
            ON sidekick.priorities USING btree (owner_id, active_from, active_until);

        CREATE TABLE sidekick.priority_links (
            priority_id uuid NOT NULL,
            "position" smallint NOT NULL,
            owner_id uuid NOT NULL,
            domain_id uuid,
            project_id uuid,
            process_id uuid,
            contact_id uuid,
            task_id uuid,
            status character varying(10) NOT NULL,
            CONSTRAINT priority_links_pkey PRIMARY KEY (priority_id, "position"),
            CONSTRAINT fk_priority_links_priority_owner FOREIGN KEY (priority_id, owner_id)
                REFERENCES sidekick.priorities(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_priority_links_domain_owner FOREIGN KEY (domain_id, owner_id)
                REFERENCES sidekick.domains(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_priority_links_project_owner FOREIGN KEY (project_id, owner_id)
                REFERENCES sidekick.projects(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_priority_links_process_owner FOREIGN KEY (process_id, owner_id)
                REFERENCES sidekick.processes(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_priority_links_contact_owner FOREIGN KEY (contact_id, owner_id)
                REFERENCES sidekick.contacts(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_priority_links_task_owner FOREIGN KEY (task_id, owner_id)
                REFERENCES sidekick.tasks(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT ck_priority_links_position CHECK ("position" BETWEEN 1 AND 3),
            CONSTRAINT ck_priority_links_one_record
                CHECK (num_nonnulls(domain_id, project_id, process_id, contact_id, task_id) = 1),
            CONSTRAINT ck_priority_links_status CHECK (status IN ('unverified', 'verified'))
        );
        CREATE INDEX ix_priority_links_domain
            ON sidekick.priority_links USING btree (domain_id) WHERE domain_id IS NOT NULL;
        CREATE INDEX ix_priority_links_project
            ON sidekick.priority_links USING btree (project_id) WHERE project_id IS NOT NULL;
        CREATE INDEX ix_priority_links_process
            ON sidekick.priority_links USING btree (process_id) WHERE process_id IS NOT NULL;
        CREATE INDEX ix_priority_links_contact
            ON sidekick.priority_links USING btree (contact_id) WHERE contact_id IS NOT NULL;
        CREATE INDEX ix_priority_links_task
            ON sidekick.priority_links USING btree (task_id) WHERE task_id IS NOT NULL;

        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.priority_boards TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.priority_boards FROM sidekick_app;
        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.priorities TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.priorities FROM sidekick_app;
        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.priority_links TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.priority_links FROM sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.priority_links;
        DROP TABLE IF EXISTS sidekick.priorities;
        DROP TABLE IF EXISTS sidekick.priority_boards;
        """,
    )
]
