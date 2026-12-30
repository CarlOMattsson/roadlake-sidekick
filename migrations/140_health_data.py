"""Health data: consents, daily summaries, check-in answers and the deletion record (ADR-018).

Six tables of their own, with no foreign key to or from tasks, projects, journal or events, so
deleting health data is a real delete that touches nothing else. The runtime role holds DELETE on
each of them except `health_guard`.

`health_consents` holds one row per owner and purpose the owner has said yes to: the random
`consent_id` every upload must carry, the version of the text, whether it is paused and the phone
that supplies the category. Withdrawal deletes the row.

`health_daily_summaries` holds at most one row per owner, category and calendar day: one integer,
a closed basis code, the source app, when the phone read it and when the server stored it, and for
exercise the number of sessions and their kinds. It has no column for a time of day, a stage, a
record id or free text.

`health_checkin_answers` holds one whole number per question of a check-in, with the version of the
question set it was asked in. Scales differ by question and version, so the column has no range of
its own. `stored_at` is what a restore compares with a later deletion; no answer of the API shows
it.

`health_deletions` records each deletion (owner, purpose, optionally a day, and when), without any
value; the same entries are written to the guard file outside the database, so that restoring an
older copy does not bring the data back. `health_guard` is the one row that ties a database to its
guard file: a random instance id and the highest sequence given out. `health_holds` marks an owner
whose data waits for an answer after a restore: it is in the tables but readable by nobody.

Expand only. Rolling back drops the six tables, which loses all health data and its consents; an
owner export or an encrypted backup taken before still holds them.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"139_day_pace"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.health_consents (
            owner_id uuid NOT NULL,
            purpose character varying(24) NOT NULL,
            consent_id uuid NOT NULL,
            version integer NOT NULL,
            state character varying(8) NOT NULL,
            device_id uuid,
            granted_at timestamp with time zone NOT NULL,
            CONSTRAINT health_consents_pkey PRIMARY KEY (owner_id, purpose),
            CONSTRAINT health_consents_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_health_consents_state CHECK (state IN ('active', 'paused')),
            CONSTRAINT ck_health_consents_version CHECK (version >= 1)
        );

        CREATE TABLE sidekick.health_daily_summaries (
            owner_id uuid NOT NULL,
            category character varying(24) NOT NULL,
            day date NOT NULL,
            value integer NOT NULL,
            basis character varying(24) NOT NULL,
            source character varying(150) NOT NULL,
            sessions integer,
            kinds character varying(60),
            read_at timestamp with time zone NOT NULL,
            stored_at timestamp with time zone NOT NULL,
            consent_id uuid NOT NULL,
            CONSTRAINT health_daily_summaries_pkey PRIMARY KEY (owner_id, category, day),
            CONSTRAINT health_daily_summaries_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_health_daily_summaries_value CHECK (value >= 1)
        );

        CREATE TABLE sidekick.health_checkin_answers (
            owner_id uuid NOT NULL,
            instrument_id character varying(24) NOT NULL,
            day date NOT NULL,
            slot character varying(8) NOT NULL,
            question_key character varying(24) NOT NULL,
            instrument_version integer NOT NULL,
            value integer NOT NULL,
            stored_at timestamp with time zone NOT NULL,
            consent_id uuid NOT NULL,
            CONSTRAINT health_checkin_answers_pkey
                PRIMARY KEY (owner_id, day, slot, instrument_id, question_key),
            CONSTRAINT health_checkin_answers_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_health_checkin_answers_slot
                CHECK (slot IN ('morning', 'midday', 'evening', 'day')),
            CONSTRAINT ck_health_checkin_answers_version CHECK (instrument_version >= 1)
        );

        CREATE TABLE sidekick.health_deletions (
            sequence bigint NOT NULL,
            owner_id uuid NOT NULL,
            purpose character varying(24) NOT NULL,
            day date,
            cut_off timestamp with time zone NOT NULL,
            withdrawn boolean NOT NULL,
            CONSTRAINT health_deletions_pkey PRIMARY KEY (sequence)
        );

        CREATE TABLE sidekick.health_guard (
            singleton boolean DEFAULT true NOT NULL,
            instance_id uuid NOT NULL,
            sequence bigint NOT NULL,
            CONSTRAINT health_guard_pkey PRIMARY KEY (singleton),
            CONSTRAINT ck_health_guard_singleton CHECK (singleton),
            CONSTRAINT ck_health_guard_sequence CHECK (sequence >= 0)
        );

        CREATE TABLE sidekick.health_holds (
            owner_id uuid NOT NULL,
            reason character varying(24) NOT NULL,
            held_at timestamp with time zone NOT NULL,
            CONSTRAINT health_holds_pkey PRIMARY KEY (owner_id),
            CONSTRAINT health_holds_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE
        );

        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
            sidekick.health_consents,
            sidekick.health_daily_summaries,
            sidekick.health_checkin_answers,
            sidekick.health_deletions,
            sidekick.health_holds
        TO sidekick_app;
        GRANT SELECT, INSERT, UPDATE ON TABLE sidekick.health_guard TO sidekick_app;
        REVOKE DELETE ON TABLE sidekick.health_guard FROM sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS
            sidekick.health_consents,
            sidekick.health_daily_summaries,
            sidekick.health_checkin_answers,
            sidekick.health_deletions,
            sidekick.health_guard,
            sidekick.health_holds;
        """,
    )
]
