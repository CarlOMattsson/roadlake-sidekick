# The 0.1.0 schema baseline

[Svenska](schema-baseline.sv.md)

<!-- description: Sidekick 0.1.0 creates the database from a single baseline. What that means for new installations, and why older ones are not upgraded in place. -->

Sidekick 0.1.0 creates the database from a single baseline. This page explains what that means for new installations and why older installations are not upgraded in place.

## What the baseline is

The `migrations/` directory starts with `100_schema_baseline_0_1_0.py`. It creates the whole schema on an empty
database: tables, constraints, indexes, grants and default privileges, in the schema, roles and database names of
Sidekick (`sidekick`, `sidekick_owner`, `sidekick_migrator`, `sidekick_app`). New migrations are numbered from
`106_`, because `101` to `105` are taken by the folded chain in the migration log of older databases.

- It creates the schema on an empty database. On a database that already has a `sidekick` schema it creates nothing:
  it either recognises or upgrades the database (see the next section) or refuses with a message and changes nothing.
- It cannot be rolled back: that would drop every owner table. The way back is a backup.
- The chain it replaced is not shipped.
- The tables of features that were removed before 0.1.0 (the earlier built-in chat, live voice calls, the agent
  runtime, the assistant autonomy setting, and the preferences of the retired desktop app) are not created.
- The leftovers of the removed browser sign-in (the `sessions` table and the `users.password_hash` column) are not
  created either.

## The folded development chain

Before the first release the schema was built by `100_baseline_0_1_0` followed by five migrations: `101` (two
indexes on `tasks`), `102` (the event ledger and the activity projection became append-only for the app role), `103`
(delete grants on `domains` and `processes`), `104` (`audit_events.source`) and `105_drop_sessions_and_password_hash`
(the sign-in leftovers). They were folded into this baseline, so it builds the schema they ended in; a test pins that
to the checked-in fingerprint. The old files are not shipped, but one installation, the owner's, had applied them.

The baseline decides from the database's own bookkeeping (`public._yoyo_migration`):

| Database | What the baseline does |
| --- | --- |
| No `sidekick` schema | Creates the schema. |
| `sidekick` schema and `105_drop_sessions_and_password_hash` applied | Nothing: the schema is already this one. yoyo records the baseline as applied; no table, row or grant is touched. |
| `sidekick` schema and a prefix of the chain applied (`100_baseline_0_1_0`, or it and `101` up to `104`, in order) | Runs exactly the statements of the missing steps, verbatim from the folded migrations, in the one transaction, then the same checks as above; any failure rolls everything back. Only the baseline is recorded; the ids already there stay. |
| Anything else: a gap in the chain, an unknown id, or no id at all | Refuses with the applied ids and what to do, changes nothing and records nothing. |

A database that stood on `102` when the chain was folded receives the statements of `103`, `104` and
`105` (delete grants, `audit_events.source`, the drop of `sessions` and `users.password_hash`, which deletes any
leftover sessions and password hashes), and keeps all other data. A database that is refused should be rebuilt from
an empty database with a restore through `sidekick-backup import`. Exports and backups stamped with any of the
old ids are still accepted by the import.

## Migration 106: the retired automation tables

`106_drop_retired_automation_tables.py` drops `assistant_automation_policies`, `assistant_automation_control`,
`assistant_automation_runs` and `assistant_task_review_findings`, which the baseline still creates (installations have
already applied it, so it is not edited). Nothing writes or reads them any more, so they are empty. The migration
refuses, with the table named and nothing changed, if one of them holds a row, and it cannot be rolled back. The ledger
column `domain_events.automation_run_id` and the ledger type `automation_run` stay. The owner export dropped the four
collections too (format 5); a format 4 export is still read, and is refused if one of those collections is not empty.

## Migration 107: tags on Contacts and Journal entries

