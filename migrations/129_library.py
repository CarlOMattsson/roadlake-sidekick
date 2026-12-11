"""Add the reading library: saved sources, wiki pages, facts to remember and the vault manifest.

`library_items` is one saved source. It may name an address (`url`, never fetched by the server);
`url_key` is the digest of its normalised form, and one untrashed source per owner may hold it. A
capture from the app, the phone or the vault inbox holds the pasted text in `capture_text`, plain
and never rendered, while `processing` is `unprocessed`; processing it keeps the chosen part as
`body_markdown` (neutralised) and clears the capture. `import_sha` is the digest of an imported
file, so the same file is never imported twice, even when its source is in the trash.
`reading_state` is what the owner says about their reading (`added`, `skimmed`, `read`) and
`read_next` their own marker for what comes next. Whether a source is memorised is never stored:
it is computed from the schedule of its cards.

`library_pages` is the wiki: one page per topic, with `title_key` as the key a `[[Title]]` link
resolves through. A page may be empty, which is a topic nobody has written about yet.
`library_page_revisions` keeps what a page said before, so a bad rewrite can be undone.
`library_item_pages` says which sources belong to which page.

`library_facts` holds short question and answer pairs. Claude proposes them (`proposed`), the owner
accepts or rejects them, and only an accepted fact has a card. Its text never changes after it was
written. A fact may belong to a saved source (`item_id`), name an address without one
(`source_url`, `source_key`), or neither. `review_cards.library_fact_id`, which migration 121 left
without a foreign key, now points here, so an erased fact takes its card and its answers with it.

`library_vault_files` is the manifest of the Obsidian folder. It is derived and can be rebuilt from
the files. `library_settings` holds one row per owner, written on first use: the library and the
mirror are off until the owner turns them on.

Expand only: seven new tables and one foreign key on a column that nothing has written yet. The
runtime role may read, insert, update and delete, with these exceptions, which the migration takes
away because the schema's default privileges would grant them: the settings are never deleted, and
a page revision and a link between a source and a page are never changed. Rows leave with their
owner's account through the foreign keys. The rollback drops the tables and the cards of library
facts (they would ask about nothing), which loses only what the library holds.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"128_priorities"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.library_settings (
            owner_id uuid NOT NULL,
            enabled boolean DEFAULT false NOT NULL,
            vault_mirror boolean DEFAULT false NOT NULL,
            guide_note character varying(4000),
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            CONSTRAINT library_settings_pkey PRIMARY KEY (owner_id),
            CONSTRAINT library_settings_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_library_settings_version CHECK (version >= 1)
        );

        CREATE TABLE sidekick.library_items (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            title character varying(200) NOT NULL,
            url character varying(2048),
            url_key character(64),
            source_domain character varying(253),
            capture_text text,
            import_sha character(64),
            body_markdown text,
            body_truncated boolean DEFAULT false NOT NULL,
            summary character varying(1200),
            processing character varying(12) NOT NULL,
            captured_via character varying(12) NOT NULL,
            reading_state character varying(8) DEFAULT 'added' NOT NULL,
            skimmed_at timestamp with time zone,
            read_at timestamp with time zone,
            read_next boolean DEFAULT false NOT NULL,
            read_next_at timestamp with time zone,
            reading_minutes smallint,
            vault_slug character varying(60) NOT NULL,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            trashed_at timestamp with time zone,
            search_vector tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('simple', coalesce(title, '')), 'A')
                || setweight(to_tsvector('simple', coalesce(summary, '')), 'B')
                || setweight(to_tsvector('simple', coalesce(body_markdown, '')), 'C')
            ) STORED,
            CONSTRAINT library_items_pkey PRIMARY KEY (id),
            CONSTRAINT uq_library_items_id_owner UNIQUE (id, owner_id),
            CONSTRAINT library_items_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_library_items_title CHECK (length(btrim(title)) > 0),
            CONSTRAINT ck_library_items_url CHECK (
                (url IS NULL AND url_key IS NULL AND source_domain IS NULL)
                OR (url IS NOT NULL AND url ~ '^https?://'
                    AND url_key IS NOT NULL AND source_domain IS NOT NULL)
            ),
            CONSTRAINT ck_library_items_capture_text
                CHECK (capture_text IS NULL OR char_length(capture_text) <= 200000),
            CONSTRAINT ck_library_items_body
                CHECK (body_markdown IS NULL OR char_length(body_markdown) <= 60000),
            CONSTRAINT ck_library_items_processing CHECK (
                (processing = 'unprocessed' AND body_markdown IS NULL)
                OR (processing = 'processed' AND capture_text IS NULL)
            ),
            CONSTRAINT ck_library_items_captured_via
                CHECK (captured_via IN ('claude', 'app', 'companion', 'vault')),
            CONSTRAINT ck_library_items_reading CHECK (
                (reading_state = 'added' AND skimmed_at IS NULL AND read_at IS NULL)
                OR (reading_state = 'skimmed' AND skimmed_at IS NOT NULL AND read_at IS NULL)
                OR (reading_state = 'read' AND read_at IS NOT NULL)
            ),
            CONSTRAINT ck_library_items_read_next CHECK (read_next = (read_next_at IS NOT NULL)),
            CONSTRAINT ck_library_items_reading_minutes
                CHECK (reading_minutes IS NULL OR reading_minutes BETWEEN 1 AND 600),
            CONSTRAINT ck_library_items_vault_slug CHECK (vault_slug ~ '^[a-z0-9-]{1,60}$'),
            CONSTRAINT ck_library_items_version CHECK (version >= 1)
        );
        CREATE UNIQUE INDEX uq_library_items_url_key
            ON sidekick.library_items USING btree (owner_id, url_key)
            WHERE url_key IS NOT NULL AND trashed_at IS NULL;
        CREATE UNIQUE INDEX uq_library_items_import_sha
            ON sidekick.library_items USING btree (owner_id, import_sha)
            WHERE import_sha IS NOT NULL;
        CREATE INDEX ix_library_items_owner_created
            ON sidekick.library_items USING btree (owner_id, created_at, id);
        CREATE INDEX ix_library_items_trashed
            ON sidekick.library_items USING btree (owner_id, trashed_at)
            WHERE trashed_at IS NOT NULL;
        CREATE INDEX ix_library_items_search_vector
            ON sidekick.library_items USING gin (search_vector);
        CREATE INDEX ix_library_items_title_trgm
            ON sidekick.library_items USING gin (title public.gin_trgm_ops);

        CREATE TABLE sidekick.library_pages (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            title character varying(200) NOT NULL,
            title_key character varying(200) NOT NULL,
            body_markdown text DEFAULT '' NOT NULL,
            written_by character varying(8) NOT NULL,
            revision integer NOT NULL,
            vault_slug character varying(60) NOT NULL,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            updated_at timestamp with time zone NOT NULL,
            trashed_at timestamp with time zone,
            search_vector tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('simple', coalesce(title, '')), 'A')
                || setweight(to_tsvector('simple', coalesce(body_markdown, '')), 'C')
            ) STORED,
            CONSTRAINT library_pages_pkey PRIMARY KEY (id),
            CONSTRAINT uq_library_pages_id_owner UNIQUE (id, owner_id),
            CONSTRAINT library_pages_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_library_pages_title
                CHECK (length(btrim(title)) > 0 AND length(title_key) > 0),
            CONSTRAINT ck_library_pages_body CHECK (char_length(body_markdown) <= 40000),
            CONSTRAINT ck_library_pages_written_by CHECK (written_by IN ('claude', 'you')),
            CONSTRAINT ck_library_pages_revision CHECK (revision >= 1),
            CONSTRAINT ck_library_pages_vault_slug CHECK (vault_slug ~ '^[a-z0-9-]{1,60}$'),
            CONSTRAINT ck_library_pages_version CHECK (version >= 1)
        );
        CREATE UNIQUE INDEX uq_library_pages_title_key
            ON sidekick.library_pages USING btree (owner_id, title_key)
            WHERE trashed_at IS NULL;
        CREATE INDEX ix_library_pages_trashed
            ON sidekick.library_pages USING btree (owner_id, trashed_at)
            WHERE trashed_at IS NOT NULL;
        CREATE INDEX ix_library_pages_search_vector
            ON sidekick.library_pages USING gin (search_vector);
        CREATE INDEX ix_library_pages_title_trgm
            ON sidekick.library_pages USING gin (title public.gin_trgm_ops);

        CREATE TABLE sidekick.library_page_revisions (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            page_id uuid NOT NULL,
            revision integer NOT NULL,
            title character varying(200) NOT NULL,
            body_markdown text NOT NULL,
            written_by character varying(8) NOT NULL,
            created_at timestamp with time zone NOT NULL,
            CONSTRAINT library_page_revisions_pkey PRIMARY KEY (id),
            CONSTRAINT library_page_revisions_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_library_page_revisions_page_owner FOREIGN KEY (page_id, owner_id)
                REFERENCES sidekick.library_pages(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT uq_library_page_revisions_page_revision UNIQUE (page_id, revision),
            CONSTRAINT ck_library_page_revisions_revision CHECK (revision >= 1),
            CONSTRAINT ck_library_page_revisions_body CHECK (char_length(body_markdown) <= 40000),
            CONSTRAINT ck_library_page_revisions_written_by
                CHECK (written_by IN ('claude', 'you'))
        );

        CREATE TABLE sidekick.library_item_pages (
            item_id uuid NOT NULL,
            page_id uuid NOT NULL,
            owner_id uuid NOT NULL,
            CONSTRAINT library_item_pages_pkey PRIMARY KEY (item_id, page_id),
            CONSTRAINT library_item_pages_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_library_item_pages_item_owner FOREIGN KEY (item_id, owner_id)
                REFERENCES sidekick.library_items(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_library_item_pages_page_owner FOREIGN KEY (page_id, owner_id)
                REFERENCES sidekick.library_pages(id, owner_id) ON DELETE CASCADE
        );
        CREATE INDEX ix_library_item_pages_page
            ON sidekick.library_item_pages USING btree (page_id, item_id);

        CREATE TABLE sidekick.library_facts (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            item_id uuid,
            proposal_id uuid NOT NULL,
            "position" smallint NOT NULL,
            prompt character varying(200) NOT NULL,
            answer character varying(300) NOT NULL,
            source_key character(64),
            source_url character varying(2048),
            source_title character varying(200),
            state character varying(10) DEFAULT 'proposed' NOT NULL,
            written_by character varying(8) NOT NULL,
            version integer NOT NULL,
            created_at timestamp with time zone NOT NULL,
            decided_at timestamp with time zone,
            trashed_at timestamp with time zone,
            CONSTRAINT library_facts_pkey PRIMARY KEY (id),
            CONSTRAINT uq_library_facts_id_owner UNIQUE (id, owner_id),
            CONSTRAINT library_facts_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_library_facts_item_owner FOREIGN KEY (item_id, owner_id)
                REFERENCES sidekick.library_items(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT ck_library_facts_position CHECK ("position" BETWEEN 0 AND 19),
            CONSTRAINT ck_library_facts_text
                CHECK (length(btrim(prompt)) > 0 AND length(btrim(answer)) > 0),
            CONSTRAINT ck_library_facts_source CHECK (
                (source_url IS NULL AND source_key IS NULL)
                OR (source_url IS NOT NULL AND source_url ~ '^https?://'
                    AND source_key IS NOT NULL)
            ),
            CONSTRAINT ck_library_facts_state CHECK (
                (state = 'proposed' AND decided_at IS NULL)
                OR (state IN ('accepted', 'rejected') AND decided_at IS NOT NULL)
            ),
            CONSTRAINT ck_library_facts_written_by CHECK (written_by IN ('claude', 'you')),
            CONSTRAINT ck_library_facts_version CHECK (version >= 1)
        );
        CREATE INDEX ix_library_facts_item
            ON sidekick.library_facts USING btree (owner_id, item_id)
            WHERE item_id IS NOT NULL AND trashed_at IS NULL;
        CREATE INDEX ix_library_facts_source_key
            ON sidekick.library_facts USING btree (owner_id, source_key)
            WHERE source_key IS NOT NULL AND trashed_at IS NULL;
        CREATE INDEX ix_library_facts_proposal
            ON sidekick.library_facts USING btree (owner_id, proposal_id);
        CREATE INDEX ix_library_facts_owner_created
            ON sidekick.library_facts USING btree (owner_id, created_at);

        CREATE TABLE sidekick.library_vault_files (
            owner_id uuid NOT NULL,
            rel_path character varying(300) NOT NULL,
            record_kind character varying(8) NOT NULL,
            record_id uuid,
            written_sha character(64) NOT NULL,
            written_at timestamp with time zone NOT NULL,
            state character varying(16) NOT NULL,
            CONSTRAINT library_vault_files_pkey PRIMARY KEY (owner_id, rel_path),
            CONSTRAINT library_vault_files_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_library_vault_files_record CHECK (
                (record_kind IN ('item', 'page') AND record_id IS NOT NULL)
                OR (record_kind IN ('index', 'guide') AND record_id IS NULL)
            ),
            CONSTRAINT ck_library_vault_files_state
                CHECK (state IN ('ok', 'edited_outside', 'orphan'))
        );
        CREATE INDEX ix_library_vault_files_record
            ON sidekick.library_vault_files USING btree (owner_id, record_id)
            WHERE record_id IS NOT NULL;

        ALTER TABLE sidekick.review_cards
            ADD CONSTRAINT fk_review_cards_library_fact_owner
            FOREIGN KEY (library_fact_id, owner_id)
            REFERENCES sidekick.library_facts(id, owner_id) ON DELETE CASCADE;

        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.library_settings TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.library_settings FROM sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.library_items TO sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.library_pages TO sidekick_app;
        GRANT SELECT, INSERT, DELETE ON TABLE sidekick.library_page_revisions TO sidekick_app;
        REVOKE UPDATE ON TABLE sidekick.library_page_revisions FROM sidekick_app;
        GRANT SELECT, INSERT, DELETE ON TABLE sidekick.library_item_pages TO sidekick_app;
        REVOKE UPDATE ON TABLE sidekick.library_item_pages FROM sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.library_facts TO sidekick_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.library_vault_files TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.review_cards
            DROP CONSTRAINT IF EXISTS fk_review_cards_library_fact_owner;
        DELETE FROM sidekick.review_cards WHERE library_fact_id IS NOT NULL;
        DROP TABLE IF EXISTS sidekick.library_vault_files;
        DROP TABLE IF EXISTS sidekick.library_facts;
        DROP TABLE IF EXISTS sidekick.library_item_pages;
        DROP TABLE IF EXISTS sidekick.library_page_revisions;
        DROP TABLE IF EXISTS sidekick.library_pages;
        DROP TABLE IF EXISTS sidekick.library_items;
        DROP TABLE IF EXISTS sidekick.library_settings;
        """,
    )
]
