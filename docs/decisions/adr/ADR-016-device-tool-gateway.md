# ADR-016: A paired device reaches the curated MCP tools through reviewed device tool routes

- Status: Accepted, 2026-12-16. Amends ADR-005 ("A closed call list, not a generic executor"), the wording of D-053
  ("reviewed authorization contracts, not generic execution"), ADR-007 (device capabilities) and ADR-015 section 3
  (approval on the phone). The gateway and the Priorities room are delivered; the other rooms follow one at a time.
  Amended 2026-12-30 by ADR-019: the gateway also serves a browser.
- Date: 2026-12-16
- Owners: Sidekick application maintainers

## Context

The phone runs the same React rooms as Claude, and a room calls a tool as `call(name, args)`. Until now every call was
mapped by hand to a companion route with its own request body, a capability, a Caddy rule and a frontend planner: 66
routes for about 60 of the 167 tools. Doing the rest that way writes the input schema of each tool a second time, in
Python, TypeScript and the proxy, and the copies drift apart (bounds, null rules, NUL checks, `NoImageData`).

The phone is to do everything Claude can do in Sidekick. There is one user, so the question is how
a tool becomes reachable from a device by one reviewed decision per tool, without a device holding more than the owner
or Claude approving something for itself.

## Decision

1. **A reviewed table.** `DEVICE_TOOLS` (`backend/src/sidekick/companion/device_tools.py`) has one row per tool a device
   may call: the tool name, the device capability that opens it, an optional second capability, and an offline policy
   (`none`, `queue`, `queue_encrypted`). Every other tool is in `NOT_ON_DEVICES` with a reason. A test requires each MCP
   tool to be in exactly one of the two, so a new tool reaches no phone until someone decides.
2. **One route per row.** The server registers `POST /companion/v1/tools/<name>` for each row. There is no tool-name
   parameter and no caller-supplied URL, so a name that is not a row is a 404 before anything runs. The route verifies the
   device credential as every companion route does, checks the row's capabilities before it reads the body (at most
   256 KiB, a JSON object), and refuses an `idempotency_key` in the body: the key is the `Idempotency-Key` header.
