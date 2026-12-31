# Operate

[Svenska](README.sv.md)

<!-- description: A map of what you do when you run a Sidekick server – connect Claude, update, back up, turn on memory and pair Android. -->

These are the guides for you who run a Sidekick server. Each guide does one thing. If you have not started the server yet, begin with [First start on a server](../start/self-hosted-server.md).

Sidekick is in daily use on Linux; macOS has not been tried yet. Take a backup before you change anything.

## Connect

- [Connect Claude](connect-claude.md): register the sign-in, add the connector and decide what the session may do.
- [Build, install and pair Android](pair-android.md): download the signed app or build it from source, and connect the phone with a one-time code.
- [Pair a watch](pair-watch.md): open pairing for ten minutes, compare the code on the watch and approve it on the server.
- [Reminders through ntfy](push-reminders.md): turn on reminders to the phone, through the public ntfy server or your own.
- [Webhooks for Home Assistant and Tasker](webhooks.md): let home or phone automation add a shopping item or a task, with one token per integration.
- [The web workspace in your own browser](web-workspace.md): turn on the optional browser workspace, sign a browser in with a single-use code and revoke it.
- [Run AI steps](ai-steps.md): approve a plan, let your own Claude Code or your own server run the AI steps and review what it writes.
- [A daily routine with automations](daily-routine.md): let Claude draft an automation, approve it in the app, run it every day and decide on what it suggests.

## Maintain

- [Update](update.md): fetch new code and run the migrations, from source or to a signed image.
- [Backup and restore](backup-and-restore.md): take encrypted backups, keep the key somewhere else and read them back.
- [Keep an off-site copy of your backups](offsite-backup.md): send the encrypted backups to Google Drive, S3, Backblaze B2 or a NAS, check they are fresh and restore from them.
- [Get told when the server is down](watchdog.md): a watchdog for the public address, the database, the workers and the backups, and a dead man's switch for when the machine is gone.
- [Resource limits and secrets per container](limits-and-secrets.md): change the memory and process limits and see which settings each container receives.
- [Empty the trash](empty-trash.md): delete what is in the trash for good, with one command.
- [Move data between installations](move-data.md): bring your records to a new server or an empty database.

## Add

- [Turn on memory](memory.md): start Hindsight and choose which model provider receives the text.
- [Open the library in Obsidian](library-vault.md): mirror your reading library to a vault and save web pages with Obsidian Web Clipper.
- [Enter a license key](license-key.md): store a key in a room, in the Android app or from the command line.

## Work laptop

The work package has its own guides, because it runs locally against Claude Desktop and has a closed network.

- [Operating the work package](work-laptop/README.md): the network, start at login, backup and update, the model server and uninstalling.

## Look up

- [Compose profiles and files](../reference/selfhost-profiles.md)
- [Security and privacy in plain words](../explanation/security-and-privacy.md)
