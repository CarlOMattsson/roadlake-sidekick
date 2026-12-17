"""Keep a trace of an approval that an edit took away: two columns on `communication_drafts`.

Editing the text, the recipients, the subject, the account or the thread of an approved reply takes
its approval away, and the draft used to forget that it ever had one. `approval_withdrawn_at` holds
when that happened and `approval_withdrawn_fields` which parts of the reply the edit changed (a
JSON array of `recipients`, `account`, `subject`, `thread`, `body`), so the owner's app can say
"approval withdrawn: the recipients changed" instead of showing an unexplained draft. Both are
cleared when the owner approves the draft again.

Expand only: two nullable columns, no default, no index and no constraint; every existing draft
reads as having no trace. No grant changes: a privilege on the table covers its new columns, and
the approval guard trigger reads neither. The rollback drops both columns, which forgets the traces
that exist at that moment and nothing else.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"134_step_status_before_completion"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.communication_drafts
            ADD COLUMN approval_withdrawn_at timestamp with time zone,
            ADD COLUMN approval_withdrawn_fields jsonb;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.communication_drafts
            DROP COLUMN IF EXISTS approval_withdrawn_fields,
            DROP COLUMN IF EXISTS approval_withdrawn_at;
        """,
    )
]
