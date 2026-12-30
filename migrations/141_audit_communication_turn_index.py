"""Index what is noted of a Communications matter in the audit events.

Whose turn a matter is is derived at every read of the queue, the poll and Start, partly from the
audit events about it (ADR-015). The audit table is append-only and never purged, and on an instance
with one owner the index on the actor narrows nothing, so those reads scanned the whole table.

A partial index holds only the rows about matters, with the four columns the read asks for, so it is
answered from the index alone. Measured with EXPLAIN ANALYZE on 100 000 audit rows and 300 matters:
about 16 ms before and 1 ms after; the index took 336 kB.

Expand only: one new index and nothing else, so no data moves and the rollback just drops it. The
index is built in the migration's transaction, which holds off writes to `audit_events` while it
builds; for the audit trail of one owner that is well under a second.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"140_health_data"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        CREATE INDEX ix_audit_events_communication_turn
            ON sidekick.audit_events USING btree (actor_id, target_id, event, occurred_at)
            WHERE target_type = 'communication_item';
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        DROP INDEX IF EXISTS sidekick.ix_audit_events_communication_turn;
        """,
    )
]
