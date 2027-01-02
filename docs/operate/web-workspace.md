# The web workspace in your own browser

[Svenska](web-workspace.sv.md)

<!-- description: Turn on the optional browser workspace on your own computer, sign a browser in with a single-use code and revoke it again. -->

The web workspace serves Work and the review of triage runs to a browser on your own computer or your own private network. It is a process of its own on its own port. It is off until you turn it on, and it serves neither `/mcp` nor `/companion/v1/`.

The page opens on the review of a triage run, and Work and Contacts are one press away. They are the same views as in Claude, and what Claude changes shows within seconds. Press `?` for the keyboard shortcuts. There is no chat on the page: **Ask Claude** gives you a text to copy and paste in Claude. One of the texts starts a review.

## Turn it on

Self-hosted, from `deploy/selfhost`:

```bash
docker compose --env-file selfhost.env --profile web up -d
```

The port is published on `127.0.0.1:8765` only. `update.sh` keeps a running web workspace across updates.

From a checkout, set `SIDEKICK_WEB_ENABLED=true` in `.env` and start the process from the repository root:

```bash
uv run --project backend python -m sidekick.web
```

The address is `http://sidekick.localhost:8765`. It has a name of its own because browsers do not keep cookies apart by port, so another program's page on `localhost` would receive the session cookie.

## Let Claude see what you have open

With this you can say "this one" to Claude while you work on the page. **Claude can see what you have open** in the top row of the page is on by default and remembered in that browser. The page then tells the server the room, the view, the open task, project, process or contact and, in a task review, the row you stand on. It sends ids only, never titles, searches or what you type, and keeps no history. Claude reads it with the tool `get_open_view`, which shows only records the connection may read. It is a hint about what you look at, never an approval.

To say "the ones I have marked", mark up to 25 tasks in Work: in the agenda, on the status board, under a project or process, or among the unsorted. This needs a window at least 1,024 px wide and a mouse or a keyboard.

- **Mouse:** point at a row and press the square box at its end. The round ring at its start still marks the task as done. Ctrl-click (Cmd on a Mac) anywhere on a row also marks it, and Shift-click marks every row from the last one.
- **Keys:** `M` marks the row you stand on, Shift with the up or down arrow marks several in a row, and Esc clears the marks.

A bar at the foot of the page says how many are marked and whether Claude can see them. **Ask Claude** there has a text to copy; nothing is sent for you. The ids of the marked tasks go to the server only while the sharing is on. The marks stay while Claude changes the tasks. They go when you choose another view or room, or reload the page.

The tool is listed only where the API process has `SIDEKICK_WEB_ENABLED=true`. From a checkout the `.env` line above does it. Self-hosted, add `SIDEKICK_WEB_ENABLED=true` to `selfhost.env` and run the `up` command again, since `--profile web` alone sets it for the web process only. Claude reads a new tool list when you start a new conversation.

With several tabs, only the one you used last says what is open. It can no longer be read five minutes after that page was last seen, and the row itself is removed within about an hour by the background worker. It is removed at once when you switch the sharing off, close that tab or sign the browser out.

## Sign a browser in

Create a code. It works for ten minutes and only once, and a new one replaces an unused one.

```bash
docker compose --env-file selfhost.env exec web python -m sidekick.companion.cli pair-browser --label "Kitchen laptop"
```

From a checkout:

```bash
uv run --project backend python -m sidekick.companion.cli pair-browser --label "Kitchen laptop"
```

The command shows the code and a link with the code after `#`, a part of an address that a browser never sends to a server. Give neither to anyone else. Five wrong codes in a minute from one address, and then two more, are answered before the server asks you to wait. All addresses together have a limit too, so many addresses do not give unlimited guesses.

A signed-in browser stays signed in for 30 days, and is signed out after 7 days without use. If you have edits that are not saved, the page asks before you sign out, reload or close the tab.

## Revoke a browser

Any of these signs a browser out at its next request:

- **Control > Connections** in the Sidekick app in Claude or on your phone, where it is listed as **Browser**.
- The command line: `list-browsers`, then `revoke-browser --session-id <id>`, with the same command as `pair-browser`.
- Signing out in the browser.

## Use it from another computer of yours

Plain HTTP works for this computer only; the process does not start with another `http` address. Put an HTTPS proxy that only your own devices reach in front of the port, and name its address. With Tailscale Serve, for example, pick a port other than 443, 8443 and 10000, which Tailscale Funnel can publish to the whole internet:

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:8765
```

```bash
SIDEKICK_WEB_ORIGINS=https://box.example.ts.net:8444
```

Name several addresses with commas, for example to keep `http://sidekick.localhost:8765` too. Never publish this port through Funnel, a public reverse proxy or a router.

### Count each computer behind the proxy by itself

Behind a proxy every computer has the proxy's address, so they share one limit on wrong codes, and one of them can make the others wait. To count them one by one, name the address that the workspace sees the proxy connect from:

```bash
SIDEKICK_WEB_TRUSTED_PROXIES=127.0.0.1
```

`127.0.0.1` is right for a proxy on the same computer as a process started from a checkout. The self-hosted service runs in a container and sees the gateway of its Docker network instead:

```bash
docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' sidekick_web
```

That address can change when the network is created again, for example after `docker compose down`; until you update the setting, all computers share one limit again. Every program on the computer that reaches the port then has that same address and can claim to be any visitor. The limit for all addresses together still holds.

**Name only the proxy, never a network that visitors are also in.** An address in the list is believed about who the visitor is. If you list a whole network such as `192.168.1.0/24` and your visitors are in it too, any of them can send a made-up `X-Forwarded-For` and get a new limit on wrong codes for every address they invent.

The setting takes IP addresses and networks, separated by commas. It is blank by default, and then no forwarded header is read. A request from any other address keeps its own address whatever its headers say. The proxy must set `X-Forwarded-For` itself or add to it, never pass on only what a visitor sent. Tailscale Serve replaces it. A value there that is not an IP address is counted as the proxy's own address.

`SIDEKICK_WEB_ALLOW_WIDE_BIND` lets the process listen on more than this computer. The self-hosted service sets it, since its port is published on `127.0.0.1` only. Leave it unset otherwise.

## What protects it

- The browser can call a fixed list of tools. Sending replies, running AI work or automations and administration are not on it.
- The session cookie cannot be read by a page's script, and is never sent from another site.
- A change needs the request to come from the workspace's own page: the address, the origin and a header are checked, and no other origin may read an answer.
- The session works nowhere else: not as a personal token, not as a phone's credential, and they do not work here.

It cannot protect against a program that already runs as you on your computer.

## If a browser does not find the address

Chrome, Edge and Firefox resolve `sidekick.localhost` to your own computer. A browser that does not can use `http://127.0.0.1:8765` if you add it to `SIDEKICK_WEB_ORIGINS`; other local programs' pages on `127.0.0.1` then receive the cookie as well.
