# Compose profiles and files

[Svenska](selfhost-profiles.sv.md)

<!-- description: Which services each Compose profile starts, and what the files in the self-hosting package are for. -->

Which services each Compose profile starts, and what the files in the self-hosting package are for.

## Profiles

The base stack needs no profile. Add profiles to the same `docker compose --env-file selfhost.env` command line.

| Profile | Services it adds | What it is for |
| --- | --- | --- |
| none | `postgres`, `migrate`, `api`, `automation-worker` | The API, the database, the one-shot migrator and the worker that runs scheduled processes. Only the API is published, on `127.0.0.1:8000`. |
| `vps` | `caddy` | TLS on ports 80 and 443 with an automatic certificate. Leave it out on a home machine behind a tunnel. |
| `tailscale` | `tailscale` | Public HTTPS for a home machine through Tailscale Funnel, with no router or firewall change. Needs an auth key file; see [First start on a server](../start/self-hosted-server.md#first-start). Do not combine it with `vps`. |
| `memory` | `hindsight`, `memory-worker` | Derived memory. Needs `hindsight.env` and the `SIDEKICK_MEMORY_*` settings; see [Turn on memory](../operate/memory.md). |
| `backup` | `backup` | Encrypted backups, with the journal photo files. Needs `SIDEKICK_BACKUP_ENCRYPTION_KEY` in `selfhost.env`; see [Backup and restore](../operate/backup-and-restore.md). |
| `push` | `push`, `ntfy` | Reminders to the Android app. Needs `SIDEKICK_PUSH_ENABLED=true`. The own ntfy server is published through Caddy, so it needs the `vps` profile; `up -d push` alone starts just the worker, which then delivers through ntfy.sh. See [Reminders through ntfy](../operate/push-reminders.md). |
| `ai` | `ai-worker` | Runs approved AI steps on the server with your own Anthropic API key. Needs the key as a file (`ai_anthropic_api_key`) and `SIDEKICK_AI_RUNNER_ENABLED=true`; see [Run AI steps](../operate/ai-steps.md#run-ai-steps-on-your-server). |
| `web` | `web` | The browser workspace, published on `127.0.0.1:8765` only. See [The web workspace](../operate/web-workspace.md). |

## Files in `deploy/selfhost`

| File | What it is for |
| --- | --- |
| `compose.yaml` | The whole stack, with every service and profile described in its comments. |
| `selfhost.env.example` | The settings of the API and the workers. Copy it to `selfhost.env` and keep that file at mode 600. |
| `db.env.example` | The database passwords. Copy it to `db.env`. PostgreSQL reads it only on the first start of an empty volume. |
| `hindsight.env.example` | The provider, model and key for the `memory` profile. Copy it to `hindsight.env`. |
| `ntfy.env.example` | The settings of the own ntfy server, for the `push` profile. |
| `Caddyfile.example` | The Caddy configuration for the `vps` profile. Copy it to `Caddyfile`. |
| `tailscale/serve.json` | The Funnel configuration of the `tailscale` profile: it publishes the API at the node's `ts.net` name. |
| `ntfy/server.yml` | The hardened ntfy server's configuration. |
| `ntfy-init.sh` | One-time setup of the ntfy accounts. It prints no secret. |
| `secrets-to-files.sh` | Moves the secrets of `selfhost.env` into files in `secrets/` and prints no value. See [Secrets as files](../operate/limits-and-secrets.md#secrets-as-files). |
| `postgres-init.sh` | Creates the database roles on the first start of an empty volume. |
| `update.sh` | Updates to a signed, digest-pinned image, with an encrypted snapshot first. See [Update](../operate/update.md). Its free-space check and snapshot pruning run from `tools/workctl` in the same checkout (`python3`). |
| `restore.sh` | Restores one owner, with the photo files, from an encrypted backup or a plain export. See [Backup and restore](../operate/backup-and-restore.md). |
| `offsite.sh`, `offsite.py`, `offsite.env.example` | The optional off-site copy of the encrypted backups to rclone or a folder, with retention, a freshness check and `restore.sh --from-offsite`. Needs the host's `python3` (3.9 or newer, standard library only). See [Keep an off-site copy of your backups](../operate/offsite-backup.md). |
| `watchdog.py`, `watchdog.env.example`, `sidekick-watchdog.service.example`, `sidekick-watchdog.timer.example` | The optional watchdog: it tells you when the public address, the database, a worker or a backup stops working. Needs the host's `python3` and `tools/workctl` from the same checkout. See [Get told when the server is down](../operate/watchdog.md). |
| `restore-ownership.sql` | Gives each object back its owner after a plain SQL dump has been restored. |
| `snapshot_crypto.py` | Encrypts and decrypts the database snapshots that `update.sh` takes. |
| `update_policy.py` | The decisions of `update.sh` (versions, migration class, rollback, recovery). Needs the host's `python3` (3.9 or newer, standard library only). |
| `min-upgrade-from.txt` | The oldest version a new release can be updated from. |
