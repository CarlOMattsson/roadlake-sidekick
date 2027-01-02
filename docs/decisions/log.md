# Decision log

This is the public log of the product and architecture decisions that the code, tests and documents in this
repository refer to, for example as `D-083`. It is deliberately short. It is a summary, not a transcript: each
entry says what was decided and why, and the code and the [ADRs](adr/) are the maintained truth when they
differ. Decision IDs are stable and never reused. A decision that has been replaced
moves to the [archive](archive.md) and keeps its ID and its status there.

Status words: **Accepted** (in force), **Delivered** (built), **Superseded** (replaced; the entry names by
what, and lives in the archive), **Amended** (still in force but changed in part). Decisions were taken by the maintainer.

## Index

Replaced decisions (D-036, D-051, D-056, D-085, D-086) are in the [archive](archive.md).

| ID | Decision |
| --- | --- |
| D-004 | [One set of use cases for HTTP and MCP](#d-004---one-set-of-use-cases-for-http-and-mcp) |
| D-005 | [MCP tools are curated contracts](#d-005---mcp-tools-are-curated-contracts) |
| D-008 | [Tags and typed relationships are separate](#d-008---tags-and-typed-relationships-are-separate) |
| D-009 | [AI effects are bounded, and derived text is reviewed](#d-009---ai-effects-are-bounded-and-derived-text-is-reviewed) |
| D-013 | [Ingress and database share the self-host Compose project and observability stays outside it](#d-013---ingress-and-database-share-the-self-host-compose-project-and-observability-stays-outside-it) |
| D-031 | [Archive and trash are different; permanent removal is not an MCP tool](#d-031---archive-and-trash-are-different-permanent-removal-is-not-an-mcp-tool) |
| D-046 | [Claude is the primary assistant; Sidekick owns its data](#d-046---claude-is-the-primary-assistant-sidekick-owns-its-data) |
| D-052 | [No own product frontend; product UI is MCP Apps](#d-052---no-own-product-frontend-product-ui-is-mcp-apps) |
| D-053 | [Delivery follows MCP Apps coverage](#d-053---delivery-follows-mcp-apps-coverage) |
| D-054 | [Self-hosting is a product requirement](#d-054---self-hosting-is-a-product-requirement) |
| D-055 | [Commerce stays separate from product content](#d-055---commerce-stays-separate-from-product-content) |
| D-057 | [Small changes directly; destructive operations always confirmed](#d-057---small-changes-directly-destructive-operations-always-confirmed) |
| D-058 | [Tool replies carry the result JSON](#d-058---tool-replies-carry-the-result-json) |
| D-060 | [The host model may read the owner's own content](#d-060---the-host-model-may-read-the-owners-own-content) |
| D-061 | [Optional domain accent colour](#d-061---optional-domain-accent-colour) |
| D-062 | [Claude may move records to the trash after an explicit yes](#d-062---claude-may-move-records-to-the-trash-after-an-explicit-yes) |
| D-063 | [Owner time zone](#d-063---owner-time-zone) |
| D-064 | [Proposal and revert tools removed from MCP](#d-064---proposal-and-revert-tools-removed-from-mcp) |
| D-065 | [Claude writes the daily journal summary](#d-065---claude-writes-the-daily-journal-summary) |
| D-066 | [Claude may edit an existing journal entry](#d-066---claude-may-edit-an-existing-journal-entry) |
| D-067 | [Saved work views are app-only for now](#d-067---saved-work-views-are-app-only-for-now) |
| D-068 | [Shopping items can be trashed](#d-068---shopping-items-can-be-trashed) |
| D-072 | [Voice mode works through MCP](#d-072---voice-mode-works-through-mcp) |
| D-075 | [Official Android app as second surface](#d-075---official-android-app-as-second-surface) |
| D-076 | [AI-first: manual controls may be retired](#d-076---ai-first-manual-controls-may-be-retired) |
| D-077 | [Companion device token lifetime](#d-077---companion-device-token-lifetime) |
| D-078 | [Push through UnifiedPush](#d-078---push-through-unifiedpush) |
| D-079 | [Lock-screen reminders follow the phone](#d-079---lock-screen-reminders-follow-the-phone) |
| D-080 | [Own ntfy server is the intended push server](#d-080---own-ntfy-server-is-the-intended-push-server) |
| D-081 | [Offline license keys](#d-081---offline-license-keys) |
| D-082 | [Remove the old web shell](#d-082---remove-the-old-web-shell) |
| D-083 | [License: Roadlake Sidekick Source Available License](#d-083---license-roadlake-sidekick-source-available-license) |
| D-084 | [Remove the old chat engine](#d-084---remove-the-old-chat-engine) |
| D-088 | [Experimental voice entrance and direct probe removed](#d-088---experimental-voice-entrance-and-direct-probe-removed) |
| D-089 | [Persistence is PostgreSQL behind least-privilege roles](#d-089---persistence-is-postgresql-behind-least-privilege-roles) |
| D-090 | [Credentials are keyed digests; scopes are enforced in the use cases](#d-090---credentials-are-keyed-digests-scopes-are-enforced-in-the-use-cases) |
| D-091 | [Memory is derived and optional](#d-091---memory-is-derived-and-optional) |
| D-092 | [One curated public MCP surface](#d-092---one-curated-public-mcp-surface) |
| D-093 | [One error tree rooted at SidekickError](#d-093---one-error-tree-rooted-at-sidekickerror) |
| D-095 | [The Android app can create and edit](#d-095---the-android-app-can-create-and-edit) |
| D-096 | [AI-delegated steps](#d-096---ai-delegated-steps) |
| D-097 | [The server runs approved AI steps](#d-097---the-server-runs-approved-ai-steps) |
| D-098 | [Automations, suggestions and journal photos](#d-098---automations-suggestions-and-journal-photos) |
| D-099 | [Communications: the host sends, the owner approves](#d-099---communications-the-host-sends-the-owner-approves) |
| D-100 | [Priorities: one board, three tiers](#d-100---priorities-one-board-three-tiers) |
| D-101 | [Communications: the approval covers attachments and delivery mode](#d-101---communications-the-approval-covers-attachments-and-delivery-mode) |
| D-102 | [Health data: a separate, consented store](#d-102---health-data-a-separate-consented-store) |
| D-103 | [An optional browser workspace](#d-103---an-optional-browser-workspace) |

### D-004 - One set of use cases for HTTP and MCP

Status: Accepted.
FastAPI routes and FastMCP tools call the same application use cases. An MCP handler never calls Sidekick's own
HTTP API. Why: one place for business rules, authorization and idempotency, so the two surfaces cannot drift.

### D-005 - MCP tools are curated contracts

Status: Accepted.
Each MCP tool has an explicit schema, annotations, bounded output, authorization and durable idempotency for
writes. There are no tools generated from routes and no generic "execute" or "query" tools. Why: a model
should see a small, reviewable and stable surface rather than the whole API.

### D-008 - Tags and typed relationships are separate

Status: Accepted.
Tags are a flat vocabulary; semantic relationships between records are typed and enforced by PostgreSQL
integrity. There is no arbitrary polymorphic string/ID graph and no graph database. Why: referential
integrity and simple queries beat a generic graph.

### D-009 - AI effects are bounded, and derived text is reviewed

Status: Amended. The generic propose, review, commit flow was removed with the chat engine (D-064, D-084).
Today MCP tools are direct commands: the server checks owner, scope, observed version and idempotency on every
call, and a model never owns the actor, the permissions or an unrestricted sequence of mutations. The review
step that remains is the journal draft: a draft derived by analysis is read, edited, rejected or finalised by
the owner through `get_journal_draft`, `update_journal_draft`, `reject_journal_draft` and
`finalize_journal_draft`. Why: the owner stays in control of what becomes a journal record.

### D-013 - Ingress and database share the self-host Compose project and observability stays outside it

Status: Accepted.
Central ingress (Caddy) and PostgreSQL run as services of the self-host Compose project in
`deploy/selfhost/`, each on its own concern-specific network (`data` and `push` are internal), and no
internal port is public. Observability stays outside that project. Why: a smaller blast radius and a
clear ownership boundary.

### D-031 - Archive and trash are different; permanent removal is not an MCP tool

Status: Delivered (partial); the HTTP part was removed by D-082.
Archiving keeps a record readable and linkable. Trash is a recoverable state with its own restore. Permanent
removal accepts only a record already in the trash and has no MCP tool. It was once a confirmed owner action
over HTTP; since D-082 removed those routes, the application method exists but no public surface (MCP or
companion) exposes it. Since D-095 the Android app can delete trashed Tasks for good
(`companion:work:erase`); MCP still has no such tool. MCP offers `list_trash`, `move_to_trash` and `restore_from_trash`. Journal sources are
immutable and cannot be trashed. Why: nothing a model calls may delete data for good. Retention and further
detail surfaces remain open.

### D-046 - Claude is the primary assistant; Sidekick owns its data

Status: Accepted.
Claude is the primary assistant platform. Sidekick remains the independent owner of its data, application
logic, history, derived memory and specialized tools, and prefers official Claude integrations over
duplicating general chat, voice or orchestration. Why: use the strongest assistant without giving up
ownership of the records.

### D-052 - No own product frontend; product UI is MCP Apps

Status: Accepted; amended by D-075 and ADR-005.
All product UI is delivered as MCP Apps inside Claude or another verified compatible host. A standalone web
app and a desktop shell are rejected as targets, and React components are reused only inside Apps. The
native Android app was added as a second surface by D-075. Why: one maintained UI instead of a thin client,
and the host provides the conversation, voice and identity.

### D-053 - Delivery follows MCP Apps coverage

Status: Accepted direction.
Delivery order is set by proving coherent navigation, editing and review in real remote Claude and mobile
hosts early, then covering every domain and the owner controls. A missing app path needs a reviewed
authorization contract, not a generic executor or a permanent own-UI fallback.

Amended 2026-12-16 ([ADR-016](adr/ADR-016-device-tool-gateway.md)): a reviewed table of device tools served by
one gateway is such a contract per tool; a paired device calls only the tools in that table.

### D-054 - Self-hosting is a product requirement

Status: Accepted requirement; implementation continues.
Removing the own frontend does not remove packaging: a customer must be able to run Sidekick on their own
server or an always-on home computer with guided DNS/TLS/auth, updates, backup and recovery. The aim is to
run a signed release image without building from source; until a release image is published, the package
builds the image locally (`--build`). Signed release images are now published. Only the own product UI is retired. See `deploy/selfhost/`.

### D-055 - Commerce stays separate from product content

Status: Conditional; policy open.
Any hosted checkout or customer-portal integration is evaluated as an optional layer. A billing record is not
an MCP identity, and a commerce provider never receives Work, Contact or Journal content.

### D-057 - Small changes directly; destructive operations always confirmed

Status: Accepted; the autonomy setting is no longer exposed (the Control room has no tool for it).
Smaller changes are applied directly. For destructive operations the tool description tells Claude to ask the
owner and wait for an explicit yes in that turn before it calls `move_to_trash`. That is an instruction to the
host model, not a check the server can make: the server enforces owner, scope, observed version and
idempotency, and keeps the action reversible (trash, never permanent removal). Why: the cost of a wrong small
change is low, and nothing a model calls can delete data for good.

### D-058 - Tool replies carry the result JSON

Status: Accepted; the model-text part is replaced by D-060.
The text part of an MCP tool reply contains the result JSON, because the host model reads only that part and
needs the ids. Logs, audit records, SQL telemetry and error surfaces never contain journal text or other user
content; that rule is unchanged.

### D-060 - The host model may read the owner's own content

Status: Accepted (replaces the model-text rule of D-058).
Within the token's scopes and for the signed-in owner's own data, the host model (Claude) may read journal
text and titles, contact addresses and other fields without the owner asking each time. Scopes and owner
filtering apply unchanged. Logs, audit, SQL telemetry and errors still never contain user data. Sidekick's own
gateways toward other model providers are not changed by this. Why: the assistant the owner is already
talking to needs the content to be useful.

### D-061 - Optional domain accent colour

Status: Delivered.
A domain has an optional colour from a closed list of eight names (`slate`, `blue`, `teal`, `green`, `amber`,
`orange`, `rose`, `violet`), never a free hex value. Each name maps to tokens that follow the host theme and
meet contrast limits (4.5:1 text, 3:1 border) in light and dark. The colour is never the only signal.
The name list is a contract: extend it with a new CHECK, never change a meaning.

### D-062 - Claude may move records to the trash after an explicit yes

Status: Accepted (maintainer decision, 2026-10-28).
`move_to_trash` is visible to the model and marked `destructiveHint`. Its tool description tells Claude to ask the
owner and wait for an explicit yes in the same turn before it calls the tool. The trash is a soft delete that
`restore_from_trash` reverses. A confirmation card was not chosen. This applies D-057 to the trash. Why: a model
may tidy up only after a clear yes, and nothing it moves is lost for good.

### D-063 - Owner time zone

Status: Accepted.
The owner's time zone is an installation setting (`SIDEKICK_OWNER_TIMEZONE`, default `Europe/Stockholm`). The
agenda and the journal compute "today" in that zone, and a date without a time means 23:59 local time.
Why: "today" must match the user's day, not UTC.

### D-064 - Proposal and revert tools removed from MCP

Status: Accepted; partly amended by [D-098](#d-098---automations-suggestions-and-journal-photos) (suggestions only); changes [D-056](archive.md#d-056---owner-review-of-proposals-over-mcp-historical) for the MCP surface.
`list_pending_proposals`, `get_proposal`, `list_revertible_actions`, `confirm_proposal`, `reject_proposal` and
`revert_assistant_action` are not part of the MCP surface.

### D-065 - Claude writes the daily journal summary

Status: Accepted.
The day summary is written by Claude through the tool `set_daily_journal_summary`. Sidekick does not add its
own AI provider for it.

### D-066 - Claude may edit an existing journal entry

Status: Accepted.
`update_journal_entry` is visible to the model, so Claude can change today's journal entry when the owner asks to add
to it. The entry is versioned, and such a change counts as a small change under D-057. A new entry per conversation
was not chosen. Why: the day stays one entry that the owner can keep adding to.

### D-067 - Saved work views are app-only for now

Status: Accepted.
The saved-view tools (`list_saved_work_views`, `create_saved_work_view`, `update_saved_work_view`,
`archive_saved_work_view`, `restore_saved_work_view`) carry `visibility=["app"]`, so the model does not see them.
There is no `view_id` on the board or the agenda yet. Why: the tools are easy to open to the model later; they are
harder to withdraw once a model depends on them.

### D-068 - Shopping items can be trashed

Status: Accepted; delivered by migration 044.
Shopping items get their own trash kind and follow the same rules as other records: soft deletion with
restore, and its tool description tells Claude to ask and wait for an explicit yes before using it.

### D-072 - Voice mode works through MCP

Status: Accepted.
Claude in voice mode sends MCP calls to Sidekick and this has been verified by the maintainer, so journaling by
voice rests on a confirmed capability. Voice needs no cards: the first line of a tool reply is one speakable
sentence (counts and names, no ids, versions or timestamps); ids and versions follow on later lines, where the
model still finds them for the next call.

### D-075 - Official Android app as second surface

Status: Accepted; amends D-052. See [ADR-005](adr/ADR-005-native-android-app.md).
Sidekick gets an Android app that reuses the MCP Apps React rooms in a thin native shell, with a Today task
widget and push after the first release. MCP Apps in Claude remain primary; a standalone web app and desktop
shells remain rejected. Native capabilities use Kotlin, and iOS is prepared for but not shipped.

### D-076 - AI-first: manual controls may be retired

Status: Accepted; the parity condition is replaced by D-082.
Manual controls that exist only in old views may disappear when Claude can do the same through the connector.
Journal writing and editing by hand stays available in the Journal room. Owner export is a tested server
command, not an MCP tool.

### D-077 - Companion device token lifetime

Status: Accepted; renewal delivered.
The Android companion token (`/companion/v1`) is valid for 30 days by default (at most 90), set when the
device is paired with `sidekick.companion.cli pair`. The device renews its own credential in the last seven
days before it expires (`POST /companion/v1/device/renew`); the replaced credential keeps working for ten
minutes and at most five renewals succeed per 24 hours. A device that lets it lapse pairs again. Binding the
credential to the device remains planned.

### D-078 - Push through UnifiedPush

Status: Accepted; the server choice is amended by D-080.
Android push uses UnifiedPush with ntfy as distributor. Visible reminders (a morning summary and a reminder
before a due time, with quiet hours) are included from the start. A push message never carries content: the
phone fetches the content itself. The server is replaceable.

### D-079 - Lock-screen reminders follow the phone

Status: Accepted.
Notifications use private visibility with a public version that shows only a count ("Sidekick - N reminders").
If the user hides sensitive content the count is all that shows; otherwise title and time are shown. The app
does not force titles to be hidden.

### D-080 - Own ntfy server is the intended push server

Status: Accepted; changes the server choice in D-078.
The package ships a hardened ntfy server (Compose profile `push`): pinned version, deny-by-default access so
only Sidekick sends and only the paired phone reads, no attachments, messages cached in memory for two hours
and never written to disk, a daily limit of 2,000 messages as a runaway guard, public only over HTTPS. The
shipped configuration still allows only ntfy.sh until the operator runs `ntfy-init.sh` and sets the own
host, `SIDEKICK_PUSH_AUTH_HOST` and the token (see `deploy/selfhost/selfhost.env.example`); the public ntfy.sh
service stays a fallback. Why: as few external dependencies as possible, no free-tier quota, and a push
server that never sees content.

### D-081 - Offline license keys

Status: Amended; the clause wording is superseded by D-083, the mechanism stands.
A license key is a signed string (Ed25519) that the instance checks offline against the licensor's public
key, taken from `SIDEKICK_LICENSE_PUBLIC_KEY` or else the default in `backend/src/sidekick/license/public_key.py`.
No network is involved. With no usable public key every key counts as unlicensed, and an unusable value never
stops the start. The binding terms are in `LICENSE.md`; the early draft of the clause is history.

### D-082 - Remove the old web shell

Status: Accepted (2026-11-10).
The previous React single-page application (Deck, Workspace, old chat, assistant, settings, session login)
and the REST routes only it used are removed. What remains is the MCP Apps rooms, the Android app, the
backend with MCP and companion, the work package and self-hosting. Features that existed only in the web
shell are given up. Database tables and migrations are not changed by this
decision. Why: a slimmer repository before publication.

### D-083 - License: Roadlake Sidekick Source Available License

Status: Accepted (2026-11-10).
Sidekick is source available, not open source. The license is titled "Roadlake Sidekick Source Available
License". It uses the Sustainable Use License 1.0 verbatim plus a short set of additional terms: a license key
and an unpaid notice, distribution only with the notice kept (also private and internal repositories), keys
issued only by the licensor, keys carrying an expiry date, and Swedish law. The licensor is Carl O Mattsson.
`LICENSE.md` is the binding text; legal review is still recommended.

### D-084 - Remove the old chat engine

Status: Accepted (2026-11-10); continues D-082.
The old chat engine and everything only it used are removed: the chat service and turn runner, the proposal
and confirmation flow, assistant evaluation, model providers, the Hindsight chat adapter, the daily
operations review, and the journal AI, conversation analysis, live voice and chat-stream settings. The rule:
keep what an MCP tool, an MCP app or the Android app reaches through a call chain. The memory tools and
worker, the activity log and automation policy read by the Control app, process runs in the automation
worker, the push sender and the voice entry remain. Data is not deleted: tables, models and migrations are
untouched, and retired setting names are tolerated and ignored at startup.

Correction (2026-11-11): the sentence "Data is not deleted: tables, models and migrations are untouched" described the
state when this decision was taken. The 0.1.0 baseline (`migrations/100_schema_baseline_0_1_0.py`) does not create the retired
tables, and an in-place upgrade of an older installation is not supported, so data of the removed features is not
carried over; see `docs/explanation/schema-baseline.md`.

Correction (2026-11-11): the clause "retired setting names are tolerated and ignored at startup" no longer holds.
Legacy compatibility was removed: `Settings` forbids every undeclared `SIDEKICK_*` name, including the names of
removed features, and `SIDEKICK_MCP_OAUTH_SCOPES` no longer drops `chat:read` and `chat:write`.

### D-088 - Experimental voice entrance and direct probe removed

Status: Accepted (2026-11-11); supersedes [D-085](archive.md#d-085---home-assistant-voice-entrance-on-loopback) and [D-086](archive.md#d-086---direct-channel-measurement-probe).
The Home Assistant voice entrance (`/voice-mcp`, its own process), the direct-channel measurement probe
(`/app-mcp/ping`, the app-only `direct_probe_ping` tool and the probe build of the app) and the sandbox
instance label are removed, with their tests, deployment recipe and documentation. Why: the Android companion
app is only for checking small things, and speech is handled by Claude and other MCP clients, so Sidekick keeps
no voice entrance of its own. The settings `SIDEKICK_VOICE_MCP_OWNER_ID`, `SIDEKICK_APP_DIRECT` and
`SIDEKICK_MCP_INSTANCE_LABEL` are retired names: an existing env file that still sets them starts as before and
the values are ignored. (Correction 2026-11-11: no longer; see the correction under D-084.)

### D-089 - Persistence is PostgreSQL behind least-privilege roles

Status: Accepted (2026-11-11); recorded as [ADR-006](adr/ADR-006-persistence-and-idempotent-writes.md).
Persistence is PostgreSQL behind three roles (owner, migrator, app). The runtime cannot change the schema or
rewrite the audit and event history, migrations are expand-only unless marked as contract steps, and every
write is a versioned, idempotent command whose replay record holds identifiers only. It documents the
delivered design and changes no behaviour.

### D-090 - Credentials are keyed digests; scopes are enforced in the use cases

Status: Accepted (2026-11-11); recorded as [ADR-007](adr/ADR-007-authentication-credentials-and-scopes.md).
Personal tokens, GitHub OAuth sessions and companion device credentials are stored as keyed digests with a
purpose column, resolve to one verified actor, and carry scopes from a closed vocabulary that the use cases
check and that verification clips. It documents the delivered design and changes no behaviour.

### D-091 - Memory is derived and optional

Status: Accepted (2026-11-11); recorded as [ADR-008](adr/ADR-008-derived-memory-with-hindsight.md).
PostgreSQL stays authoritative, Hindsight sits behind the `MemoryProvider` port, one reconcile pass is the
only writer, and recall releases a fact only after Postgres confirms its source, scope and settings. It
documents the delivered design and changes no behaviour.

### D-092 - One curated public MCP surface

Status: Accepted (2026-11-11); recorded as [ADR-009](adr/ADR-009-one-curated-public-mcp-surface.md).
Sidekick has one public, curated MCP surface (`/mcp`, the list in `contracts/mcp-tools.generated.json`), shown as
MCP apps inside Claude. It has no built-in chat engine, agent server or standalone web client, and the Android app
uses the separate `/companion/v1` API over the same use cases. It documents the delivered design (see D-064, D-082
and D-084) and changes no behaviour; ADR-001 and ADR-002 are marked Superseded by it and moved to `adr/history/`.

### D-093 - One error tree rooted at SidekickError

Status: Accepted (2026-11-12); recorded as [ADR-010](adr/ADR-010-one-error-tree.md).
All exception classes in `backend/src/sidekick` derive from `SidekickError`, which carries a closed `code`. The API,
MCP and companion boundaries translate errors by class and code, and a policy test fails when a class outside the tree
is added. It documents the delivered design and changes no behaviour.

### D-095 - The Android app can create and edit

Status: Accepted (2026-11-15); amends [ADR-005](adr/ADR-005-native-android-app.md).
The Android app is no longer limited to reading and checking off. Through `/companion/v1/` it can create and edit
tasks, write and edit journal entries by hand, and edit a project's title, status, description and dates, so the app
works on its own when the owner cannot talk (in a meeting, on a bus, somewhere quiet). Claude remains the main way in.
Writes use the same device capabilities, idempotency keys and error vocabulary as check-offs. Deleting and the trash
is delivered too: move a task, journal entry or shopping item to the trash with Undo, a trash screen, and permanent
removal of trashed tasks only, after an explicit confirmation and with a capability of its own (`companion:work:erase`, granted separately to devices paired earlier). Sharing into Sidekick from other apps is a separate step.

### D-096 - AI-delegated steps

Status: Accepted (2026-11-16); recorded as [ADR-011](adr/ADR-011-ai-delegated-steps.md); amends
[ADR-009](adr/ADR-009-one-curated-public-mcp-surface.md).
The owner can mark a task as possible with AI. Claude writes a plan as steps marked for the owner or for AI, each AI
step with a validated spec. The owner approves the plan with a click in the room (`approve_ai_plan`, app-only and
bound to a digest of the plan, so a plan changed after approval is not run). The steps are run by the owner's own
Claude Code over MCP with the new opt-in scope `ai:run`, and a result always lands as "to review" until the owner
accepts it. AI steps produce text inside Sidekick and never send, buy, delete or publish. Defaults: 2 USD per task,
50 USD per month, three attempts per step, 50 Claude Code starts per day. The owner has also decided that Sidekick
may later run approved steps on the server with a separate worker and the owner's own API key (stage 2, to be
recorded as D-097 and ADR-012). D-084's removal of the chat engine and the provider adapters is not reversed.

### D-097 - The server runs approved AI steps

Status: Accepted (2026-11-16); stage 2 of D-096; recorded as
[ADR-012](adr/ADR-012-server-runs-approved-ai-steps.md); amends [ADR-011](adr/ADR-011-ai-delegated-steps.md) and
[ADR-009](adr/ADR-009-one-curated-public-mcp-surface.md).
Sidekick may run an approved AI step on the server when the owner presses "Run" in the room (or on Android with the
separately granted capability `companion:ai:review`). A separate worker (`sidekick-ai-worker`, Compose profile `ai`,
its own network) holds the owner's Anthropic key as a file, and no other process may hold it. The run row in
`ai_step_runs` is the queue. Before every model call the plan's digest is checked and an upper bound of the call's cost
is reserved under a per-owner lock, so the caps (2 USD per task and cycle, 50 USD per month, the step's budget)
cannot be passed. Attempts and the task cap count per cycle of a recurring task, the monthly cap per calendar month;
50 server starts per day. The model gets the stage 1 brief and answers with one JSON result, question or failure.
Web tools are not built, nothing goes to memory, and nothing is sent, bought, deleted or published. Default model
`claude-opus-5-5`. D-084's removal of the chat engine and the provider adapters is not reversed. Local models, web
tools and automatic continuation are deferred; a step with privacy `local_only` is refused until a local adapter exists.

### D-098 - Automations, suggestions and journal photos

Status: Accepted (2026-11-22); recorded as [ADR-013](adr/ADR-013-automations-and-suggestions.md) (automations and
suggestions) and [ADR-014](adr/ADR-014-journal-photo-storage.md) (media storage); partly amends
[D-064](#d-064---proposal-and-revert-tools-removed-from-mcp) for suggestions only, and amends
[ADR-009](adr/ADR-009-one-curated-public-mcp-surface.md), [ADR-011](adr/ADR-011-ai-delegated-steps.md) and
[ADR-012](adr/ADR-012-server-runs-approved-ai-steps.md).
Automations propose and the owner decides. An automation is its own owner-scoped record, never a task. It produces
suggestions from a closed, versioned effect catalogue, and the owner approves every automation in the app, bound to a
digest of its spec. Suggestions are decided by the owner. The model may decide at most three suggestions per call and
never a flagged card, and it is refused for the session that ran the automation. Group approval exists only in the app.
An independent checker without tools gates only convenience (group approval and the opt-in auto-apply) and never
authorises anything. Automations are off by default: nothing runs until you approve one. Cost limits are settings. Journal
photos are stored as files with their metadata in PostgreSQL, can be erased through the trash, never go to memory, and
are downscaled and re-encoded by the client before upload. This partly amends D-064: the narrow deciding tool and the
app-only group approval apply to suggestions and to nothing else. No chat engine, provider registry or agent returns.

### D-099 - Communications: the host sends, the owner approves

Status: Accepted (2026-12-01); recorded as [ADR-015](adr/ADR-015-communications-send-approval.md); builds on
[D-057](#d-057---small-changes-directly-destructive-operations-always-confirmed) and leaves
[ADR-013](adr/ADR-013-automations-and-suggestions.md) unchanged.
Sidekick never fetches and never sends. The host's own connectors read Slack, Gmail or Outlook and send replies;
Sidekick holds the working state, the exact approved draft and an honest outcome, and it cannot stop the host from
calling a connector directly. Source text is kept only in a separate temporary table: at most 24 hours, deleted outright
when the matter is resolved or trashed, never exported, indexed, logged or sent to memory, and left out of the dumps the
operations scripts take. Every source is reference only unless a setting allows temporary content for Gmail or Outlook.
Only the owner approves a reply, one draft at a time, in the app, with a decision ticket bound to a digest of exactly what
was shown (text, account, recipients, subject and reply target); the approval lasts at most 24 hours and any change
clears it. Sending needs the opt-in scope `communications:deliver`, allows one live attempt per draft, records `sent`,
`failed` or `unknown` with how it is known, and never resends on its own. Automations never get a send effect.

### D-100 - Priorities: one board, three tiers

Status: Accepted (2026-12-01), design by Fable. Delivered in 0.3.0. Stays inside
[ADR-006](adr/ADR-006-persistence-and-idempotent-writes.md),
[ADR-007](adr/ADR-007-authentication-credentials-and-scopes.md), ADR-008 and ADR-009, so no new ADR is needed.
Each owner has one priority board with three tiers, `top`, `important` and `not_now`, and at most three rows in each. A
row is a short text with at most one link to a Domain, Project, Process or Contact. History is kept as validity
periods, so a changed or removed row closes its period and the board can be read as it stood on any day. The board
steers the assistant through a compact data block that travels with the reads Claude already makes and through a
derived tie-break tier on linked records. A task's own priority is never rewritten.

### D-101 - Communications: the approval covers attachments and delivery mode

Status: Accepted (2026-12-23); an amendment to [ADR-015](adr/ADR-015-communications-send-approval.md) that builds on
[D-099](#d-099---communications-the-host-sends-the-owner-approves). The app shows the
attachments and the mode before the approval; an app that does not show them cannot approve such a draft.
The approval of a reply now also covers its attachments and whether the reply is sent or saved as a draft at the mail
service. Sidekick still never fetches and never sends, and only the owner approves, one draft at a time, in the app. A
draft lists at most 10 attachments as metadata only: file name, media type, size and a SHA-256 hash when the host can
compute one. Sidekick never stores, receives or opens a file, so the metadata is what the assistant states, and
nothing guarantees that the attached file is the approved one. Saving a draft at the service needs the same approval as
sending, and approving a draft does not approve sending. Any change to the attachments or the mode clears the approval.
A reply saved as a draft has its own outcome, `drafted`, which later becomes `sent` or `failed` only after a check in the
source; the text may have been changed at the service. A file that is too large fails with `attachment_too_large` and is
never retried. For reference-only sources the attachment metadata is purged with the text, 24 hours after the reply was
sent or drafted; for other sources it is kept with the text. The owner export carries the metadata, and file names,
sizes and hashes never reach logs, search, memory or notifications.

### D-102 - Health data: a separate, consented store

Status: Accepted (2026-12-30); recorded as [ADR-018](adr/ADR-018-health-data-boundary.md).
The server keeps one value per day for sleep, movement, exercise, resting heart rate and heart rate variability, and the
owner's short check-ins. Storing, sharing with Claude and comparing are each agreed to separately. The data is kept for
365 days and can be deleted for good. It changes no task or reminder by itself and does not go into memory, search, push
notifications or automations. It is off in a work installation.

### D-103 - An optional browser workspace

Status: Accepted (2026-12-30); recorded as [ADR-019](adr/ADR-019-optional-browser-workspace.md). Partly amends D-052,
D-082 and D-092.
The rooms can also be opened in a browser. The workspace is a process of its own, off by default, on the owner's computer
or private network, with a single-use sign-in code and a credential that no other entrance accepts. It offers a reviewed
table of tools, without replies, AI runs, automations or administration, and no chat or model call. At most 25 low-risk
rows of a triage run can be approved as one decision, on a desktop only.

## Records without an entry of their own

- [ADR-004](adr/ADR-004-documentation-authority-and-sync.md) (accepted): code, migrations, generated contracts and tests
  are the truth; documents explain them.
- [ADR-017](adr/ADR-017-notification-boundary.md) (**proposed**, not in force): other apps' notifications are handled on
  the phone, Claude reads them only on request, and protected kinds are left alone.
