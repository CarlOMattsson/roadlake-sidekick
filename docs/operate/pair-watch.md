# Pair a watch

[Svenska](pair-watch.sv.md)

<!-- description: Open pairing for ten minutes, compare the short code on the watch and approve it on the server. The watch sees today's tasks and shopping. -->

Open pairing for ten minutes, compare the short code on the watch and approve it on the server. Nobody has to type a
long code on a watch.

:::note
This is the server's side. The watch app is not released yet, so there is nothing to install from this page today.
:::

## Before you start

- The companion routes are on: `SIDEKICK_COMPANION_ENABLED=true`, as for the phone. See
  [Build, install and pair Android](pair-android.md#server-what-has-to-be-on).
- With your own Caddy, copy `deploy/selfhost/Caddyfile.example` over your `Caddyfile` again. An older copy does not
  forward the two new paths.

## Pair

Run the commands from `deploy/selfhost` on the server. From a checkout, replace everything before `python` with
`uv run --project backend`.

1. Open pairing. It closes by itself after 10 minutes.

   ```bash
   docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli open
   ```

2. Tap **Pair** on the watch. It shows a code of eight letters, for example `BDFG-HJKL`.
3. Approve that code. Upper or lower case, spaces and the hyphen do not matter.

   ```bash
   docker compose --env-file selfhost.env exec api python -m sidekick.companion.cli approve BDFG-HJKL --preset watch
   ```

4. Read what the command shows: the name the device gives itself, how long ago it asked and what it will be allowed to
   do. Answer `yes` only if the same code is on the watch you are wearing right now.

The watch connects within a few seconds. Any other answer rejects the device, and nothing is paired.

## If someone sends you a code

Answer no. The code says which device is asking, not that the device is yours. Whoever gets you to approve their code
gets a device on your server. The command also warns when more than one device is waiting, which is unusual: answer no
and start again.

## What the watch may do

The `watch` preset gives these rights and nothing else:

| Right | What it allows |
| --- | --- |
| `companion:today:read` | Read today's and overdue tasks: title, project and time, no notes. |
| `companion:tasks:complete` | Check off and reopen tasks and steps. |
| `companion:tasks:reschedule` | Move a task to another day. Nothing else in the task changes. |
| `companion:shopping:read` and `companion:shopping:write` | Read, add, edit and check off shopping items, and move them to the trash. |

It cannot read the journal, contacts, projects or task notes, and it cannot use the connector that Claude uses.

## Revoke a watch

The sign-in lasts 30 days and the watch renews it. `--device-days` on `approve` sets another length, 90 days at most. If
the watch is lost, list the devices and revoke it:

```bash
docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli list
docker compose --env-file selfhost.env exec -T api python -m sidekick.companion.cli revoke --device-id <id>
```

## If it does not work

| You see | Likely cause |
| --- | --- |
| `409` `pairing_closed` on the watch's request | The 10 minutes have passed, or a device was just approved. Run `open` again. |
| "No waiting device has that code" | The code is mistyped or has expired, or `open` was run again after the watch asked. Start again on the watch. |
| "Another owner has pairing open" | The server has several owners and one of them is pairing. Wait the minutes it says. |
| `429` on the watch's request | Too many calls. The pairing paths answer anybody, so junk calls from others can use up the limit for a while, also the one of 300 a minute for all addresses together. Many addresses can still delay a new pairing. Wait the seconds in `Retry-After` and try again. If the window is full (50 requests), run `open` again. Devices that are already paired are not affected. |
| `404` on the watch's request | `SIDEKICK_COMPANION_ENABLED` is not `true`, or the proxy does not forward the paths. |
