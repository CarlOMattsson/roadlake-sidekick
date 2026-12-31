# ADR-015: Communications: host-mediated sources, temporary source context and owner-approved delivery

- Status: Accepted (D-099, 2026-12-01). Phase 1 (matters and reply drafts, no sources, no sending) is delivered;
  phases 2a (sources) and 2b (approval and delivery) are built on this record: the tools, the room where the owner
  approves a reply, and the worker that settles attempts left without an outcome and erases sent texts. It does
  not change ADR-013. ADR-007 gained the scope `communications:deliver` with those tools; see the amendment of
  2026-12-16 for who holds it. A paired phone approves a reply through the device tools of
  [ADR-016](ADR-016-device-tool-gateway.md) and never sends. Amended 2026-12-23 (attachments, delivery mode and drafts
  at the service, D-101).
- Date: 2026-12-01
- Owners: Sidekick application maintainers

## Context

The Communications room (issue #61) holds the owner's working state of what waits on them in other services: a matter, who it waits
on, when to follow up, and a reply draft that the owner and Claude edit together. Phase 1 stores only what the owner or Claude write in
their own words and sends nothing. The next phases want three things: Claude reads Slack, Gmail or Outlook through the host's own
connectors and keeps a short excerpt next to a matter; the owner approves a reply; Claude sends it through the host's connector.

What constrains the design:

- D-046: Claude is the primary assistant platform, and Sidekick owns its data and logic. D-092 and ADR-009: one curated MCP surface, no
  conversation engine, no standalone web client. The MCP App view has `connect-src 'none'` and the direct channel is gone (D-088), so a
  view can reach the server only through the host's MCP tool-call method.
- The external-references module stores a pointer and never content, participants or tokens (`backend/src/sidekick/references/domain.py`).
- ADR-013: in the automation effect catalogue, send, delete, pay and publish are not representable.
- D-057: a terminal decision is confirmed by the owner per action. Sending is terminal and cannot be undone.
- The decision ticket (issue #53, `backend/src/sidekick/mcp/decision_ticket.py`) already proves that a decision only the owner makes
  came from the app: an HMAC over action, object id, the object's digest as shown, owner, OAuth client, a 15-minute expiry and a
  single-use nonce, handed to the view in the result's `_meta`.
- Slack's API terms (in force from 2025-10-10) forbid persistent copies, archives, indexes or long-term stores of other
  organisations' API data and allow limited, temporary handling; the real-time search API says the data must not be stored or copied.
  How these terms bind a user whose host model writes an excerpt into a self-hosted Sidekick is a legal question this record does
  not answer.
- Sidekick has no credentials for those services, cannot see what the host sends, and cannot stop the host from calling a connector.

## Decision

### 1. Sidekick never fetches and never sends

- The host is its own authorisation boundary. Sidekick builds no OAuth client for Slack, Google or Microsoft, no webhook, no server-side
  fetch and no runner. A recurring review is a ready conversation that the host runs with its connectors.
- Sidekick holds the working state, the exact approved draft and an honest outcome. What it promises: it never shows a draft as approved
  without the owner's own action in the app, and it never hands out text to send other than the approved text. What it cannot promise:
  that the host does not call a connector directly. The approval is a gate in the workflow, not a technical barrier to sending. Tool
  descriptions, the ready-conversation instruction and the user documentation say so plainly.

### 2. Durable working state and temporary source context are separate tables

- **Durable** (`communication_items`, `communication_drafts`, `communication_deliveries`, `communication_reviews`): only the owner's or
  Claude's own words, identifiers, closed codes and pointers. A matter's title is at most 120 characters, a label in Claude's own words
  and never a quotation, also for a source that is reference only. A note is a working note; the descriptions say not to paste
  message text. This cannot be checked by a machine and is not claimed to be.
- **Temporary** (`communication_source_context`): its own `UNLOGGED` table, so its content is never written to the write-ahead log.
  At most five rows per matter and 4 000 characters per row. `expires_at` is `NOT NULL`, set by the server and at most 24 hours after
  the write; no client can set it. Every read filters on `expires_at`, so a late purge leaks nothing. Rows are deleted outright (never
  through the trash) when the matter is resolved or trashed, when the owner clears them, and when they expire; a purge job in the
  existing bounded worker runs every five minutes and logs counts only.
- The temporary text never reaches: the owner export and the encrypted backup bundles (`EXCLUDED_COLLECTIONS`, never an
  `ExportSource`), `domain_events` (an event says only that context was set or cleared, with ids), idempotency results, `search`,
  `list_recent_changes`, memory (`MemoryKind` stays closed), push, Start, `poll_communications`, logs, spans, metrics, audit and the
  MCP request log. It is returned to the model by `get_communication_item` only, marked as untrusted data (D-060 still lets Claude read
  it), and the room renders it as text with its expiry time.
- The operations scripts dump the database with the table's data excluded, on every instance including the maintainer's own. A
  self-hoster who takes dumps by other means is responsible for them; the operator documentation says so.
- **Policy per source** is a closed table in code, like `PROVIDER_KINDS`: `manual` has no source; `slack`, `teams` and `other` are
  `reference_only` and cannot be changed in v1; `gmail` and `outlook` are `reference_only` unless `SIDEKICK_COMMUNICATIONS_CONTEXT`
  names them, which makes them `temporary`. A context write for a `reference_only` source is refused with a closed code. Durable
  source content is not representable in v1.
- The source of a matter is an external reference (new providers `slack` and `microsoft` in the closed provider list); the module
  keeps its rule that it stores no content.
- After a draft is sent, its body is purged 24 hours later when the matter's source is `reference_only`; the row, the outcome and
  the pointers stay. When the body is purged the stored digests of that draft and of its attempts are cleared too, because an unkeyed
  digest of a short message can confirm a guessed text. For other sources the sent body is kept.

### 3. Approval: one draft at a time, only by the owner, only in the app, bound to the digest

- The draft digest, version `v2`, is SHA-256 over canonical JSON of `["v2", body, provider, account_label, recipients, subject,
  reply_target]`. `recipients` is the list in the order the room shows it. `reply_target` is the identity of the referenced pointer
  (`kind`, `provider`, `account_ref`, `external_id`, `instance_ref`, `url`) or `null`, **not the pointer's row id**: a pointer row is
  refreshed in place by identity, so its URL can change under an unchanged id. The digest is computed, never trusted from a client,
  and clients treat it as an opaque 64-character hex string. `v1` (phase 1) stays valid for drafts that have no destination fields.
- `decide_communication_draft` is app-only (`visibility: ["app"]`), carries `com.roadlake.sidekick/ownerDecision` and not
  `anthropic/requiresUserInteraction` (see ADR-011, amendment 2026-11-23), and is refused without a valid decision ticket for
  `(action, draft id, digest)`. Its actions are `approve`, `revoke` and `reopen`. The server recomputes the digest from the current row;
  if it differs from the ticket's, the decision is refused and the room shows the current text. The ticket mechanism does not change;
  only the action names are new.
- One draft per call. There is no group approval, no batch send and no model-decided path (D-057). Unlike suggestions in ADR-013, no
  model tool can approve, at any count, and there is no auto policy; adding either needs a new record. In voice mode the owner still taps
  in the app.
- An approval is valid only while all of these hold: the draft is `approved`, `approved_digest` equals the digest of the current row, and
  at most 24 hours have passed since `approved_at`. This is checked as a computed condition wherever an approval is relied on, not only
  through state transitions. A text with a character the owner cannot see (zero-width, direction-changing, tag or control characters,
  apart from line breaks, tabs, joiners and emoji selectors) is refused when it is written and when it is approved. Any change to a field
  the digest covers clears the approval and returns the draft to `editing`. An expired approval is shown as `ready_for_review` again.
- The room shows, before the tap, the exact body, provider, account label, every recipient in full, the subject and the reply target.
  The server says whether the reply target is the matter's own thread (`is_matter_thread`): only when every field the digest covers is
  the same as in the matter's pointer, since nobody checks that a link fits its id. Any other target is shown with a warning and in full.
  Text from the model and from sources is rendered as text, links go through `openLink`. Deterministic warnings (for example a link in
  the body, or a recipient that matches none of the linked contact's addresses) may be shown; they are signals, never the control.
- In a host that drops `_meta`, the room shows that approval needs a host that supports it instead of a button that cannot work.
- Approval on the phone is not allowed until an amendment to ADR-005 adds it with the same digest binding, a paired device's grant and
  the same negative tests. The owner's decision of 2026-11-28 that a paired phone may decide suggestions does not extend to sending.

### 4. Delivery: attempts, at most one live attempt, honest outcomes, no automatic resend

- `begin_communication_delivery` needs the opt-in scope `communications:deliver` and carries `destructiveHint`. It takes one draft, the
  digest and `source_checked: true` (the model's statement that it read the source again; Sidekick cannot verify it). Under a row lock
  on the draft it checks the approval condition in section 3 and that the given digest matches, then creates the attempt. A partial
  unique index on `communication_deliveries (draft_id)` where the outcome is not `failed` makes a second live attempt impossible in the
  database, not only in code; a second session gets `ConflictError`. It returns the attempt id and the exact body, recipients,
  subject and reply target, read from the server row and not from the model's memory.
- The stored idempotency result of `begin_communication_delivery` holds ids, versions and codes only; a retry rebuilds the text from
  the draft row (the existing `replay` and `rebuild` hooks). Once the attempt is no longer pending, or the body is purged, a retry
  returns the state without text.
- `record_communication_delivery` is idempotent on the attempt id and takes `sent`, `failed` or `unknown`, an evidence level
  (`agent_reported` or `source_verified`), a pointer to the sent message and a closed error code (`declined_by_user`,
  `connector_unavailable`, `provider_error`, `timeout`, `other`). `sent` and `cancelled` are final. An attempt with no outcome after
  10 minutes becomes `delivery_unknown` (the worker sets it; reads show it from that moment, and the owner's `reopen` writes it down
  first when the worker has not).
- There is no automatic resend. From `delivery_unknown` the only way on is to check the source and report `sent` or `failed`. A
  `failed` or `delivery_unknown` draft returns to `editing` only by the owner's `reopen` in the app, and then needs a new approval. If
  Claude finds new incoming messages before it begins, it takes no attempt and returns the draft to `ready_for_review`.
- The room states what Sidekick knows: "reported by Claude" or "checked in the source". Attempt rows never hold text.
- `communications:deliver` is opt-in like `automation:run`: a default token never has it, and a token without it can triage and draft
  but never take an attempt. The recommended holder is the owner's interactive connector only. A routine's or a coding agent's
  credential should never hold it: a scheduled host task can run in auto mode with all connectors, so there the host's own send
  confirmation may not be shown.

### 5. Nothing else gets a send effect

ADR-013 stands unchanged: an automation can never send. The ready conversation for a recurring review says draft, never send. App
Tools, if adopted after their trial, change only the view and can never approve, send or write. A notification on Android carries
counts only, never names or text.

### The owner's answers (2026-12-01)

All ten questions were answered as recommended: (1) `communications:deliver` is its own opt-in scope, not granted by default; (2) an
approval is valid for 24 hours; (3) temporary content is switched on per source by a setting, otherwise every source is reference only;
the first sources are a private Gmail account (temporary) and then Slack (reference only); (4) Claude may write a title of at most 120
characters in its own words for a reference-only source, never a quotation; (5) a sent body is purged after 24 hours for
reference-only sources and kept for others; (6) the operations scripts exclude the temporary table from dumps, on every instance; (7)
the room becomes on by default after phase 2b, in the same release as its documentation; (8) Android gets reading and triage and a
count-only notification, and approval on the phone one at a time only after phase 2b has been in use for some weeks; (9) no watch app
(the phone's notification is mirrored) and no XR until a concrete need exists; (10) App Tools are decided after their trial and dropped
without loss if the per-call host confirmation hinders more than it helps. Before employer approval only synthetic and private data is
used; that rule belongs to the owner and is not enforced in code.

## What this does not guarantee

- That the host does not send through a connector without `begin_communication_delivery`, or that the text the host sent is the
  approved text. Sidekick hands out only the approved text and records what it is told.
- That a decision ticket is unforgeable by any client. It rests on the host keeping a result's `_meta` out of the model's context; the
  MCP Apps specification (2026-01-26) describes `_meta` as "not intended for model context" as guidance, not as a requirement. A client
  that exposes `_meta` to a model or a script holding the owner's token can produce a valid approval. The control there is the
  credential.
- That a ticket tells two sessions of the same kind apart. It is bound to the owner and to the kind of connection (the OAuth
  connector, a personal token, or a local stdio process), not to one personal token among several. A stdio session holds every scope
  of the rooms that are on, `communications:deliver` included, because whoever starts the process already holds the database
  credentials; do not start it for a routine or a coding agent on an instance where the room is on.
- That source text never reaches durable fields. A title, note or draft written from a source, or text the owner copies into a task or
  the journal, follows that record's rules, including memory.
- That no copy outlives 24 hours anywhere: dumps taken outside the scripts, file-system copies, deleted rows until `VACUUM` reclaims them,
  the host's own conversation history, and the payload hash of a context or draft write in the idempotency record (an unkeyed fingerprint
  that can confirm a guessed text but not recover one, pruned with the record after 30 days).

## Alternatives rejected

- **Sidekick's own integrations** (OAuth clients, webhooks, server-side fetch and send): new secrets and attack surface, the providers'
  app terms land on Sidekick, and it contradicts D-046 and ADR-009.
- **A durable mirror** of messages or persistent source summaries: against the Slack terms and the owner's 24-hour limit, and every
  copy would have to be found again in exports, events and backups.
- **A context column with a TTL on the matter:** one row with two lifetimes leaks through exports, events and idempotency results.
- **Approval a model can give**, also capped at three as for suggestions: a send is terminal and cannot be undone.
- **Group approval or batch send:** D-057.
- **Binding approval to the row version or to the reply pointer's id:** the version moves for unrelated reasons and the pointer row can
  change its URL under the same id; only a digest of what the owner saw binds the decision.
- **Automatic resend after an unknown outcome:** it risks sending twice.
- **Stored session context and reuse of the suggestions table:** a matter is not a proposed change to Sidekick; the patterns are reused
  (digests, caps per call, untrusted-text handling), the tables are not.

## Consequences

- Hard to change once data and clients exist: the digest composition and its version tag, the approval condition, the one-live-attempt
  index, the meaning of `communications:deliver`, the closed source policy with `reference_only` as default, and the split between
  durable and temporary tables. They change only by a new digest version, a new code or a new record.
- ADR-007's status line and scope list gain `communications:deliver` when phase 2b delivers it, not before; until then the name is only
  reserved.
- ADR-005 needs an amendment before the room comes to Android, and another before approval on the phone.
- Phases 2a and 2b add five tools (the contract goes from 140 to 145); one of them, `decide_communication_draft`, is hidden from
  the model.
- Operator documentation states what Sidekick cannot prevent, the dump exclusion, and the recommended holders of
  `communications:deliver`.

## Amendment 2026-12-16: the connector holds `communications:deliver` by default

With one owner, the owner's own OAuth connector holds every scope of the rooms that are on when `SIDEKICK_MCP_OAUTH_SCOPES` is
blank, `communications:deliver` included (the room must be on, as before). A list that is set still limits the session. What
this record protects does not change: Claude cannot approve its own send, because approval is the app's decision ticket and not a
scope, and the other holders of `communications:deliver` stay a choice: a personal token or a routine still gets it only when
named. The phone gets `communications:read` for Start only (ADR-005, 2026-12-16), never `deliver`.

## Amendment 2026-12-23: attachments, delivery mode and provider drafts

Accepted by the owner (D-101) and built: the server, the tools, the database, the export and the room, which shows the
attachments and the mode and declares that it does. An app without that cannot approve a `v3` draft.

### Why

An approval covered the text, the destination and the reply target, but not the files that go with them: a file could be
replaced under an unchanged text and the approval still held. A reply the owner wants to send personally, from a draft in the
mail service, had no truthful outcome, since `sent`, `failed` and `unknown` are all wrong. A refusal because of size was
recorded as `provider_error`, which hid that a smaller file would solve it.

### What does not change

Sidekick never fetches and never sends. Only the owner approves, one draft at a time, in the app. There is at most one live
attempt per draft and no automatic resend. Sidekick never stores, receives or opens a file.

### 1. Attachments are metadata

- A draft with a service holds an ordered list of at most 10 attachments: file name, media type, size in bytes and SHA-256.
  The SHA-256 may be null when the host cannot compute it, and a client never makes one up.
- A file name is one visible line of at most 255 characters. Path separators and the hidden and direction-changing
  characters that section 3 refuses in a body are refused here too, since they can disguise a file extension.
- The metadata is what the assistant states. The room shows every attachment before the tap and says that Sidekick has
  not seen the file, and without a SHA-256 also that a swap to a file of the same name and size would not be noticed.

### 2. Delivery mode

- `delivery_mode` is `send` (the default) or `provider_draft` (save a draft at the service, do not send it). The room
  names it in the approval itself: approving a provider draft does not approve sending.
- A provider draft needs the same owner approval as a send. Handing out the approved text has one path,
  `begin_communication_delivery`, and it returns the mode and the attachments with the text.
- If the host reports that a reply approved as a provider draft was sent, the report is recorded, because the outcome must be
  honest; the room says that it went beyond the approval. A reply approved to be sent may also be reported `drafted`.

### 3. Digest `v3`

- SHA-256 over canonical JSON of `["v3", body, provider, account_label, recipients, subject, reply_target, delivery_mode,
  attachments]`, where each attachment is `[file_name, media_type, size_bytes, sha256]`, in the order shown.
- `v3` is used when the draft has an attachment or its mode is `provider_draft`. Every other draft keeps `v2` (or `v1`), so its
  digest does not change and an approval given before the upgrade holds for the rest of its 24 hours.
- Any change to the attachments or the mode clears the approval. The withdrawal trace gives the file names that were added and
  removed.
- A decision ticket to approve a `v3` draft is issued only to a client that declares it can show `v3`
  (`shows_digest` on `get_communication_item` and `decide_communication_draft`). An older client gets no ticket, and its attempt
  to approve is refused like any approval without one (`app_only`). The code `client_update_required` is answered only when
  `decide_communication_draft` carries a valid ticket and no `shows_digest`. The declaration is read for that call only and
  guards against outdated clients, not dishonest ones: the ticket, which the model never receives, remains what lets only the
  owner approve.

### 4. The outcome `drafted`

- `record_communication_delivery` also takes `drafted`, with a pointer to the provider's draft, which is required. The draft's
  state becomes `provider_draft`. The attempt is live, so no second one can begin, and it does not time out. A report is still
  due within 10 minutes of `begin`; after that the attempt is `unknown`, and `drafted` needs a look in the source.
- From `drafted` the outcome becomes `sent`, or `failed` with the code `draft_discarded`, and both need `source_verified`. A
  missing draft alone proves neither: the host looks for the sent message too, and reports nothing if it cannot tell.
- `drafted_at` stays on the attempt. The room says that the text may have been changed at the provider, also after the
  reply was sent.

### 5. The error code `attachment_too_large`

A failed attempt may carry it. Nothing is retried. A smaller file is another attachment, so the owner reopens the draft and
approves it again.

### 6. Storage, retention, export and logs

- Migration 137 adds `delivery_mode`, `attachments` and the withdrawal trace of the attachments to the draft and `drafted_at`
  to the attempt, and widens the checks. It changes no row and removes no column, but widening a CHECK means dropping and
  adding it, so it is marked as a contract step. The two guard triggers cover the new fields and states. The rollback refuses
  to run while a reply has attachments or is to be left as a draft, or an attempt was `drafted`.
- File names may be stored for `reference_only` sources. For those, the attachment metadata is purged together with the body
  and the digests, 24 hours after the reply was sent or drafted. A provider draft whose text is purged can only become sent,
  or be discarded and cancelled; it is not reopened. For other sources the metadata is kept with the body.
- The owner export carries the metadata (format 19; format 18 is still read). An approval is never restored. A restored
  `drafted` attempt stays live.
- File names, sizes and hashes never reach logs, audit rows, events, idempotency results, search, memory, push or Start. The
  payload hash in the idempotency record covers them, with the limit this record already states.

### What this does not guarantee

That the file the host attached is the one that was approved, that its stated size or hash is true, or that the text at the
provider is still the approved text.

### Alternatives rejected

- **Storing or hashing the file in Sidekick:** a new store of private files, and the host would have to upload them.
- **`v3` for every draft:** it would end standing approvals at the upgrade for no gain.
- **`drafted` as a kind of `sent` or `unknown`:** one claims a reply that nobody has received, the other asks for a check that
  has nothing to settle.
- **A provider draft without approval:** the approved text would leave Sidekick by a path without the owner's decision.
- **Attachments first, delivery mode later:** both are part of the digest, so a split would need `v4` at once.

## Amendment 2026-12-30: whose turn it is is derived

A reply that had gone out stayed under "waiting on me", because `responsibility` is what the owner or Claude set and reporting an
outcome does not touch it. The queue, the inline card and Start also counted by three different rules.

### One derived rule

Every matter read carries `turn` (`me` or `them`), `turn_reason` and, with `them`, `waiting_since`. They are computed at the read
and never stored, so a corrected outcome corrects the turn. `responsibility` stays what was set. The first reason that applies
holds, and this is also the order within "me":

| Reason | Turn | When |
| --- | --- | --- |
| `delivery_unknown` | me | the last attempt at the open reply has an unknown outcome, also after it was opened again; or an attempt at a reply discarded since has one, until it is reported |
| `delivery_failed` | me | the last attempt at the open reply failed, also after it was opened again; a newer approval (the next three) says more |
| `approval_lapsed` | me | the owner's approval ran out before an attempt |
| `approval_withdrawn` | me | a change took the approval away (same rank as lapsed) |
| `approved_not_sent` | me | the approval holds and no attempt is taken: the owner has to ask for the send |
| `follow_up_overdue` | me | the follow-up day has come and no later reply answered it |
| `draft_to_review` | me | the open reply waits for review |
| `draft_at_service` | me | the reply is a draft at the service; the owner sends it there |
| `reply_sent` | them | a reply was reported or verified sent, and the matter was not given back after it |
| `set` | by `responsibility` | nothing else applies (`other` is them, everything else me) |

- A client treats a reason it does not know as `set`, so a reason can be added.
- A reply's send time is that of its attempt; for one that was saved as a draft at the service, that of the report. A follow-up
  day on or before the day of the send counts as answered; a later day asks again when it comes. An answered day is neither
  counted as due nor offered by Start, whatever else the matter waits for.
- The owner's own choice wins over a sent reply: saving `responsibility` as anything but `other` after it gives the matter back,
  also when that value already stood. Claude does the same when the other side has answered. Saving it that way moves the
  matter's `changed_at` and not its version.
- The owner's word also holds ahead of the report: said while an attempt may still turn out to have been sent, the matter stays
  the owner's when the report comes. For a reply saved as a draft at the service, what counts is what was said after it was
  saved. Claude's counts from the report of the reply, since it also names who has the matter while the reply is written and
  sent. Claude's is kept as an event of its own (`.given_me_by_assistant`).
- The room's "Open again" gives a resolved matter back by naming the side (`me` when it was `other`), and so does Claude
  opening one. The room's Undo of "resolve" opens it and names none: the matter reads as it did before.
- Discarding a reply does not settle an unknown outcome. The matter keeps `delivery_unknown` until the attempt is reported,
  and the read of the matter lists the newest such discarded draft so that it can be.
- A delivery that fails or becomes unknown after the matter was put off brings it back: it reads as `open` (its
  `deferred_until` stays) and is counted. Putting it off again after that stands. Nothing is written by the return, so it
  also holds on an instance without a worker.
- What was said of a matter is kept as an audit event (`communication_item.given_me`, `.given_them`, `.deferred`) with ids
  and no text, so no column is needed; migration 141 indexes these events, since the audit table is never purged. The owner export carries no audit events: after a restore a matter with a sent reply reads as
  waiting on them until someone gives it back.
- The server counts (`waiting_on_me`, `waiting_on_them`: open matters, not deferred) and orders the queue (the owner's turn
  first, then the others', then for information, then deferred; newest change first between equals). A matter marked for
  information whose reason is `set` or `reply_sent` is in neither count. Start's `waiting_on_me` is the same number, and its
  follow-up count leaves out the answered ones.
- A new day and an attempt timing out change turns without a write. The poll then answers `resync`: read the queue again.
- A draft whose approval ran out says so: `approval_lapsed_at`, read from the stored approval. Its state reads
  `ready_for_review`, and no attempt was taken on that approval.

Approval, delivery and idempotency rules are unchanged, and Sidekick still neither fetches nor sends anything.

### Alternatives rejected

- **Writing `responsibility = other` when an outcome is reported:** a later correction would have to undo it, and it would
  overwrite what was set.
- **A column for when the responsibility was set:** a migration for two times that the append-only audit table already holds.
- **Counting in the app:** the room and the card had drifted apart that way.

## Evidence

Phase 1: `backend/src/sidekick/communications/` (`DIGEST_VERSION = "v1"`, the caps of 10 per call and 3 model state changes),
`migrations/125_communications.py`, `docs/reference/mcp/communications.md`, the reserved scope name in `docs/reference/scopes.md`, and
the ticket in `backend/src/sidekick/mcp/decision_ticket.py`.

Phase 2a (sources, no sending): `migrations/127_communications_sources.py` (the source columns, `communication_reviews`, and
the UNLOGGED `communication_source_context` with its 24-hour CHECK), `backend/src/sidekick/communications/sources.py` (the
closed policy per source), `context_store.py`, `source_service.py` and `retention.py` (the purge the worker runs every five
minutes), `backend/src/sidekick/shared/communications_context.py` (`SIDEKICK_COMMUNICATIONS_CONTEXT`), the tools
`set_communication_context` and `record_communication_review` in `backend/src/sidekick/mcp/communication_tools.py`, the
leak test `backend/tests/integration/test_communications_context_leaks.py` over every place in section 2, and the migration,
retention and tool tests beside it. The export format is 14 and never carries the context table. The dump exclusion (`--exclude-table-data`, because `pg_dump` reads
an UNLOGGED table like any other) is in the local backup script, `deploy/selfhost/update.sh`, `tools/workctl/backupflow.py` and
`tools/workctl/drillselfhost.py`, and `backend/tests/policy/test_dump_excludes_source_context.py` fails when any `pg_dump` call in
`tools/` or `deploy/` lacks it. Reviews are granted without UPDATE: a review is written once.

Phase 2b (approval and delivery; Sidekick still sends nothing): `migrations/132_communication_deliveries.py` (the destination,
approval and attempt columns, the one-live-attempt index and the two guards),
`backend/src/sidekick/communications/delivery.py` (the approval condition, the attempt and its outcomes),
`delivery_store.py` and `delivery_service.py` (the three use cases), the tools in
`backend/src/sidekick/mcp/communication_delivery_tools.py`, and the tickets in `communication_decisions.py` beside it. The ticket's
action is the decision (`decide_communication_draft.approve`, `.revoke`, `.reopen`), and the tool carries
`com.roadlake.sidekick/decisionTicketRequired`: unlike the other decisions reserved to the owner, the app's origin mark is not accepted in place of
a ticket. The negative tests are in `backend/tests/mcp/test_communication_delivery_tools.py`: no ticket, the mark alone, a guessed,
changed, used or borrowed ticket, a replay, a text changed after it was shown, a lapsed approval, a closed matter, another client,
and no text, recipient or digest in logs, audit rows or replay records. The worker (`retention.py`, every five minutes) writes a
silent attempt down as unknown and purges a sent text. A read and a late report treat a silent attempt as unknown without it; the
text of a sent reply stays until a worker runs. The room's approval view is in `frontend/src/features/communications-app/`.

Amendment 2026-12-23: `migrations/137_communication_attachments.py`, `backend/src/sidekick/communications/domain/`
(attachments, the digest and the states), `delivery.py` and `retention.py` beside it. The tests are
`backend/tests/unit/test_communication_attachments.py`, `test_communication_provider_draft.py`,
`backend/tests/mcp/test_communication_attachment_tools.py`, `test_communication_provider_draft_tools.py` and
`backend/tests/integration/test_migration_communication_attachments.py`.
