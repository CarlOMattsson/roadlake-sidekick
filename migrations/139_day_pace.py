"""Today's pace: the owner's choice of a calmer, usual or extra day (ADR-018, section 10).

`day_pace` holds at most one row per owner: the owner's calendar day, the choice and a version. A
new choice overwrites it and a row of an earlier day is deleted, so no history exists. The table is
left out of the owner export and of every database dump. Rolling back drops the table, which loses
at most today's choice.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"138_automation_reads_priorities"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        CREATE TABLE sidekick.day_pace (
            owner_id uuid NOT NULL,
            day date NOT NULL,
            pace character varying(8) NOT NULL,
            version integer NOT NULL,
            CONSTRAINT day_pace_pkey PRIMARY KEY (owner_id),
            CONSTRAINT day_pace_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT ck_day_pace_pace CHECK (pace IN ('calmer', 'usual', 'extra')),
            CONSTRAINT ck_day_pace_version CHECK (version >= 1)
        );

        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sidekick.day_pace TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP TABLE IF EXISTS sidekick.day_pace;
        """,
    )
]