`107_contact_and_journal_entry_tags.py` is an additive (expand) migration. It creates the link tables `contact_tags` and
`journal_entry_tags`, shaped like `task_tags`: one row per tag and record, the tag and the record both owned by the same
owner (composite foreign keys), removed with either. The tag vocabulary `work_tags` is shared by every kind of record.
Rolling it back drops only the two link tables. The owner export carries them as two new collections (format 6); a
format 5 export has none and restores without tags.

## Migration 108: forgotten facts

`108_memory_forgotten_facts.py` is an additive (expand) migration for forgetting one remembered fact. It creates
`memory_forgotten_facts` (one row per statement the owner asked Sidekick to stop using, holding only a salted digest of
the normalised statement and never its text) and `memory_forgotten_units` (the provider fact ids that carry such a
statement, and the state of hiding them: the reconcile pass's queue). A unit can only join one owner's statement and
source row (composite foreign keys, which needed a unique key on `memory_sources (id, owner_id)`). It also adds the
nullable `memory_settings.forget_salt`, the owner's salt for the digest. Rolling it back drops the two tables, the column
and the key, which discards every forgotten statement made since; no record or setting is touched. The owner export does
not carry the new tables or the salt yet.

## Migration 109: when a Task was last reviewed

`109_task_last_reviewed_at.py` is an additive (expand) migration. It adds the nullable `tasks.last_reviewed_at`, the
instant a review decision last touched the Task; existing Tasks read as never reviewed. Rolling it back drops only that
column. The owner export carries it in each Task row (format 7); a format 6 export has no such column and its Tasks
restore as never reviewed.

## Migration 110: a Task kept as an ambition

`110_task_ambition.py` is an additive (expand) migration. It adds the nullable `tasks.ambition_since`, the instant the
owner chose to keep a Task as an ambition: in view, but never dated, reviewed or reminded of. Existing Tasks read as
ordinary Tasks. Rolling it back drops only that column, so every ambition becomes an ordinary undated Task. The owner
export carries it in each Task row (format 7, first released with this column); a format 6 export has no such column
and its Tasks restore as ordinary Tasks.

## Migration 111: webhook tokens

`111_webhook_tokens.py` is an additive (expand) migration. It adds `webhook_tokens`, one row per home or phone
automation: the keyed digest of the token, its closed set of webhook scopes, a rate limit, an expiry and a revocation
time. The application role may read, insert and update it but not delete. Rolling it back drops the table, which
revokes every webhook token.

## Migration 112: AI steps

`112_ai_steps.py` is an additive (expand) migration for steps that Claude Code may run. It adds `tasks.ai_possible_since`
(the mark), `tasks.ai_plan_digest` and `tasks.ai_plan_approved_at` (the approved plan, both set or both NULL) and
`tasks.ai_task_cap_microusd` (the spending cap, NULL for the instance default). It adds `steps.performer`, which is
`owner` for every existing Step, and `steps.ai_spec`, which only an AI Step carries. The new table `ai_step_runs` holds
one row per attempt. The application role may read, insert and update it but not delete: the migration revokes DELETE,
because the default privileges would grant it. A row leaves only with its Step or Task when that is erased permanently.
Rolling back drops the columns and the table, which loses only the AI data. The owner export carries these columns and
the `ai_step_runs` collection (format 8); a format 7 export has none of them and restores its Steps as the owner's own.

## Migration 113: server queue index

`113_ai_server_queue.py` is a purely additive (expand) migration. It adds one partial index, `ix_ai_step_runs_server_queue`,
on `ai_step_runs (lease_until)` for server runs, so that the AI worker quickly finds queued and stalled runs. No data
moves and no grants change. Rolling it back drops the index.

## Migration 114: costs of erased runs

`114_ai_erased_run_costs.py` is an additive (expand) migration. A run leaves `ai_step_runs` with its Step or Task when
that is erased permanently, so the monthly cap and the daily limit of starts would forget what it cost. The new table
`ai_erased_run_costs` keeps, per erased run, only identifiers and numbers: the run, its owner and Task, the runner, the
cost source, the cost (plus any reservation still held) and the creation time. A `BEFORE DELETE` trigger on
`ai_step_runs` writes the row through a function that runs with the schema owner's rights, so the application role may
only read the table. When the owner's account itself is erased the trigger writes nothing, and the foreign key removes
the rows already kept. Rolling it back drops the trigger, the function and the table, which loses only those costs. The
owner export does not carry the table.

## Migration 115: a Contact's Slack profile

`115_contact_slack_profile.py` is an additive (expand) migration. It adds the nullable `contacts.slack`, the normalized
link to the Contact's Slack profile (`https://<workspace>.slack.com/team/<member id>`), which the application checks
before it is stored. Existing Contacts read as having none. The owner export carries it in each Contact row (format 8,
which had not been released yet); a format 7 export has no such column and its Contacts restore with no Slack profile.
Rolling it back drops the column, which loses only the links entered since.

## Migration 116: automations

`116_automations.py` is an additive (expand) migration. It adds six tables for automations: `automations` (the owner's
registry: instruction, allowed effects, cadence, approval, a spending limit of one US dollar per run by default and the
`model_tier`, `standard` or `strong`), `automation_runs` (one row per attempt at one occurrence, also the queue of the
server runner; one attempt per occurrence is active at a time), `automation_datapoints` (facts a run read, never
actions), `automation_suggestions` (decision cards), `automation_checks` (one row per independent check, codes from a
closed set and no free text) and `automation_report_cursors`. The definition digest (`spec_digest`, which includes
`model_tier`) is computed by the application. The application role may read, insert and update the tables but delete
nothing, and `automation_checks` is append-only; a row leaves only with its owner's account, through the foreign keys.
No data moves. Rolling it back drops the six tables, which loses only the automation data. The owner export carries
all six as collections (format 9); a format 8 export has none of them and restores no automations. A restore drops the
approval of each automation and cancels a run that was in progress.

## Migration 117: photo metadata

`117_journal_attachments.py` is an additive (expand) migration. It adds `journal_attachments`, one row per photo of a
Journal entry or a Journal day: the type (JPEG or WebP), the byte size (at most 4 MiB), the dimensions (at most 4096 px),
the SHA-256 digests of the stored file and its thumbnail, optional alt text with who wrote it (`you` or `claude`), the
time the photo was taken when the client sent it, and the position. A photo belongs to exactly one of an entry
(`entry_id`) or a day (`journal_date`); CHECK constraints hold every bound, so the database refuses a row the application
should never write. The bytes are not in PostgreSQL. Unlike `journal_entries`, the application role holds `DELETE` on
this table, because a photo can be erased from the trash; it holds no DDL and no `TRUNCATE`. A row leaves with its
owner or entry through the foreign keys. The photo's trash kind is `journal_attachment`; photos never go to memory. The
owner export carries the table from export format 10. Rolling it back drops the table, which loses only the photo metadata.

## Migration 124: photo details

`124_journal_attachment_details.py` is an additive (expand) migration. It adds five nullable columns to
`journal_attachments`: the place a photo was taken (`location_lat`, `location_lon` and an optional `location_name`), the
`camera` and the file's `orientation` (1 to 8). The client reads these from the file before it shrinks it and sends them
as fields, because the stored file carries no metadata; the time it was taken is the existing `taken_at`. CHECK
constraints bound them: valid degrees, both coordinates or neither, a place name only with coordinates, no blank text and
a real orientation. The owner can change or remove each field, and none of them goes to memory. A photo stored before
this migration keeps every value and reads as one with no place, camera or orientation. Rolling it back drops the five
columns, which loses only the details entered since.

## Migration 121: repetition

`121_review.py` is an additive (expand) migration. It adds three tables: `review_settings` (one row per owner, written on
first use; repetition is off until the owner turns it on), `review_cards` (one card per contact or library fact, holding
no copy of what it asks about and a cached schedule) and `review_log` (one row per answer, the authority every schedule
is folded from). Exactly the key that matches a card's kind is set, a source has at most one card, and an answer carries
a client key so that a replay from a phone that was offline writes nothing twice. A card names a library fact without a
foreign key until the table of library facts exists. The application role may read, insert and update the settings, do all
four on the cards, and only read and insert the log: an answer is never changed or deleted by it, and leaves only with its
card or its owner's account, through the foreign keys. Rolling it back drops the three tables, which loses only the
repetition data. The owner export carries all three as collections (format 11); an export of an earlier format has none of
them and restores no repetition. `sidekick-owner-export restore --refold` folds every restored card's answers again and
reports the cards whose stored schedule differs.

## Migration 123: ready conversations

`123_ready_conversations.py` is an additive (expand) migration. It adds two tables: `ready_conversations` (a standing
prompt for the owner's Claude: a title, a kind, the owner's own instruction, up to ten ingredients from a closed set,
a cadence, and a state of active, paused or archived) and `ready_conversation_days` (one row per conversation and
calendar day when it was skipped, started or a skip was undone; no row means nothing happened that day). The ingredients,
kind and state are closed by CHECK constraints, and a day row names a conversation of the same owner through a composite
foreign key. A summary is never stored: starting a conversation reads the owner's records at that moment. The application
role may read, insert and update the conversations (it archives and pauses, never deletes) and may read, insert, update
and delete the day rows, which it prunes once they are 60 days old; both tables leave with the owner's account through
the foreign keys. Rolling it back drops the two tables, which loses only the conversations and their day marks. The owner
export carries the conversations as a collection (format 12); the day marks are transient and are not exported, so a
restored conversation starts with every day open. An export of an earlier format has no conversations and restores none.

## Migration 125: communications

`125_communications.py` is an additive (expand) migration. It adds two tables: `communication_items` (one row per matter
the owner follows in other places: a short title, a working note in the owner's or Claude's own words and never pasted
message text, who has to act, a state of open, deferred or resolved, and optional links to a contact, a project and a
task) and `communication_drafts` (the reply being written for a matter; at most one draft per matter is open, through a
partial unique index, and a cancelled draft is closed and stays as a row). Title and destination label lengths, the
version, and the coherence of `deferred_until` and `resolved_at` with the state are held by CHECK constraints; the value
sets for modes live in the application. A link to a contact, project or task is a composite foreign key with the owner,
so a matter cannot point at another owner's record, and it is set to NULL when that record is erased. A draft is erased
with its matter, and both tables leave with the owner's account, through the foreign keys. The application role may read,
insert, update and delete both tables (a matter is trashed first and erased only from the trash). Rolling it back drops
the two tables, which loses only the matters and drafts written after the migration.

## Migration 126: Slack and Microsoft references

`126_external_reference_slack_microsoft.py` widens the
`external_references_provider_check` constraint so an external reference may name the providers `slack` and `microsoft`
beside the Google ones and `other`. No table, column, row or grant changes; the hosts a link may use and the kinds that
fit each provider stay in the application. Rolling it back restores the narrower constraint, and it fails while a
reference with one of the new providers exists, so those are removed or changed first.

## Migration 127: communication sources

`127_communications_sources.py` is an additive (expand) migration. A matter gains where it lives (kind, account label,
pointer to the thread), when it was last checked and how it was resolved. It adds `communication_reviews`, what Claude
looked at, without message text, and `communication_source_context`, the only place source text may be kept: an
`UNLOGGED` table whose rows live at most 24 hours and are never exported. Rolling it back drops the columns and tables,
which loses only what was written since.

## Migration 128: priorities

`128_priorities.py` is an additive (expand) migration. It adds three tables. `priority_boards` has one row per owner: the
version of the whole board, so every write names the version it read, and when the owner last changed or confirmed it.
`priorities` has one row per period a priority was in force: a short title, an optional note and an optional one-line
interpretation (what the assistant reads the entry as), in the owner's or Claude's own words, a tier of top, important
or not now, and a position of 1 to 3 in the tier. `priority_links` holds the links of a priority to an area, project,
process or contact: none, or up to three. A row is in force while `active_until` is empty; ending a priority (removing
it, moving it to another tier, relinking it) closes the row with a reason (a closed row must have one) and opens a new
one, so the table is also the history.

Two limits are database rules. The limit of three per tier: a CHECK holds the position to 1 to 3 and an exclusion
constraint, `uq_priorities_active_slot`, allows one in-force row per owner, tier and position. It is deferrable
(initially immediate) and is checked at the end of each statement, so one statement may swap two positions; a reorder in
several statements defers it first with `SET CONSTRAINTS`. The limit of three links per priority: `priority_links` has
the primary key `(priority_id, position)` with `position` 1 to 3, so a fourth link has no free position. Each link row
names exactly one record (a CHECK on the four columns `domain_id`, `project_id`, `process_id` and `contact_id`) and has a
`status` of `unverified` (proposed by the assistant, an assumption) or `verified` (confirmed by the owner); only the
status changes after the row is written.

Every link is a composite foreign key with the owner, to the priority and to the record, so a priority cannot point at
another owner's record. The foreign keys cascade: when a linked record is erased, only that link row goes and the
priority stays as free text; the priorities and their links leave with the owner's account. The application role may
read, insert and update all three tables and may not delete: a priority is ended, never erased. Rolling the migration
back drops the three tables, which loses only the priorities written after it. The text of a priority is the owner's
own and is never logged, audited or read into memory.

## Migration 129: the reading library

`129_library.py` is an additive (expand) migration. It adds seven tables. `library_items` is one saved source: a title, an
optional address (never fetched by the server, with a digest of its normalised form so one untrashed source per owner
holds it), a pasted capture that waits to be processed or the processed, neutralised body, and what the owner says
about their reading (`added`, `skimmed` or `read`, with its times). Whether a source is memorised is never stored; it is
computed from the schedule of its cards. `library_pages` is the wiki, one page per topic keyed by its title for
`[[Title]]` links, `library_page_revisions` keeps what a page said before, and `library_item_pages` says which sources
belong to which page. `library_facts` holds short question and answer pairs that Claude proposes and the owner accepts
or rejects; their text never changes. `library_vault_files` is the manifest of the Obsidian folder, derived and rebuilt
from the files, and `library_settings` is one row per owner with the library and the mirror off until the owner turns
them on.

`review_cards.library_fact_id`, which migration 121 left without a foreign key, now points at `library_facts`, so an
erased fact takes its card and its answers with it. Every link is a composite foreign key with the owner, so a row
cannot point at another owner's record, and rows leave with the owner's account. The application role may read, insert,
update and delete, except that it never deletes `library_settings` and never updates a page revision or a link between
a source and a page. Rolling the migration back drops the tables and the cards of library facts, which loses only what
the library holds. The owner export carries all of it except the vault manifest (format 16).

## Migration 130: the repetition reminder

`130_push_review_reminders.py` lets a push reminder be of kind `review`: `push_reminders` gains a nullable count,
`review_due`, and the kind and shape CHECKs a branch for it, so the daily repetition reminder carries a number and no
title. One reminder per owner and day is a database guarantee through the existing unique `(user_id, dedup_key)`. The
migration is marked `contract` because it replaces two CHECKs; the previous image keeps working on the result. Rolling it
back removes the review reminders first.

## Migration 131: pairing requests from a watch

`131_companion_pairing_requests.py` is an additive (expand) migration. It adds two tables. `companion_pairing_window` has
at most one row: for whom and until when, 10 minutes at most, the owner has opened the server for pairing requests.
`companion_pairing_requests` has one row per device that asked while the window was open: the name the device gives itself
(40 plain ASCII characters at most) and keyed digests of its secret and of its short code. Neither the secret nor the code
is stored, and there is no column for rights. An approved request points at an ordinary `companion_pairings` row.

Opening the window again deletes every request. The application role may read, insert and update the window; on the
requests it may read, insert and delete, and update only `approved_at` and `pairing_id`, so what a device sent cannot be
changed afterwards. Neither table is exported. Rolling the migration back drops the two tables; a device that is already
paired keeps its credential.

## Migration 132: communication deliveries

`132_communication_deliveries.py` is an additive (expand) migration. Sidekick never sends a message: it records which
exact reply the owner approved, and what it is told became of it. `communication_drafts` gains where the reply goes (the
service, the account, at most 20 recipients, a subject and a pointer to the message it answers), the owner's approval (a
digest of everything that would be sent, and when it was given) and when the text of a sent reply was purged. The new
table `communication_deliveries` has one row per attempt to send an approved draft: the digest it was taken on, the
client that took it, when, and the outcome of pending, sent, failed or unknown, with what the report rests on and an
error code or a pointer to the sent message. It never holds any of the text.

