# Open the library in Obsidian

[Svenska](library-vault.sv.md)

<!-- description: Mirror your reading library to an Obsidian vault, save web pages with Obsidian Web Clipper and sync the folder to your phone. -->

Sidekick can write your reading library as Markdown files to a folder in an Obsidian vault, and save the web pages that you clip into that folder. Both are off until you turn them on. The library itself stays in Sidekick's database: the folder is a copy that can be written again at any time.

## What ends up in the vault

Sidekick writes only in the folder `Sidekick` in the vault.

| Path | What it is |
| --- | --- |
| `Sidekick/Index.md` | Everything in the library, with what you want to read next at the top. |
| `Sidekick/Guide.md` | How the folder works, with your own rules for how pages are written. |
| `Sidekick/Sources/` | One file per saved source. |
| `Sidekick/Wiki/` | The pages that Claude writes from the sources. |
| `Sidekick/Inbox/` | Where you put new clips. A saved clip is moved to `Inbox/Imported/`. |

Each source has properties that you can filter on in Obsidian, for example in a Bases view: `title`, `source_url`, `saved`, `reading_state` (`added`, `skimmed` or `read`), `read_next` and `topics`.

## Turn it on

1. Choose the vault. The folder must exist on the server, belong to your own user and not be writable by everyone. Give the vault's own folder, never your home folder: Docker mounts whatever folder you name, and the worker cannot see that it is your home folder or that the path went through a symbolic link.
2. Set the two lines in `selfhost.env`. The user and group are what `id -u` and `id -g` print for the user that owns the vault. Never use `0` (root): the mirror then refuses to run, and the whole worker would run as root.

   ```bash
   SELFHOST_LIBRARY_VAULT_DIR=/home/you/Obsidian/Vault
   SELFHOST_LIBRARY_VAULT_USER=1000:1000
   ```

3. Start the worker again:

   ```bash
   docker compose --env-file selfhost.env up -d automation-worker
   ```

4. The Library is a room that is off until you name it: add `library` to `SIDEKICK_ENABLED_ROOMS` in `selfhost.env` (for example `work,start,journal,shopping,contacts,library,control`) and start Sidekick again. Then turn on the library and its folder in the library's settings in Sidekick.

The files appear about a minute after the last change in the library. If nothing appears, look for the reason in the worker's log:

```bash
docker compose --env-file selfhost.env logs automation-worker
```

A line with `library vault not used` holds one of these words:

| Word | What to do |
| --- | --- |
| `runs_as_root` | The worker runs as root. Set `SELFHOST_LIBRARY_VAULT_USER` to your own user, not `0`. |
| `missing` | The folder does not exist. Create it as your own user. |
| `not_owned` | The folder belongs to another user than the one in `SELFHOST_LIBRARY_VAULT_USER`. Docker creates a missing folder as `root`: remove that empty folder and create it yourself. |
| `world_writable` | Everyone may write in the folder. Run `chmod o-w` on it. |
| `not_absolute` | The path is not absolute, or has `..` in it. Give the whole path, such as `/home/you/Obsidian/Vault`. |
| `not_a_directory` | The path, or a folder in it, is a file and not a folder. |
| `root_directory` | The path is `/`, the root of the disk, or nothing at all. Give the vault's own folder. |
| `home_directory` | The path is your home folder. Give the vault's own folder inside it. |
| `bad_record` | A record in the database has a name that cannot be a file name, which only a hand-edited database can have. Open an issue; the rest of the folder is not written until it is repaired. |
| `symlink` | Something in `Sidekick`, `Sources` or `Wiki`, or without Docker a part of the path, is a symbolic link. Remove it or use the real path. |
| `io_error` | The disk is full, or the worker may not read or write in the folder. |
| `several_owners` | Two people on the same server have turned the folder on. It can serve only one. |

Without Docker, set `SIDEKICK_LIBRARY_VAULT_DIR` to the absolute path of the vault and run the automation worker as your own user, not as root. Then Sidekick also refuses your home folder (`home_directory`) and a path with a symbolic link in it (`symlink`).

## Save web pages with Obsidian Web Clipper

1. Install [Obsidian Web Clipper](https://obsidian.md/clipper) in your browser.
2. Open its settings, choose your template and set the note location to `Sidekick/Inbox`. Keep the properties `title` and `source`: Sidekick reads those two and ignores the rest.
3. Clip a page. Sidekick takes the file once it has settled: it has not been changed for a minute, and its size and times are the same at two passes in a row (the worker looks every 30 seconds). It then saves the page as an unprocessed source and moves the file to `Sidekick/Inbox/Imported`. A file that is still growing waits. If your sync tool can pause for more than a minute in the middle of a file, let it write to a name that does not end in `.md` and rename it when it is whole, because a file that is moved while the tool still holds it open would get the rest of its text in `Imported` only.
4. Ask Claude to process the library when you want the source cleaned up, summarised and linked to topics.

The same clip is saved once, however many times it lands in the inbox. Sidekick never opens the address itself, and no clip is ever deleted.

A file that cannot be saved stays in the inbox, and the log counts why: `not_regular` and `hard_link` (links are not followed), `too_large` (over 1 MiB), `text_too_long` (over 200,000 characters), `not_utf8`, `empty`, `unreadable` or `rejected`. `too_many_files` means that the inbox holds more than 5,000 files and folders, and that Sidekick did not look at the rest: move some of them out. At most 200 sources are saved in a day, whether from the inbox, the app, the phone or Claude; the rest of the clips wait.

## If you change a file

Sidekick never writes over a file that you have changed, and never removes it, not even if you only changed a property. The file then stops being updated. To get Sidekick's version back, delete the file: it is written again within a quarter of an hour. To remove a source, move it to the trash in Sidekick, and the unchanged file disappears.

Your own notes are safe anywhere in the vault, and you can link to the library's files: a file keeps the name it was first written under, also when you rename the page or source in Sidekick (the title inside the file changes, the file name does not). Only a file that you delete, and whose record is then removed and brought back, can get a new name. Changes you make in Obsidian are not read back into Sidekick.

## Sync to your phone

Sidekick does no syncing. [Syncthing](https://syncthing.net/) works well, because it runs between your own devices:

1. Run Syncthing on the server as the same user that owns the vault, and share the vault with your computer and your phone. On Android, use the app Syncthing-Fork.
2. Clip on the computer. The file travels to the inbox on the server, and Sidekick's files travel back.
3. Open the synced folder as a vault in Obsidian on the phone.

If you use Obsidian Sync instead, the vault has to be open in Obsidian on the machine that holds the folder.

## Keep scripts turned off

The sources are text from the web. Sidekick removes scripts, images, embeds and queries before it writes a file, but a plugin that runs code from notes is still a risk in any vault with other people's text. The files in `Inbox` and `Inbox/Imported` are your clips as they were, not cleaned.

- In Dataview, keep **Enable JavaScript queries** and **Enable inline JavaScript queries** turned off.
- In Templater, keep **Trigger Templater on new file creation** turned off.
- Do not let other plugins run code from the folder `Sidekick`.

## Backup and turning it off

The folder is not part of Sidekick's backup, because it can be written again from the database. After a restore Sidekick recognises its own files and goes on where it was. Back up your own notes and edited files as you do with the rest of the vault.

To turn it off, remove the two lines from `selfhost.env` and start the worker again. The files stay where they are. A copy of the server that was restored with `--neutral` never writes in the vault.
