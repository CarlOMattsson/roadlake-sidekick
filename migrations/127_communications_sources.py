"""Communications phase 2a: where a matter comes from, how well it was checked, and a day of context.

A matter gains the source it lives in: `source_kind` (a closed word, `manual` for a matter the owner
or Claude made up without a source), a short `account_label` ("Slack work"), and
`source_reference_id`, a pointer (an external reference) to the thread or message. The pointer
module keeps its rule that it stores no content. `last_checked_at` and `review_id` say when the
source was last read and in which review; `resolution` says how a resolved matter ended
(`answered`, `no_reply_needed`, `handed_over`, `other`) and only a resolved matter has one. A
`manual` matter has no label and no pointer. The modes stay plain strings, validated by the
application, so a later phase adds values without a type change.

`communication_reviews` is the durable record of what Claude looked at: which source and account,
over which window, what was searched (`scope_note`), what could not be reached
(`not_accessed_note`) and how many matters were checked. The room shows the latest review per
source, and "not checked" for a source that has none. It holds counts and short notes in Claude's
own words, never message text; the application's worker erases reviews older than 90 days. A
matter's `review_id` is cleared (set to NULL) when its review is erased.

`communication_source_context` is the one place source text may live: a short summary or excerpt
that Claude read in another service, kept only so that it can be shown next to the matter. It is an
UNLOGGED table, so the text is never written to the write-ahead log (and a crash empties the
table, which is right for a cache). `expires_at` is NOT NULL, set by the server, and the table
refuses a row that lives longer than 24 hours after `created_at`. Rows are erased outright (never
through the trash) when the matter is resolved or trashed, when the owner clears them and when
they expire. The table is never exported or read into memory; every database dump the
operations scripts take leaves out its data (`--exclude-table-data`), because `pg_dump` reads an
UNLOGGED table like any other; a policy test checks each call.

Expand only: columns with a default or nullable, and three new tables. The runtime role may read,
insert and delete reviews (a review is written once and never changed), and read, insert, update
and delete the context table (the existing grant on the matter table covers its new columns). The rollback drops the columns and the three tables, which loses only the sources, the
reviews and the temporary context written since.
"""

# migration-class: expand

from yoyo import step

