# Get told when the server is down

[Svenska](watchdog.sv.md)

<!-- description: A small watchdog that tells you when the public address, the database, a worker or the backup stops working, or when the whole machine is gone. -->

A small watchdog that tells you when the public address, the database, a worker or the backup stops working, and a dead man's switch for when the whole machine is gone.

After a reboot or a restart of Docker, every long-running container comes back by itself (`restart: unless-stopped`), as long as Docker itself starts at boot (`sudo systemctl enable docker`). A container you stopped yourself stays stopped. The watchdog is for everything else: something that comes back but does not work, and backups that silently stop. It is optional and off until you set it up. It never restarts or changes anything.

## What it checks

| Part in the message | What is wrong |
| --- | --- |
| `public` | The address you give it does not answer with 200. |
| `postgres`, `api`, `automation-worker` | The container is missing, stopped, restarting or unhealthy. These three are always required. |
| `backup`, `push`, `memory-worker`, `hindsight` and other services | The same, for every other long-running container of the project and for the ones you name. An unhealthy `backup` service also means that the newest local backup is too old. |
| `offsite-backup` | The newest [off-site copy](offsite-backup.md) is too old or missing, or the target could not be read for a day. Asked once an hour. |
| `docker` | Docker does not answer, so the containers cannot be checked. |
| `update` | `update.sh` has been running for more than an hour. While it runs, the containers and the public address are not checked. |

A part counts as down when it fails two passes in a row, so with a pass every five minutes you hear about it after five to ten minutes. You get one message when it goes down and one when it is back:

```
Sidekick: down: api, postgres
Sidekick: back up: api, postgres
```

A message holds the name, those words and the service names. It holds no address, no log line and nothing you have written.

## What it cannot do

**A watchdog on the same machine cannot tell you that the machine is down.** If the server has no power, no network or a full kernel panic, nothing on it can send a message. For that you need something outside: the heartbeat described below, or an uptime service that asks your public address.

## Set it up

You need `python3` and `docker` on the host, and a user that can run `docker` without `sudo`. Run these in `deploy/selfhost`:

```bash
cp watchdog.env.example watchdog.env
chmod 600 watchdog.env
```

Edit `watchdog.env`. At least set the public address and one way to reach you:

```bash
SIDEKICK_WATCHDOG_URL=https://<your-domain>/.well-known/oauth-protected-resource/mcp
SIDEKICK_WATCHDOG_SERVICES=backup
SIDEKICK_WATCHDOG_NTFY_URL=https://ntfy.sh/<a-long-random-topic-name>
```

Name in `SIDEKICK_WATCHDOG_SERVICES` every profile service you rely on. A container that exists is checked anyway, but only a named one is reported when it has been removed.

Then try the channels, run one pass and look at what it saw:

```bash
python3 -I watchdog.py test
python3 -I watchdog.py
python3 -I watchdog.py status    # exit 0 all well, 1 something is down, 3 no recent pass
```

A pass prints nothing unless something changed.

## Run it every five minutes

With systemd, copy the two example files, put the path of your checkout in the service file and turn on the timer:

```bash
mkdir -p ~/.config/systemd/user
cp sidekick-watchdog.service.example ~/.config/systemd/user/sidekick-watchdog.service
cp sidekick-watchdog.timer.example ~/.config/systemd/user/sidekick-watchdog.timer
systemctl --user daemon-reload
systemctl --user enable --now sidekick-watchdog.timer
sudo loginctl enable-linger "$USER"    # so that it runs when you are not logged in
```

`journalctl --user -u sidekick-watchdog` shows what changed and when. With cron instead, one line is enough:

```cron
*/5 * * * *  cd /path/to/roadlake-sidekick/deploy/selfhost && python3 -I watchdog.py
```

## Where the messages go

- **ntfy.** `SIDEKICK_WATCHDOG_NTFY_URL` is a topic address. Use a server that does not run on this machine, such as ntfy.sh. The ntfy server of the `push` profile goes down together with everything else, and its app token may only write to the app's own topics. On a public server the topic name works like a password, so make it long and random. For a protected topic, put the token in a file and name it in `SIDEKICK_WATCHDOG_NTFY_TOKEN_FILE`.
- **A command of your own.** `SIDEKICK_WATCHDOG_ALERT_COMMAND` is run with the message on its standard input, without a shell. Use it for mail, a chat webhook or anything else.

You can set both. A message that no channel accepts is tried again on the next pass.

## The heartbeat: a dead man's switch

Set `SIDEKICK_WATCHDOG_HEARTBEAT_URL` to the address of a check at a service outside your machine that expects regular pings, for example [healthchecks.io](https://healthchecks.io). Give the check a period of 5 minutes and a grace time of 10 minutes or more.

The watchdog pings it after every pass in which nothing is down. The other end therefore raises the alarm when the machine is off or has no network, when the timer has stopped, and also when a part is down and your own message could not get out.

## Settings

They go in `watchdog.env` next to `watchdog.py`, or in the environment. They are not in `selfhost.env`: the API reads that whole file and refuses a `SIDEKICK_` name it does not know.

| Setting | Default | What it does |
| --- | --- | --- |
| `SIDEKICK_WATCHDOG_URL` | empty (not checked) | The public address; only 200 counts, and a redirect is not followed. |
| `SIDEKICK_WATCHDOG_SERVICES` | empty | Profile services that must be running, comma-separated. |
| `SIDEKICK_WATCHDOG_NTFY_URL` | empty | An ntfy topic address. |
| `SIDEKICK_WATCHDOG_NTFY_TOKEN_FILE` | empty | A file with an ntfy access token. The address must then be `https://`. |
| `SIDEKICK_WATCHDOG_ALERT_COMMAND` | empty | A command that reads the message from standard input. |
| `SIDEKICK_WATCHDOG_HEARTBEAT_URL` | empty | The dead man's switch. |
| `SIDEKICK_WATCHDOG_FAILURES` | 2 | Passes in a row before a part counts as down. |
| `SIDEKICK_WATCHDOG_NAME` | `Sidekick` | The name in the messages. |
| `SIDEKICK_WATCHDOG_PROJECT` | `sidekick` | The Compose project, if you start the stack with `-p`. |
| `SIDEKICK_WATCHDOG_STATE_DIR` | `watchdog-state` beside the script | Where the result of the last pass is kept. |

The age at which an off-site copy is too old is `SIDEKICK_OFFSITE_MAX_AGE_HOURS` in `offsite.env`.

## During maintenance

`update.sh` needs nothing from you. Before you take the stack down by hand or restore a backup, stop the timer (`systemctl --user stop sidekick-watchdog.timer`) and start it again afterwards.
