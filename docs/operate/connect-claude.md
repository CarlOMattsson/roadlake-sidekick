# Connect Claude

[Svenska](connect-claude.sv.md)

<!-- description: Add your server as a custom connector in Claude and sign in with GitHub. This is also where you decide which scopes the session gets, and how to remove access. -->

Add your server as a custom connector in Claude and sign in with GitHub. This is also where you decide which scopes the session gets, and how to remove access.

Claude signs in to your server through GitHub, but Sidekick decides who gets in: only the GitHub accounts listed in
`SIDEKICK_MCP_OAUTH_ALLOWED_IDENTITIES`.

**Register a GitHub OAuth app** (GitHub, Settings, Developer settings, OAuth Apps, New OAuth App):

- Homepage URL: `https://<your-domain>`
- Authorization callback URL: `https://<your-domain>/mcp/auth/callback`

`<your-domain>` is the host in `SIDEKICK_MCP_PUBLIC_BASE_URL`, which is also the OAuth issuer. With the `tailscale` profile
it is the node's Funnel name, `<hostname>.<your-tailnet>.ts.net` (see [First start on a server](../start/self-hosted-server.md#first-start)).

- Generate a client secret. Put the Client ID and the secret in `SIDEKICK_MCP_OAUTH_GITHUB_CLIENT_ID` and
  `SIDEKICK_MCP_OAUTH_GITHUB_CLIENT_SECRET`. Sidekick asks GitHub for no permissions beyond who you are.