3. **The same tool, in process.** The route runs the registered tool with `FastMCP.call_tool` on a second, private
   instance built by the same `create_mcp_server` factory. That instance is never mounted on HTTP, has no auth provider,
   no network entrance and no HTTP schema lookup; its actor provider, its decision-ticket client and its change source come
   from a `Channel` given at construction, never from a global. The public `/mcp` instance never reads the device call,
   so a device credential is not an MCP token (ADR-007's purpose separation stands). The whole middleware chain runs for a
   device as for Claude: NUL and schema checks, the write-reply scopes, confirmation checks and decision tickets, request logs.
4. **The actor.** The device's owner, holding the scopes the tool needs (`TOOL_SCOPES`) minus `communications:deliver`,
   `ai:run` and `automation:run`, which no device holds, and minus the scopes of rooms the instance switches off. A tool
   that needs one of those scopes is never a row (a test), so a phone neither sends a reply nor runs AI work or an
   automation. Of the scopes a tool only may use (a part of its answer, an argument), the actor holds one only when the
   device holds the capability of that scope's room (`OPTIONAL_SCOPE_CAPABILITY`); a scope with no entry is never given
   that way, so a device paired for one room reads no other room's records through a tool of the first.
5. **Capabilities.** One per room and class: read, write, decide, erase, admin (`companion:priorities:read`,
   `companion:priorities:write`, and so on). A row's class is at least what its annotations and meta imply (a test).
   Capability names are stored on devices and clipped to `COMPANION_SCOPES` when a credential is verified, so they are only
   added, never renamed. The `app` preset holds all of them and `widen_phones` gives them to existing phones at start. The
   watch preset holds none of them.
6. **Decisions.** The private instance binds decision tickets to `companion:<device id>`, so a ticket issued to a device
   is refused for any other client and the reverse (a test). A tool that requires a ticket still requires one. Whether a
   phone may approve a reply, and how it proves presence, is decided with that room's step.
7. **Answers.** `200 {"api_version", "tool", "structured", "tickets"?}`: the tool's structured content and the tickets it
   issued, never the text blocks written for a model. A refusal is the tool's closed error code mapped to the existing
   companion problem envelope (403 `forbidden`, 404 `not_found`, 409 `conflict` with the closed reason, 422
   `validation_error`; anything else is a 500 with no text). The reasons a 409 may carry are the closed list
   `CONFLICT_REASONS` (`stale_version`, `not_completed`, `own_device`, `plan_changed`, `plan_not_approved`,
   `step_not_ready`, `run_not_open`, `ai_limit_reached`, `ai_runner_off`, `ai_budget_reached`, `automation_changed`,
   `answer_not_changeable`); any other reason is dropped, and the error's own text never leaves the server. No argument
   value is logged or echoed.
8. **Input schemas are a client contract.** For a listed tool the input schema changes additively only: a new optional
   argument, a wider bound or a longer enum; anything else needs a new tool name.
   `contracts/device-tool-inputs.baseline.json` holds the schemas as first listed and a test fails when a current schema
   stops accepting what the baseline accepts. The same test proves the check on deliberately broken schemas.
9. **Discovery.** `GET /companion/v1/device` answers `tools`: the names this device may call now (its capabilities, and
   the rooms that are on). `contracts/companion-api.generated.json` documents each tool route with the tool's own input
   and output schema.
10. **What stays hand-written.** The routes native code uses (pairing, device, push, reminders, Today, the widget, the
    watch, the photo routes, share capture, licence) and the room routes that already exist. A room route that duplicates
    a listed tool is retired after one release in which `/device` names the tool.

## Rooms on devices

- Priorities: `get_priorities`, `set_priorities` (`companion:priorities:read`, `companion:priorities:write`).
- Ready conversations of Start: `list_ready_conversations`, `save_ready_conversation`, `skip_ready_conversation`,
  `start_ready_conversation` (`companion:ready:read`, `companion:ready:write`).
- Contacts: the thirteen contact tools (`companion:contacts:read|write|erase`). Taking an alias or a link away is `erase`,
  as the tools' destructive annotations require. A row that names a project or a task (a link, the context of a contact,
  the contacts of a task) also needs `companion:tasks:read`, the capability that reads the record on the other side.
- Automations: `list_automations`, `get_automation`, `get_automation_report` (`companion:automations:read`),
  `save_automation` (`companion:automations:write`) and `approve_automation` (`companion:automations:decide`). A write and
  an approval also need the read capability. An approval takes the ticket the read of that automation hands the device,
  bound to the device and to the digest it was shown, and holds the write scope of an effect the automation may propose
  (a task, a contact) only when the device holds that room's capability. Running an automation is never a row.
  `mark_automation_report_seen` (`companion:automations:write`, with the read capability) takes no ticket; the server
  counts a call made through the gateway as the owner's own app, because a paired phone is the owner's interface and never
  Claude. That holds only for an app-only tool that takes no ticket: a tool that takes tickets still needs its ticket from
  the phone, and the public MCP endpoint is never an app channel. `export_automation_report_html` is a file for download
  and stays off devices.
- Work structure: Domains, Processes, Projects, tags and saved views (`get_work_hierarchy`, `list_domains`, `get_domain`,
  `list_processes`, `get_process`, `list_projects`, `get_project`, `list_tags`, `list_saved_work_views`, and the writes
  `create_domain`, `update_domain`, `create_process`, `update_process`, `create_project`, `update_project`,
  `create_saved_work_view`, `update_saved_work_view`, `archive_saved_work_view`, `restore_saved_work_view`). They reuse the
  phone's Work capabilities and add none: reads are `companion:tasks:read` (the hierarchy lists the tasks under its nodes,
  and a Project's detail counts them), writes are `companion:work:write` with `companion:tasks:read`. Archiving is a
  change of status or a saved view's own archive, never a deletion. None is queued offline; `update_project` for the
  fields of the phone's edit route stays on that route, which is.
