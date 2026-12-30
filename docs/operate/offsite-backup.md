# Keep an off-site copy of your backups

[Svenska](offsite-backup.sv.md)

<!-- description: Send your encrypted backups to a place off the server, such as Google Drive, S3, Backblaze B2 or a NAS, check that the newest copy is fresh and restore from it. -->

Send your encrypted backups to a place off the server, such as Google Drive, S3, Backblaze B2 or a NAS, check that the newest copy is fresh and restore from it.

The [encrypted backups](backup-and-restore.md) sit on the same machine as the database. If the disk or the machine is lost, they are lost with it. This guide adds an optional second copy somewhere else. It is off until you set one setting.

## What it does

- **Only encrypted files leave the machine.** `offsite.py` sends a file only when its name is one of Sidekick's finished backup names *and* its content is the encrypted form (an owner backup, a database snapshot, or an encrypted photo file). A plaintext file with such a name is refused and nothing of it is sent. Any other file in the folder is ignored.
- **Any place that rclone can reach, or a folder.** The target is either `rclone:<remote>:<folder>` or `dir:<absolute path>`. One rclone remote covers Google Drive, S3-compatible storage, Backblaze B2, OneDrive, SFTP, WebDAV and others, and no provider has code in Sidekick. A `dir:` target is a NAS or a USB drive that is mounted.
- **You own the credentials.** You create the rclone remote yourself with `rclone config`. Sidekick never reads, stores or logs the credentials. Its log lines hold the target type, the file name, the size and the outcome, nothing else.
- **Each upload is checked.** After an upload the copy is compared with the local file by size and, where the remote offers one (Google Drive does), by checksum. A copy that does not match is deleted again and reported.
- **Retention on the target.** By default the newest copy of each of the last 7 days, 4 weeks and 6 months is kept, per kind of file. The newest copy is always kept. Only files with Sidekick's own backup names are ever pruned; anything else you keep in the folder is left alone, and so are the photo files.
- **A freshness check** reports when the newest copy on the target is older than a limit (36 hours by default) and exits non-zero, so you or a watchdog notice.

The backup service itself has no route to the internet on purpose, so the upload is a small script that runs on the host after the backup, not inside the container.

## Settings

They go in `offsite.env` next to `offsite.sh` (copy `offsite.env.example`), or in the environment. They are not in `selfhost.env`: the API reads that whole file and refuses a `SIDEKICK_` name it does not know. The file holds no secret.

| Setting | Default | What it does |
| --- | --- | --- |
| `SIDEKICK_OFFSITE_TARGET` | empty (off) | `rclone:<remote>:<folder>` or `dir:<absolute path>`. A folder of its own under the remote is required. |
| `SIDEKICK_OFFSITE_KEEP_DAILY` | 7 | Days to keep one copy of (1 or more). |
| `SIDEKICK_OFFSITE_KEEP_WEEKLY` | 4 | ISO weeks to keep one copy of (0 turns it off). |
| `SIDEKICK_OFFSITE_KEEP_MONTHLY` | 6 | Months to keep one copy of (0 turns it off). |
| `SIDEKICK_OFFSITE_MAX_AGE_HOURS` | 36 | The age at which `offsite.sh status` calls the newest copy stale. |
| `SIDEKICK_OFFSITE_RCLONE` | `rclone` | The rclone binary, if it is not on the `PATH`. |

## Example: Google Drive

You need the `backup` profile running (see [Backup and restore](backup-and-restore.md)), `python3` and `docker compose` on the host, and a Google account. These steps are run by you, by hand, on the server.

