<p align="center"><img src="assets/brand/sidekick-favicon.svg" width="112" height="112" alt="Roadlake Sidekick app icon: a road curving around a lake."></p>

# Roadlake Sidekick

<p align="center">
<a href=".github/workflows/audit.yml"><img src="https://img.shields.io/badge/dependency%20audit-pip--audit%20%C2%B7%20npm%20%C2%B7%20OSV-informational" alt="Dependency audit: pip-audit, npm audit and OSV-Scanner"></a>
<a href=".github/workflows/ci.yml"><img src="https://img.shields.io/badge/secret%20scanning-gitleaks-informational" alt="Secret scanning: gitleaks"></a>
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/types-pyright%20strict-informational" alt="Type checking: pyright strict"></a>
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/lint-ruff-informational" alt="Lint and format: ruff"></a>
<a href="frontend/tsconfig.app.json"><img src="https://img.shields.io/badge/types-TypeScript%20strict-informational" alt="Type checking: TypeScript strict"></a>
<a href="frontend/android/app/build.gradle"><img src="https://img.shields.io/badge/Kotlin%20style-ktlint-informational" alt="Kotlin style: ktlint"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/ci.yml"><img src="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI: status of the latest run on main"></a>
<a href="https://scorecard.dev/viewer/?uri=github.com/CarlOMattsson/roadlake-sidekick"><img src="https://api.scorecard.dev/projects/github.com/CarlOMattsson/roadlake-sidekick/badge" alt="OpenSSF Scorecard"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/releases/latest"><img src="https://img.shields.io/github/v/release/CarlOMattsson/roadlake-sidekick?sort=semver" alt="Latest release"></a>
<a href="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/release-image.yml"><img src="https://github.com/CarlOMattsson/roadlake-sidekick/actions/workflows/release-image.yml/badge.svg?branch=main" alt="release-image workflow: the last run that built, scanned and signed the image"></a>
<a href="docs/maintainers/release.md#verifying-a-release"><img src="https://img.shields.io/badge/releases-signed%20%C2%B7%20cosign%20%C2%B7%20provenance-success" alt="Signed releases: cosign (Sigstore) signature and build provenance; see Verifying a release"></a>
<a href="docs/maintainers/release.md#verifying-a-release"><img src="https://img.shields.io/badge/image-Trivy%20scanned-success" alt="Container image scanned with Trivy before it is signed"></a>
</p>
<p align="center">
<a href="backend/pyproject.toml"><img src="https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white" alt="Python 3.13"></a>
<a href="https://www.postgresql.org"><img src="https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL"></a>
<a href="https://modelcontextprotocol.io"><img src="https://img.shields.io/badge/MCP-first-informational" alt="MCP-first: Model Context Protocol"></a>
<a href="frontend/android"><img src="https://img.shields.io/badge/Android-Kotlin-3DDC84?logo=android&logoColor=white" alt="Android app in Kotlin"></a>
<a href="LICENSE.md"><img src="https://img.shields.io/badge/license-Source%20Available-blue" alt="License: Source Available"></a>
<a href="https://roadlake.com"><img src="https://img.shields.io/badge/web-roadlake.com-informational" alt="Website: roadlake.com"></a>
</p>

Roadlake Sidekick is a personal assistant you run on your own server: you ask Claude about your tasks, journal, contacts and shopping, and your data stays in your own database.

[Svenska](README.sv.md) · [Documentation](docs/README.md) · [Quickstart](QUICKSTART.md) · [License](LICENSE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Decisions](docs/decisions/log.md)

