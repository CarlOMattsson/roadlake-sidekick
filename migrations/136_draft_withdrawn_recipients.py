"""Keep who an edit added to and removed from a reply's recipients since its approval was taken away.

Migration 135 records that an approved reply changed and which parts. For the recipients the owner
also needs to know who: `approval_withdrawn_recipients` holds `{"added": [...], "removed": [...]}`,
each recipient as written, netted over every edit since the approval (someone added and removed
again is in neither list). It is cleared with the rest of the trace when the owner approves the
draft again.

Expand only: one nullable jsonb column, no default, no index and no constraint; every existing draft
reads as having no recipient trace. No grant changes: a privilege on the table covers its new
columns, and the approval guard trigger does not read it. The rollback drops the column, which
forgets the recipient traces that exist at that moment and nothing else.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"135_draft_approval_withdrawn"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.communication_drafts
            ADD COLUMN approval_withdrawn_recipients jsonb;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.communication_drafts
            DROP COLUMN IF EXISTS approval_withdrawn_recipients;
        """,
    )
]
