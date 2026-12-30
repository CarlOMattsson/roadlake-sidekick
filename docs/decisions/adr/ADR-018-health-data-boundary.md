# ADR-018: Health data is a small, separate, consented store that can be deleted for good, and it never changes a plan by itself

- Status: Accepted, 2026-12-30, by the owner, with the categories and the daily questions of the same date. Proposed
  2026-12-28 for [issue #82](https://github.com/CarlOMattsson/roadlake-sidekick/issues/82) in the epic
  [#81](https://github.com/CarlOMattsson/roadlake-sidekick/issues/81) ("Health-aware days"). When accepted it extends
  ADR-005 (a Health Connect reader in the app, and queued writes that are dropped instead of kept), ADR-006 (what an
  idempotency record may hold), ADR-007 (two scopes and three device capabilities) and ADR-008 (a kind that memory never
  gets). Section 10, today's pace, does not wait for it.
- Date: 2026-12-28
- Owners: Sidekick application maintainers

## Context

The epic lets the owner choose a calmer day, informed by their own answers and, if they want, by a small nightly summary
from the watch. Nothing is stored yet. Once something is, retention, backup and deletion are hard to change, so they are
decided first. Already settled before this record: Health Connect is the first source, consent is explicit, the questions
are Sidekick's own, Claude reads health data only when the owner has chosen it, and the card carries no crisis guidance.

Facts this record rests on:

- `KNOWN` `domain_events`, `activity_entries` and `audit_events` are append-only for the runtime (ADR-006). What is written
  there cannot be deleted by the application, and the first two are part of the owner's export.
- `KNOWN` `idempotency_operations.payload_hash` is a plain SHA-256 of the request's payload
  (`backend/src/sidekick/shared/persistence/stores/base.py`). For an answer from 1 to 5 the hash gives the answer away:
  whoever has it can hash the few possible payloads and compare.
- `KNOWN` Data comes back from a copy in two ways. `restore.sh` imports one owner from an encrypted backup into an *empty*
  owner, with new ids (`backend/src/sidekick/owner_export/restore.py`). An operator can also put back a dump of the whole
  database with `pg_restore`, where no Sidekick code runs until the next start
  ([backup and restore](../../operate/backup-and-restore.md)).
- `KNOWN` Finished backups are kept 30 days and 30 files by default, and the newest five however old they are
  (`backend/src/sidekick/shared/config/backup.py`). Copies the owner has moved elsewhere are out of Sidekick's reach.
- `KNOWN` An app reads other apps' Health Connect records from at most 30 days before its first permission, unless it asks for
  the history permission ([read data](https://developer.android.com/health-and-fitness/health-connect/read-data)). A
  deletion in Health Connect reaches the reader as a record id only, and an unused changes token expires within 30 days
  ([synchronize data](https://developer.android.com/health-and-fitness/health-connect/sync-data)).
- `KNOWN` The check-in domain exists without storage (`backend/src/sidekick/checkins/domain/`): versioned questions, consent
  text version 1 with a second, separate switch for Claude, and trends computed on read.

## Decision

### 1. What counts as health data

**Decision.** A closed set of categories, each with its own switch, deletion and retention:

| Category | What it is | Group |
| --- | --- | --- |
| `sleep`, `resting_heart_rate`, `hrv` | Read through Health Connect: the night | Measured |
| `steps`, `distance`, `active_minutes`, `exercise` | Read through Health Connect: movement during the day | Measured |
| `google_scores` | The finished scores the owner types in or confirms from a screenshot (#90) | Owner-supplied |
| `check_ins` | The owner's answers to the daily questions and to the four questions | Own answers |
| `pace_history` | Which pace the owner chose on past days (#89) | Own answers |

A derived value (an average, a comparison, a pattern) belongs to every category it was computed from and is computed when
it is read, never stored. **Today's pace is not in the table**: it is a setting for the day under section 10. It becomes
health data when a history of it is kept.

**Movement.** `active_minutes` is Health Connect's activity intensity where the phone has it, otherwise the length of the
recorded exercise sessions, and a closed code says which: the two are never mixed in one comparison. `exercise` is the
number of sessions, their total minutes and their kinds from a short closed list (walk, run, cycle, strength, swim, other):
no route, title, note or time of day. Left out because no feature needs them: weight, body fat, blood values, temperature,
breathing rate, periods, food, routes and continuous heart rate.

**The daily questions.** Besides the four questions the owner can be asked two short pairs a day, each item answered with one
tap from 1 to 5 with every step labelled: in the *morning* how they slept and how energetic they feel, in the *evening* how
the day has been overall and how stressed they have felt. A midday pair is off until they choose it. General wellbeing and
energy are asked apart, because one question about both cannot be read afterwards. Any item can be skipped, and one is enough.

- The questions are versioned data, and an answer keeps the version it was given to. Answers to different versions are not
  put in one comparison. They are Sidekick's own wording, not a validated scale, and the app does not claim otherwise.
- The phone asks with a notification of its own that carries only the question, never an earlier answer; it is scheduled on
  the phone, so nothing is sent through a push service. It disappears after at most three hours, is not repeated, and is
  never called missed. After three days without an answer only the evening pair is asked, after seven more nothing is,
  until the owner turns it on again.
- In the morning the app shows last night's measured sleep after the question is answered, skipped or gone, so that the
  number does not colour the answer.
- A row holds the day and the part of the day (morning, midday, evening), not the time.
- Nothing that reads as a pattern is shown before there are 60 days with both values, and then with its sample size (#89).

**Why.** A comparison with the owner's average reveals the same thing as the numbers behind it, and a stored derivative is
the copy that survives a deletion. A closed set makes "delete my sleep" and every test below finite.

**Rejected.** One category "health" (deleting sleep would take the answers too). Treating own answers as ordinary notes
(they say more about a person than a step count). Storing averages for speed (at most 365 small rows per category).

### 2. Granularity and what stays on the phone

**Decision.** The server holds at most one row per owner, category and calendar day, and one per check-in (at most one
daily pair per part of the day). A row holds the
day (for sleep, the day the owner woke up, in the owner's time zone), the value, a closed code for what it means (recorded
session or determined time asleep), the source app, when the phone read it and when the server stored it. It holds no
bedtime or wake-up time, stages, samples, naps, Health Connect record ids or free text. A missing value is absent, never
zero. Raw records stay in Health Connect: the app reads them, computes the summary in memory and keeps only the last
summary per category and a sealed upload queue, both in the no-backup directory under a Keystore key as in ADR-005.

**Why.** One sentence on Start and a lighter plan need one number per night. Bedtimes and stages would add a record of the
owner's habits that no feature in the epic uses, and detail that was never sent needs no deletion.

**Rejected.** Raw records or stages on the server "in case we need them". Health Connect record ids as keys (they tie the
server to raw records; the phone instead recomputes the last 30 days and replaces what changed). Reading history before
the day of consent: collection starts that day, and a later back-fill needs its own explicit choice.

### 3. Storage and retention

**Decision.** Health tables of their own, owner-scoped, with no foreign key to or from tasks, projects, journal or events.
The runtime role holds `DELETE` on them, and a deletion is a real one: no trash, no tombstoned row, no version history. Every
category is kept for 365 days counted from its day and then removed. Every read also filters on 365 days, so an instance
without a running worker shows nothing older. Health storage lives in contexts of its own, `sidekick.health` and
`sidekick.checkins`; a package rule forbids every other feature to import their storage.

**Why.** Separate tables are what make "delete all of it, and nothing else" one statement that can be proven. A year covers
the seasons and is what the existing trend window assumes (`SERIES_MAX_DAYS`); a quarter is too short to compare anything.

**Rejected.** Columns on tasks or journal entries (deletion would edit the owner's work). The trash (30 more days of data the
owner asked to be rid of). 90 days. No limit: nothing in the epic reads a second year, and a limit can be lengthened later
while data that was kept cannot be un-kept.

### 4. Consent, pause and withdrawal

**Decision.** Four purposes, asked separately, each off until the owner says yes to a versioned text: *read on the phone*
(per data type, with Android's own permission), *store on the server* (per category), *let Claude read* (one answer for
measured data and scores, one for own answers) and *compare with task data* (#89). A changed meaning raises the version and
asks again. Every yes gets a random `consent_id`, held by the server and by the one phone that supplies the category.

- **Pause** stops reading and uploading; what is stored stays and ages out.
- **Withdraw** storage deletes the category on the server in the same transaction. Withdrawing *let Claude read* or *compare*
  ends that use at once and deletes nothing, because no result of it is stored.
- **Revoked in Android** stops reading. The app says so and offers pause or withdrawal; it does not guess that a permission
  Android may have removed by itself means "delete".
- **Deleted in the source app** removes that day from Sidekick only when the phone can tell a deletion from a gap: the
  permissions the day was built on are still granted, the read was complete, and the same app still has other days. If all
  of an app's data is gone, or the app is, the days stay in Sidekick until the owner deletes them there or the 365 days
  have passed. A missing value alone is never taken as a wish to delete.
- Only the owner's own tap grants a consent or deletes a category: on the phone, or in the MCP App through an app-only tool
  with a decision ticket. Claude cannot grant itself access.

**Why.** Reading, storing, sharing with a model provider and combining with work are different things to agree to, and the
owner may want one without the next. The random id, unlike a counter, can never repeat after a restore, which is what
section 5 needs. Withdrawal deletes because data without its purpose has no reason to stay.

**Rejected.** One switch for everything. Treating Android's permission as consent to store. Keeping data after withdrawal
until it ages out. A numbered consent generation (a restored database would hand out the same numbers again).

### 5. Pending jobs cannot bring data back

**Decision.** Every upload carries the `consent_id` it was read under. The server locks the category's consent row, checks
that the consent stands and the id matches, and writes, all in one transaction. Withdrawal and deletion take the same lock,
delete the rows and end the id; a deletion that keeps collecting issues a new one.

| What is under way | What happens |
| --- | --- |
| An upload that commits just before the withdrawal | The withdrawal waits for the lock and then deletes the row. |
| An upload that arrives after it, or was queued on the phone | Refused with `consent_changed`, and the phone **drops** it. This is an exception to ADR-005, where a refused write is kept for the owner to see. |
| A retry whose first attempt was recorded | Answers with the category and day only; it writes nothing. |
| Two uploads for one day, out of order | The later reading on the phone wins; the earlier is ignored. |
| A withdrawal made offline | The phone stops reading, cancels its background work and erases its queue key and file at once, then repeats the request until the server confirms. Until then the app says that the server has not deleted yet. |
| Another phone, or one whose pairing was revoked | Refused: the id belongs to one device. |
| A backup that started before the deletion | Its file contains the data; section 6 removes it when that file is restored. |

**Why.** A check before the write is not enough: the withdrawal can land between them. The lock makes the order definite, and
the id turns "is this still allowed?" into an equality that no late job can satisfy.

**Rejected.** Cancelling jobs only (one already sent cannot be cancelled). Comparing timestamps from the phone (its clock can
be wrong). Keeping refused uploads as failed items (that would keep the values the owner just withdrew).

### 6. Backup, export and a restore that does not revive

**Decision.** Health data and its consents are in the encrypted owner backup and in the owner's export, as collections of
their own. An export can leave them out (`--without-health`), for a file the owner means to show someone. A database dump
that a Sidekick script writes *unencrypted* leaves out the rows of the health tables, checked by the test that already guards
the communications source text (`backend/tests/policy/test_dump_excludes_source_context.py`); an encrypted dump has them.

A restore is kept from reviving data by a **deletion record outside the database** and by **not trusting restored consent**:

1. *The record.* Each deletion and withdrawal by the owner, and each day removed because it disappeared at the source, adds an
   entry in the transaction that deletes: sequence number, owner, category, optionally one day, and the cut-off, the server's
   time of the deletion. It holds no value. A pause or a resume takes a sequence number of its own, and the record says which
   consents are paused. The same entries are then written to a **guard file** in the state
   directory, outside the database and with a random instance id; a failed write is retried and shown to the owner until it
   succeeds. The backup worker puts a copy, sealed with the backup key, beside the backup files, and the off-site copy takes it
   along. The copy carries the instance id in its name and gathers the database's entries, the guard file's and those of the
   same instance's earlier copy, so it gives up none, and no installation overwrites another's. A copy never stops a backup:
   one that cannot be read is renamed and kept. An import applies every copy it can read and names the others. An entry is
   dropped after 366 days, when retention has made it moot.
   Only the API keeps the guard: it alone creates its row, applies entries from the file and holds data for good, and only
   with a state directory it can read and write. A local MCP server or a worker may see another directory; when the file it
   sees does not answer for the database, it refuses health data for itself and writes nothing. Turning Claude's access off is
   the one exception, since it only takes access away.
2. *The rule.* A restored row is dropped if it is past 365 days or was stored at or before a cut-off for its category (and
   day). Entries work on category and time, not on ids, because an import gives every row a new id.
3. *Restored consent is not consent.* After an import, and whenever the API at its start finds health data but no guard file
   that belongs to the same instance, all of it is **held**: in the tables, but not readable by the phone, Claude or any
   feature, and no upload is accepted. The owner gets one question with the newest date in the data, the categories and the
   number of rows: keep and turn on again, or delete. Until it is answered the data stays held and keeps ageing out. A withdrawal is accepted also then: it deletes, and
   keeping does not bring it back.

| What was restored | What happens |
| --- | --- |
| A backup taken after the deletion | The data is not in it. |
| An older backup, imported on the same machine | The live guard file has the entry; the rows are dropped before the import commits. Then held. |
| An older whole-database dump put back on the same machine | At start the guard file has a higher sequence than the database, so the missing entries are applied before the server answers. Pauses newer than the dump are set again. With equal sequences nothing was deleted or paused since the dump. Either way no question is needed. |
| A backup imported on a new machine | The entries of the sealed copy are applied if it is there. It may be older than the last deletion, so the data is held and the owner is asked. |
| A database dump on a new machine together with a copy of the old state directory | The guard file carries the same instance id, so the server cannot tell this from the same machine: newer entries are applied and nothing is held. A deletion made after the directory was copied comes back, unless a phone has seen it. Without the guard file the data is held. |
| The database and the state directory from the same old moment (a disk or VM image) | They agree, so the server alone cannot tell. The phone sends the highest sequence it has seen; if that is higher, the data is held. Without a phone this case is not caught. |

A neutral copy (`SIDEKICK_NEUTRAL_COPY`) keeps health data held for as long as it is neutral.

**Why.** A restore should give back a complete instance, so the data belongs in the backup. But a copy cannot know what was
deleted after it was made; that knowledge must live outside it. Where even that is missing, asking once is honest and
showing the data is not. The cost for the owner is one question after a restore, a rare event.

**Rejected.**

- *Leaving health data out of backups.* Revival becomes impossible, but a lost disk takes a year of answers with it, and Health
  Connect can give back only the last 30 days of measurements and none of the answers.
- *Editing old backups when something is deleted.* It rewrites files whose value is that they are verified and unchanged, and it
  cannot reach copies elsewhere.
- *A key per category, thrown away on deletion*, which would make the data in old copies unreadable too. It is the only option
  that does, but the key must then live outside every backup, and a lost machine takes the health history with it. It can be
  added later in front of the same tables, and is the thing to reconsider if deletion from old copies becomes a requirement.
- *A deletion record only in the database.* It is rolled back together with the data.

### 7. Who reads it

**Decision.** The phone, and Claude over MCP when the owner has said yes to that.

- MCP: `health:read` and `health:write`, ordinary scopes in ADR-007's sense, so the owner's connector holds them without an extra
  step. A scope is not the consent: without the consent every health tool answers `not_shared`, without saying whether data exists.
  Claude gets a bounded range of daily summaries, answers and trends. With consent, Claude may also record a check-in the
  owner dictates.
- The MCP surface counts as one reader: the host, its model and the app views drawn in it. With the consent off, those views
  show the switch and nothing else, and check-ins are made on the phone.
- Device: `companion:health:read`, `companion:health:write` and `companion:health:erase`, in the `app` preset. The watch preset
  holds none, and no watch route returns a health value.
- Never: automations, the server's own AI steps, webhooks and their providers. No such actor is given a health scope, and no
  prompt the server builds contains a health value.

- **A work installation has none of it by default.** One setting turns the health features on for an instance: on in an
  ordinary installation (each purpose still waits for its own consent), off in the work profile
  ([work laptop](../../start/work-laptop.md)). Off means that no room, line, question, tool, scope or route is offered, and
  existing data is held, not deleted. Data never moves between a private and a work instance, and a phone paired to both
  sends health data only to the one that gave the consent.

**Why.** Talking about the day with full context is a large part of the point, and D-060 already lets Claude read what the
owner has given it. But what Claude reads leaves for the model provider and may stay in the host's history, where Sidekick
can delete nothing. That is a separate decision from storing a number on one's own server.

**Rejected.** Keeping it from Claude entirely (removes the main use, for owners who want it). Access through the scope alone,
as for tasks (goes against the earlier choice and against section 11). Giving Claude only words like "shorter than usual"
(the number is what makes a conversation accurate; an owner who does not want to share it leaves the switch off).

### 8. Where it must never appear, and how that is proven

**Decision.** A health value, an answer or a pace never reaches these places:

| Place | How it is kept out |
| --- | --- |
| Logs of the server, the workers, uvicorn and libraries; PostgreSQL's log | Log calls take closed codes and counts; the existing PostgreSQL settings keep parameters out. |
| Spans and metrics | The span allowlist. No label says why something was held back or suggested. |
| `domain_events`, `activity_entries`, recent changes | Health writes never append there. The runtime could not delete it again. |
| `audit_events` | Consent, withdrawal, deletion and restore answers only, with the category. No day, no value, and no row per upload or answer. |
| `idempotency_operations` | The record holds category, day and `consent_id`. The payload given to the hash holds **no value and no digest of one, keyed or not**; a changed value is a new key. A reused key therefore answers with the stored record instead of being detected as misuse. |
| Error answers, also 422 | A field name and a closed code, never the input. |
| Push messages, notifications, the lock screen, the widget, the watch | No field for it. A held reminder (#88) is not announced. |
| Search, derived memory, the library folder, automation reports, model prompts from the server | Not among their sources. |
| Task, project and journal text | Sidekick never copies a value there. What the owner writes themselves is their text and follows its own rules. |
| Android's log, crash output, the web layer's storage, a shared screenshot | The adapter logs closed codes; the web layer keeps values in memory only; the screenshot of #90 is deleted after reading and never uploaded. |
| A file made for support | None exists. If one is added, health collections are left out. |

**The proof.** Searching logs for a planted value does not work for an answer that is "3". The tests therefore run the **same
scenario twice with different values** (grant, upload, correct, answer, choose a pace, fail validation, read, pause, withdraw,
delete, retry), with the same clock, ids and keys, and compare everything captured. All log records, spans, metrics, push
payloads, error bodies and memory documents, and *every table in the schema except the health tables*, must be identical. The
tables come from the database's own catalogue, so a table added next year is covered on the day it is added. A planted,
unmistakable value is searched for as well, which gives a readable failure. The phone has the same pair of runs over its log,
the widget state, notifications and web storage.

**Why.** Append-only and pruned-later places are where a deletion silently fails. A test that compares two runs states the
real requirement, that nobody can learn the value from these places, and it catches what a text search cannot: a hash, a
length, a label or an extra row.

**Rejected.** Redaction filters (they must know every form of the value). A keyed digest for the idempotency record (safe
without the key, but it makes the comparison impossible for a small gain). Search for planted values alone.

### 9. No automatic effect, no derived memory, and what the words may say

**No automatic effect. Decision.** Health data may order suggestions on a screen the owner has opened, or put a question
there. It never creates, changes, completes, moves or hides a task, date or reminder. Each change is the owner's confirmation of that
one change through the ordinary use case, and its history says that a date changed, not why. The health contexts import no
write of another feature; the ranking and the reminders receive the chosen pace, never a measurement. **Why.** The watch is
sometimes wrong and the owner knows things it does not. **Rejected.** An opt-in rule "after a short night, move heavy tasks",
also as an automation: ADR-013's approvals are not enough for a trigger the owner cannot see or correct.

**Derived memory. Decision.** No, and there is no switch for it. The memory documents have no kind or field for health data
(ADR-008), and none is added; turning this on later is an amendment. **Why.** Memory extracts statements with a model and keeps
them in a separate store with its own archive, so "the owner sleeps badly before deadlines" could outlive the numbers, the
consent and section 6. Claude can read the summaries when they matter. **Rejected.** A switch now, off by default, as #47 and
#48 allowed for: it would promise a deletion that cannot be proven. An owner who writes about sleep in the journal has
written a journal entry, and the journal's memory switch decides.

**Intended purpose. Decision.** *These features support personal reflection and planning. They are not intended to diagnose,
prevent, monitor or treat any condition.* No total, grade or Sidekick score, no judgement of what a value means, and no crisis
guidance on the card. The statement is shown with the consent and in the user guide.

| Acceptable | Not acceptable |
| --- | --- |
| "Recorded sleep last night: 5 h 40 min. Your average for the last 14 recorded nights: 6 h 50 min." | "You slept badly." "You need rest." |
| "Shorter than your own average. Choose a calmer pace today?" | "We made today calmer because of your sleep." |
| "No sleep recorded for last night." | "0 h of sleep." "You forgot your watch." |
| "Your answers on stress were higher in the last four check-ins than in the four before." | "Your stress is worrying." "Signs of burnout." |

**Why.** Descriptive wording is true whatever the cause, and it keeps the features to what they were made for. **Rejected.**
Thresholds from general norms (a judgement about health by another name). Leaving the wording to each issue.

### 10. Today's pace may be built before this record is accepted

**Decision.** Yes. #84 can be built, delivered and used now, because calmer, as usual or extra energy is a choice about the plan, not a
measurement, and it is replaced every day. The condition is minimal storage:

- **One row per owner, only for today**: the owner's calendar day, the choice, a version. A new choice overwrites it. A row for an
  earlier day counts as "as usual" in every read and is deleted by the next read or write that meets it, or by a worker.
- **No history anywhere.** It is not exported, and every database dump leaves out its rows, encrypted or not, since hourly dumps would
  be a history. It is named in the export's list of what is excluded. After a restore the day is "as usual".
- **The places in section 8 apply from the first day**, the idempotency rule included, with the two-run test for this one value.
- **Nothing is inferred.** No measurement, answer or reason is stored with it, and Sidekick never sets it.
- It uses the scopes and capabilities of Start, needs no consent text, and is cleared with a tap. Claude reads and sets it like
  other state of the day.

If this record is changed or refused, dropping one table undoes everything. A **history** of the pace is `pace_history`,
health data under all the sections above, and is not kept until this record is accepted and the owner has agreed to it. The
patterns of #89 therefore have no pace for days before that.

**Rejected.** Waiting (the centre of the epic needs no health data). Keeping the past choices now "since they are harmless":
a year of calmer days is a health diary. Storing it on the phone only (Claude and Start would then disagree).

### 11. Platform terms, checked 2026-12-28

Read on this date, in English: [Permissions and APIs that Access Sensitive
Information](https://support.google.com/googleplay/android-developer/answer/16558241?hl=en) (the Health Connect section; the
section carries no date), [Android Health Permissions: Guidance and
FAQs](https://support.google.com/googleplay/android-developer/answer/12991134?hl=en) (undated), [Health Content and
Services](https://support.google.com/googleplay/android-developer/answer/16679511?hl=en) (undated) and [Publish your health
app](https://developer.android.com/health-and-fitness/health-connect/declare-access) (updated 2026-03-10). This is a reading
by the maintainers, not legal advice.

| Question | What the pages say | What we take from it |
| --- | --- | --- |
| Do they apply to Sidekick? | The requirements are for "Apps distributed through Google Play". Sidekick's APK is not (ADR-005). | `KNOWN` as text. Whether other terms bind an app installed another way is `OPEN`. We design to them anyway, so that a store listing stays possible. |
| Is the use acceptable? | Fitness and wellness are approved uses, and letting users journal and analyse sleep and mental well-being is named. | `ASSUMED` to fit; Google decides in its declaration review. |
| May it go to the owner's own server? | Not mentioned. Transfers to "third parties" are limited; apps that sync between "incompatible devices or platforms" are ruled out without a definition. | `ASSUMED` acceptable: the owner sends their own data to a server they run, after disclosure and consent. |
| May an AI assistant see it? | Assistants as recipients are not mentioned. The policy allows transfer to third parties "with explicit user consent", but then lists purposes (security, law, mergers) and prohibits all other transfers. The FAQ prohibits sharing "without explicit, informed user consent". | `OPEN`. Consent is either enough by itself or only for those purposes. The FAQ and the policy's own summary point to the first reading; the policy text can be read as the second. |
| What else would a listing need? | A declaration per data type, a privacy policy that is also in the app, disclosure before the request, encryption in transit and at rest, a "not a medical device" text in the listing, and a reminder to consult a professional. | Not needed today. Sidekick does not encrypt the database itself; disk encryption is the operator's, and the guide says so. The reminder can stand in the listing and the consent text, so the card stays without guidance. |

**Decision.** Measured data may be shown to Claude in the APK distributed today, after the separate consent of section 4 that names
the model provider as the recipient. Two brakes: an operator setting turns off the measured categories on MCP whatever the
consent says, and a build for Google Play does not offer that consent until Google has answered. Both touch the measured
categories only. Check-in answers, the pace and scores the owner types do not come from Health Connect and stay readable. The check is
repeated before a store listing and whenever a data type is added.

**Why.** The terms do not clearly forbid it and do not clearly allow it. The owner sharing their own data with an assistant they
chose is what the consent text can describe exactly, and one setting is enough to retreat. **Rejected.** Reading silence as
permission, without the brakes. Withholding measured data from Claude everywhere on the strictest reading of rules written for
another way of distribution. Routing it as "the owner's own answer" to get around the question.

## Requirements the issues build against

| Id | Requirement | Section | Issue |
| --- | --- | --- | --- |
| HD-01 | The two-run comparison of section 8 passes over every sink and every table but the health tables; it is shown to fail on a planted leak in a log, a hash and a label. | 8 | #84 (pace), #83, #86, #90 |
| HD-02 | One row per category and day; a type has no field for stages, times of day or record ids; a missing value is absent. | 2 | #85, #86 |
| HD-03 | Every purpose is off by default, asks for the current text version, and is granted only by the owner's tap; a model-visible tool cannot grant or delete. | 4 | #83, #85, #86, #89 |
| HD-04 | Withdrawal against a simultaneous upload, in both orders on a real database, leaves no row; each line of the table in section 5 has a test. | 5 | #83, #86 |
| HD-05 | Deleting one category leaves every other table unchanged, and the guard file has the entry. | 3, 6 | #83, #86 |
| HD-06 | Each line of the restore table has a test: export and import with new ids, `pg_restore` of an older dump, a missing, older and foreign guard file, a phone that has seen more. Held data is unreadable on every surface. | 6 | #83, #86 |
| HD-07 | An unencrypted dump has no health rows, and no dump or export has today's pace. | 6, 10 | #84, #83 |
| HD-08 | Nothing older than 365 days is readable without a worker, or restored. | 3, 6 | #83, #86 |
| HD-09 | Without the capability, for another owner, with a watch credential or an automation's actor: refused. Without consent: `not_shared`. | 7 | #83, #86 |
| HD-10 | No health context imports a write of another feature, and only the pace reaches ranking and reminders. | 9 | #84, #87, #88 |
| HD-11 | Memory documents cannot hold health data; a derived result disappears with either of its inputs. | 1, 9 | #83, #89 |
| HD-12 | The brake for measured data hides exactly the measured categories from MCP. | 11 | #86 |
| HD-13 | The app works as before without Health Connect. | Context | #85 |

## What this does not guarantee

- That deleted data is gone from backup files already written. It is there until they are pruned (30 days by default, longer for
  the newest five and for copies made elsewhere), and someone with the file and the key can read it. What is promised is that
  Sidekick does not bring it back into use. The consent text says so.
- That a disk image of database and state directory together is recognised as old without the phone.
- That the bytes are gone from the disk at once. PostgreSQL frees the space and reuses it later.
- That what Claude has read disappears from the host's history or from the host's own memory, or that a model never writes a
  value into a task or a journal entry. Tool descriptions ask it not to; nothing can enforce it.
- That Health Connect, Google Health or the watch forget anything. Deleting in Sidekick deletes only there.
- That an installation run for others meets the law where it is run. This record describes principles, not compliance.

## Consequences

- Hard to change later: the promise that a restore does not revive (it needs the guard file from the first stored row), the
  granularity (detail never sent cannot be recovered), the text of a consent already given, the names of categories, scopes
  and capabilities, and the absence of any history of the pace before acceptance. Easy to change: retention upwards, more
  categories, the key per category, and Claude's access in either direction.
- The guard file, the import rule and the held state are built with the first health table (#83), not with #86. #83 becomes
  larger, and #86 smaller.
- `CONSENT_STATEMENTS` in the check-in domain changes meaning: the statement about erased answers gains what a restore does,
  and retention is added, so `CONSENT_VERSION` becomes 2 before anyone has accepted version 1.
- Scripts that write unencrypted dumps must encrypt them, or an instance restored from such a dump comes back without health data.
- On acceptance ADR-005, ADR-006, ADR-007 and ADR-008 get pointers to this record, and the decision log its entry.

## Open and assumed

- `OPEN` Whether consent alone permits showing measured data to an assistant (section 11). Settled by an answer from Google or by
  the declaration review; needed before a Play build, not before #86.
- `OPEN` That Android grants Health Connect permissions to the APK as it is installed from the release page. Recorded on a
  physical phone in #85, before anything else there.
- `OPEN` The app supports Android 7 (`minSdkVersion` 24), Health Connect needs Android 9 with Google Play services
  ([availability](https://developer.android.com/health-and-fitness/health-connect/availability)), and the client library has
  its own lowest version. #85 decides how the build handles that, and confirms that the library brings no Google Play
  services dependency into the app (ADR-005).
- `ASSUMED` 365 days for every category, and 30 days as the span the phone recomputes. Changing them needs no new record.

## Evidence

- `backend/src/sidekick/checkins/domain/consent.py`, `backend/src/sidekick/checkins/domain/trend.py`
- `backend/src/sidekick/owner_export/catalogue.py` (the closed export catalogue and its exclusions),
  `backend/src/sidekick/owner_export/restore.py`, `backend/src/sidekick/owner_export/restore_remap.py`
- `backend/src/sidekick/backup/bundle.py`, `backend/src/sidekick/backup/importer.py`, `backend/src/sidekick/backup/worker.py`
- `backend/src/sidekick/shared/persistence/stores/base.py`, `backend/src/sidekick/shared/persistence/models/audit.py`
- `backend/src/sidekick/memory/domain.py`, `backend/src/sidekick/shared/config/neutral.py`
- `backend/tests/policy/test_dump_excludes_source_context.py`, `backend/tests/policy/test_postgres_log_hardening.py`
- `deploy/selfhost/compose.yaml` (the `state` volume), `deploy/selfhost/offsite.py`, `deploy/selfhost/restore.sh`