> **Status: version 0.3.0, released 2026-12-02.** The signed container image and the signed APK are attached to the
> [latest release](https://github.com/CarlOMattsson/roadlake-sidekick/releases/latest); how to verify them is in
> [Verifying a release](docs/maintainers/release.md#verifying-a-release). It is in daily use with Claude, with the
> Android app on a real phone and on Linux; macOS has not been tried yet. 0.3.0 has one one-way database migration:
> the updater takes a backup first and stops before it unless you allow it. The [changelog](CHANGELOG.md) has the
> upgrade notes.
>
> The `main` branch is ahead of 0.3.0. What is on `main` and not in a release yet is marked "not yet released" below
> and listed under Unreleased in the changelog.

Sidekick brings work and tasks, journal, shopping, contacts and the conversations waiting on you together in one
self-hosted, MCP-first system for one person. You talk to it through Claude, and interactive MCP Apps rooms open inside the conversation when you want to
work with the result. A companion Android app uses the same records on your server.

Sidekick is **AI-first**: many changes are made by asking Claude rather than through a form for every field.
The rooms give direct controls for the supported workflows, and everything is stored as durable records in
your own PostgreSQL database.

## What you get

| Area | Capabilities |
| --- | --- |
| **Start** | The first room: what needs attention now (`get_start`), today's tasks to tick off with undo, your priorities, an inbox of suggestions and your automations. Safe suggestions are approved in groups of at most three, the rest wait under a review heading with the independent check's verdict, and every approval leaves a receipt with undo. Not yet released: a pace for today (Calmer, As usual or Extra energy), a Next step card that shows one suggestion at a time, and on a calmer day one task at a time that could move to a day with more room, among the tasks you have marked as movable. |
| **Work** | Agenda, status board, domains, processes, projects, tasks, steps and their actions; dates and times, priorities, tags, estimates, waiting-on and follow-ups, and repeating work (chosen weekdays, every other week, the last weekday of the month, or a fixed calendar). A task can link to a mail, calendar event or document that Claude found through its own connectors in Gmail, Google Calendar and Drive, Slack, or Microsoft (Outlook and Teams); Sidekick keeps the link, not the content. Review cards in Claude go through many tasks one at a time. Not yet released: triage runs, where Claude investigates many open tasks and proposes a verdict for each without changing any of them. You approve, change or reject each one in the review, and a decision can be undone. On a computer at most 25 rows that need no reading of their own can be approved together, after examples and the list of every row have been shown. |
| **Journal** | Several entries per day, manual writing and editing, entries and summaries written by Claude, tags, linked context, a day view and a Monday-to-Sunday week view, photos on an entry or a day with their time, place and camera, and the Communications matters that moved that day. |
| **Contacts** | People, organisations, roles, contact channels, relationship notes and tags, linked to tasks, projects and journal entries; who you are waiting on and when they were last in the journal. |
| **Shopping** | Lists, quantities with + and −, store groups, moving an item to another list, purchase ticks and undo, gift recipients from your contacts. Adding something you have bought before puts it back on the list. |
| **Communications** | Off by default: add `communications` to `SIDEKICK_ENABLED_ROOMS` ([configuration](docs/reference/configuration.md)). One place for the conversations that need something from you. Claude reads your mail and chat through its own connectors, records what needs a reply, a decision or a follow-up, and drafts answers you edit beside it. The queue is grouped by whose move it is, and each matter links to the people, projects and tasks it concerns. In hosts that support MCP Apps app tools, Claude can also open a matter, select matters, switch tab and open the next draft; see [App Tools](#app-tools-claude-inside-the-room). Sidekick itself never fetches or sends messages. Not yet released: you approve a reply in the room, with its recipients, its attachments (shown as file name, type and size; Sidekick stores no file) and whether it is sent or saved as a draft at the mail service. Claude is then given the approved text once and sends it through its own connector. Any change to the reply takes the approval back. |
| **Library** | Not yet released. Off by default: add `library` to `SIDEKICK_ENABLED_ROOMS` and turn it on in the room's settings. Articles, pages and texts you want to read or keep. Claude reads a page and saves the cleaned text; the server never fetches an address. You mark how far you have read and what to read next, and Claude keeps wiki pages that link the sources by topic. Claude can propose short question and answer cards from a source; you choose which to keep, and the Start room shows the cards that are due each day. The Library can be mirrored to a folder in an [Obsidian vault](docs/operate/library-vault.md). |
| **Priorities** | A short board in the Start room for what matters most: three tiers, Top, Important and Not now, with at most three entries each. Revise it whenever things change. The assistant uses it to judge what comes first, and in the agenda and the review queue it breaks ties between your tasks. |
| **AI steps** | Hand a task to AI: Claude drafts a plan of steps for you and for AI, you approve it in the app, and the AI steps run within money caps and a limit of attempts, with each result for you to accept or redo. |
| **Automations** | Recurring AI work that only proposes: you approve each automation's spec, its runs record suggestions, and nothing changes until you decide. Applying cleared suggestions without a click is off by default and needs a separate confirmation. |
| **Ready conversations** | Standing prompts, such as a morning review, that Claude can offer on a schedule; an instruction you did not write yourself is shown as unverified text. |
| **Control** | Trash and restore, recent changes, the connections that can reach Sidekick (revoked after a confirmation), and controls for Sidekick's memory. Permanent deletion is not a public tool. |
| **Memory** | Optional Hindsight memory derived from your records, with per-source switches, pause and per-record exclusion. |
| **Android** | Pairing, Start, Work, Journal and Shopping rooms (check off, add and edit tasks, write the journal and add photos, keep lists, review suggestions), a trash with undo, a Today widget, and reminders over UnifiedPush through your own hardened ntfy server, with ntfy.sh as a fallback. Not yet released: Contacts, Communications, Library and Control in the app, under More; approving a reply after the screen lock or a fingerprint (the phone never sends); sharing a link or text to the Library; the reminder buttons Done, Tomorrow and In 15 min; a count of which apps interrupt you, and a summary twice a day of the notifications you choose, both off until you turn them on and kept on the phone only; and health data from Health Connect (see Health data). |
| **Watch** | Not yet released, and no signed build yet: a Wear OS app in `frontend/android/wear` with today's tasks (Done and Tomorrow) and the shopping lists, a Tile and a complication. The server's side of pairing is in [Pair a watch](docs/operate/pair-watch.md): the watch shows a short code and you approve it on the server. |
| **Web workspace** | Not yet released. Off by default: an optional page for your own browser with Work, Contacts and the review of triage runs, in the same views as in Claude and with keyboard shortcuts. It is a process and port of its own, reachable from your own computer only unless you put your own HTTPS proxy on a private network in front. There is no chat on the page. Claude can see what you have open, so you can say "this one", and you can mark up to 25 tasks and say "the ones I have marked"; a switch on the page turns that off. See [The web workspace](docs/operate/web-workspace.md). |
| **Health data** | Not yet released. Nothing is stored or shared until you consent from a paired phone. One value per day for sleep, steps, distance, active time, exercise, resting heart rate and heart rate variability, read from Health Connect, and short check-ins about how you are. Start shows last night's sleep and today's movement. Claude reads them only with a separate consent. They change no task or reminder and stay out of memory, search and automations. They are not intended to diagnose, prevent, monitor or treat any condition. See [Health data](docs/guide/README.md#health-data). |

On a wide screen the room strip names each room; on a phone the open room shows its icon and name, and the others an
icon only.

The MCP apps' labels are Swedish by default (Start = Home, Arbete = Work, Dagbok = Journal, Kontakter = Contacts, Inköp = Shopping, Kommunikation = Communications, Bibliotek = Library, Minne och kontroll = Memory and control).
Set `SIDEKICK_MCP_APP_LOCALE=en` on the server for English. The Android app has its own language setting; see
[Languages](docs/reference/languages.md#the-android-app).

## Talk your day through with Claude

The most effective way to use Sidekick is a conversation with Claude in voice mode while you walk, cycle or drive. Don't dictate commands: let Claude ask about your day and talk freely about whatever is on your mind. Ten minutes of conversation usually turns into a good number of tasks, journal entries and links, and clears your head of the things that keep going round in it.

- Start with something like: "Ask me how my day has been, and help me get on top of everything I need to do."
- Claude asks follow-up questions: who is involved, when it has to happen, what belongs together. Then it creates the tasks, journal entries and contacts in Sidekick and links them.
- With other connectors in Claude, it can also go through Slack, email and your calendar to add tasks you missed and book meetings.
- Only talk when it is safe, for example hands-free in the car.

## Priorities

When you are behind and have too many different things to get a grip on, Priorities gives you one short board to look at. It has three tiers, **Top**, **Important** and **Not now**, with at most three entries in each. An entry is your own short text, and you can revise the board whenever things change.

An entry can be linked to an area, project, process, contact or task, up to three links. Links the assistant proposes start as *unverified* until you confirm them. A link goes back to unverified if you reword the entry, or if the linked thing is finished or trashed. The assistant can also add a one-line reading of what it thinks an entry means, so there is something for you to correct.

The assistant sees a compact view of the board in the Start room and can read it whenever it makes a judgement call, such as choosing the priority of a task or deciding what to ask about in a journal conversation. Tasks that belong to a confirmed priority carry a derived tier. In the agenda and the review queue in Work, that tier breaks ties, so when many things are overdue, what matters most comes first. Dates still win, the board never rewrites a task's own priority, and nothing is hidden or muted.

Changes are kept as history, so a past day in the journal can show what mattered then. Priorities stay out of logs and are not sent to the optional memory provider.

## What Claude can do

Claude works through a curated set of MCP tools, so you ask in plain language and it picks the tool. The core tools per room (all of them are in the [MCP tool reference](docs/reference/mcp/index.md)):

- **Start and overview:** `get_start` opens the Start room, `get_today_brief` for what matters today, `search` across your records, `list_recent_changes` for what changed.
- **Work:** `get_work_agenda` and `get_work_board`, `list_tasks`, `create_task` and `update_task`, plus steps, projects and processes, and `link_external_reference_to_task` for a mail, event or document. Not yet released: `start_triage_run` and `submit_triage_verdicts` for a triage run, and `get_open_view` for what you have open in the web workspace.
- **Journal:** `write_journal_entry`, `get_journal_day` and `list_journal_entries`, and `set_daily_journal_summary` for a day's summary.
- **Contacts:** `list_contacts`, `create_contact` and `get_contact_context`, with links to tasks and projects.
- **Communications:** `get_communications` and `get_communication_item`, `save_communication_items` to record or update matters, and `save_communication_draft` for a reply draft.
- **Library (not yet released):** `save_to_library`, `list_library` and `search_library`, `save_library_page` for a wiki page, and `propose_review_facts` for cards to remember.
- **Priorities:** `get_priorities` and `set_priorities` (at most three changes per call).
- **Shopping:** `get_shopping_list`, `add_shopping_items` and `set_shopping_items_purchased`.
- **AI steps:** `set_ai_plan` and `get_ai_plan`, `start_ai_step` and `review_ai_step_result`.
- **Automations and suggestions:** `save_automation` drafts one, `start_automation_run` and `record_automation_results` run it, `list_suggestions` and `decide_suggestions` (at most three at a time, when you ask) handle what it found, and `undo_suggestion` takes an approval back.
- **Health (not yet released):** `get_health` and `record_check_in`, which answer "not shared" until you consent.
- **Control and memory:** `move_to_trash` and `restore_from_trash`, `list_connections`, and `recall_memory` when the optional memory is on.

Some decisions are yours alone: approving an AI plan, an automation, a group of safe suggestions or (not yet released)
a reply in Communications happens in the room, not through a tool Claude can call. The app proves the decision to the server with a signed, single-use ticket that is valid
for 15 minutes.

### App Tools: Claude inside the room

In hosts that support MCP Apps app tools (currently Claude on the web and Claude Desktop, in preview), the
Communications room gives Claude a few tools of its own while the room is open. Claude can see what is open, open a
matter or the next draft, select matters and switch tab. They only change what the room shows: they cannot write,
approve or send, and each is something you could do by hand. A host without the feature never calls them and the room
works the same. They are on by default; set `SIDEKICK_MCP_APP_TOOLS=false` to turn them off. See
[MCP Apps](docs/explanation/architecture/mcp-apps.md#app-tools).

## What it looks like

The rooms in Swedish, the default language, with fictitious sample data in a simulated host:

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/work-status-board-dark.png" width="200" alt="Work room, status board in dark mode, with a To do group of fictitious tasks."><br><strong>Work</strong><br>Status board, dark mode</td>
    <td align="center" valign="top"><img src="docs/images/rooms/journal-day.png" width="200" alt="Journal room showing one day with week navigation, a daily summary and two entries."><br><strong>Journal</strong><br>A day with its summary</td>
    <td align="center" valign="top"><img src="docs/images/rooms/contact.png" width="200" alt="Contacts room showing a fictitious supplier with role, organisation and notes."><br><strong>Contacts</strong><br>A person in context</td>
    <td align="center" valign="top"><img src="docs/images/rooms/shopping-list.png" width="200" alt="Shopping room showing a list grouped by store with purchase progress and quantities."><br><strong>Shopping</strong><br>A list grouped by store</td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/communications-queue.png" width="200" alt="Communications room on a phone: fictitious matters grouped under Waiting on me, Waiting on others and For information."><br><strong>Communications</strong><br>Grouped by whose move it is</td>
    <td align="center" valign="top"><img src="docs/images/rooms/communications-matter.png" width="200" alt="One fictitious matter: its title, a linked person and project, Claude's note, a reply draft and the Later and Resolved buttons."><br><strong>Communications</strong><br>A matter with its draft and links</td>
  </tr>
  <tr>
    <td align="center" valign="top"><img src="docs/images/rooms/priorities-card.png" width="200" alt="Priorities card in Swedish, light mode, with fictitious entries under Viktigast, Viktigt and Inte nu, and link badges."><br><strong>Priorities</strong><br>Three tiers, at most three each</td>
  </tr>
  <tr>
    <td align="center" valign="top" colspan="4"><img src="docs/images/rooms/web-workspace-marked.png" width="640" alt="The web workspace in a desktop browser: the agenda in Work with four fictitious tasks marked, and a bar that says Claude can see what is marked."><br><strong>Web workspace (not yet released)</strong><br>Tasks marked for Claude, simulated server</td>
  </tr>
</table>

## How it fits together

Claude and the Android app talk to one Sidekick server; the optional web workspace and the watch app (neither released yet) use the same server. The server applies one set of rules to every request and keeps your records in PostgreSQL, with optional memory and push reminders around it. [How the parts fit together](docs/explanation/overview.md) explains each part, with a diagram.

## How Sidekick is built

Sidekick is developed and maintained by one person, Carl O Mattsson, who directs AI coding agents instead of writing the application code by hand. The application code in this repository was written by agents in Claude Code.

- **What the person decides:** what Sidekick should do and for whom, which features and workflows exist, the architecture and its boundaries, how the rooms should behave, the security and operations requirements, and whether a result is good enough to keep.
- **What the agents do:** read the existing code, implement the change, write the tests and the documentation, and revise the work when a check or the maintainer says it falls short.
- **What keeps it coherent:** written rules in [AGENTS.md](AGENTS.md), the [decision log](docs/decisions/log.md), strict type checking, linting, tests that enforce the architecture's boundaries, and release gates that end in signed artifacts.

The checks catch certain kinds of mistake. They do not prove the code correct, and not every line is read by a person. The maintainer answers for the product's direction and for whether the result meets the requirements.

These agents build Sidekick. They are not the AI you use in Sidekick, which is Claude on your own subscription or key.

[Building Sidekick with AI agents](docs/explanation/ai-native-development.md) describes the method, the checks and where it is still hard.

## Run it

There are two ways. Pick by where Claude will run.

**1. Locally on your computer (simplest).** Sidekick and its database run in Docker on your own machine, and you use it from Claude Desktop through a local MCP server. Everything Sidekick stores and runs stays on your computer.

- You need no public address, domain, TLS certificate or GitHub account, and this route has no phone access.
- You need Linux or macOS with Docker (untested on macOS, see [the macOS notes](docs/operate/work-laptop/macos.md)) and Claude Desktop.
- Only for the optional private Hindsight memory you also need the address of an OpenAI-compatible model server. The setup asks first whether to turn the memory on; the default is no, and then no model server is needed.
- You choose the rooms. What you do in Claude Desktop is still shared with Claude.
- Guide: [Sidekick on a work laptop](docs/start/work-laptop.md) (Swedish: [Sidekick på jobbdatorn](docs/start/work-laptop.sv.md)), started with `bash tools/work.sh setup`.

**2. Your own server, reachable from Claude on the web and phone.** You run Sidekick on a Linux x86_64 machine with Docker Compose, a VPS or an always-on home computer. This route needs a Claude plan that supports custom connectors, a public HTTPS address for the server (a domain, or a tunnel to it; LAN-only access is not enough) and a GitHub account (used to sign in). It is also the route for the Android app. Guide: [First start on a server](docs/start/self-hosted-server.md#first-start).

Sidekick sends no telemetry or analytics; it only contacts the services you configure (GitHub sign-in, push, and the model providers for optional Hindsight memory, AI steps and automations).

### More on the self-hosted server

- **Self-hosted server:** [deploy/selfhost/](deploy/selfhost/) starts with
  `git clone https://github.com/CarlOMattsson/roadlake-sidekick.git`, then copies the `*.example` files, generates your
  secrets, creates the owner and registers the GitHub sign-in before the first `up`. Profiles: `vps` (Caddy terminates TLS
  on your domain) or none (home: bring your own public HTTPS tunnel to `127.0.0.1:8000`).

  Optional profiles: `tailscale` (public HTTPS for a home machine through Tailscale Funnel), `memory` (private
  Hindsight), `backup` (encrypted owner exports, with the journal photos), `push` (reminders through a hardened own
  ntfy) and `ai` (runs approved AI steps on the server with your own Anthropic API key); see
  [Compose profiles and files](docs/reference/selfhost-profiles.md). `update.sh` defaults to a dry run and verifies a digest-pinned, signed image before applying.
  Backups cover owner product data, not a full server image; keep an off-server copy. Not yet released: an optional script that sends the encrypted backups off the server through rclone or to a mounted folder ([off-site backups](docs/operate/offsite-backup.md)), and an optional watchdog that tells you when the public address, the database, a worker or a backup stops working ([watchdog](docs/operate/watchdog.md)). To connect Claude to
  the running server, see [Connect Claude](docs/operate/connect-claude.md); to pair the Android app, see
  [Android app](docs/operate/pair-android.md).
- **Developers:** Sidekick can also run as a local stdio MCP server for Claude Desktop from a source checkout; see step 4 of [Run Sidekick locally as a developer](docs/start/first-contribution.md).
- **Android app:** install the signed APK attached to the GitHub release, or build the app
  from this repository (JDK 21, Android SDK 36, Node.js 22.23.4 or newer), and pair it with your server; see [Build, install and pair Android](docs/operate/pair-android.md).

## Develop

You need Python 3.13 with `uv`, Node.js 22 (22.23.4 or newer) / npm 10 and Docker (for PostgreSQL).
Full steps in [Run Sidekick locally as a developer](docs/start/first-contribution.md):

```bash
git clone https://github.com/CarlOMattsson/roadlake-sidekick.git
cd roadlake-sidekick
[ -f .env ] || cp .env.example .env
uv sync --project backend --all-groups
npm --prefix frontend ci
docker compose -f deploy/compose.dev.yaml up -d db
uv run --project backend yoyo apply --batch \
  --database postgresql+psycopg://sidekick_migrator:sidekick_migrator@127.0.0.1:55440/sidekick migrations
uv run --project backend uvicorn sidekick.api.app:create_app --factory --reload --no-access-log   # from the repository root
npm --prefix frontend run build:mcp-app   # rebuilds the checked-in MCP App resource
```

Sidekick is a modular Python monolith. The FastMCP tools and the companion routes for the Android app call the
same application use cases; PostgreSQL owns records, identity and durable events. See [AGENTS.md](AGENTS.md) for the
conventions that apply to contributors and coding agents, and [CONTRIBUTING.md](CONTRIBUTING.md) for how to
report a bug or suggestion (pull requests are welcome, with a CLA, but handled in a limited way); the checks are in the [development guide](docs/contribute/development.md). The decisions that the code refers to as `D-0xx` are in
[docs/decisions/log.md](docs/decisions/log.md).

## Security

Identity is established by the server, with owner filtering and explicit scopes on every request. Logs and
traces carry no user content or credentials. Claude can read the content that the connector's scopes permit,
including journal text; self-hosting does not keep that content away from Claude or a memory/model provider
you configure. Never commit populated `.env` files or credentials. Report vulnerabilities privately, as
described in [SECURITY.md](SECURITY.md).

## License

Sidekick is **source available**, not open source. It is licensed under the **Roadlake Sidekick Source Available
License**, which is the Sustainable Use License 1.0 with the Roadlake Sidekick Additional Terms. The binding text is
[LICENSE.md](LICENSE.md); this summary is not the license and the text governs.

- You may use and modify it for your own internal business purposes or for non-commercial and private use, and
  distribute it free of charge for non-commercial purposes.
- You may pay a consultant or agency to install, adapt and maintain it on your own installation, but nobody may sell it
  or offer it as a hosted service.
- A license key is optional and verified offline. It is never needed to exercise a right under the license, but without
  a valid key the software shows an unpaid notice, and a valid key removes that notice. The notice may not be removed
  or hidden, and the key check may not be circumvented.

Operators store a key with `python -m sidekick.license.cli set` and check it with `python -m sidekick.license.cli show`.
How keys are verified is in [Enter a license key](docs/operate/license-key.md#how-the-key-is-checked); the license in plain
words and the planned prices are in [License, license key and price](docs/explanation/licensing.md). Third-party
components keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