# 126 widens the provider list of external references, which a matter's source pointer uses.
__depends__ = {"126_external_reference_slack_microsoft"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.communication_reviews (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            source_kind character varying(12) NOT NULL,
            account_label character varying(60),
            started_at timestamp with time zone NOT NULL,
            window_from timestamp with time zone NOT NULL,
            window_to timestamp with time zone NOT NULL,
            scope_note character varying(300),
            not_accessed_note character varying(300),
            item_count integer NOT NULL,
            CONSTRAINT communication_reviews_pkey PRIMARY KEY (id),
            CONSTRAINT uq_communication_reviews_id_owner UNIQUE (id, owner_id),
            CONSTRAINT communication_reviews_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_communication_reviews_source CHECK (source_kind <> 'manual'),
            CONSTRAINT ck_communication_reviews_account CHECK (
                account_label IS NULL
                OR (char_length(account_label) BETWEEN 1 AND 60 AND length(btrim(account_label)) > 0)
            ),
            CONSTRAINT ck_communication_reviews_window CHECK (window_from <= window_to),
            CONSTRAINT ck_communication_reviews_notes CHECK (
                (scope_note IS NULL OR char_length(scope_note) BETWEEN 1 AND 300)
                AND (not_accessed_note IS NULL OR char_length(not_accessed_note) BETWEEN 1 AND 300)
            ),
            CONSTRAINT ck_communication_reviews_count CHECK (item_count >= 0)
        );
        CREATE INDEX ix_communication_reviews_owner_source
            ON sidekick.communication_reviews USING btree (owner_id, source_kind, started_at DESC);
        CREATE INDEX ix_communication_reviews_started
            ON sidekick.communication_reviews USING btree (started_at);

        ALTER TABLE sidekick.communication_items
            ADD COLUMN source_kind character varying(12) DEFAULT 'manual' NOT NULL,
            ADD COLUMN account_label character varying(60),
            ADD COLUMN source_reference_id uuid,
            ADD COLUMN last_checked_at timestamp with time zone,
            ADD COLUMN review_id uuid,
            ADD COLUMN resolution character varying(16),
            ADD CONSTRAINT fk_communication_items_source_reference_owner
                FOREIGN KEY (source_reference_id, owner_id)
                REFERENCES sidekick.external_references(id, owner_id)
                ON DELETE SET NULL (source_reference_id),
            ADD CONSTRAINT fk_communication_items_review_owner
                FOREIGN KEY (review_id, owner_id)
                REFERENCES sidekick.communication_reviews(id, owner_id)
                ON DELETE SET NULL (review_id),
            ADD CONSTRAINT ck_communication_items_account_label CHECK (
                account_label IS NULL
                OR (char_length(account_label) BETWEEN 1 AND 60 AND length(btrim(account_label)) > 0)
            ),
            ADD CONSTRAINT ck_communication_items_manual_source CHECK (
                source_kind <> 'manual' OR (account_label IS NULL AND source_reference_id IS NULL)
            ),
            ADD CONSTRAINT ck_communication_items_resolution CHECK (
                resolution IS NULL OR state = 'resolved'
            );
        CREATE INDEX ix_communication_items_source
            ON sidekick.communication_items USING btree (owner_id, source_kind)
            WHERE trashed_at IS NULL AND source_kind <> 'manual';
        CREATE INDEX ix_communication_items_source_reference
            ON sidekick.communication_items USING btree (source_reference_id)
            WHERE source_reference_id IS NOT NULL;
        CREATE INDEX ix_communication_items_review
            ON sidekick.communication_items USING btree (review_id)
            WHERE review_id IS NOT NULL;

        CREATE UNLOGGED TABLE sidekick.communication_source_context (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            item_id uuid NOT NULL,
            kind character varying(8) NOT NULL,
            content character varying(4000) NOT NULL,
            source_kind character varying(12) NOT NULL,
            source_reference_id uuid,
            observed_at timestamp with time zone NOT NULL,
            created_at timestamp with time zone NOT NULL,
            expires_at timestamp with time zone NOT NULL,
            CONSTRAINT communication_source_context_pkey PRIMARY KEY (id),
            CONSTRAINT communication_source_context_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_source_context_item_owner FOREIGN KEY (item_id, owner_id)
                REFERENCES sidekick.communication_items(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_source_context_reference_owner
                FOREIGN KEY (source_reference_id, owner_id)
                REFERENCES sidekick.external_references(id, owner_id)
                ON DELETE SET NULL (source_reference_id),
            CONSTRAINT ck_communication_source_context_kind CHECK (kind IN ('summary', 'excerpt')),
            CONSTRAINT ck_communication_source_context_content
                CHECK (char_length(content) BETWEEN 1 AND 4000),
            CONSTRAINT ck_communication_source_context_source CHECK (source_kind <> 'manual'),
            CONSTRAINT ck_communication_source_context_expiry CHECK (
                expires_at > created_at AND expires_at <= created_at + interval '24 hours'
            )
        );
        CREATE INDEX ix_communication_source_context_item
            ON sidekick.communication_source_context USING btree (owner_id, item_id, expires_at);
        CREATE INDEX ix_communication_source_context_expires
            ON sidekick.communication_source_context USING btree (expires_at);

        GRANT SELECT, INSERT, DELETE ON TABLE sidekick.communication_reviews TO sidekick_app;
        -- The default privileges of the schema also grant UPDATE; a review is written once.
        REVOKE UPDATE ON TABLE sidekick.communication_reviews FROM sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.communication_source_context
            TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.communication_source_context;
        ALTER TABLE sidekick.communication_items
            DROP COLUMN IF EXISTS source_kind,
            DROP COLUMN IF EXISTS account_label,
            DROP COLUMN IF EXISTS source_reference_id,
            DROP COLUMN IF EXISTS last_checked_at,
            DROP COLUMN IF EXISTS review_id,
            DROP COLUMN IF EXISTS resolution;
        DROP TABLE IF EXISTS sidekick.communication_reviews;
        """,
    )
]
