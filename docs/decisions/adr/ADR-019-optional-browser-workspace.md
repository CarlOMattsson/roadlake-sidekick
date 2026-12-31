# ADR-019: An optional browser workspace on its own local listener, and group approval on a desktop

- Status: Accepted, 2026-12-30, by the owner. Partly amends D-052, D-082 and D-092, and amends ADR-005 and ADR-009
  (a third surface). As a consequence it amends ADR-007 (a browser session) and ADR-016 (the gateway serves a browser).
- Date: 2026-12-30
- Owners: Sidekick application maintainers

## Context

The product UI is one MCP app shown by Claude, plus the Android app. Some work suits a large screen and a keyboard,
such as checking hundreds of proposed task decisions. In Claude the host decides the size of the view, may keep keys
for itself, and replaces an open view when the model opens another one from the same connector.

- `KNOWN` ADR-007 states that there is no web sign-in, no session and no cookie.
- `KNOWN` A public tunnel reaches the API process from loopback, so a peer address does not tell a local caller apart.
- `KNOWN` The rooms take all data through `RoomTransport`, and ADR-016's gateway runs a reviewed tool in process.
- `KNOWN` The server cannot tell whether a conversation is spoken or typed.

## Decision

1. **The same rooms, no new product.** The workspace mounts the existing React rooms with a third `RoomTransport`. It
   has no chat, no model call and no assistant. Claude works beside it against the same server.
2. **Its own process and port.** It is off by default, listens on loopback, and never serves `/mcp` or
   `/companion/v1`. Those listeners never serve the workspace.
3. **Local or private network only.** Other machines of the owner need an HTTPS proxy on a private network. The
   process refuses to start with a plain HTTP origin that is not loopback.
4. **A reviewed tool table.** `WEB_TOOLS` has one row and one route per tool, run through the gateway with the scopes
   the tool requires. Sending replies, running AI work or automations, and administrative scopes are never available.
5. **Sign-in by a single-use code** that the operator creates on the server and that lives ten minutes. It becomes a
   credential with the purpose `web`, stored as a keyed digest, that no other verifier accepts.
6. **The cookie** is HttpOnly and SameSite=Strict, and over HTTPS also Secure with the `__Host-` prefix. It lasts 30
   days, or 7 days without use, and is revoked from the list of connections.
7. **Cross-site protection.** A write needs an exact `Origin`, a JSON body and a custom header. A `Sec-Fetch-Site`
   other than `same-origin` is refused, `Host` is checked against a fixed list, and no CORS header is sent.
8. **Content security policy.** Scripts, styles and connections are same-origin, with no inline script or framing.
9. **Freshness by polling** a change marker while the page is visible. There is no event stream or service worker, and
   the browser stores only the cookie and display preferences.
10. **Group approval of at most 25 on a desktop.** The rows are low-risk task proposals from one review run. Three
    examples have been shown, the owner confirms twice, and one undo restores the whole group. Risky rows are
    decided one by one.
11. **The channel decides the limit, not the voice.** No model tool approves a row or a group of a review run, spoken
    or typed. A group needs a decision ticket bound to the client, the group's digest and the desktop surface. The
    server issues one only to the browser workspace and to a Claude view whose host reports a desktop or web
    platform. A phone gets none. Elsewhere the limit of three per spoken confirmation stays as it is.

## Alternatives rejected

- **The companion API from the browser:** its credential is made for native storage, and its routes may be public.
- **An MCP host in the page:** it puts a token in script and makes the project maintain a host.
- **A path on the API's own port:** one proxy rule or tunnel would publish it.
- **A packaged desktop application:** it adds packaging and an update channel for the same rooms.
- **Asking the model whether the owner is speaking:** the answer is a claim that nothing can check.

## Consequences

- There is a cookie-bearing surface to test and maintain, and a third transport for each room.
- The platform a Claude host reports is a claim. It prevents mistakes and does not stop a modified client.
- Malicious software running as the owner on the same computer is outside what this design can stop.
- An installation that does not enable the workspace runs no new process and opens no new port.

## Evidence

`KNOWN` (2026-12-30) The server side is delivered and tested: origin, host, fetch metadata, form posts, bind address,
single-use and expired codes, revocation, purpose separation, the tool table, ticket binding between the browser and
Claude, the limit of 25 and exact group undo (`backend/tests/api/test_web_guard.py`, `test_web_sessions.py`,
`test_web_tools.py`, `backend/tests/mcp/test_triage_group.py`).

`KNOWN` (2026-12-31) The page (decision 1) is built from `frontend/src/web` and checked in under
`backend/src/sidekick/web/static`. Its tests cover the sign-in and the views over a made-up server
(`frontend/tests/web`, `frontend/tests/e2e/web-workspace.spec.ts`), and a run against the real process covers a
decision on a row and on a group, a stopped undo and a revoked session
(`frontend/tests/e2e-real/browser-workspace.spec.ts`).

`OPEN` A full-screen trial in Claude and cookie behaviour in the supported browsers remain to be checked before a
release.

## Implementation notes

- A process that listens beyond this computer also needs `SIDEKICK_WEB_ALLOW_WIDE_BIND=true` (a container whose
  published port is bound to 127.0.0.1); without it a non-loopback bind stops the start, and a request that arrived on a
  non-loopback address is refused.
- The table includes approving an AI plan, which takes a decision ticket. Running a plan on the server is not a row.
- The session holds read and write scopes of tasks, projects and contacts and the read scope of priorities.