A partial unique index allows one attempt per draft that has not failed, so an attempt of unknown outcome blocks another
one until someone has checked the source. Two triggers hold the rules that compare a row with what it was, also for the
application role: a draft becomes approved only from review, an approval and everything it covers are not rewritten
while it stands or after the reply was sent, an attempt starts only on an approval of the same digest given at most 24
hours earlier and with a start within five minutes of the database's clock, and a sent or failed outcome is final. The
application role may read and insert attempts and update their outcome and digest, nothing else, and may not delete one:
an attempt leaves with its draft, its matter or the owner's account.

Rolling it back drops the table, the triggers and the new columns, which loses the destinations, the approvals and the
failed attempts; a draft past review waits for review again. The rollback refuses to run while an attempt is sent,
unknown or pending, because it would lose the only record that a reply went out, or may have. The owner export carries
the new columns and the attempts (format 17). A restore never brings an approval along, because two instances must not
send on one approval, and a delivery that was under way is restored with an unknown outcome.

## Migration 133: an answer that was changed

`133_review_log_supersedes.py` is an additive (expand) migration. `review_log` gains `supersedes`, which names the answer
that this one takes the place of. The owner can change the latest answer on a card, on the day it was given. The log stays
append-only: the change is a new row, and the replaced row is kept as it was written but counts nowhere, neither in the
card's schedule nor in the day's answers. A unique constraint lets an answer be replaced at most once, and a composite
foreign key holds the replacement to the same card and owner. No grant changes.

