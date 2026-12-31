"""Let a browser sign in to the web workspace, and say where a triage decision was made (ADR-019).

A browser session is a row in `personal_access_tokens` with the purpose `web`, and a sign-in code
that has not been used yet one with `web_code`; redeeming the code turns its row into the session.
No other verifier accepts either purpose, and both must expire.

`triage_decisions.surface` names the desktop a decision is known to come from, `claude_desktop` or
`browser`, and stays NULL where the server cannot know it.

No row and no grant changes, and the previous image keeps working on the result: it asks for its
own purposes only, never writes the new column and finds its constraints wider. A CHECK expression
cannot be altered in place, so the step drops the old constraint and adds the wider one, which the
migration policy counts as a contract statement; the file is therefore marked `contract` and a
release that ships it declares `breaking` (allowed below 1.0).

Rollback: the browser sessions and unused codes are deleted (they are credentials of a surface the
older version does not have), then the narrower constraint and the table are restored.
"""

# migration-class: contract

from yoyo import step

__depends__ = {"142_triage_runs"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.personal_access_tokens
            DROP CONSTRAINT ck_personal_access_tokens_purpose;
        ALTER TABLE sidekick.personal_access_tokens
            ADD CONSTRAINT ck_personal_access_tokens_purpose
            CHECK (purpose IN ('mcp', 'companion', 'web_code', 'web'));
        ALTER TABLE sidekick.personal_access_tokens
            ADD CONSTRAINT ck_personal_access_tokens_web_expiry
            CHECK (purpose NOT IN ('web_code', 'web') OR expires_at IS NOT NULL);
        ALTER TABLE sidekick.triage_decisions ADD COLUMN surface character varying(16);
        ALTER TABLE sidekick.triage_decisions
            ADD CONSTRAINT ck_triage_decisions_surface
            CHECK (surface IN ('claude_desktop', 'browser'));
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.triage_decisions DROP COLUMN surface;
        DELETE FROM sidekick.personal_access_tokens WHERE purpose IN ('web_code', 'web');
        ALTER TABLE sidekick.personal_access_tokens
            DROP CONSTRAINT ck_personal_access_tokens_web_expiry;
        ALTER TABLE sidekick.personal_access_tokens
            DROP CONSTRAINT ck_personal_access_tokens_purpose;
        ALTER TABLE sidekick.personal_access_tokens
            ADD CONSTRAINT ck_personal_access_tokens_purpose
            CHECK (purpose IN ('mcp', 'companion'));
        """,
    )
]
