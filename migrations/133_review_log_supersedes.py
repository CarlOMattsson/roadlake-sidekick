"""Let an answer of the repetition log take the place of another: `review_log.supersedes`.

The owner can change the latest answer on a card (a slip of the finger). The log stays append-only:
the change is a new row whose `supersedes` names the row it replaces, and the replaced row is kept
as it was written. A row that another one names counts nowhere: it is left out when the card's
answers are folded to its schedule and when the day's answers are counted.

`uq_review_log_supersedes` lets a row be replaced at most once, so two devices cannot both replace
the same answer, and the composite foreign key holds the replacement to the same card and the same
owner (it needs the unique key `(id, card_id, owner_id)`, which names nothing new: `id` alone is
unique). A row never names itself. The foreign key has no action: a log row leaves only with its
card or its owner's account, and then the whole chain leaves at once.

Expand only: one nullable column and its constraints; every existing row stands, with no
replacement. No grant changes: the runtime role may still only read and insert log rows, and a
privilege on the table covers its new column. The rollback deletes the replaced rows and drops the
column, so the answers that counted go on counting, and only those: without the column a replaced
row would count again beside its replacement. What is lost is the record of the slips.
"""

# migration-class: expand

from yoyo import step

__depends__ = {"132_communication_deliveries"}

steps = [
    step(
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.review_log
            ADD COLUMN supersedes uuid,
            ADD CONSTRAINT uq_review_log_id_card_owner UNIQUE (id, card_id, owner_id),
            ADD CONSTRAINT uq_review_log_supersedes UNIQUE (supersedes),
            ADD CONSTRAINT fk_review_log_supersedes_card_owner
                FOREIGN KEY (supersedes, card_id, owner_id)
                REFERENCES sidekick.review_log(id, card_id, owner_id),
            ADD CONSTRAINT ck_review_log_supersedes CHECK (supersedes <> id);
        """,
        """
        SET LOCAL ROLE sidekick_owner;
        ALTER TABLE sidekick.review_log DROP CONSTRAINT fk_review_log_supersedes_card_owner;
        DELETE FROM sidekick.review_log replaced
            USING sidekick.review_log later
            WHERE later.supersedes = replaced.id;
        ALTER TABLE sidekick.review_log
            DROP COLUMN supersedes,
            DROP CONSTRAINT uq_review_log_id_card_owner;
        """,
    )
]