- Control: `list_recent_changes`, `show_work_changes`, `list_assistant_activity`, `get_memory_status` and
  `get_ai_usage` (`companion:control:read`); `exclude_from_memory` (`companion:memory:write`); `set_memory_settings`
  (`companion:memory:erase`, because turning a domain off deletes its memory documents, and `companion:control:read` for
  the version it takes); `list_connections` and `revoke_connection` (`companion:connections:admin`). None is queued
  offline. A device lists its owner's connections and revokes one with the ticket that list hands it, bound to that
  device (`revoke_connection` is app-only and refuses a call without it). A device never revokes itself: that is a 409
  `conflict` with the reason `own_device` and the ticket is not spent, so a lost phone is revoked from another phone or
  from Claude, and a phone leaves on purpose by unpairing in its own settings. A revocation is logged as
  `mcp_connection_revoked` with `connection_actor` `companion:<device id>`, the kind, the connection's id and the request's
  correlation id, which is also on the audit row of the revocation; no token, digest or label is logged or answered.
- Work board and steps: `get_work_board`, `list_step_actions` and `list_task_external_references`
  (`companion:tasks:read`); the actions of a Step (`create_step_action`, `update_step_action`, `complete_step_action`), the
  order of a board column, of Steps and of actions (`reorder_work_board_column`, `reorder_task_steps`,
  `reorder_step_actions`), the batches of Tasks (`create_tasks`, `review_tasks`, `reschedule_tasks`) and
  `link_external_reference_to_task` (`companion:work:write`, which already covers creating and editing a Task, and
  `companion:tasks:read` for the record each answers with). No new capability. A batch holds what the tool allows (20 Tasks
  at most, a whole column for an order) and is refused whole when one item is stale. A card on the board names the Contact it waits on only for a device that also holds
  `companion:contacts:read`. The task screen keeps reading a task's references on `GET tasks/<id>/external-references`.

- Steps of a Task: `list_task_steps` (`companion:tasks:read`); `create_task_step`, `update_task_step`,
  `complete_task_step`, `archive_task_step`, `restore_task_step`, `archive_step_action` and `restore_step_action`
  (`companion:work:write`, with `companion:tasks:read`); and `unlink_external_reference_from_task`
  (`companion:work:erase`, with `companion:tasks:read`), the one of these that takes something away for good. No new
  capability. The task screen keeps reading and checking off a Step over its own routes. The phone's Work room adds a
  Step, archives one and restores it through the gateway, and writes a plan for AI steps with its own form (below),
  because there is no Claude on the phone to ask.
- Plan for AI steps: `get_ai_plan`, `list_ai_steps` and `get_ai_step_run` (`companion:tasks:read`); `set_ai_plan`,
  `cancel_ai_step_run` and `review_ai_step_result` (`companion:work:write`, with `companion:tasks:read`); and
  `approve_ai_plan` and `run_ai_plan` (the new `companion:work:decide`, with `companion:tasks:read`). Approving takes the
  ticket the read of that plan hands the device, bound to the device and to the digest it was shown; running the plan
  on the server spends the owner's AI budget, so it takes a ticket bound the same way, needs the server's model price, and
  the use cases' cost caps and daily limit of starts apply unchanged. `list_ai_steps` accepts `tasks:read` as an
  alternative to `ai:run`, so it is a row. `start_ai_step` and `report_ai_step_result` need `ai:run`, which no device
  holds, and are not rows.
- Journal: the reads (`list_journal_entries`, `get_journal_entry`, `get_journal_day`, `get_daily_journal_summary`,
  `get_journal_source`, `list_pending_journal`, `get_journal_draft`) under `companion:journal:read`; the owner's own
  writing (`create_journal_source`, `create_manual_journal_entry`, `write_journal_entry`, `update_journal_entry`,
  `set_daily_journal_summary`, `update_journal_draft`) under `companion:journal:write` with the read capability; and
  putting a draft aside or finishing it (`reject_journal_draft`, `finalize_journal_draft`) under the new
  `companion:journal:erase`, with the read capability, because both are destructive. A draft names Projects, Tasks and
  Contacts only to a device that holds the capability that reads them, and finishing one that changes a Task needs
  `companion:work:write`. The words a phone writes wait encrypted in its outbox when no network answers (`QUEUE_ENCRYPTED`);
  the outbox holds entries today and the other writes are refused offline until it has a kind for them. The photo tools
  stay off devices.