Rolling it back deletes the replaced rows and drops the column, so that a replaced answer does not count again beside its
replacement. The owner export carries the column (format 18), and a restore writes a replaced answer before the one that
replaces it.

## Migration 134: what a Step was before it was completed

`134_step_status_before_completion.py` is an additive (expand) migration. `steps` gains the nullable
`status_before_completion`, the status (to do, in progress or blocked) the Step had when it was ticked off. A completed
Step used to come back as "to do" whatever it had been, both on Undo and when the Task it belongs to was reopened;
now each Step gets its own status back, and a Step with no record (every Step completed before this migration) still
reopens as "to do". The column is cleared when the Step is opened. No grant changes.

Rolling it back drops the column, which forgets the earlier statuses of the Steps that are completed at that moment. The
owner export leaves the column out (the export format is unchanged): a restored Step reopens as "to do".

## Migrations 135 and 136: an approval that an edit took away

`135_draft_approval_withdrawn.py` and `136_draft_withdrawn_recipients.py` are additive (expand) migrations. They add
nullable columns to `communication_drafts` that say when an edit took the approval of a reply away, which parts changed
and who was added to or removed from the recipients. Rolling them back forgets those traces.

## Migration 137: attachments and drafts at the service

`137_communication_attachments.py` adds `delivery_mode` and `attachments` (file name, type, size and checksum, never a
file) to replies and `drafted_at` to deliveries, and widens the checks to the new state and outcome. It is marked
`contract` because it replaces constraints. Do not run an earlier image alone once those values are in use: it does not
know them. The rollback refuses to run while a reply has attachments or is to be left as a draft, or a delivery was
left as one, so this migration is one-way in practice. See [Update](../operate/update.md).

