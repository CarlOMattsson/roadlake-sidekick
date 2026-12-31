# Backup and restore

[Svenska](backup-and-restore.sv.md)

<!-- description: Take encrypted backups of your data and read them back. Keep the key and a copy of the backups somewhere other than the server. -->

Take encrypted backups of your data and read them back. Keep the key and a copy of the backups somewhere other than the server.

What each copy holds:

| Copy | Made by | Holds | Restore with |
| --- | --- | --- | --- |
| Encrypted owner backup (`.skbackup`) | `--profile backup`, and `update.sh --apply` | one or more owners' data, as an export | `restore.sh` (`sidekick-backup import`) |
| Journal photo files | `--profile backup` | the files of the photos, each encrypted on its own, in `media/` beside the backup files | `restore.sh`, with that `media/` folder |
| Encrypted database snapshot | `update.sh --apply`, in `update-state/snapshots/` | the whole database | the steps below |
| Hindsight memory | nothing automatic | the `hindsight_pg0` volume | the steps below |

**Owner backups.** Create the key and put it in `selfhost.env` as `SIDEKICK_BACKUP_ENCRYPTION_KEY`, then start the
profile. Keep a copy of the key somewhere other than this machine: without it neither the backups nor the update
snapshots can be read.

```bash
docker compose --env-file selfhost.env run --rm --no-deps api sidekick-backup keygen
docker compose --env-file selfhost.env --profile backup up -d
```

The files appear in `/var/lib/sidekick/backups` in the `state` volume, with the retention set in `selfhost.env`. Copy
them off the machine:

```bash
mkdir -p backups && docker compose --env-file selfhost.env --profile backup cp backup:/var/lib/sidekick/backups/. ./backups/
```

To send the copy off the machine automatically, to Google Drive, S3, Backblaze B2 or a NAS, with retention and a freshness check, see [Keep an off-site copy of your backups](offsite-backup.md).

**Journal photos.** The `.skbackup` file holds the rows of the photos (place, camera, text), not their files. The files
are in the `media` volume, which the `api` and the workers mount and the backup service mounts read-only. Each backup
copies them, one encrypted file each, into `media/` beside the backup files (`/var/lib/sidekick/backups/media`). Only the
files that folder does not have yet are copied, so a backup after the first is quick, and a file leaves the folder when
no kept backup lists it any more. The names are a keyed hash of the owner and the photo, so the folder tells nobody which
photo is which. The copy command above takes the `media/` folder with it: keep it together with the backup files. An
update snapshot is a database dump and does not hold the photo files. Neither kind holds today's pace on Start: after a
restore the day is "as usual". A file that was already lost when a backup is made
does not stop it: the backup records it, and the worker logs how many are missing. To see what is lost, hash every file
the database names (counts only; the exit status is 1 if one is missing or damaged), and read every file a backup lists:

```bash
docker compose --env-file selfhost.env run --rm --no-deps api sidekick-admin media verify
docker compose --env-file selfhost.env --profile backup exec backup sidekick-backup verify \
  /var/lib/sidekick/backups/<file>.skbackup --media-directory /var/lib/sidekick/backups/media
```

**Free space and pruning.** A new owner backup, and the snapshot of `update.sh --apply`, are written only when the
directory has room: at least the size of the newest finished one times `SIDEKICK_BACKUP_SPACE_MARGIN_PCT` (default 150,
at least 100) and at least 64 MiB. For the snapshot, `update.sh` reads the floor from its own environment as
`SIDEKICK_BACKUP_SPACE_FLOOR_MB` (default 64). The first one has nothing to compare with, so
only the floor applies. Otherwise the command refuses with a clear message; `update.sh` checks this **before** it stops
anything (journal `ABORTED`, nothing touched), and a free size it cannot read counts as a refusal. Owner backups keep at
least the newest `SIDEKICK_BACKUP_MIN_KEEP` (default 5) finished files, however old, on top of the count and age
limits. `update.sh` prunes snapshots only after a **successful** update, keeps the newest `SIDEKICK_SNAPSHOT_KEEP`
(default 5, read from its own environment) and never the one it just took. Pruning only ever touches files whose whole
name is the finished form (`sidekick-pre-<UTC time>.dump.enc`, `sidekick-backup-<UTC time>-<id>.skbackup`), never a
`.partial`, a hidden file, a symlink or anything else you put there.

