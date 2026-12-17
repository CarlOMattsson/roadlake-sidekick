"""Remember what a Step was before it was ticked off: `steps.status_before_completion`.

A completed Step used to come back as "to do" whatever it had been (in progress, blocked) before it
was completed, both when the owner pressed Undo on it and when the Task it belongs to was reopened
after being completed with it. The column holds that earlier status while the Step is completed, and
is cleared again when the Step is opened.

Expand only: one nullable column, no default, no index and no constraint; every existing row reads
as not recorded and keeps reopening as "to do". No grant changes: a privilege on the table covers
its new column. The rollback drops the column, which forgets the earlier statuses of the Steps that
are completed at that moment and nothing else.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"133_review_log_supersedes"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.steps ADD COLUMN status_before_completion varchar(20);
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.steps DROP COLUMN IF EXISTS status_before_completion;
        """,
    )
]
