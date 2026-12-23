"""Communications: attachments, delivery mode and replies left as drafts at the service (ADR-015).

`communication_drafts` gains `delivery_mode` (`send` or `provider_draft`), `attachments` (a JSON
list of at most 10 objects with `file_name`, `media_type`, `size_bytes` and `sha256`, what the
assistant states about each file; never a file) and `approval_withdrawn_attachments`, the trace of
what an edit added to and removed from that list since the approval. Both new destination fields
need a service. `communication_deliveries` gains `drafted_at`.

The checks widen to the draft state `provider_draft` and the outcome `drafted`. A draft left at the
service is approved, open, may point to that draft, and may have its text and attachments purged.
The codes `attachment_too_large` and `draft_discarded` belong to a failed attempt only. The two
guard triggers are replaced: an approval also covers the delivery mode and the attachments, and a
`drafted` attempt becomes only `sent` or `failed` with `draft_discarded`, each after a look in the
source.

No row changes and no column is removed. A CHECK cannot be altered in place, so the step drops the
narrower constraints and adds wider ones, which the migration policy counts as a contract
statement; the file is therefore marked `contract`. The previous image must not run on a database
where the new values are in use: it does not know the outcome `drafted`. The rollback refuses to
run while a reply has attachments or is to be left as a draft, or an attempt was `drafted`: it
would lose what the owner approved and what became of it.
"""

# migration-class: contract

from yoyo import step

