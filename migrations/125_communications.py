"""Add the Communications room: what waits on the owner elsewhere, and the reply being drafted.

`communication_items` is one row per matter the owner follows (a message to answer, a decision to
make, something to chase): a short `title`, a working `note` in the owner's or Claude's own words
(never pasted message text), who has to act (`attention`, `responsibility`), where it stands
(`state` with `deferred_until` and `resolved_at`), an optional `follow_up_on` day, and optional
links to a contact, a project and a task. `created_by` says who created it, the owner or the
assistant. `version` counts changes to the matter itself; `changed_at` also moves when its draft
changes, so one index answers "what changed since" for both without touching `version`. A matter is
trashed first (`trashed_at`) and erased only from the trash.

`communication_drafts` holds the reply being written for a matter, with its own `version`: `body`,
a short `destination_label`, `state` and who wrote it last. At most one draft per matter is open
(`closed_at IS NULL`, a partial unique index); a cancelled draft is closed and stays as a row. A
draft is never trashed on its own: it follows its matter into the trash and out of it, and leaves
with it. The digest of a draft is computed when it is read and never stored.

Modes are plain strings; the rules for which values exist live in the application, so a later phase
adds values without a type change. The constraints here hold what never changes: lengths, versions
and the coherence of `deferred_until` and `resolved_at` with `state`.

Nothing here holds text copied from another service: Phase 1 stores only what the owner or Claude
writes in Sidekick, and no source content. The text is durable, goes to the normal trash and is part
of the owner export; it is never read into memory.

Expand only: two new tables with their indexes. The runtime role may read, insert, update and
delete both (a matter and its draft are erased from the trash; the schema's default privileges
grant this, and the migration states it so the grant does not depend on them). A link to a
contact, project or task is cleared (set to NULL) when that record is erased, and a matter or
draft leaves with its owner through the foreign keys. The rollback drops both tables, which loses
only the matters and drafts written since.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"123_ready_conversations", "124_journal_attachment_details"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.communication_items (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            title character varying(120) NOT NULL,
            note character varying(4000),
            attention character varying(16) DEFAULT 'unknown' NOT NULL,
            responsibility character varying(8) DEFAULT 'unknown' NOT NULL,
            state character varying(8) DEFAULT 'open' NOT NULL,
            deferred_until timestamp with time zone,
            resolved_at timestamp with time zone,
            follow_up_on date,
            contact_id uuid,
            project_id uuid,
            task_id uuid,
            created_by character varying(9) NOT NULL,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            changed_at timestamp with time zone NOT NULL,
            trashed_at timestamp with time zone,
            CONSTRAINT communication_items_pkey PRIMARY KEY (id),
            CONSTRAINT uq_communication_items_id_owner UNIQUE (id, owner_id),
            CONSTRAINT communication_items_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_items_contact_owner FOREIGN KEY (contact_id, owner_id)
                REFERENCES sidekick.contacts(id, owner_id) ON DELETE SET NULL (contact_id),
            CONSTRAINT fk_communication_items_project_owner FOREIGN KEY (project_id, owner_id)
                REFERENCES sidekick.projects(id, owner_id) ON DELETE SET NULL (project_id),
            CONSTRAINT fk_communication_items_task_owner FOREIGN KEY (task_id, owner_id)
                REFERENCES sidekick.tasks(id, owner_id) ON DELETE SET NULL (task_id),
            CONSTRAINT ck_communication_items_title
                CHECK (char_length(title) BETWEEN 1 AND 120 AND length(btrim(title)) > 0),
            CONSTRAINT ck_communication_items_note
                CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 4000),
            CONSTRAINT ck_communication_items_deferred
                CHECK ((state = 'deferred') = (deferred_until IS NOT NULL)),
            CONSTRAINT ck_communication_items_resolved
                CHECK ((state = 'resolved') = (resolved_at IS NOT NULL)),
            CONSTRAINT ck_communication_items_version CHECK (version >= 1)
        );
        CREATE INDEX ix_communication_items_owner_changed
            ON sidekick.communication_items USING btree (owner_id, changed_at, id);
        CREATE INDEX ix_communication_items_owner_state
            ON sidekick.communication_items USING btree (owner_id, state, attention)
            WHERE trashed_at IS NULL;
        CREATE INDEX ix_communication_items_trashed
            ON sidekick.communication_items USING btree (owner_id, trashed_at)
            WHERE trashed_at IS NOT NULL;
        CREATE INDEX ix_communication_items_contact
            ON sidekick.communication_items USING btree (contact_id)
            WHERE contact_id IS NOT NULL;
        CREATE INDEX ix_communication_items_project
            ON sidekick.communication_items USING btree (project_id)
            WHERE project_id IS NOT NULL;
        CREATE INDEX ix_communication_items_task
            ON sidekick.communication_items USING btree (task_id)
            WHERE task_id IS NOT NULL;

        CREATE TABLE sidekick.communication_drafts (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            item_id uuid NOT NULL,
            body character varying(10000) DEFAULT '' NOT NULL,
            destination_label character varying(120),
            state character varying(24) DEFAULT 'editing' NOT NULL,
            last_edited_by character varying(9) NOT NULL,
            closed_at timestamp with time zone,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            CONSTRAINT communication_drafts_pkey PRIMARY KEY (id),
            CONSTRAINT communication_drafts_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_drafts_item_owner FOREIGN KEY (item_id, owner_id)
                REFERENCES sidekick.communication_items(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT ck_communication_drafts_destination CHECK (
                destination_label IS NULL
                OR (char_length(destination_label) BETWEEN 1 AND 120
                    AND length(btrim(destination_label)) > 0)
            ),
            CONSTRAINT ck_communication_drafts_version CHECK (version >= 1)
        );
        CREATE UNIQUE INDEX uq_communication_drafts_open_item
            ON sidekick.communication_drafts USING btree (item_id)
            WHERE closed_at IS NULL;
        CREATE INDEX ix_communication_drafts_item
            ON sidekick.communication_drafts USING btree (owner_id, item_id, created_at);
        CREATE INDEX ix_communication_drafts_owner_updated
            ON sidekick.communication_drafts USING btree (owner_id, updated_at);

        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.communication_items
            TO sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.communication_drafts
            TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.communication_drafts;
        DROP TABLE IF EXISTS sidekick.communication_items;
        """,
    )
]
