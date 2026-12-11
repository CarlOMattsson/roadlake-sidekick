"""Let the push reminders carry a repetition reminder: kind `review` and its count `review_due`.

`push_reminders.kind` gains `review` (the column is `varchar(7)`, which already fits it) and the
table gains `review_due smallint NULL`, the number of cards that were due when the reminder was
queued. The shape CHECK gains the branch `kind = 'review' AND review_due > 0 AND task_id IS NULL`
(a NULL count is refused explicitly, since a CHECK passes on NULL), and the other branches now say
`review_due IS NULL`; the kind CHECK lists `review`. The dedup key of a review reminder is `r:YYYY-MM-DD` in the owner's zone, and the existing unique
`(user_id, dedup_key)` makes one reminder a day a guarantee of the database. A reminder carries no
title: the count is all the phone is told.

No row and no grant changes, and the previous image keeps working on the result: it never writes
`review_due`, never queues a `review` row, and the new column is nullable with no default. A CHECK
expression cannot be altered in place, so each step drops the old constraint and adds the new one,
which the migration policy counts as a contract statement; the file is therefore marked `contract`
and a release that ships it declares `breaking` (allowed below 1.0). The constraints are replaced in
one statement run, so no row is ever unchecked.

Rollback: delete the rows of kind `review` first (a review reminder is a nudge nobody needs after a
downgrade, and the old constraint would reject it), then restore the old constraints and drop the
column. The deletion is part of the rollback step itself.
"""

# migration-class: contract

from yoyo import step

__depends__ = {"129_library"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.push_reminders ADD COLUMN review_due smallint;
        ALTER TABLE sidekick.push_reminders DROP CONSTRAINT ck_push_reminders_shape;
        ALTER TABLE sidekick.push_reminders DROP CONSTRAINT push_reminders_kind_check;
        ALTER TABLE sidekick.push_reminders
            ADD CONSTRAINT push_reminders_kind_check
            CHECK (kind IN ('summary', 'due', 'test', 'review'));
        ALTER TABLE sidekick.push_reminders
            ADD CONSTRAINT ck_push_reminders_shape CHECK (
                (kind = 'summary' AND summary_today IS NOT NULL AND summary_overdue IS NOT NULL
                    AND task_id IS NULL AND review_due IS NULL)
                OR (kind = 'due' AND task_id IS NOT NULL AND payload_title IS NOT NULL
                    AND due_at IS NOT NULL AND review_due IS NULL)
                OR (kind = 'test' AND task_id IS NULL AND payload_title IS NOT NULL
                    AND review_due IS NULL)
                OR (kind = 'review' AND review_due IS NOT NULL AND review_due > 0
                    AND task_id IS NULL)
            );
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DELETE FROM sidekick.push_reminders WHERE kind = 'review';
        ALTER TABLE sidekick.push_reminders DROP CONSTRAINT ck_push_reminders_shape;
        ALTER TABLE sidekick.push_reminders DROP CONSTRAINT push_reminders_kind_check;
        ALTER TABLE sidekick.push_reminders DROP COLUMN review_due;
        ALTER TABLE sidekick.push_reminders
            ADD CONSTRAINT push_reminders_kind_check
            CHECK (kind IN ('summary', 'due', 'test'));
        ALTER TABLE sidekick.push_reminders
            ADD CONSTRAINT ck_push_reminders_shape CHECK (
                (kind = 'summary' AND summary_today IS NOT NULL AND summary_overdue IS NOT NULL
                    AND task_id IS NULL)
                OR (kind = 'due' AND task_id IS NOT NULL AND payload_title IS NOT NULL
                    AND due_at IS NOT NULL)
                OR (kind = 'test' AND task_id IS NULL AND payload_title IS NOT NULL)
            );
        """,
    )
]
