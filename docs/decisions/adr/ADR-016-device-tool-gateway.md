# ADR-016: A paired device reaches the curated MCP tools through reviewed device tool routes

- Status: Accepted, 2026-12-16. Amends ADR-005 ("A closed call list, not a generic executor"), the wording of D-053
  ("reviewed authorization contracts, not generic execution"), ADR-007 (device capabilities) and ADR-015 section 3
  (approval on the phone). The gateway and the Priorities room are delivered; the other rooms follow one at a time.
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
   automation.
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
   `validation_error`; anything else is a 500 with no text). No argument value is logged or echoed.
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

- The number of API worker processes in P1 and self-hosted installs (the in-memory ticket set) is not yet read; it matters
  at the first row with a ticketed tool.
- `GET /device` does not yet carry a hash of the input schemas; it needs the Kotlin plugin to hand `tools` to the web side
  too, so the frontend lists the gateway tools statically until then (an older server answers 404 for them).
- Presence for decide, erase and admin rows (screen lock or biometrics) is designed and not built.
- The baseline is the schemas as first listed. It is advanced at a release, not per change.
