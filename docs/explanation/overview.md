# How the parts fit together

[Svenska](overview.sv.md)

<!-- description: How Sidekick's parts fit together: Claude and the Android app, one server with one set of rules, and your PostgreSQL database as the source of truth. -->

How Sidekick's parts fit together: Claude and the Android app on one side, one server with one set of rules in the middle, and your PostgreSQL database as the source of truth.

```mermaid
flowchart LR
    accTitle: How Sidekick's parts fit together
    accDescr: Claude and the Android app reach one Sidekick backend, through MCP tools and companion routes. Both call the same use cases, which read and write PostgreSQL. Workers run beside it, and optional memory and reminders sit around it.
    subgraph clients[Clients]
        claude["Claude<br/>conversation + MCP Apps rooms"]
        android["Android app<br/>same React rooms + Today widget"]
        browser["Your browser (optional)<br/>Work, Contacts, task review"]
    end
    subgraph sidekick["Sidekick: one backend image"]
        mcp["FastMCP tools<br/>mounted in FastAPI"]
        companion["Companion routes<br/>/companion/v1"]
        web["Browser workspace<br/>own process and port, off by default"]
        usecases["Shared application use cases"]
        workers["Workers<br/>automation · memory · push · backup · ai"]
    end
    pg[("PostgreSQL<br/>records, identity, events")]
    hindsight["Hindsight (optional)<br/>derived memory"]
    llm["Model provider<br/>you configure"]
    ntfy["ntfy (optional)<br/>UnifiedPush"]

    claude -- "HTTPS + OAuth, or local stdio" --> mcp
    android -- "paired device credential" --> companion
    browser -- "signed-in session" --> web
    web --> usecases
    mcp --> usecases
    companion --> usecases
    usecases --> pg
    workers --> pg
    usecases -. recall .-> hindsight
    workers -. retain .-> hindsight
    hindsight -.-> llm
    workers -. reminders .-> ntfy -.-> android
```

- **Claude is the main interface.** It calls a curated set of MCP tools; the rooms (Start, Work, Journal,
  Shopping, Contacts, Control and, when turned on, Communications and Library) are MCP Apps that Claude renders in a sandbox and that reach the server only through the
  host bridge. See
  [MCP Apps as Sidekick's product frontend](architecture/mcp-apps.md). Every tool, with its scopes and
  parameters, is listed in the [MCP tool reference](../reference/mcp/index.md).
- **One backend, one set of rules.** FastMCP is mounted inside a FastAPI app. The MCP tools and the Android
  companion routes call the same application use cases, which own authorization, owner filtering, versions and
  idempotency. PostgreSQL holds the authoritative records.
- **The Android app** runs the same React rooms from packaged assets and talks to a closed list of companion
  routes with a paired, revocable device credential, not to the MCP endpoint
  ([ADR-005](../decisions/adr/ADR-005-native-android-app.md)).
- **The browser workspace** is optional and off by default. It is a process of its own that shows Work, Contacts and task review to a browser on your own computer or private network. It has no chat and serves neither `/mcp` nor the companion routes ([web workspace](../operate/web-workspace.md), [ADR-019](../decisions/adr/ADR-019-optional-browser-workspace.md)).
- **Workers** are separate processes from the same image: the automation worker turns due recurring processes
  into tasks; the optional memory, push, backup and ai workers keep Hindsight in step, deliver reminders after
  commit, write encrypted owner exports, and run approved AI steps and the automation check.
- **Memory is derived and rebuildable.** Hindsight is fed from your records, recall is checked against
  current PostgreSQL state, and it never grants authority. Sidekick calls a language model only in the optional `ai` worker (AI steps you run and the
  automation check); Hindsight calls the model provider you configure for it.