## Migrations 138 to 141: priorities in automations, today's pace and health data

`138_automation_reads_priorities.py` adds `automations.reads_priorities`, false for every existing automation, so an
approval that stands goes on standing. `139_day_pace.py` adds `day_pace`, today's pace, at most one row per owner and
left out of the owner export and of every database dump. `140_health_data.py` adds six tables for consents, daily
summaries, check-in answers and the record of deletions, with no foreign key to anything else
([ADR-018](../decisions/adr/ADR-018-health-data-boundary.md)). `141_audit_communication_turn_index.py` adds one partial
index for reading Communications. All four are additive (expand). Rolling back 140 loses all health data and its
consents.

## Migration 142: triage runs

`142_triage_runs.py` is an additive (expand) migration with three tables: `triage_runs`, `triage_items` and
`triage_decisions`. They hold the verdicts an AI proposes about Tasks until the owner has decided. The application role
may read, insert and update them and delete nothing. The automation worker erases the text, links and passes 30 days
after a run ended; codes and digests stay as long as the Task. The tables are not part of the owner export. Rolling it
back drops the three tables. The triage tools and the review in the apps use them.

## Migration 143: browser sessions

`143_web_sessions.py` lets a browser sign in to the web workspace (sessions and unused sign-in codes are rows in
`personal_access_tokens` with their own purposes) and adds `triage_decisions.surface`. It is marked `contract` because
it replaces a constraint with a wider one; the previous image keeps working on the result. Rolling it back deletes the
browser sessions and codes.