- Shopping: the two reads (`list_shopping_lists`, `get_shopping_list`) under the new `companion:shoppinglist:read`
  and the six writes (`create_shopping_list`, `update_shopping_list`, `add_shopping_items`, `update_shopping_item`,
  `set_shopping_item_purchased`, `set_shopping_items_purchased`) under `companion:shoppinglist:write` with the read
  capability. The capabilities are new because the watch holds `companion:shopping:read|write` for its own routes and
  no tool row is open to it. Naming a gift recipient, and seeing the name, also needs `companion:contacts:read`. Adding
  items and ticking one off are queued offline.
- Repetition: `get_review` under the new `companion:review:read`; `answer_review`, `update_review_settings` and
  `suspend_review_card` under `companion:review:write` with the read capability; `get_review_card` under
  `companion:review:write` with `companion:library:read`, because a card is library text and the tool is app-only,
  which a plain read capability does not name. The older `companion:review` opens only the routes it already did.
- Search, memory and the overview: `search`, `recall_memory` and `get_today_brief` (`companion:search:read`). The
  capability opens the tool and no room's records: each answers with the kinds of record whose room the device also
  holds a capability for (`companion:tasks:read`, `companion:contacts:read`, `companion:journal:read`, and for the
  overview `companion:shopping:read` and `companion:priorities:read`), and a search that names a kind the device cannot
  read is refused whole. `search` and `recall_memory` are not usable, and not listed in `/device`, without at least one
  such room capability.
- Communications: `get_communications` and `get_communication_item` (`companion:communications:read`);
  `save_communication_items` and `save_communication_draft` (`companion:communications:write`, with the read capability).
  A draft is saved as editing, ready for review or cancelled, never approved. Reading names the person, task or project a
  matter links to only for a device that also holds that room's capability. `decide_communication_draft` (approve,
  withdraw or reopen a reply draft) is the owner's decision under the new `companion:communications:decide`, with the read
  capability. It takes the ticket that the read of the matter hands the device, bound to the device, the draft, the decision
  and the digest of the text shown, so a missing, borrowed, spent, expired or stale ticket is refused. It sends nothing:
  the hand-over (`begin_communication_delivery`, `record_communication_delivery`) needs `communications:deliver`, which a
  device never holds, and the reply goes out afterwards from the owner's own connector. The phone asks for the screen lock
  or a fingerprint before it makes this call, as it does for the other decisions and for taking something away for good;
  that is a check in the client only, and the server's checks are the ticket and the capability. `poll_communications`,
  `set_communication_context` and `record_communication_review` are not rows yet. Communications stands under Mer in the
  phone when the server names the room; the phone sends nothing, and approving a reply asks for the fingerprint first.
- Library: the reads (`list_library`, `search_library`, `get_library_item`, `get_library_page`, `list_review_facts`) under
  `companion:library:read`; the writes (`save_to_library`, `update_library_item`, `save_library_page`,
  `update_library_settings`, `propose_review_facts`, `trash_review_fact`) under `companion:library:write` with the read
  capability; `process_library_capture`, which throws a raw capture away for good, under the new `companion:library:erase`;
  and `decide_review_facts`, the owner's yes or no on the facts a source proposes, under the new
  `companion:library:decide` with the read capability and a ticket bound to the proposal. A yes makes a Repetition card,
  so the row's scopes include the Repetition write scope and no other Repetition record is read or changed.
  `capture_to_library` keeps the share sheet's route and its encrypted outbox, and `export_library_vault` is a download,
  so neither is a row. The earlier routes that listed the library, read one source and set its reading state are gone: the
  rows replace them, and `POST /companion/v1/library/captures` is the one library route left. The Library stands under
  Mer in the phone when the server names the room.

## What this does not change

Purpose-separated credentials, the 30-day credential lifetime and revocation, idempotency and versions in the use cases,
the outbox rules of ADR-005, and that Claude can never approve a send: it holds no companion credential and cannot obtain a
ticket bound to a device.

## Alternatives considered

