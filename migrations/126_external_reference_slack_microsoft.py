"""Let an external reference point into Slack and Microsoft (Outlook, Teams), beside Google.

The closed provider list in the application gains `slack` and `microsoft`; this widens the
`external_references_provider_check` constraint to the same set. Which hosts a link may use for
each provider, and which kinds fit, stay in the application.

No column, no row and no grant changes, and the previous image keeps working on the result: a
constraint that rejects fewer values replaces the old one. A CHECK expression cannot be altered in
place, so the step drops the old constraint, which the migration policy counts as a contract
statement; the file is therefore marked `contract` and a release that ships it declares
`breaking` (allowed below 1.0). The rollback restores the narrower constraint, and it fails (leaving
the schema as it was) while a reference with provider `slack` or `microsoft` exists, so remove or
change such references first.
"""

# migration-class: contract

from yoyo import step

__depends__ = {"125_communications"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.external_references
            DROP CONSTRAINT external_references_provider_check;
        ALTER TABLE sidekick.external_references
            ADD CONSTRAINT external_references_provider_check CHECK (
                provider IN (
                    'google_gmail', 'google_calendar', 'google_drive', 'slack', 'microsoft',
                    'other'
                )
            );
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.external_references
            DROP CONSTRAINT external_references_provider_check;
        ALTER TABLE sidekick.external_references
            ADD CONSTRAINT external_references_provider_check CHECK (
                provider IN ('google_gmail', 'google_calendar', 'google_drive', 'other')
            );
        """,
    )
]