## Migration 144: flexible Tasks

`144_task_flexible.py` is an additive (expand) migration. `tasks` gains the nullable `flexible`: true when the owner
said the Task may move on a lighter day, false when they said it is fixed, null when unknown, which every existing Task
is. The owner export carries the column (format 22); a Task from an older export restores as unknown. No grant changes.
Rolling it back drops the column and so the marks.

## Migration 145: what the browser workspace has open

`145_web_open_view.py` is an additive (expand) migration with one table, `web_open_views`: at most one row per web
session with a room, a kind of view, the id of at most one open record and at most 25 marked Task ids. The application
role may read, insert, update and delete it. A report overwrites the row, and it goes when the session is cleared or
revoked; the automation worker removes a row not seen for five minutes. The table is not part of the owner export.
Rolling it back drops the table, which loses at most what is open then.

## Changing the schema: the checked-in fingerprint

`backend/tests/fixtures/baseline-catalogue.json` is the schema fingerprint: after `yoyo apply` on an empty database,
the sorted `pg_catalog` rows for tables, columns (type, nullability, default), constraints, indexes, functions,
triggers, policies, owners, grants and default privileges, without OIDs. The test
`test_a_fresh_install_matches_the_checked_in_schema_fingerprint` (`backend/tests/integration/test_migration_baseline.py`)
fails with a diff of the differing rows when a migration changes the schema without the fingerprint. A migration that
changes the schema therefore commits the regenerated file with it:

```
eval "$(bash tools/test-db-pool.sh env N)"
cd backend && .venv/bin/python -c "import json; \
    from tests.integration import test_migration_baseline as m; \
    m._reset_schema(); m._apply(m.MIGRATIONS_PATH); \
    m.SNAPSHOT_PATH.write_text(json.dumps(m._snapshot(), indent=0, \
    ensure_ascii=False, sort_keys=True) + '\\n', encoding='utf-8')"
git diff tests/fixtures/baseline-catalogue.json   # review: it must show exactly the intended change
```

Everything the MCP apps and the Android app use is in the baseline: tasks, projects, domains, steps, the journal,
contacts, shopping lists, memory bookkeeping, the activity log and automation, push, the license and the tokens.

## Other deployments

A deployment with its own scripts does the same: start from an empty database, run `yoyo apply` with the migrator role
(the baseline `100_schema_baseline_0_1_0.py` and the numbered migrations after it, in order), create the owner, import. There is nothing to mark or repair by hand.