- **A hand-written route per tool** (the earlier method): a second copy of every input schema, roughly 150 lines per tool.
- **The phone as an MCP client of `/mcp`**: breaks ADR-007's purpose separation, ties installed apps to protocol and
  FastMCP changes, and shows the phone the model's whole tool surface.
- **Rewriting every tool as a framework-neutral function**: a generic tool framework that touches all 167 tools.

## Consequences

- The input schema of a listed tool is a contract with installed apps and the watch.
- `FastMCP.call_tool` and its middleware semantics are a dependency of the companion adapter. fastmcp is pinned, and the
  gateway tests cover the whole chain.
- Two FastMCP instances are built in one process; the second is built on the first device call (about 0.2 s).
- The set of consumed decision tickets is held in memory per process, as for Claude; a deployment with more than one API
  process must say so before a ticketed tool becomes a row.

## Evidence (2026-12-16, fastmcp 4.1.6, mcp 2.3.0)

KNOWN (proved by `tests/mcp/test_device_gateway.py` and `tests/api/test_companion_tools.py`):

- `call_tool` runs the middleware chain with no HTTP request and no access token: a NUL, a schema error, a reply-scope
  refusal, request logging and idempotency all answer as for Claude.
- The device call (actor, correlation id, change source) follows the tool into its worker thread. The change is audited as
  `you` with the request's correlation id, and a call outside a device call has no actor.
- Two instances in one process coexist: both list the same tools, the span allowlist and the log redaction are additive
  and idempotent, and the public instance refuses a call while a device call is active.
- A device credential gets 401 from `/mcp`.
- Speed: `get_priorities` through the gateway p50 5.3 ms and p95 12.9 ms over 300 calls, against p50 3.5 ms for
  `GET shopping/lists`, 10.8 ms for `GET work/agenda` and 33 ms for `GET start` on the same machine.

OPEN:

- The in-memory ticket set assumes one API process. P1, Sandlåda, the self-hosted compose file and the image's default
  command all start uvicorn without `--workers`, so it holds today (`revoke_connection` is the first ticketed row); a
  deployment that runs more than one API process must move the set to a shared store before it relies on that row.
- `GET /device` does not yet carry a hash of the input schemas; it needs the Kotlin plugin to hand `tools` to the web side
  too, so the frontend lists the gateway tools statically until then (an older server answers 404 for them).
- Presence for decide, erase and admin rows (screen lock or biometrics) is a check in the client only, and the server
  cannot tell a call with it from a call without it. The library's `process_library_capture` and `decide_review_facts`
  are among the rows it guards, and so are approving suggestions of automations (one card, a group, or taking an approval
  back), which have routes of their own.
- `revoke_connection` on a phone requires the screen lock (biometrics, with the device PIN as the fallback) before the
  app sends the call, so a stolen unlocked phone cannot end the owner's other connections. The check is built in the
  Android app; the server cannot tell a call with it from a call without it, so any paired device that holds
  `companion:connections:admin` can still revoke when it skips the check.
- The audit row of a revocation records the owner and the correlation id, not which client made the call; the actor is
  in the `mcp_connection_revoked` log line with the same correlation id.
- The Control room stands under Mer in the phone when the server names it: the trash over its own route, the history,
  memory and connections over the device tools, with the room's transport holding and sending the tickets. Revoking a
  connection and turning a memory domain off with its documents ask for the fingerprint first, and a phone that tries to
  revoke itself is told so (the 409 reason `own_device`). The phone's own settings stay at the end of every ⋯ menu.
- The baseline is the schemas as first listed. It is advanced at a release, not per change.

## Amendment 2026-12-30: the gateway also serves a browser

[ADR-019](ADR-019-optional-browser-workspace.md) runs the browser workspace's tools the same way. The private server and
the handling of an answer or refusal are shared (`backend/src/sidekick/mcp/in_process.py`); each caller builds its own
instance with its own actor provider and ticket client. The browser has its own table (`WEB_TOOLS`,
`backend/src/sidekick/web/tools.py`), its own process and the ticket client `web:<session id>`, so neither a phone's
ticket nor Claude's is good there or the reverse. `DEVICE_TOOLS` and the device rules above are unchanged.