1. **Install rclone.** The official script is `sudo -v ; curl https://rclone.org/install.sh | sudo bash`. Distribution packages are often old. Check the result with `rclone version`.
2. **Make your own client ID** (recommended). rclone's shared Google client ID has a shared rate limit and is being retired, so create your own in the Google Cloud console as described in [rclone's Drive guide](https://rclone.org/drive/#making-your-own-client-id). Keep the client ID and secret for the next step.
3. **Create the Drive remote.** Run `rclone config`, answer `n` (new remote), name it `gdrive`, choose the storage type `drive`, and give your client ID and secret. For the scope choose `drive.file`: rclone can then only see files it created itself, which is all the backups need. Answer `n` to auto config on a server without a browser and follow the instructions (run `rclone authorize "drive"` on a computer with a browser and paste the result back). Answer `n` to "Shared Drive" for your own My Drive.
4. **Optional, defence in depth: a crypt remote on top.** The backups are already encrypted with your backup key, so this is a second layer that also hides the file names. Run `rclone config` again, `n`, name it `gdrive-crypt`, storage type `crypt`, remote `gdrive:sidekick-backups`, file name encryption `standard`, and let rclone generate the password and the salt. **Keep both passwords and `rclone config file` somewhere other than this server**: without them the crypt copy cannot be read. A crypt remote offers no checksum, so each upload is then verified by size only (the backup is authenticated by its own encryption anyway).
5. **Set the target** in `offsite.env`:
   ```bash
   cp offsite.env.example offsite.env
   chmod 600 offsite.env
   # with the crypt remote:
   #   SIDEKICK_OFFSITE_TARGET=rclone:gdrive-crypt:sidekick-backups
   # without it:
   #   SIDEKICK_OFFSITE_TARGET=rclone:gdrive:sidekick-backups
   ```
6. **Run one backup and send it.** Make sure a backup exists (`docker compose --env-file selfhost.env --profile backup up -d` writes one on start), then:
   ```bash
   ./offsite.sh
   ```
   You should see lines such as `offsite: uploaded target=rclone file=sidekick-backup-….skbackup size=… verified=checksum`. Running it again sends nothing that is already there.
7. **Look at it yourself.** `rclone ls gdrive-crypt:sidekick-backups` (or `gdrive:sidekick-backups`) lists the files. With a crypt remote the same folder in the Drive web page shows only scrambled names.
8. **Schedule it** after the backup, which runs every 24 hours by default. A cron line on the host:
   ```cron
   17 */6 * * *  cd /path/to/roadlake-sidekick/deploy/selfhost && ./offsite.sh >> offsite.log 2>&1
   ```
   The script is safe to repeat, so a missed run is made up at the next one.

## Check that it is fresh

```bash
./offsite.sh status      # exit 0 fresh, 1 stale or none, 3 the target cannot be read
```

It prints one line (`fresh` or `stale`, with the age) and the exit status is for a watchdog or for cron mail. Without a target set it prints `off` and exits 0. The [watchdog](watchdog.md) asks it for you and sends a message.

## Restore from the off-site copy

List what is there, then give the file name to `restore.sh`. It fetches the backup and its photo files into a private temporary folder, restores from it as usual (plan first, `--apply` to write) and removes the folder again:

```bash
./offsite.sh list
./restore.sh --from-offsite sidekick-backup-20261206T030000Z-0123456789ab.skbackup --target-owner UUID
./restore.sh --from-offsite sidekick-backup-20261206T030000Z-0123456789ab.skbackup --target-owner UUID --apply
```

You need the backup key as always: the copy is encrypted with it, and the key must not live only on the server you lost. To fetch a file without restoring it, use `python3 -I offsite.py fetch NAME --dest DIR [--media]`. Restore from an off-site copy at least once before you need it.

## Example: S3 or Backblaze B2

Any S3-compatible service works the same way. Create a bucket and an application key that can write only to it, then:

```bash
rclone config        # n, name: b2, storage: b2 (or s3 and your provider), account/key ID and application key
rclone lsd b2:       # shows your buckets
```

and in `offsite.env`:

```bash
SIDEKICK_OFFSITE_TARGET=rclone:b2:my-bucket/sidekick-backups
```

Everything else is the same. For S3 give the remote's `provider` and `endpoint` in `rclone config`. Object stores give a checksum, so each upload is verified by size and checksum.

## A folder or a NAS

```bash
SIDEKICK_OFFSITE_TARGET=dir:/mnt/nas/sidekick-backups
```

The directory must already be mounted. Files are written under a temporary name and renamed, so a half-written file never has a finished name.

## What is and is not copied

- Copied: the owner backups (`.skbackup`), the journal photo files (`media/`, each already encrypted), and the encrypted database snapshots of `update.sh` (`update-state/snapshots/`).
- Copied: the `sidekick-health-guard-*.sealed` files, the encrypted records of health deletions beside the backups, one for each instance that writes to the folder. They are sent again on every run, never pruned, and all fetched along with a backup by `--from-offsite`. See [Backup and restore](backup-and-restore.md).
- Health data you have deleted stays in the copies made before, on the target too, until the retention there removes them (with the defaults, up to about six months).
- Not copied: the Hindsight memory volume (see [Backup and restore](backup-and-restore.md)), `selfhost.env` and your backup key. Keep the key somewhere safe on its own.
- The photo files are only added, never pruned on the target, because a kept backup may still list them. The folder can therefore grow over time.

## Another kind of target

The upload, the retention and the freshness check are the same for every target. A target is a small class with five operations in `deploy/selfhost/offsite.py`: `upload`, `list`, `prune`, `fetch` and `verify`. `RcloneTarget` and `LocalDirTarget` are the two that exist; another one, for example restic, is one more class and one more line in `make_target`.
