"""Whether a Task is flexible: the owner's own mark that it may move on a lighter day.

`tasks.flexible` is null (unknown, the value of every existing row), true (flexible) or false
(fixed). Nothing sets it but the owner's choice; a lighter day proposes only Tasks marked true.
Rolling back drops the column, which loses the marks and nothing else.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"143_web_sessions"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.tasks ADD COLUMN flexible boolean;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.tasks DROP COLUMN IF EXISTS flexible;
        """,
    )
]