**Add the connector in Claude.** The server address is `https://<your-domain>/mcp` (no trailing slash, the same host
as `SIDEKICK_MCP_PUBLIC_BASE_URL`). In Claude, open Settings, Connectors and choose to add a custom connector (menu
names vary with the Claude version and plan; on Team and Enterprise plans an organisation owner adds it first; see
[Anthropic's guide to custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)).
Give it a name such as "Sidekick" and paste the address. Do not enter an OAuth client id or secret under Advanced
settings: Claude registers itself with the server. By default only Claude's own callback
(`https://claude.ai/api/mcp/auth_callback`) is accepted as a redirect.

**First sign-in.** Choose Connect. Claude opens your server's consent page, which asks you to approve the connection;
approve it, then sign in with the GitHub account whose id you listed. You land back in Claude with the connector
connected. A GitHub account that is not listed is refused after the sign-in. To check, ask Claude for something Sidekick
holds, for example "What are my open tasks?".

**Pin Sidekick in the sidebar.** Sidekick marks its Start view as an entry point, so Claude can list it on the
[Artifacts page](https://claude.ai/artifacts). There you open Sidekick without writing a prompt, and you can pin it to the
sidebar. It takes:

- the remote custom connector above (a local stdio process is not listed), connected and not blocked;
- the unified Claude experience, which combines chat and Cowork (if the message box still offers **Chat** or **Cowork**,
  your account does not have it); on Team and Enterprise plans the organisation must allow it.

After you update the server, the change can take up to about two hours to appear. To see it at once, open
[your connectors](https://claude.ai/customize/connectors/yours), select Sidekick, open the three-dot menu and choose
**Refresh tools list**. Claude may ask for your approval before the view opens. This follows
[Anthropic's description of entry points](https://claude.com/docs/connectors/building/mcp-apps/entry-points) and has not
been tried in a real Claude yet.

**What the session may do.** A scope is a permission the server checks on every call. `SIDEKICK_MCP_OAUTH_SCOPES`
decides which scopes the connector gets, whatever the client asks for and whatever GitHub says. This is the default and
its limits, in one place:

| The connector gets | Scopes |
| --- | --- |
| By default (the setting blank or unset) | Read and write for every room that is on, the Journal included; `automation:read` and `automation:write`; with the Communications room on, also `communications:deliver` |
| Only if your list names it | `license:write` |
| Never by default, and not meant for this connector | `ai:run` and `automation:run`, which belong to the own token of a routine or a coding agent |

The rooms that are off (`SIDEKICK_ENABLED_ROOMS`) take their scopes off the session. Approving a reply or an automation
still needs your tap in the app, not a scope.

**Narrow or widen it.** A list you set *replaces* the default: the session gets exactly those scopes, so name everything
you want. `selfhost.env.example` has a narrow list commented out; uncomment it to give read access to projects, tasks,
contacts and shopping only. A `selfhost.env` copied from an earlier example may have such a list active, so check the
line. Each room has a `:read` and a `:write` scope (list both, for example `projects:write,projects:read`, when Claude
should read and change); the [Scope reference](../reference/scopes.md) lists them all.

- `license:write` lets the app enter the instance's license key, and also lets Claude list your other credentials
  (personal tokens, paired phones and webhook tokens) and revoke any of them, which cannot be undone. Add it only if you
  want that.
- `communications:deliver` lets Claude take the text of a reply you approved in the app and record what became of it.
  Sidekick sends nothing itself and cannot stop Claude from sending with another connector, so keep that connector's own
  send confirmation on, and never give the scope to a routine or a coding agent. The proof of your tap in the app tells
  OAuth, personal tokens and stdio apart, but not one personal token from another, so treat every token with
  `communications:write` as able to act in your name.
- `tasks:propose`, together with `tasks:read`, lets Claude investigate your open tasks in a triage run and propose a
  verdict for each. It changes no task: approving, changing and rejecting happen in the app and need `tasks:write`.
  A blank setting includes it, also for a connector you added earlier, once the API has been restarted; nothing you
  have to do again. A list of your own does not: add `tasks:propose` to it and recreate the API. A personal token never
  gains a scope: to use this with one, make a new token. It holds only the scopes you name, so give it both
  `--scope tasks:read` and `--scope tasks:propose`, and every other scope the old one had. In Claude, Sidekick offers
  approval of several rows at once only on a computer (at most 25 rows of one chapter that need no reading of their
  own). A paired phone or watch can never get a group approval.
- A local stdio process (Claude Desktop) is not limited by this setting: it holds every scope of the rooms that are on.

After a change, recreate the API (`docker compose --env-file selfhost.env up -d --force-recreate api`). If Claude does
not pick up the change, remove the connector and add it again.

A reply can list attachments, or be meant as a draft that Claude saves in the mail service for you to send yourself. Your
approval then covers that choice and each file's name, type, size and checksum. These are what Claude states: Sidekick never
receives or opens a file, so it cannot tell whether the file that is sent is the one you approved. The app offers approval for
such a reply only when it can show all of it.

**Slow clients.** The API gives a public request one deadline for its whole body to arrive, so a client that drips
bytes gets `408 Request Timeout` instead of holding a worker: `SIDEKICK_BODY_READ_TIMEOUT_SECONDS` (default 30) for
requests in general and the shorter `SIDEKICK_OAUTH_BODY_READ_TIMEOUT_SECONDS` (default 10) for the OAuth forms. Both
are in seconds, above 0 and at most 300, and are commented out in `selfhost.env.example`. Raise one only if a legitimate
client on a very slow link is refused, then recreate the API.

**Overload and guessed tokens.** Two in-memory limits protect the API from clients that cost it more than they cost
the sender. Request bodies are held in memory until complete; at most `SIDEKICK_MAX_BUFFERED_REQUESTS` (default 32,
1 to 1024, up to 1 MiB each) may still be arriving at once, and a request that finds every slot taken gets `503` with
`Retry-After: 1`. A slot is freed when the body is complete, not when the request has been answered, because an MCP
answer can stay open for a long time. A quarter of the slots is held back for bearer tokens the API has verified within the
last hour, so anonymous clients that open many slow bodies cannot starve your connected clients. Checking a bearer token costs a database query, so failed attempts (answered 401)
are counted in a sliding minute: after `SIDEKICK_FAILED_AUTH_PER_CLIENT_PER_MINUTE` (default 10) from one client
address, or `SIDEKICK_FAILED_AUTH_GLOBAL_PER_MINUTE` (default 60) from all clients together, further requests carrying
an unknown token get `429` with `Retry-After` before the database is touched. A token the API has verified within the
last hour is never throttled (the hour renews on every use), so your connected clients keep working during an attack.
`SIDEKICK_FAILED_AUTH_RESERVE_PER_MINUTE` (default 5, 0 turns it off) lets that many unknown-token requests per minute
through regardless, so your first valid call after an API restart, or after an hour of silence, reaches the API within
seconds even during a sustained attack (an attacker can use the reserve up, so a client may need a few retries).
Behind a tunnel such as Tailscale Funnel every visitor shares one address and no forwarded header is trusted, so the
per-client limit then equals the global one and the global limit and the reserve are what protect you. Because a
spent budget answers `429` for unknown tokens but `401` or success for known ones, a client can tell a recently used
token from a guess; this is harmless for the 256-bit random tokens Sidekick issues. All four settings are commented out
in `selfhost.env.example`; lower them only if you want a tighter guard, and raise them if many legitimate clients mistype
tokens at once.

**Remove access.**

- One person: delete their entry from `SIDEKICK_MCP_OAUTH_ALLOWED_IDENTITIES` and recreate the API as above. Their
  sessions stop working then, not only when they expire. The API remembers a successful GitHub check for
  `SIDEKICK_MCP_OAUTH_UPSTREAM_CACHE_SECONDS` (default 300, five minutes; at most 3600; `0` asks GitHub on every request), and
  recreating the container clears that memory.
- Cut a person off at once, and for good: `docker compose --env-file selfhost.env run --rm -T api sidekick-admin disable-user --user-id <UUID>`.
  Unlike the steps above it is checked on every request. Recreating the API alone is not enough to lock anyone out: a
  person who is still listed and whose GitHub sign-in is still valid is accepted again. To make a revoked GitHub
  authorisation count immediately, revoke it on GitHub (below) and recreate the API, which empties the memory of earlier
  GitHub checks:

  ```bash
  docker compose --env-file selfhost.env up -d --force-recreate api
  ```

- Every session at once: change `SIDEKICK_MCP_OAUTH_SIGNING_KEY` and recreate the API. Every client has to sign in again.
- Also delete the connector in Claude, and on GitHub revoke the OAuth app under Settings, Applications, Authorized
  OAuth Apps.
- Personal access tokens do not apply to this stack. This guide runs `SIDEKICK_MCP_AUTH_MODE=github_oauth`, and in that
  mode `/mcp` accepts only the GitHub sign-in described above: a token from `sidekick-admin create-token` is refused with
  `401 invalid_token`, and there is no fallback. Tokens work only in `SIDEKICK_MCP_AUTH_MODE=pat`, the local developer
  mode ([QUICKSTART.md](../../QUICKSTART.md)), where there is no GitHub sign-in. Which mode is active is decided by
  that one setting; the other mode's credentials never work. `sidekick-admin list-tokens --user-id <UUID>` and
  `revoke-token --token-id <ID>` (run like the commands above) manage tokens in developer mode.