__depends__ = {"136_draft_withdrawn_recipients"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        ALTER TABLE sidekick.communication_drafts
            ADD COLUMN delivery_mode character varying(16) DEFAULT 'send' NOT NULL,
            ADD COLUMN attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
            ADD COLUMN approval_withdrawn_attachments jsonb,
            ADD CONSTRAINT ck_communication_drafts_delivery_mode CHECK (
                delivery_mode IN ('send', 'provider_draft')
                AND (provider IS NOT NULL OR delivery_mode = 'send')
            ),
            ADD CONSTRAINT ck_communication_drafts_attachments CHECK (
                CASE WHEN jsonb_typeof(attachments) = 'array'
                    THEN jsonb_array_length(attachments) <= 10
                        AND (provider IS NOT NULL OR attachments = '[]'::jsonb)
                        AND jsonb_array_length(jsonb_path_query_array(attachments,
                            'strict $[*] ? (@.file_name.type() == "string"
                                && @.media_type.type() == "string"
                                && @.size_bytes.type() == "number"
                                && (@.sha256.type() == "string" || @.sha256.type() == "null"))'))
                            = jsonb_array_length(attachments)
                    ELSE false
                END
            ),
            DROP CONSTRAINT ck_communication_drafts_approval,
            ADD CONSTRAINT ck_communication_drafts_approval CHECK (
                (approved_at IS NOT NULL)
                    = (state IN ('approved', 'delivery_pending', 'provider_draft', 'sent',
                                 'failed', 'delivery_unknown'))
                AND (approved_digest IS NOT NULL)
                    = (approved_at IS NOT NULL AND body_purged_at IS NULL)
                AND (approved_digest IS NULL OR approved_digest ~ '^[0-9a-f]{64}$')
            ),
            DROP CONSTRAINT ck_communication_drafts_delivery_open,
            ADD CONSTRAINT ck_communication_drafts_delivery_open CHECK (
                CASE WHEN state = 'sent' THEN closed_at IS NOT NULL
                    ELSE state NOT IN ('approved', 'delivery_pending', 'provider_draft',
                                       'failed', 'delivery_unknown')
                        OR closed_at IS NULL
                END
            ),
            DROP CONSTRAINT ck_communication_drafts_purged,
            ADD CONSTRAINT ck_communication_drafts_purged CHECK (
                body_purged_at IS NULL
                OR (state IN ('sent', 'provider_draft', 'failed', 'cancelled')
                    AND body = '' AND attachments = '[]'::jsonb)
            );

        ALTER TABLE sidekick.communication_deliveries
            ADD COLUMN drafted_at timestamp with time zone,
            DROP CONSTRAINT ck_communication_deliveries_outcome,
            ADD CONSTRAINT ck_communication_deliveries_outcome
                CHECK (outcome IN ('pending', 'drafted', 'sent', 'failed', 'unknown')),
            DROP CONSTRAINT ck_communication_deliveries_message,
            ADD CONSTRAINT ck_communication_deliveries_message
                CHECK (message_reference_id IS NULL OR outcome IN ('sent', 'drafted')),
            ADD CONSTRAINT ck_communication_deliveries_drafted CHECK (
                (outcome <> 'drafted' OR drafted_at IS NOT NULL)
                AND (drafted_at IS NULL OR outcome IN ('drafted', 'sent', 'failed'))
            );
        ALTER TABLE sidekick.communication_deliveries
            ADD CONSTRAINT ck_communication_deliveries_failed_only CHECK (
                error_code IS NULL
                OR error_code NOT IN ('attachment_too_large', 'draft_discarded')
                OR outcome = 'failed'
            );
        CREATE INDEX ix_communication_deliveries_drafted
            ON sidekick.communication_deliveries USING btree (drafted_at)
            WHERE drafted_at IS NOT NULL;
        GRANT UPDATE (drafted_at) ON TABLE sidekick.communication_deliveries TO sidekick_app;

        CREATE OR REPLACE FUNCTION sidekick.guard_communication_approval() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
            AS $$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                IF NEW.state IN ('approved', 'delivery_pending') THEN
                    RAISE EXCEPTION 'a draft is not created approved'
                        USING ERRCODE = 'check_violation',
                              CONSTRAINT = 'trg_communication_drafts_guard_approval';
                END IF;
                RETURN NEW;
            END IF;
            IF (OLD.state IN ('sent', 'cancelled') AND NEW.state <> OLD.state)
                OR (OLD.body_purged_at IS NOT NULL AND NEW.body_purged_at IS NULL)
                OR (NEW.state = 'approved' AND OLD.state NOT IN ('approved', 'ready_for_review'))
                OR (NEW.state = 'delivery_pending'
                    AND OLD.state NOT IN ('delivery_pending', 'approved'))
                OR (NEW.state = 'delivery_unknown'
                    AND OLD.state NOT IN ('delivery_unknown', 'delivery_pending'))
                OR (NEW.state = 'provider_draft'
                    AND OLD.state NOT IN
                        ('provider_draft', 'delivery_pending', 'delivery_unknown'))
                OR (OLD.state = 'provider_draft'
                    AND NEW.state NOT IN ('provider_draft', 'sent', 'failed'))
                OR (NEW.state IN ('sent', 'failed')
                    AND OLD.state NOT IN
                        (NEW.state, 'delivery_pending', 'delivery_unknown', 'provider_draft'))
            THEN
                RAISE EXCEPTION 'a draft does not take this step'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_drafts_guard_approval';
            END IF;
            IF OLD.approved_at IS NOT NULL AND NEW.approved_at IS NOT NULL
                AND ((NEW.approved_at, NEW.owner_id, NEW.item_id, NEW.destination_label,
                      NEW.provider, NEW.account_label, NEW.recipients, NEW.subject,
                      NEW.delivery_mode)
                    IS DISTINCT FROM
                     (OLD.approved_at, OLD.owner_id, OLD.item_id, OLD.destination_label,
                      OLD.provider, OLD.account_label, OLD.recipients, OLD.subject,
                      OLD.delivery_mode)
                    -- A purge is the one way the body, the attachments and the digest change.
                    OR (NEW.body_purged_at IS NULL
                        AND (NEW.approved_digest, NEW.body, NEW.attachments)
                            IS DISTINCT FROM
                            (OLD.approved_digest, OLD.body, OLD.attachments))
                    OR (NEW.reply_reference_id IS NOT NULL
                        AND NEW.reply_reference_id IS DISTINCT FROM OLD.reply_reference_id))
            THEN
                RAISE EXCEPTION 'an approval and what it covers are not rewritten'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_drafts_guard_approval';
            END IF;
            RETURN NEW;
        END
        $$;
        CREATE OR REPLACE FUNCTION sidekick.guard_communication_delivery() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
            AS $$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                IF NEW.outcome = 'pending' THEN
                    IF NEW.started_at NOT BETWEEN clock_timestamp() - interval '5 minutes'
                        AND clock_timestamp() + interval '5 minutes'
                    THEN
                        RAISE EXCEPTION 'an attempt starts now'
                            USING ERRCODE = 'check_violation',
                                  CONSTRAINT = 'trg_communication_deliveries_guard';
                    END IF;
                    -- The lock makes a change of the draft that is under way finish first.
                    PERFORM 1 FROM sidekick.communication_drafts d
                        WHERE d.id = NEW.draft_id AND d.owner_id = NEW.owner_id
                            AND d.state = 'approved' AND d.approved_digest = NEW.digest
                            AND NEW.started_at >= d.approved_at
                            AND NEW.started_at <= d.approved_at + interval '24 hours'
                        FOR UPDATE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'an attempt needs a valid approval of the draft'
                            USING ERRCODE = 'check_violation',
                                  CONSTRAINT = 'trg_communication_deliveries_guard';
                    END IF;
                END IF;
                RETURN NEW;
            END IF;
            IF (NEW.digest IS NOT NULL AND NEW.digest IS DISTINCT FROM OLD.digest)
                OR (OLD.outcome <> 'pending' AND NEW.outcome = 'pending')
                OR (OLD.outcome IN ('sent', 'failed')
                    AND (NEW.outcome, NEW.outcome_at, NEW.evidence, NEW.error_code,
                         NEW.drafted_at)
                        IS DISTINCT FROM
                        (OLD.outcome, OLD.outcome_at, OLD.evidence, OLD.error_code,
                         OLD.drafted_at))
                OR (OLD.outcome IN ('sent', 'failed') AND NEW.message_reference_id IS NOT NULL
                    AND NEW.message_reference_id IS DISTINCT FROM OLD.message_reference_id)
                OR (OLD.drafted_at IS NOT NULL
                    AND NEW.drafted_at IS DISTINCT FROM OLD.drafted_at)
                OR (NEW.outcome = 'drafted'
                    AND OLD.outcome NOT IN ('pending', 'unknown', 'drafted'))
                -- A draft left at the service becomes sent or discarded, after a look there.
                OR (OLD.outcome = 'drafted' AND NEW.outcome NOT IN ('drafted', 'sent', 'failed'))
                OR (OLD.outcome = 'drafted' AND NEW.outcome = 'drafted'
                    AND (NEW.outcome_at, NEW.evidence, NEW.error_code)
                        IS DISTINCT FROM (OLD.outcome_at, OLD.evidence, OLD.error_code))
                OR (OLD.outcome = 'drafted' AND NEW.outcome IN ('sent', 'failed')
                    AND NEW.evidence IS DISTINCT FROM 'source_verified')
                OR (OLD.outcome = 'drafted' AND NEW.outcome = 'failed'
                    AND NEW.error_code IS DISTINCT FROM 'draft_discarded')
                OR (NEW.error_code = 'draft_discarded' AND OLD.outcome NOT IN ('drafted', 'failed'))
            THEN
                RAISE EXCEPTION 'the outcome of an attempt is not rewritten'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_deliveries_guard';
            END IF;
            RETURN NEW;
        END
        $$;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        LOCK TABLE sidekick.communication_drafts, sidekick.communication_deliveries
            IN ACCESS EXCLUSIVE MODE;
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM sidekick.communication_drafts
                       WHERE delivery_mode <> 'send' OR attachments <> '[]'::jsonb
                           OR state = 'provider_draft'
                           OR (body_purged_at IS NOT NULL AND state <> 'sent'))
                OR EXISTS (SELECT 1 FROM sidekick.communication_deliveries
                           WHERE outcome = 'drafted' OR drafted_at IS NOT NULL)
            THEN
                RAISE EXCEPTION 'communications holds replies with attachments or left as drafts '
                    'at the service; settle and delete them before this rollback';
            END IF;
        END
        $$;

        CREATE OR REPLACE FUNCTION sidekick.guard_communication_approval() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
            AS $$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                IF NEW.state IN ('approved', 'delivery_pending') THEN
                    RAISE EXCEPTION 'a draft is not created approved'
                        USING ERRCODE = 'check_violation',
                              CONSTRAINT = 'trg_communication_drafts_guard_approval';
                END IF;
                RETURN NEW;
            END IF;
            IF (OLD.state IN ('sent', 'cancelled') AND NEW.state <> OLD.state)
                OR (OLD.body_purged_at IS NOT NULL AND NEW.body_purged_at IS NULL)
                OR (NEW.state = 'approved' AND OLD.state NOT IN ('approved', 'ready_for_review'))
                OR (NEW.state = 'delivery_pending'
                    AND OLD.state NOT IN ('delivery_pending', 'approved'))
                OR (NEW.state = 'delivery_unknown'
                    AND OLD.state NOT IN ('delivery_unknown', 'delivery_pending'))
                OR (NEW.state IN ('sent', 'failed')
                    AND OLD.state NOT IN (NEW.state, 'delivery_pending', 'delivery_unknown'))
            THEN
                RAISE EXCEPTION 'a draft does not take this step'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_drafts_guard_approval';
            END IF;
            IF OLD.approved_at IS NOT NULL AND NEW.approved_at IS NOT NULL
                AND ((NEW.approved_at, NEW.owner_id, NEW.item_id, NEW.destination_label,
                      NEW.provider, NEW.account_label, NEW.recipients, NEW.subject)
                    IS DISTINCT FROM
                     (OLD.approved_at, OLD.owner_id, OLD.item_id, OLD.destination_label,
                      OLD.provider, OLD.account_label, OLD.recipients, OLD.subject)
                    -- The purge of a sent text is the one way its body and digest change.
                    OR (NEW.body_purged_at IS NULL
                        AND (NEW.approved_digest, NEW.body)
                            IS DISTINCT FROM (OLD.approved_digest, OLD.body))
                    OR (NEW.reply_reference_id IS NOT NULL
                        AND NEW.reply_reference_id IS DISTINCT FROM OLD.reply_reference_id))
            THEN
                RAISE EXCEPTION 'an approval and what it covers are not rewritten'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_drafts_guard_approval';
            END IF;
            RETURN NEW;
        END
        $$;
        CREATE OR REPLACE FUNCTION sidekick.guard_communication_delivery() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
            AS $$
        BEGIN
            IF TG_OP = 'INSERT' THEN
                IF NEW.outcome = 'pending' THEN
                    IF NEW.started_at NOT BETWEEN clock_timestamp() - interval '5 minutes'
                        AND clock_timestamp() + interval '5 minutes'
                    THEN
                        RAISE EXCEPTION 'an attempt starts now'
                            USING ERRCODE = 'check_violation',
                                  CONSTRAINT = 'trg_communication_deliveries_guard';
                    END IF;
                    -- The lock makes a change of the draft that is under way finish first.
                    PERFORM 1 FROM sidekick.communication_drafts d
                        WHERE d.id = NEW.draft_id AND d.owner_id = NEW.owner_id
                            AND d.state = 'approved' AND d.approved_digest = NEW.digest
                            AND NEW.started_at >= d.approved_at
                            AND NEW.started_at <= d.approved_at + interval '24 hours'
                        FOR UPDATE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'an attempt needs a valid approval of the draft'
                            USING ERRCODE = 'check_violation',
                                  CONSTRAINT = 'trg_communication_deliveries_guard';
                    END IF;
                END IF;
                RETURN NEW;
            END IF;
            IF (NEW.digest IS NOT NULL AND NEW.digest IS DISTINCT FROM OLD.digest)
                OR (OLD.outcome <> 'pending' AND NEW.outcome = 'pending')
                OR (OLD.outcome IN ('sent', 'failed')
                    AND (NEW.outcome, NEW.outcome_at, NEW.evidence, NEW.error_code)
                        IS DISTINCT FROM
                        (OLD.outcome, OLD.outcome_at, OLD.evidence, OLD.error_code))
                OR (OLD.outcome IN ('sent', 'failed') AND NEW.message_reference_id IS NOT NULL
                    AND NEW.message_reference_id IS DISTINCT FROM OLD.message_reference_id)
            THEN
                RAISE EXCEPTION 'the outcome of an attempt is not rewritten'
                    USING ERRCODE = 'check_violation',
                          CONSTRAINT = 'trg_communication_deliveries_guard';
            END IF;
            RETURN NEW;
        END
        $$;
        REVOKE UPDATE (drafted_at) ON TABLE sidekick.communication_deliveries FROM sidekick_app;
        DROP INDEX IF EXISTS sidekick.ix_communication_deliveries_drafted;
        ALTER TABLE sidekick.communication_deliveries
            DROP CONSTRAINT IF EXISTS ck_communication_deliveries_failed_only,
            DROP CONSTRAINT IF EXISTS ck_communication_deliveries_drafted,
            DROP CONSTRAINT ck_communication_deliveries_message,
            ADD CONSTRAINT ck_communication_deliveries_message
                CHECK (message_reference_id IS NULL OR outcome = 'sent'),
            DROP CONSTRAINT ck_communication_deliveries_outcome,
            ADD CONSTRAINT ck_communication_deliveries_outcome
                CHECK (outcome IN ('pending', 'sent', 'failed', 'unknown')),
            DROP COLUMN IF EXISTS drafted_at;
        ALTER TABLE sidekick.communication_drafts
            DROP CONSTRAINT ck_communication_drafts_approval,
            ADD CONSTRAINT ck_communication_drafts_approval CHECK (
                (approved_at IS NOT NULL)
                    = (state IN ('approved', 'delivery_pending', 'sent', 'failed',
                                 'delivery_unknown'))
                AND (approved_digest IS NOT NULL)
                    = (approved_at IS NOT NULL AND body_purged_at IS NULL)
                AND (approved_digest IS NULL OR approved_digest ~ '^[0-9a-f]{64}$')
            ),
            DROP CONSTRAINT ck_communication_drafts_delivery_open,
            ADD CONSTRAINT ck_communication_drafts_delivery_open CHECK (
                CASE WHEN state = 'sent' THEN closed_at IS NOT NULL
                    ELSE state NOT IN ('approved', 'delivery_pending', 'failed',
                                       'delivery_unknown')
                        OR closed_at IS NULL
                END
            ),
            DROP CONSTRAINT ck_communication_drafts_purged,
            ADD CONSTRAINT ck_communication_drafts_purged CHECK (
                body_purged_at IS NULL OR (state = 'sent' AND body = '')
            ),
            DROP CONSTRAINT IF EXISTS ck_communication_drafts_attachments,
            DROP CONSTRAINT IF EXISTS ck_communication_drafts_delivery_mode,
            DROP COLUMN IF EXISTS approval_withdrawn_attachments,
            DROP COLUMN IF EXISTS attachments,
            DROP COLUMN IF EXISTS delivery_mode;
        """,
    )
]