**Erased text stays in older dumps.** When Sidekick erases text, because its retention time is over or because you
deleted it, database dumps made earlier still hold it. An update snapshot has no time limit: it stays until
`SIDEKICK_SNAPSHOT_KEEP` (default 5) newer snapshots have been taken by successful updates, so with rare updates that can
be months or years. To remove the text sooner, delete the snapshot files yourself. Owner backups made earlier can hold
it too, until the limits above prune them.

**Size ceiling.** An owner backup holds at most 512 MiB of plaintext: a larger one is refused when it is created (a
safe log line, nothing written), and `sidekick-backup import` refuses a larger backup or export before it reads it. A
backup over 512 MiB of plaintext written before this ceiling existed cannot be imported, and there is deliberately no
setting to raise it. The ceiling is applied while the export is read, so an oversize backup is refused after about that much data and
not after the whole database has been loaded. Encryption is not streaming (the backup is one Fernet token), so a backup
just under the ceiling is still held in memory, and a few copies of it, while it is encrypted and read back.

**Restore one owner** from a `.skbackup` file (or a plain owner export `.json`) into an existing, empty owner (create
it first with `sidekick-admin create-user`, step 3 of [First start](../start/self-hosted-server.md#first-start)). `restore.sh` is a thin wrapper
around `sidekick-backup import` in a one-off `api` container. It shows the plan and writes nothing without `--apply`;
with `--apply` it writes exactly the plan it just showed (matched by its checksum) and checks the row counts. A target
owner that already holds data is refused, and so is a wrong key or a changed plan. Backups and exports from every release are read (export format 4 up to the current one); older, pre-release formats are not. Without the wrapper, use `sidekick-backup import`:

```bash
./restore.sh --backup FILE.skbackup --target-owner UUID [--source-owner UUID]           # plan only
./restore.sh --backup FILE.skbackup --target-owner UUID [--source-owner UUID] --apply
```

**Test restore: a neutral copy.** A copy restored from a backup has the original's push subscriptions, webhook tokens and
keys. Brought up as it is, it could send reminders to the owner's phone, run server AI on the owner's model account,
write to the owner's memory bank and overwrite backups. Add `--neutral` to `restore.sh --apply` (it writes
`SIDEKICK_NEUTRAL_COPY=true` into `selfhost.env` before it writes anything) or set that line yourself before you start
a copy:

```bash
./restore.sh --backup FILE.skbackup --target-owner UUID --apply --neutral
```

With `SIDEKICK_NEUTRAL_COPY=true` every Sidekick process forces these off, whatever their own variables say, and no other
setting can turn one back on: push delivery (`SIDEKICK_PUSH_ENABLED`), server AI and its check
(`SIDEKICK_AI_RUNNER_ENABLED`, `SIDEKICK_AI_CHECK_PROVIDER`), the webhook entrance (`SIDEKICK_WEBHOOKS_ENABLED`), derived
memory including sending and the bank sweep (`SIDEKICK_MEMORY_ENABLED`, `SIDEKICK_MEMORY_INGEST_ENABLED`,
`SIDEKICK_MEMORY_ORPHAN_SWEEP_ENABLED`), the library folder (`SIDEKICK_LIBRARY_VAULT_DIR`) and scheduled backups
(`SIDEKICK_BACKUP_ENABLED`). Reading the copy keeps working: the MCP server, the companion adapter and the API stay on, and so do the tasks that recur inside the copy.
Every process logs `NEUTRAL COPY` once at start. Restart the stack for the line to apply; to turn the copy into a live
instance, delete the line and restart. Never set it on the live instance, and do not point a phone at a copy that is
meant to be quiet.

Photos come back with the owner. `restore.sh` takes the `media/` folder that sits next to the backup file, or the one you
name with `--media-dir DIR`, and writes the files into the `media` volume under the target owner. The plan shows how many
files it lists and how many it can read; without the folder the plan says none can be read and `--apply` refuses before
it writes anything. An export folder (the export document plus a `media/` folder) is restored the same way, as
`--backup FOLDER`. Make one from a backup with `sidekick-backup extract-export-folder FILE.skbackup OUTPUT_FOLDER` (the
folder must not exist yet; the photo files are decrypted into it, so keep it private) and check one with
`sidekick-owner-export verify FOLDER`.

For a backup from an earlier installation, the key must be the one that installation encrypted it with, not the new key from `keygen` above, which cannot decrypt it. The key is read from `SIDEKICK_BACKUP_ENCRYPTION_KEY` in `selfhost.env` (or from `--key-file` below); a plain `.json` export needs no key, unless `sidekick-health-guard*.sealed` files lie beside it (see below), which are read with the key. Without
the wrapper, run the command yourself and apply in a second step with the checksum the plan printed (`FILE` of `-`
reads standard input; `--key-file PATH` reads the key from a file with mode 600 instead of the environment):

```bash
sidekick-backup import FILE --target-owner UUID [--source-owner UUID]
sidekick-backup import FILE --target-owner UUID [--source-owner UUID] --apply --plan-checksum SHA256
```

**Restore the whole database** from an update snapshot (for example after a bad migration). The snapshot is a
`pg_dump -Fc` file that includes owners, so no repair is needed afterwards. The old database is renamed, not deleted:

```bash
(umask 077; ./update.sh --decrypt-snapshot update-state/snapshots/<file>.dump.enc > snapshot.dump)
# The snapshot is from before the update, so start the image that ran then, not the new one in release.env.
# update.sh writes it into the journal when the update starts; release.env is not reliable here, because after a
# failed migration it has not been rewritten yet and may name the image before the one before.
PREV="$(grep ' STARTED ' update-state/journal.log | tail -n 1 | sed -n 's/.* previous=\([^ ]*\).*/\1/p')"
export SIDEKICK_API_IMAGE="${PREV:-roadlake-sidekick:selfhost}"
C="docker compose --env-file selfhost.env"        # no release.env here
$C --profile backup --profile push --profile memory --profile ai --profile web stop api automation-worker backup push memory-worker ai-worker web
PG="$C exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -q"
$PG -d postgres -c "ALTER DATABASE sidekick RENAME TO sidekick_before_restore"
$PG -d postgres <<'SQL'
CREATE DATABASE sidekick;
GRANT CONNECT ON DATABASE sidekick TO sidekick_migrator, sidekick_app;
GRANT CREATE ON DATABASE sidekick TO sidekick_owner;
SQL
$PG -d sidekick -c "GRANT CREATE, USAGE ON SCHEMA public TO sidekick_migrator"
$C exec -T postgres pg_restore -U postgres -d sidekick --exit-on-error --single-transaction < snapshot.dump
$C --profile vps up -d                                            # with the profiles you use
```

When the restored installation answers, make the files agree with it. `release.env` goes back to the previous image
(it is removed when that was a local build), and the journal records the restore so that the next update is allowed:

```bash
case "$PREV" in *@sha256:*) printf 'SIDEKICK_API_IMAGE=%s\n' "$PREV" > release.env ;; *) rm -f release.env ;; esac
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) ROLLED_BACK manual-restore" >> update-state/journal.log
```

If a step fails, drop the new database and rename `sidekick_before_restore` back. When the restored installation
checks out, `$PG -d postgres -c "DROP DATABASE sidekick_before_restore"` frees the space. The decrypted `snapshot.dump`
holds all your data in clear: it was written readable by you only, so delete it (or keep it on encrypted storage) when
you are done. The restore commands were run against a scratch PostgreSQL set up with `postgres-init.sh`; the result had
the same owners and grants as the original. A snapshot is a dump of one moment: the `state` volume (OAuth client
storage) is not in it, and signed-in clients may have to sign in again.

**Health data.** Encrypted owner backups and encrypted database snapshots hold the health data and its consents, and so
does the owner export. `sidekick-backup extract-export` and `extract-export-folder` take `--without-health` for a file you
mean to show someone. A dump you make yourself holds the health data in clear unless you encrypt it.

Beside the backup files lies `sidekick-health-guard-<id>.sealed`, a copy of the record of health deletions, encrypted with
the backup key. It holds no health value. The id is the instance's own: each instance adds to its own file and never
writes another's. A copy never stops a backup. One that the key cannot read (the key was changed, or the file is damaged)
is renamed to `...-unreadable-....sealed` and kept, a new one is written, and the worker's log and the output of
`sidekick-backup create` say so (`health_copies_unreadable`, or `health_copy_failed` when no copy could be written).
Keep the copies with the backups: `restore.sh` takes every one next to the `--backup` file, and `sidekick-backup import -`
needs `--guard-copy` with a file or a folder. An import applies every copy it can read and names those it cannot in a
warning and in `unreadable_health_copies`; what only such a copy records as deleted is not applied, and restored health
data is held until you answer. A file named with `--guard-copy` must be readable. A single
`sidekick-health-guard.sealed` from an earlier version is still read. The same record is kept outside the database in `SIDEKICK_STATE_DIRECTORY` (in the `state` volume with the
provided Compose file). Only the API writes it. A local MCP server or a worker that sees another directory, or a
database the API has not brought up to date yet, refuses health data and changes nothing. A relative
`SIDEKICK_STATE_DIRECTORY` is read from the working directory, or for `--env-file` from the folder of that file.

A restore does not bring back rows that are older than 365 days or that the record says were deleted. Health data that
was imported with `restore.sh` is then **held**: nobody can read it, Claude included, and no upload is accepted, until you
answer keep or delete from a paired phone (the Android app has no screen for this yet). The same happens when Sidekick
starts with health data but without the guard file that belongs to it, for example on a new machine, and a neutral copy
stays held. A whole database put back on the same machine needs no answer when its guard file is still there: deletions
made since the snapshot are applied again at start.

What this does not guarantee: deleted data is still in backup files written before the deletion until they are pruned
(30 days by default, longer for the newest five and for copies you keep elsewhere). Without a paired phone, an old disk
image of both the database and the state directory is not recognised as old, and neither is a database dump moved to
another machine together with an old copy of that directory. PostgreSQL does not remove deleted bytes
from the disk at once.

**Hindsight memory** is not in any of the copies above. To archive it by hand, stop Hindsight for a moment and tar the
volume from the pinned image itself. This archive is not encrypted: it holds the whole memory in clear, so it is written
readable by you only (`umask 077`); keep it on encrypted storage. `tools/work.sh backup` (the work package) makes the same
copy but encrypts it with its own key, as `hindsight-<time>.tar.gz.enc`, so use that if you run the work package:

```bash
C="docker compose --env-file selfhost.env --profile memory"
$C stop hindsight
(umask 077; docker run --rm --network none -v sidekick_hindsight_pg0:/src:ro \
  --entrypoint tar "$($C config --images | grep vectorize-io/hindsight)" -C /src -czf - . > hindsight-$(date +%Y%m%d).tar.gz)
$C start hindsight
```

To restore the archive, stop everything that uses the memory, empty the volume and unpack the archive into it with the
same pinned image, then start again. Check that `docker volume ls` shows `sidekick_hindsight_pg0` and that the image
printed by the first command is the Hindsight image you run; the empty-and-unpack step deletes what is in the volume:

```bash
C="docker compose --env-file selfhost.env --profile memory"
$C stop api memory-worker hindsight
$C config --images | grep vectorize-io/hindsight
docker run --rm -i --network none -v sidekick_hindsight_pg0:/dst --entrypoint sh \
  "$($C config --images | grep vectorize-io/hindsight)" \
  -c 'find /dst -mindepth 1 -delete && tar -C /dst -xzf -' < hindsight-YYYYMMDD.tar.gz
$C up -d hindsight memory-worker api               # with --profile vps if you use it
```

Check that Hindsight becomes healthy (`docker compose --env-file selfhost.env --profile memory ps`) and that the
memory answers in Claude. The [release drill](../maintainers/release-drill.md) runs both directions against a real Hindsight volume (a marker file in it, not a memory bank read back through Hindsight).
