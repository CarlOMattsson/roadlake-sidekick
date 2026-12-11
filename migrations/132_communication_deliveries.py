"""Communications phase 2b: where a reply goes, the owner's approval of it, and attempts to send it.

Sidekick never sends (ADR-015). It records which exact reply the owner approved, hands that text to
the assistant once, and records what it is told about the outcome. This migration holds that
record; no tool uses it yet.

`communication_drafts` gains the destination: `provider` (the service; without one there is no other
destination field), `account_label`, `recipients` (a JSON list of at most 20 strings), `subject` and
`reply_reference_id`, a pointer to the thread or message that is answered. It gains the approval:
`approved_digest` (sha256 of everything that would be sent) with `approved_at`, and
`body_purged_at`, set when the text of a sent reply is purged; the digest goes with the text. The
existing rows have no destination and no approval. CHECK constraints keep the state and the approval
coherent: an approved draft, and every state after it, has an approval and the states before it have
none; an attempt under way keeps the draft open and a sent draft is closed.

`communication_deliveries` is one attempt to send one approved draft: the digest it was taken on,
the client that took it, when, and the outcome (`pending`, `sent`, `failed`, `unknown`) with its
evidence, an error code or a pointer to the sent message. It never holds any of the text. The
partial unique index `uq_communication_deliveries_live` allows one attempt per draft that is not
`failed`, so a second live attempt is impossible whoever asks for it.

Two triggers hold what a CHECK cannot, because it compares a row with what it was. They bind the
runtime role too, so an approval cannot be rewritten after the fact:

* a draft is never inserted approved or with an attempt under way; it becomes `approved` only from
  `ready_for_review`, `delivery_pending` only from `approved`, and an outcome only after that;
  `sent` and `cancelled` are final; and while an approval stands, also after the reply was sent, its
  digest, its time and everything it covers stay as they are (a change takes the approval away
  first). Two things may go: the text and the digest, together, when a sent text is purged, and the
  pointer to the answered message, as the foreign key does when the reference is erased (the digest
  then no longer matches).
* an attempt is inserted as `pending` only for a draft that is approved with the same digest, at
  most 24 hours earlier, and only with a start within five minutes of the database's own clock, so a
  start cannot be dated back into an approval that has lapsed; its digest is never replaced, only
  cleared; `sent` and `failed` are final; and nothing returns to `pending`.

Expand only: columns with a default or nullable, one new table, two functions and their triggers.
The runtime role may read and insert attempts and update the outcome columns and the digest, not the
identity of an attempt, and may not delete one (the schema's default privileges would also grant
that, so the migration takes it away): an attempt leaves with its draft, its matter or the owner's
account through the foreign keys. The rollback drops the attempts and the columns, which loses the
destinations, the approvals and the failed attempts written since; any other draft past review goes
back to `ready_for_review`. It refuses to run while an attempt is `sent`, `unknown` or `pending`:
dropping it would lose the only record that a reply went out, or may have, in the owner's name.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"131_companion_pairing_requests"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;

        ALTER TABLE sidekick.communication_drafts
            ADD COLUMN provider character varying(12),
            ADD COLUMN account_label character varying(60),
            ADD COLUMN recipients jsonb DEFAULT '[]'::jsonb NOT NULL,
            ADD COLUMN subject character varying(200),
            ADD COLUMN reply_reference_id uuid,
            ADD COLUMN approved_digest character varying(64),
            ADD COLUMN approved_at timestamp with time zone,
            ADD COLUMN body_purged_at timestamp with time zone,
            ADD CONSTRAINT uq_communication_drafts_id_owner UNIQUE (id, owner_id),
            ADD CONSTRAINT fk_communication_drafts_reply_reference_owner
                FOREIGN KEY (reply_reference_id, owner_id)
                REFERENCES sidekick.external_references(id, owner_id)
                ON DELETE SET NULL (reply_reference_id),
            ADD CONSTRAINT ck_communication_drafts_service CHECK (
                CASE WHEN provider IS NULL
                    THEN account_label IS NULL AND recipients = '[]'::jsonb
                        AND subject IS NULL AND reply_reference_id IS NULL
                    ELSE provider <> 'manual'
                END
            ),
            ADD CONSTRAINT ck_communication_drafts_account_label CHECK (
                account_label IS NULL
                OR (char_length(account_label) BETWEEN 1 AND 60
                    AND length(btrim(account_label)) > 0)
            ),
            ADD CONSTRAINT ck_communication_drafts_recipients CHECK (
                CASE WHEN jsonb_typeof(recipients) = 'array'
                    THEN jsonb_array_length(recipients) <= 20
                        AND NOT jsonb_path_exists(
                            recipients, 'strict $[*] ? (@.type() <> "string")')
                    ELSE false
                END
            ),
            ADD CONSTRAINT ck_communication_drafts_subject CHECK (
                subject IS NULL
                OR (char_length(subject) BETWEEN 1 AND 200 AND length(btrim(subject)) > 0)
            ),
            ADD CONSTRAINT ck_communication_drafts_approval CHECK (
                (approved_at IS NOT NULL)
                    = (state IN ('approved', 'delivery_pending', 'sent', 'failed',
                                 'delivery_unknown'))
                AND (approved_digest IS NOT NULL)
                    = (approved_at IS NOT NULL AND body_purged_at IS NULL)
                AND (approved_digest IS NULL OR approved_digest ~ '^[0-9a-f]{64}$')
            ),
            ADD CONSTRAINT ck_communication_drafts_delivery_open CHECK (
                CASE WHEN state = 'sent' THEN closed_at IS NOT NULL
                    ELSE state NOT IN ('approved', 'delivery_pending', 'failed',
                                       'delivery_unknown')
                        OR closed_at IS NULL
                END
            ),
            ADD CONSTRAINT ck_communication_drafts_purged CHECK (
                body_purged_at IS NULL OR (state = 'sent' AND body = '')
            );
        CREATE INDEX ix_communication_drafts_reply_reference
            ON sidekick.communication_drafts USING btree (reply_reference_id)
            WHERE reply_reference_id IS NOT NULL;
        CREATE INDEX ix_communication_drafts_sent_text
            ON sidekick.communication_drafts USING btree (closed_at)
            WHERE state = 'sent' AND body_purged_at IS NULL;

        CREATE TABLE sidekick.communication_deliveries (
            id uuid NOT NULL,
            owner_id uuid NOT NULL,
            draft_id uuid NOT NULL,
            digest character varying(64),
            client_id character varying(500) NOT NULL,
            started_at timestamp with time zone NOT NULL,
            outcome character varying(8) DEFAULT 'pending' NOT NULL,
            outcome_at timestamp with time zone,
            evidence character varying(16),
            message_reference_id uuid,
            error_code character varying(24),
            CONSTRAINT communication_deliveries_pkey PRIMARY KEY (id),
            CONSTRAINT communication_deliveries_owner_id_fkey FOREIGN KEY (owner_id)
                REFERENCES sidekick.users(id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_deliveries_draft_owner FOREIGN KEY (draft_id, owner_id)
                REFERENCES sidekick.communication_drafts(id, owner_id) ON DELETE CASCADE,
            CONSTRAINT fk_communication_deliveries_message_reference_owner
                FOREIGN KEY (message_reference_id, owner_id)
                REFERENCES sidekick.external_references(id, owner_id)
                ON DELETE SET NULL (message_reference_id),
            CONSTRAINT ck_communication_deliveries_digest CHECK (
                CASE WHEN digest IS NULL THEN outcome <> 'pending'
                    ELSE digest ~ '^[0-9a-f]{64}$'
                END
            ),
            CONSTRAINT ck_communication_deliveries_outcome
                CHECK (outcome IN ('pending', 'sent', 'failed', 'unknown')),
            CONSTRAINT ck_communication_deliveries_outcome_at
                CHECK ((outcome = 'pending') = (outcome_at IS NULL)),
            CONSTRAINT ck_communication_deliveries_evidence CHECK (
                CASE outcome
                    WHEN 'pending' THEN evidence IS NULL
                    WHEN 'unknown' THEN evidence IS NULL OR evidence = 'agent_reported'
                    ELSE evidence IS NOT NULL
                        AND evidence IN ('agent_reported', 'source_verified')
                END
            ),
            CONSTRAINT ck_communication_deliveries_error CHECK (
                CASE outcome
                    WHEN 'failed' THEN error_code IS NOT NULL
                    WHEN 'unknown' THEN true
                    ELSE error_code IS NULL
                END
            ),
            CONSTRAINT ck_communication_deliveries_message
                CHECK (message_reference_id IS NULL OR outcome = 'sent')
        );
        CREATE UNIQUE INDEX uq_communication_deliveries_live
            ON sidekick.communication_deliveries USING btree (draft_id)
            WHERE outcome <> 'failed';
        CREATE INDEX ix_communication_deliveries_draft
            ON sidekick.communication_deliveries USING btree (owner_id, draft_id, started_at);
        CREATE INDEX ix_communication_deliveries_pending
            ON sidekick.communication_deliveries USING btree (started_at)
            WHERE outcome = 'pending';
        CREATE INDEX ix_communication_deliveries_message_reference
            ON sidekick.communication_deliveries USING btree (message_reference_id)
            WHERE message_reference_id IS NOT NULL;

        CREATE FUNCTION sidekick.guard_communication_approval() RETURNS trigger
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
        CREATE TRIGGER trg_communication_drafts_guard_approval
            BEFORE INSERT OR UPDATE ON sidekick.communication_drafts
            FOR EACH ROW EXECUTE FUNCTION sidekick.guard_communication_approval();

        CREATE FUNCTION sidekick.guard_communication_delivery() RETURNS trigger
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
        CREATE TRIGGER trg_communication_deliveries_guard
            BEFORE INSERT OR UPDATE ON sidekick.communication_deliveries
            FOR EACH ROW EXECUTE FUNCTION sidekick.guard_communication_delivery();

        -- The default privileges of the schema also grant UPDATE and DELETE.
        REVOKE UPDATE, DELETE ON TABLE sidekick.communication_deliveries FROM sidekick_app;
        GRANT SELECT, INSERT,
            UPDATE (digest, outcome, outcome_at, evidence, message_reference_id, error_code)
            ON TABLE sidekick.communication_deliveries TO sidekick_app;
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        LOCK TABLE sidekick.communication_deliveries IN ACCESS EXCLUSIVE MODE;
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM sidekick.communication_deliveries
                       WHERE outcome IN ('sent', 'unknown', 'pending'))
            THEN
                RAISE EXCEPTION 'communication_deliveries holds attempts that were or may have '
                    'been sent; export them and settle the open ones before this rollback';
            END IF;
        END
        $$;
        DROP TABLE sidekick.communication_deliveries;
        DROP TRIGGER IF EXISTS trg_communication_drafts_guard_approval
            ON sidekick.communication_drafts;
        DROP FUNCTION IF EXISTS sidekick.guard_communication_delivery();
        DROP FUNCTION IF EXISTS sidekick.guard_communication_approval();
        DROP INDEX IF EXISTS sidekick.ix_communication_drafts_sent_text;
        ALTER TABLE sidekick.communication_drafts
            DROP CONSTRAINT IF EXISTS ck_communication_drafts_delivery_open,
            DROP CONSTRAINT IF EXISTS uq_communication_drafts_id_owner,
            DROP COLUMN IF EXISTS provider,
            DROP COLUMN IF EXISTS account_label,
            DROP COLUMN IF EXISTS recipients,
            DROP COLUMN IF EXISTS subject,
            DROP COLUMN IF EXISTS reply_reference_id,
            DROP COLUMN IF EXISTS approved_digest,
            DROP COLUMN IF EXISTS approved_at,
            DROP COLUMN IF EXISTS body_purged_at;
        UPDATE sidekick.communication_drafts
            SET state = CASE WHEN state = 'sent' THEN 'cancelled' ELSE 'ready_for_review' END
            WHERE state IN ('approved', 'delivery_pending', 'sent', 'failed', 'delivery_unknown');
        """,
    )
]
