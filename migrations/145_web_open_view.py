"""What the page of the browser workspace has open, for Claude to ask about (ADR-019).

`web_open_views` holds at most one row per web session: a room, a kind of view, the id of at most
one open record and at most 25 marked Task ids. No title or text. A new report overwrites it, so
there is no history. The row is left out of the owner export.

Expand only: one new table, no change to an existing one, so the previous image keeps working on the
result. Rolling back drops the table, which loses at most what is open now.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"144_task_flexible"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.web_open_views (
            session_id uuid NOT NULL,
            owner_id uuid NOT NULL,
            room character varying(16) NOT NULL,
            view character varying(16) NOT NULL,
            object_kind character varying(16),
            object_id uuid,
            marked_task_ids uuid[] NOT NULL,
            seen_at timestamp with time zone NOT NULL,
            CONSTRAINT web_open_views_pkey PRIMARY KEY (session_id),
            CONSTRAINT web_open_views_session_id_fkey FOREIGN KEY (session_id)
                REFERENCES sidekick.personal_access_tokens(id) ON DELETE CASCADE,
            CONSTRAINT web_open_views_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_web_open_views_object
                CHECK ((object_kind IS NULL) = (object_id IS NULL)),
            CONSTRAINT ck_web_open_views_marked CHECK (cardinality(marked_task_ids) <= 25)
        );

        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.web_open_views TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.web_open_views;
        """,
    )
]
