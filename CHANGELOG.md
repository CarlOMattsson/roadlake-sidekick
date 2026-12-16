# Changelog

All notable changes to Roadlake Sidekick are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Upgrade notes

- If you run your own Caddy (`--profile vps`), copy `deploy/selfhost/Caddyfile.example` over your `Caddyfile` again.
- If you left `SIDEKICK_MCP_OAUTH_SCOPES` empty or unset, the Claude connector now gets more scopes (see Changed). Reconnect the connector to receive them.

### Added

- Android: a reminder for a due task has the buttons Done and Tomorrow, which work without opening the app and wait for
  a network when there is none. A phone paired before this release shows only Done until you run
  `python -m sidekick.companion.cli grant --device-id ID --scope companion:tasks:reschedule`.
- Android: a link or text shared to Sidekick can be saved to the Library, when the server has it turned on.
- Pairing for a watch, the server's side: you open pairing for ten minutes, the watch shows a short code and you approve
  it with `sidekick-companion approve`. The new `watch` preset reads today's tasks and the shopping list, ticks them off and
  moves a task to another day, and does nothing else. The watch app itself is not released yet.
- Next step: the Start room shows one suggestion at a time, at most three, drawn from your tasks and Communications
  matters. A suggestion is read-only. You can open it as a draft, skip it for this round (with undo), or mark it as none,
  partly done, postponed, outdated or round done. A suggestion never sends anything. The card is shown in the Claude app
  and on Android.
- Android: the Start view shows Communications matters and priority levels.

### Changed

- The automation worker no longer catches up one task per missed period. A scheduled process that missed several
  periods (the worker was down, or this is its first start on a server that has run for weeks) gets one task, for the
  latest due period, and its schedule moves to the next future period. The skipped periods are listed in the activity
  history with their number. A single missed period still creates its task as before.
- Phones paired with the app preset get all companion capabilities when the server starts, including phones that were
  already paired. Watches and devices paired with a narrower preset are not changed.
- With `SIDEKICK_MCP_OAUTH_SCOPES` empty or unset, the Claude connector gets every scope except `ai:run`,
  `automation:run` and `license:write`. The manager no longer requires the variable to be set.

### Fixed

- The example Caddyfile now forwards every route the Android app calls. The Start view, the suggestion inbox and reading a
  journal photo answered 404 behind it.

## [0.3.0] - 2026-12-02

### Upgrade notes

- This release has a one-way (`breaking`) database migration, `126_external_reference_slack_microsoft`. It widens the
  allowed external reference providers to Slack and Microsoft by replacing a database constraint. The other new
  migrations (125, 127 and 128) only add tables and columns.
- Take a backup before you update. The updater takes one itself, and it stops before a breaking migration unless you
  allow it with `--allow-breaking-migration`.
- A 0.2.x image keeps working against the updated database: migration 126 only accepts more values. Its rollback
  fails while Slack or Microsoft references exist; remove or change them first, or restore the backup.

### Added

