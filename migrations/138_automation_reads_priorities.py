"""Let an automation's runs be given the owner's priorities: `automations.reads_priorities`.

The choice is part of the spec the owner approves (ADR-013). It is false for every existing
automation, and a spec digest leaves a false choice out, so an approval that stands goes on
standing. Turning it on changes the digest and needs a new approval.

Expand only: one column with a default. No grant changes: the privileges on the table cover its new
column.

The rollback drops the column, and with it the owner's choice. An automation that had it on keeps
its stored digests, so it still runs as approved, and it is given no priorities: older code knows
nothing of them, and after an upgrade again the column is false. A run is given the block only
when the approval covers the digest of the spec as it reads then.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"137_communication_attachments"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.automations
            ADD COLUMN reads_priorities boolean DEFAULT false NOT NULL;
        COMMENT ON COLUMN sidekick.automations.reads_priorities IS
            'A run is given the compact block of the owner''s priority board, to read only';
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.automations DROP COLUMN reads_priorities;
        """,
    )
]
