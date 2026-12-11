"""Let a device without a keyboard (a watch) ask to be paired, in a window the owner opened.

`companion_pairing_window` has at most one row (`id = 1`): when the owner last opened the server for
pairing requests, for whom, and until when (at most 10 minutes). A request is stored only while that
row is live (`closed_at IS NULL` and not expired), so the public route writes nothing by default.

`companion_pairing_requests` holds one row per device that asked while the window was open: the name
the device gives itself, and keyed digests of the secret the device generated and of the short code
the server derived from it. Neither the secret nor the code is stored. A request asks for no rights:
there is no capability column. The owner's approval (`approved_at`, `pairing_id`) creates an ordinary
`companion_pairings` row with the same secret digest, and the device then exchanges its secret the
way a phone does. Opening the window again deletes every request.

`label` is text an anonymous caller chose, so it is limited to 40 plain ASCII characters here as
well as in the route. Neither table is ever exported.

Expand only: two new tables with their indexes. The runtime role may read, insert and update the
window and never delete it. On the requests it may read, insert and delete, and update only the two
approval columns, so what a device sent cannot be changed afterwards. The rollback drops the tables;
a device that was already paired keeps its credential.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"130_push_review_reminders"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.companion_pairing_window (
            id smallint NOT NULL,
            user_id uuid NOT NULL,
            opened_at timestamp with time zone NOT NULL,
            expires_at timestamp with time zone NOT NULL,
            closed_at timestamp with time zone,
            CONSTRAINT companion_pairing_window_pkey PRIMARY KEY (id),
            CONSTRAINT companion_pairing_window_user_id_fkey FOREIGN KEY (user_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_companion_pairing_window_single CHECK (id = 1),
            CONSTRAINT ck_companion_pairing_window_period CHECK (
                expires_at > opened_at
                AND expires_at <= opened_at + interval '10 minutes'
                AND (closed_at IS NULL OR closed_at >= opened_at)
            )
        );

        CREATE TABLE sidekick.companion_pairing_requests (
            id uuid NOT NULL,
            user_id uuid NOT NULL,
            label character varying(40) NOT NULL,
            secret_digest character(64) NOT NULL,
            code_digest character(64) NOT NULL,
            created_at timestamp with time zone NOT NULL,
            expires_at timestamp with time zone NOT NULL,
            approved_at timestamp with time zone,
            pairing_id uuid,
            CONSTRAINT companion_pairing_requests_pkey PRIMARY KEY (id),
            CONSTRAINT companion_pairing_requests_user_id_fkey FOREIGN KEY (user_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT companion_pairing_requests_pairing_id_fkey FOREIGN KEY (pairing_id)
                REFERENCES sidekick.companion_pairings(id) ON DELETE CASCADE,
            CONSTRAINT ck_companion_pairing_requests_label
                CHECK (label ~ '^[A-Za-z0-9 ._()+-]{1,40}$' AND label = btrim(label)),
            CONSTRAINT ck_companion_pairing_requests_digests
                CHECK (secret_digest ~ '^[0-9a-f]{64}$' AND code_digest ~ '^[0-9a-f]{64}$'),
            CONSTRAINT ck_companion_pairing_requests_ttl CHECK (
                expires_at > created_at AND expires_at <= created_at + interval '10 minutes'
            ),
            CONSTRAINT ck_companion_pairing_requests_approved CHECK (
                (approved_at IS NULL) = (pairing_id IS NULL)
                AND (approved_at IS NULL
                     OR (approved_at >= created_at AND approved_at < expires_at))
            )
        );
        CREATE UNIQUE INDEX ix_companion_pairing_requests_secret
            ON sidekick.companion_pairing_requests USING btree (secret_digest);
        CREATE UNIQUE INDEX ix_companion_pairing_requests_code
            ON sidekick.companion_pairing_requests USING btree (code_digest);
        CREATE UNIQUE INDEX ix_companion_pairing_requests_pairing
            ON sidekick.companion_pairing_requests USING btree (pairing_id);
        CREATE INDEX ix_companion_pairing_requests_user
            ON sidekick.companion_pairing_requests USING btree (user_id);

        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.companion_pairing_window TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.companion_pairing_window FROM sidekick_app;
        GRANT SELECT, INSERT, DELETE ON TABLE sidekick.companion_pairing_requests TO sidekick_app;
        REVOKE UPDATE ON TABLE sidekick.companion_pairing_requests FROM sidekick_app;
        GRANT UPDATE (approved_at, pairing_id)
            ON TABLE sidekick.companion_pairing_requests TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.companion_pairing_requests;
        DROP TABLE IF EXISTS sidekick.companion_pairing_window;
        """,
    )
]