- Priorities (#62): a short board in the Start room with three tiers, Top, Important and Not now, and at most three
  entries in each. Entries are your own short text. Add, reword, reorder (also with Alt and the arrow keys), move
  between tiers and remove, with undo.
- Priority links (#62): an entry can link to an area, project, process, contact or task, up to three links. A link
  the assistant proposes stays unverified until you confirm it, and goes back to unverified when the linked item is
  finished or trashed.
- Priorities steer the order (#62): tasks linked to a confirmed Top priority get a small dot in Work and on Start, and
  tiers break ties in the agenda and the review queue. Communications matters use the tier to order "waiting on me".
- Priority history (#62): board changes are kept, so a past day in the Journal shows the Top and Important entries that
  were in force that day, as a folded row.
- Priority shortcuts (#62): "Make a priority" in the ⋯ menu of a project, process or contact, and "Lift to priority"
  on an ambition, open the card with that record already linked.
- Start insights (#62): two new insight lines, one when the board has not changed for 42 days and one when a top
  priority with a confirmed link has had no linked task finished in 14 days.
- Review and conversations (#62): reviewing many tasks, the day brief and ready conversations read the board first, so
  Claude weighs what you have said matters most.
- The Start room: the first room, with what needs attention now, today's tasks to tick off with undo, a suggestion
  inbox and your automations.
- Ready conversations: a standing prompt, such as a morning review, that Claude can offer on a schedule. Its summary is
  composed from your own records when it starts and nothing is stored; an instruction you did not write yourself is
  shown as unverified text.
- Automations, off by default: Claude drafts a recurring automation, you approve its exact spec in the app, and each run
  only proposes suggestions. Nothing changes until you decide, and suggestions are approved in groups of at most three.
  Applying cleared suggestions without a click is a separate opt-in with its own confirmation and daily caps. Runs can
  be read as a report, with a seen mark and an HTML export.
- Communications room (#61), off unless named in the room list: one place for the conversations that need something
  from you. Claude records what needs a reply, a decision or a follow-up and drafts answers you edit beside it. The
  queue is grouped by whose move it is, and each matter links to a contact, project or task.
- Communications App Tools: the room lets Claude open a matter, select matters, set the filter and open the next draft,
  as view changes only. The setting `SIDEKICK_MCP_APP_TOOLS` is on by default, and a host without the feature never
  calls these tools.
- Journal: a day shows the Communications matters touched that day in a folded Communications row.
- Journal photos: add photos to an entry or a day, shown in a strip, a grid and a viewer with each photo's time, place
  and camera. Photos can also be added from the Android app.
- Android app: the Start room and its suggestion inbox.
- Shopping: adding an item that matches one already bought puts that item back on the list instead of creating a second
  row; a looser match is offered as a possible match.
- Repeating tasks can follow a fixed calendar: the next due date is the first scheduled occurrence after both the
  previous due date and today. Counting from completion stays the default.
- Control: a Connections view lists the connections that reach Sidekick over MCP (personal tokens, paired devices and
  webhook tokens) with their last use and expiry, and revokes one after a confirmation.
- Neutral test copy: `restore.sh --neutral` makes a restored copy unable to reach your phone, model account, memory
  bank or backups. Pushes, model calls, webhooks, memory sending and scheduled backups are off, updates and memory wipes
  are refused, and the app says so.

### Changed

- On a wide screen, Work, Journal, Shopping, Contacts and Control open a record beside its list, and every room shares
  one head with keyboard shortcuts and a help sheet.
- The Journal week view keeps its arrows in place, folds empty days and steps with the arrow keys.
- Decisions in the app (approving an AI plan, an automation or a group of suggestions, and revoking a connection)
  are proven by a signed ticket that works once and lasts 15 minutes.
- Owner exports and backups carry the new records: automations, journal photos, priorities, ready conversations and
  Communications.

### Fixed

- Approving an AI plan in the app no longer fails with "You do not have permission" when Claude Desktop runs Sidekick
  over stdio (#53).
- A repeating task keeps its due time of day when it is reopened from completion, and the repeat preview shows the next
  occurrence with its time.
- Shopping: a bare number after a one-word item is read as its amount, and sent text leaves the add field at once.
- Contacts: Esc never discards edits without asking, the Save row no longer hides the focused field, and a contact's
  email link has the right label.
- The weekday and day row in Start and in the day brief follow the app language.
- Work agenda: each row is led by the date that groups it, and move-all also moves reached follow-ups.
- Backups never overlap, and journal photos keep their time through a backup.

## [0.2.1] - 2026-11-22

### Added

- Repeating tasks on chosen weekdays, every other week, or the last weekday of the month (a weekend falls back to the
  Friday before); the rule is shown in plain words on the task.
- A calendar week view (Monday to Sunday) in the full-screen journal, beside the day view, which stays the default.
- In the full-screen shopping list and store view: step an item's amount with + and −, and move an item to another list
  from its row, with undo.
- Contact and project names in inline cards open the record in the full view.
- Waiting-on for tasks; due times shown and settable, kept when the date changes or tasks are moved in bulk; follow-ups
  stand in the agenda on their day.
- Journal: an entry written by hand keeps your own words and says whose summary it is; an entry can be kept out of
  memory.
- `update_shopping_item` can move an item to another list.
- One shared look across the apps: every change is confirmed in a small bar at the foot of the view, with undo where
  it can be undone, and rows keep their place and height while it shows. Inline cards end in one "Open …" link.
- On a computer: rows, tabs, chips and buttons answer the mouse, keyboard focus has one clear ring, and the ⋯ menus open
  as small menus by their button that close with Esc or a click outside.
- The phone board shows one column at a time with tabs; a task's details read as a list of properties.
- Contacts show who you are waiting on and when they were last in the journal, and offer a new task for that person.
- On a computer: a list-and-detail layout for tasks, a room header with keyboard shortcuts (`g` then a number
  switches room), a month rail in the journal, an "Att sortera" (To sort) tab for unsorted items, and Contacts
  and Shopping laid out for the desktop.
- A "More" menu in the room strip for the less used rooms (opened with `g 5`).
- Review cards in Claude: flip cards and question cards for going through tasks one at a time.
- A guided task review prompt (`review_tasks_walkthrough`) that lets Claude go through many tasks in few calls.
- A page on the website about AI costs: why a Claude subscription is recommended, what it does not cover, and how
  to pick providers and models with care when OpenRouter is used.

### Changed

- A monthly repeat without a day now follows the task's due date. It counts from the month the task was due and skips
  occurrences that have already passed, instead of counting from the day it was completed.
- The status board reads tasks only, most overdue first, and its column totals come from the server.
- History rows name the right actor (you, not Claude, for changes made in the app), one row per action, with the
  record's name.
- After a conflicting change, the app reloads the fresh state quietly instead of showing an error.
- The agenda groups a task by the earlier of its due date and follow-up, and moving overdue tasks also moves
  follow-ups.
- A repeating task shows when it comes next.
- Dependencies updated (frontend, website, Android and backend).
- The database gets new tables prepared for coming features (automations and journal photos); nothing uses
  them yet and existing data is untouched.

### Fixed

- A row in an inline card opens that record, not the start view.
- Slack, e-mail and phone links on a contact open through the host instead of emptying the app.
- Contact search matches what a row shows, archived contacts can be opened, and creating a contact with an existing
  name warns you.
- The compact shopping card and add flow work one-handed on a phone.
- Typing the next shopping item while the last one is still saving no longer merges or cuts the two.
- The shopping lists overview shows the right counts, and new lists at once.
- Editing a contact: Save and Cancel no longer cover a field, the name is not hidden after saving, and Esc never drops
  unsaved changes.

## [0.2.0] - 2026-11-17

### Added

- AI-delegated task steps (#26): Claude plans the steps, you approve them, they run, and you review the result.
  Planning, approving, running and reviewing are all available as tools.
- Optional server runner for AI steps, off by default: a separate `ai-worker` in the `ai` Compose profile, with your
  Anthropic key in a file that only the worker reads, a monthly and a per-task spending cap, and attempts counted per
  cycle.
- Opt-in "AI this month" row in Control with the month's AI cost (`SIDEKICK_MCP_APP_SHOW_AI_USAGE`, off by default).
- Android app: tasks, projects and journal entries written without a network are kept and sent when the connection
  returns; queued journal entries are encrypted.
- Completing a task completes its open steps, and a repeating task starts its steps over for the next run.
- Board column headings show the server's real totals, and inline board and agenda cards have a refresh button.
- Compact `list_tasks` rows, and per-task project, domain and description in `create_tasks`.
- Contacts: an optional Slack profile link (`https://<workspace>.slack.com/team/<member id>`) shown under ways to
  reach a contact; it opens the person in Slack, one tap from a direct message.

### Changed

- Update tools (breaking for MCP clients, #29): `null` in `changes` now means "not sent". To empty a field, name it in
  the new `clear` list. Replies list the nulls that were ignored. The companion API is unchanged.

### Fixed

- Update tools accept a `changes` object that carries schema defaults, and a refused change names the failing path.
- Shopping: a null quantity in an item update is refused, as the schema has never allowed it.
- AI steps: accepting a result is bound to the approved plan, only the client that started a run may report it, the
  cost of erased runs still counts toward the spending caps, and a model call is capped at the time the worker has
  left when it is stopped.
- Work app: a Task marked done goes back only to the list it was opened from.
- Android app: an emptied journal queue is erased, edits are sent whole, and Back is registered before the first paint.
- `license_issue` treats only a real git repository as a git working tree.
- Transitive npm dependencies flagged by Dependabot are updated.

## [0.1.2] - 2026-11-15

### Added

- Android app: create and edit tasks and edit projects from the app, through new companion routes and the device
  capability `companion:work:write` (in `--preset app`; a device paired earlier needs a new pairing or a grant).
- Android app: move tasks, journal entries and shopping items to the trash with Undo, a trash screen in the settings,
  and permanent removal of trashed tasks behind its own capability `companion:work:erase` and an explicit confirmation.
- Android app: share text and links from other apps to Sidekick as a task or a journal entry.
- Guided review of many tasks for voice mode: `get_review_queue`, `review_tasks` and `restore_task`, and Ambitions,
  tasks you want to keep in view without reminders.
- Token-protected webhooks for home and phone automation (`/webhooks/v1/`, off by default): add a shopping item or
  create a task, one revocable token per integration, managed with `python -m sidekick.webhooks.cli`.
- Self-hosting: a `tailscale` Compose profile that publishes Sidekick through Tailscale Funnel from a home machine.

### Changed

- ADR-005: the Android app may now create, edit and delete, as a fallback when you cannot talk to Claude.

### Fixed

- Property-based fuzzing found and fixed four bugs: license keys signed as UTF-8, CSS escaping in the host style,
  prefixed routing and an invalid-day edge in the owner's noon.
- CodeQL findings fixed in code.

## [0.1.1] - 2026-11-15

The first public release.

Version 0.1.0 was never released. A release run stopped at the image scan after it had already pushed an unsigned `v0.1.0` image tag, and a version tag is never moved, so the first release is 0.1.1. The release workflow now scans, signs and attests the image by digest before it creates the version tag.

### Added

- MCP-first backend (FastAPI and FastMCP over one set of application use cases) with PostgreSQL storage and migrations.
- MCP Apps rooms for Claude: Work (agenda, status board, domains, processes, projects, tasks, steps), Journal,
  Contacts, Shopping and Control (trash and restore, recent changes, memory controls).
- Work records with dates, priorities, tags, estimates, waiting context and recurring work.
- Optional derived memory through Hindsight (off by default, so the local route needs no model server), with per-source switches, pause and per-record exclusion.
- Native Android companion app: pairing, Today widget, Work, Journal and Shopping rooms, and reminders over
  UnifiedPush (ntfy).
- Self-hosting with Docker Compose: a VPS profile with Caddy and TLS, a home profile behind your own HTTPS tunnel,
  optional memory, backup and push profiles, and a digest-pinned, signed-image updater. The self-hosting guide
  includes a local check, the authentication mode for personal access tokens and recovery from a failed first start.
- Work-laptop package that runs Sidekick and a private Hindsight in Docker and talks to Claude Desktop over a local
  MCP server. Its backups are encrypted with a key kept outside the backup directory, and `restore` needs the same
  key. An opt-in `work.sh claude-config` previews and merges only the Sidekick entry into Claude Desktop's
  configuration, with a timestamped backup.
- Public MCP authentication with scoped access, server-side authorisation, correlation ids on every request and
  sanitised structured logs.
- Owner data export as a server command, with encrypted owner backups (the self-hosted `backup` profile).
- License key handling for the source-available license, and Swedish and English user documentation.
- Release pipeline: one version for server, web bundle and Android app, a multi-architecture image signed with
  cosign, a signed APK, checksums, an image SBOM and release notes in one bundle; see [docs/maintainers/release.md](docs/maintainers/release.md).

### Security

- Permanent deletion is not offered as a public tool; deletion goes through trash and restore.
- Entering the license key (`set_license_key`) needs the `license:write` scope. A personal token or a
  `SIDEKICK_MCP_OAUTH_SCOPES` list must include it for the key to be entered in the app.

### Notes

- The database starts from a single schema baseline (see
  [The 0.1.0 schema baseline](docs/explanation/schema-baseline.md)).
- First-release status: in daily use with Claude, with the Android app on a real phone and on Linux. macOS has not been
  tried yet; see [docs/maintainers/release.md](docs/maintainers/release.md).
