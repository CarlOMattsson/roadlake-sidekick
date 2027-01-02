# Changelog

All notable changes to Roadlake Sidekick are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

Everything in this section is on `main` and not in a release yet.

### Upgrade notes

- The next release has three one-way (`contract`) database migrations, `130_push_review_reminders`,
  `137_communication_attachments` and `143_web_sessions`. Each replaces database constraints with wider ones. The other
  new migrations (129, 131 to 136, 138 to 142, 144 and 145) only add tables, columns and indexes. A 0.3.0 image keeps
  working on the database after migration 130; after migration 137 it does not, as described below. Migration 143 does
  not add to that.
- Take a backup before you update. The updater takes one itself, and it stops before a one-way migration unless you
  allow it with `--allow-breaking-migration`.
- Do not go back to an earlier image alone after migration 137, once a reply in Communications has had attachments or
  has been set to be saved as a draft. An earlier image starts on the newer database but shows such a reply as an
  ordinary one. Fix forward, or restore the backup taken before the update together with the previous image. The
  rollback of migration 137 refuses to run while such replies exist. See
  [Update Sidekick](docs/operate/update.md).
- If you run your own Caddy (`--profile vps`), copy `deploy/selfhost/Caddyfile.example` over your `Caddyfile` again. It
  has new routes for the Android app: the rooms on the phone, the Library, the watch's pairing, moving a
  Communications matter to the trash and back, putting off a reminder, and health data. Without them the phone gets
  404 on those.
- Migration 140 adds the tables for health data. The health features are then on, except in the work profile, but
  nothing is stored or shared until you consent from a paired phone; `SIDEKICK_HEALTH_ENABLED=false` leaves them out.
  If you run Sidekick without the provided Compose file, point `SIDEKICK_STATE_DIRECTORY` at a directory that survives an
  update.
- If you left `SIDEKICK_MCP_OAUTH_SCOPES` empty or unset, the Claude connector now gets more scopes (see Changed). Reconnect the connector to receive them.
- The `memory` profile now pins Hindsight 1.4.1 (0.3.0 pinned 1.2.3). `update.sh` does not upgrade Hindsight: it keeps
  the container you have and says how to move. A manual `up -d` with the `memory` profile does upgrade it, and Hindsight
  then migrates its volume one way. Archive the volume first; see [Memory](docs/operate/memory.md).

### Added

- An optional web workspace for your own browser. It opens on the review of a triage run, with Work and Contacts one
  press away, in the same views as in Claude, and changes Claude makes show within seconds. There is no chat on the
  page; "Ask Claude" gives you a text to paste in Claude. It is a process and port of its own (`python -m sidekick.web`,
  profile `web` when self-hosted), off by default and reachable from this computer only unless you put your own HTTPS
  proxy on a private network in front of it. A browser is signed in with a single-use code from
  `sidekick-companion pair-browser`, is listed under Control > Connections and can be revoked there. Behind a proxy,
  `SIDEKICK_WEB_TRUSTED_PROXIES` counts wrong sign-in codes per computer instead of for all of them together. See
  [The web workspace](docs/operate/web-workspace.md).
- Claude can see what you have open in the web workspace, so you can say "this one": a switch in the page bar turns it off.
- Mark up to 25 tasks in the web workspace's Work lists with the mouse or the keys, and say "the ones I have marked" to Claude.

- A lighter day: you can say that a task may move to another day, or that it is fixed, with "Can be moved" in the
  task's Edit form (also in the Android app) or by telling Claude. On a day you have chosen as calmer, Start shows how
  many tasks the day holds, about how long they take and how many have no estimate, and suggests one task at a time
  that could move, with the day offered and how full it is. "Move" moves that one task, with Undo; "Leave it" changes
  nothing. Claude can do the same, and moves only what you confirm, at most three at a time. Fixed, timed, repeating,
  blocked and waiting tasks, tasks with an open step that is blocked or timed for today or earlier, and tasks you have
  not marked, are never proposed, and nothing measured about your health is used.
- Triage runs: Claude can investigate many open tasks, also across several conversations, and propose a verdict for
  each without changing any of them. You approve, change or reject each one in the app, which alone changes a task, and
  a decision can be undone exactly. A merge archives the duplicate and leaves the other task as it is. What Claude wrote
  about a run is erased 30 days after the run ends. It needs the new scope `tasks:propose`: a blank
  `SIDEKICK_MCP_OAUTH_SCOPES` includes it, also for a connector added earlier; add it to a list of your own. See
  [Connect Claude](docs/operate/connect-claude.md).
- The review of a triage run in Work: chapters by reason, each row with Claude's proposal and why, the sources and your
  own text beside it. It can be worked through with the keyboard alone, follows the width it is given from a side panel
  to a large window, and keeps the row you are reading as it is while Claude works on. A row above the agenda leads to it.
- Group approval in a triage run: at most 25 rows of one chapter that need no reading of their own can be approved at
  once, after examples of them have been shown in full with the list of every row, and a second question has counted them
  by what will happen. In Claude, Sidekick offers it only on a computer; a paired phone
  or watch can never get it. All rows are approved or none. One undo takes the group back; tasks you have changed since
  can be left as they are. Marking a task as flexible, estimating it or moving it on the board does not count as such a
  change.
- Sidekick can be opened from Claude's Artifacts page and pinned to the sidebar without a prompt: its Start view is
  marked as a global entry point. It needs the remote connector and the unified Claude experience, and it can take up to
  two hours to appear unless you refresh the connector's tools list. Not tried in a real Claude yet. See
  [Connect Claude](docs/operate/connect-claude.md).
- Android app: health data from Health Connect (sleep, steps, distance, active time, exercise, resting heart rate and
  heart rate variability) on Android 9 or newer, and up to two short questions about how you are in the morning and in
  the evening. You turn each on under Settings and Health. Start shows last night's sleep and today's movement on one
  line, and Health the last seven days beside your own average. Active time is measured activity on Android 16, and on
  Android 14 and 15 with system extension 16; on other phones it is the length of recorded exercise. The app declares read
  permissions only, asks for none until you turn a category on where the server has the health features on, reads when
  you open it, and uses no Google Play services. See
  [Build, install and pair Android](docs/operate/pair-android.md) (#85).
- The app inside Claude: Health on Start, with what you have agreed to share with Claude and the two switches for it.
- Health data, the server's side: a paired phone can send one value per day for sleep, movement and heart categories and
  short check-ins about parts of the day, each purpose behind its own consent and kept for 365 days. With a separate consent
  Claude reads them (`get_health`) and records a check-in you dictate (`record_check_in`). You can turn that access on
  and off in the app inside Claude (`get_health_sharing`, `set_health_sharing`, app only).
  They are not intended to diagnose, prevent, monitor or treat any condition. A restore does not bring back deleted data
  and holds the rest until you answer. Owner exports move to format 22, and earlier formats are still read.
- Communications: a matter can be found with Search, made into a task with one press, and waited on until "They have
  answered". The recipients and the subject of a reply can be changed where the draft stands, and so can what Claude
  should change in it.
- Android: "Ask Claude to send" hands the instruction to the Claude app, or to the share sheet when that app is not
  installed. You send it there; copying is still possible.
- Journal: in the large view of a photo, ⋯ edits its caption or removes it, with Undo, in Claude and in the Android
  app. A removed photo's file is erased when the trash is emptied on the server. A phone that may write in the journal
  may now do this too (the device tools `update_journal_photo`, `trash_journal_photo` and `restore_journal_photo`).
  If you run your own Caddy, the new `deploy/selfhost/Caddyfile.example` has these routes.
- Android: share one or several pictures to Sidekick to add them to today's journal. They are made smaller on the
  phone, without their metadata, and nothing is sent before you press the button. Text and links are shared as before.
- Journal: the week view shows each day's photos as small pictures under the entries, and a day with only photos is no
  longer folded into the empty days.
- Self-hosting: an optional watchdog, `deploy/selfhost/watchdog.py`, tells you through ntfy or a command of your own
  when the public address, the database, a worker or a backup stops working, and when it is back. It can ping a dead
  man's switch elsewhere, since it cannot report that its own machine is down. See
  [Get told when the server is down](docs/operate/watchdog.md) (#69).
- The release drill kills and restarts its own stack and checks that it recovers; on a GitHub-hosted runner the
  release workflow also restarts the Docker daemon (#69).
- Android app: a reminder about a task has a third button, In 15 min, also on a watch that shows the phone's
  notifications. The reminder comes back a quarter of an hour later, or after the quiet hours; the task and its due date
  stay as they are. It does not come back once the task has been checked off, moved, archived or trashed. It can be
  put off for a day at most. Without a network the reminder stays and the phone says that the press has not reached
  the server.
- Pace for today on Start, in Claude and on the phone: Calmer, As usual or Extra energy. Among tasks that are otherwise
  equal the next step then prefers smaller or larger time estimates. Only today's choice is stored; it is left out of
  the export and of database dumps. New tool `set_day_pace` (`start:write`; on the phone `companion:ready:write`).
- On a day you have marked as calmer, the phone gets no morning summary and no repetition reminder. Reminders for a
  task's due time, also ones you have put off, arrive as usual, and nothing held back is sent later.
- Library, off unless `library` is named in `SIDEKICK_ENABLED_ROOMS` and turned on in the room's settings: a place for
  articles, pages and texts you want to read or keep. Claude reads a page and saves the cleaned text, you mark how far
  you have read and what to read next, and Claude keeps wiki pages that link the sources by topic. The server never
  fetches an address itself.
- Repetition: Claude proposes short question and answer cards from a source, you choose which to keep, and the Start
  room shows the cards that are due each day. Both sides of a card are shown in the app only. A paired phone gets at
  most one reminder a day, which carries the number of due cards and no text.
- Library in Obsidian: the automation worker can mirror the Library as Markdown files to a folder in an Obsidian
  vault and take in pages saved there with Obsidian Web Clipper. Off until you set it up; see
  [Open the library in Obsidian](docs/operate/library-vault.md).
- Communications: you approve a reply in the room, as it would go, with its recipients, subject and thread. The
  approval covers that exact reply, and any change to it takes the approval back and says what changed. Claude is then
  given the approved text once and sends it through its own connector. Sidekick itself still never sends.
- Communications: a reply can list up to 10 attachments, as file name, type and size. Sidekick stores no file. The
  room shows the attachments before you approve, and a change to them takes the approval back.
- Communications: a reply can be saved as a draft at the mail service instead of being sent. That needs its own
  approval, and approving a draft does not approve sending. A reply that waits as a draft is shown as not sent, in the
  matter and on Start.
- Communications: for Gmail and Outlook the room can keep a short excerpt of the source next to a matter for at most 24
  hours, when `SIDEKICK_COMMUNICATIONS_CONTEXT` names the source. It is off by default.
- Communications: resolving a matter or moving it to the trash takes the approval of its reply back, and the approval
  does not return when the matter is reopened or restored.
- Android: every room the server shows is now in the app. Contacts, Communications, Library and Control stand under
  More, next to Start, Work, Journal and Shopping. The phone asks for the screen lock or a fingerprint before you
  approve a reply, an automation or an AI plan, revoke a connection or delete something for good. The phone never
  sends a reply.
- Android: a Communications matter can be moved to the trash, undone and restored from the phone.
- Android: Settings, Interruptions counts which apps and channels send notifications, and which of them make a sound
  or vibrate. It is off until you give notification access, needs Android 10 or newer, and works on the phone alone.
  The counts are encrypted on the phone and hold no message text, title or sender. Nothing is sent to your server or to
  Claude.
- Android: Interruptions starts with the one source where a change helps most and opens Android's own setting for it.
  What you opened is kept in a list, so there is a way back. For a channel or a whole app you can save a rule: always let
  through, so that it is not suggested again, or protect, so that Sidekick doesn't read it or count it by app. You see
  what the rule would have covered in the past week first. Rules can be undone, removed and paused with one switch. A rule
  changes no notification (#94).
- Android: Interruptions can collect the notifications you choose in a summary that comes twice a day, at times you
  choose. The summary's notification shows only a number; pressing it opens what was collected, by app. The originals
  stay and sound as before. Collecting is off until you turn it on: from then on the text of notifications from all your
  apps is stored encrypted on the phone for at most 30 days. Calls, alarms, banks, security and what you protect are
  never stored. Turning it off deletes the stored text, titles and senders; the counts, the rules and the list of opened
  settings stay. Delete everything turns it off too, and so does a rule file that can no longer be read (#95).
- Android: a collected notification can be turned into a task. **Create task** opens the task form with a suggested
  title; the notification's text goes into the note only if you turn that on, and the note says where it came from.
  Nothing is saved until you save (#97).
- Android: Switch phones shows what the old phone still holds (changes waiting to be sent, refused changes and drafts)
  before you disconnect it.
- Android: an entry you have begun in the Journal is kept as an encrypted draft on the phone, and an entry that waits
  to be sent can be read without a network.
- Android: a reminder for a due task has the buttons Done and Tomorrow, which work without opening the app and wait for
  a network when there is none. A phone paired with the app preset gets the right to move a task when the server starts.
  A device paired with its own narrower scope list shows only Done until you run
  `python -m sidekick.companion.cli grant --device-id ID --scope companion:tasks:reschedule`.
- Android: a link or text shared to Sidekick can be saved to the Library, when the server has it turned on.
- Pairing for a watch, the server's side: you open pairing for ten minutes, the watch shows a short code and you approve
  it with `sidekick-companion approve`. The new `watch` preset reads today's tasks and the shopping list, ticks them off and
  moves a task to another day, and does nothing else. The watch app itself is not released yet.
- Next step: the Start room shows one suggestion at a time, at most three, drawn from your tasks and Communications
  matters. A suggestion is read-only. You can open it as a draft, skip it for this round (with undo), or mark it as none,
  partly done, postponed, outdated or round done. A suggestion never sends anything. The card is shown in the Claude app
  and on Android.
- Android: the Start view shows Communications matters and priority levels.
- Journal: a new entry can be kept out of memory from its first save, in the day view and in the phone's share sheet.
- Journal: the day picker shows how many notes each day holds.
- Work: agenda rows say how many steps a task has left.
- Off-site backups: an optional script sends the encrypted backups to a place off the server, through rclone or to a
  mounted folder, checks each upload and reports when the newest copy is too old. See
  [Keep an off-site copy of your backups](docs/operate/offsite-backup.md).
- `memory-worker --retry-parked` gives memory rows that were set aside after repeated failures another try.
- A guide to a daily routine that Claude runs and that reports through automations, in English and Swedish: see
  [A daily routine with automations](docs/operate/daily-routine.md).
- Automations can take your priorities into account (#101): a choice per automation, off unless you approve it, gives
  each run the same short block of your board that the review queue and the daily brief carry, to read only. A run
  still cannot open or change the board. Turning the choice on asks for a new approval, from an up-to-date app: a
  phone app without the row is told to update. Automations you have already
  approved are unchanged. Owner exports move to format 20, and earlier formats are still read.
- Work: an area's heading under Projects has a ⋯ menu, with "Edit" for its name and "Make it a priority" (#101).
  The web workspace does not have it yet.

### Changed

- Communications: Sidekick now works out whose turn each matter is. A sent reply moves it to "Waiting on others" by
  itself. What went wrong comes first under "Waiting on me", on a line of its own under the title, followed by a lapsed or
  withdrawn approval and an approved reply that is not sent yet. The list, the card and Start count the same way, and the
  priority level no longer orders the list. A delivery that fails or becomes unclear after you put a matter off brings it
  back, and a draft whose approval lapsed says when, and that nothing was sent. "Open again" gives a resolved matter back
  to you, and Undo right after "Resolved" puts it back where it was. Discarding a reply whose outcome is unclear keeps
  the warning on the matter until the source has been checked.
- Communications: a reply to approve opens with what it answers over it, and the button stands at the foot of the
  screen. It leads through the reply first and approves only when the recipients, the text and the files have all been
  in view. When it is unclear whether a reply was sent, checking comes first and opening the draft again asks first.
- Suggestions: when several are approved together, each row shows what that suggestion would save and the name of its
  project. A suggestion counts in the group only when all of it can be read there or you have opened it, and one with a
  field the app does not know is left for review.
- Cards in the chat are shorter. A single suggestion can be approved on its card only when the card shows all of it;
  otherwise the button is Review. An automation is approved in the full view, where its whole instruction is shown.
- Library: the card where you choose among proposed facts shows each answer in full before it can be chosen. A fact
  you have not read is neither made a card nor dropped; it comes back with the next choice.
- Communications: an open matter is read again when you come back to the app. A reply that changed while it was on
  screen says so and cannot be approved until you have seen the change.
- Work: when a task was changed somewhere else while you edited it, the app says what changed and keeps what you were
  writing.
- Work: a step you tick off and then undo, or whose task is reopened, goes back to the status it had before, not
  always to "to do".
- Work: all overdue tasks are moved at once, with Undo, instead of after a question.
- Journal: under a long title the day, the week and the list by tag show the title and the time, with the summary folded
  under it, instead of nearly the same sentence twice. One press shows the whole summary in place. A summary under a
  short title is in view as before, and one that only repeats its title is not shown.
- Journal on a phone: the text field of a long entry scrolls inside itself, so Save stays in reach, and the line you
  are writing stays clear of the keyboard, the Save bar and the room strip.
- Android and the watch, writing without a network: a purchase or an edit whose request may have reached the server is
  treated as tried, so it is not written twice and a later edit is not merged into it. Undoing a purchase that waits
  is sent only after the purchase is known to have been applied. A purchase the server refused stays on its row until
  you settle it.
- Android: the app can ask the server whether a change that got no answer was recorded, instead of guessing.
- The automation worker no longer catches up one task per missed period. A scheduled process that missed several
  periods (the worker was down, or this is its first start on a server that has run for weeks) gets one task, for the
  latest due period, and its schedule moves to the next future period. The skipped periods are listed in the activity
  history with their number. A single missed period still creates its task as before.
- Phones paired with the app preset get all companion capabilities when the server starts, including phones that were
  already paired. Watches and devices paired with a narrower preset are not changed.
- With `SIDEKICK_MCP_OAUTH_SCOPES` empty or unset, the Claude connector gets every scope except `ai:run`,
  `automation:run` and `license:write`. The self-host example no longer sets a narrow list, so a new installation gets
  this default, which is wider than the read-only list in 0.3.0's example. It includes `health:read` and
  `health:write`, which open the health tools; each still answers "not shared" until you consent.
- Owner exports and backups carry the Library, the repetition cards and the attachment details of replies.
- The AI costs page describes automations as they are: run by Claude or Claude Code, with the optional check as the
  only part your server pays for.
- The server now uses cryptography 51 with OpenSSL 4.1.1.
- The work profile's gateway now runs HAProxy 3.4.11, with the fixes of the long-term support line.

### Fixed

- Android: after a share whose outcome was unclear, saving the same text again sends the same save, also when you
  saved something else in between, so it is not saved twice. This holds while the app is running.
- Claude Code no longer loses the end of Sidekick's instructions, where the rule that destructive actions need your
  confirmation stood: the whole text is now shorter than the point where it cuts, and the safety rules come first.
- Communications: among the matters that only wait, the nearest follow-up day now comes first, and under "Waiting on
  others" those without a day come by the longest wait. A title typed for a new matter on a phone is kept while you open
  another matter.
- One task whose text does not answer no longer puts the whole triage review on "no contact", a locked row shows the
  task's current text, and a run Claude opens is offered instead of replacing the one you are working in. A date chosen
  while the agenda reloads is saved, and leaving with an unsaved new task, step, contact or review choice now asks first.
- Pairing has a limit for all addresses together on each of its paths, at most 300 failed attempts a minute plus the
  small reserve, so many addresses can no longer load the database without bound; they can still delay a new pairing.
  Addresses that failed recently are now held back once all together reach 10 a minute (it was 30). Paired devices are
  not affected, and a forwarded value that is not an IP address is no longer counted as a visitor of its own.
- The keyboard focus stays on its row in the Agenda and on the board while the list reads again, for example after Claude
  has changed a task. It used to fall to the page.
- Accepting an AI step's result while that step's actions are being reordered no longer fails with a database deadlock.
- Completing, reopening or reviewing a task now holds its steps until it is saved, so a step changed at the same moment
  is no longer missed.
- Review card: "Undo" after "Done" on a repeating task that was in progress or blocked now also gives back its due
  date and last completion, not only its status. Its steps stay reset for the next run.
- Communications: an approval that ran out says when, and that nothing was sent, also after the app was closed.
- Communications: on a phone there is one Back row, the check of an unanswered approval is reachable from the matter, the
  receipt with Undo stays on screen in a long list, and an address breaks at its dots instead of inside a word.
- Journal: a photo whose upload failed or is still running is no longer lost when you leave the day or the Journal view;
  it is there with "Try again" when you come back. It is still lost if the app is closed: the failed upload says so, and
  on Android the first Back that would close the app says how many photos have not uploaded.
- Android: the "Switch phones" screen and the disconnect question now count journal photos whose upload has not got
  through.
- Start: after Undo of "Not today" or "Skip" the keyboard focus moves to the card that came back.
- Ticking a task done from an old view no longer completes a step that was added afterwards: you are told the task
  changed and see it again. `complete_task` and `update_task` take an optional `open_steps` for this. The Android app
  sends it too, for a tick made in the app; a tick from the widget or a notification is checked by version alone.
- The example Caddyfile now forwards every route the Android app calls. The Start view, the suggestion inbox and reading a
  journal photo answered 404 behind it.
- Communications: an approved reply is not handed out a second time after its matter was resolved, trashed or changed,
  also when the matter was reopened or restored soon afterwards.
- Communications: the temporary source excerpt disappears from the screen the moment its time is up.
- Communications: a note you are writing and what you want Claude to change in a reply are no longer lost when you
  open the reply, go back or open another matter. Recipients and a subject you have not saved are also shown if the
  matter was moved to the trash meanwhile.
- Communications: with the room turned on, Claude is told about it when it connects, so that mail waiting for your
  reply is recorded there.
- Communications: on a phone the list stays unfolded when you go back from a matter, and on a wide screen a matter
  opened from far down the list is shown where you are instead of above the screen.
- Communications: a reply text with characters you cannot see is refused, and the refusal names them.
- Communications: the live update of an open room now includes a reply whose approval stopped holding by itself,
  because its 24 hours ran out or the message it answers was updated.
- Start: after Undo, the focus goes to the task that came back.
- Communications: Back from a matter on a phone puts the focus on the row it was opened from.
- Communications: a link to a matter shows that matter, also after you went on to another one in the same view, and
  Back leads to where you were.
- Communications: when Claude replaces reply text that you wrote, the room says that it changed.
- Journal: the number of entries of a day stands beside its dot in the week strip and is no longer cut off.
- Journal: a summary that starts with its title keeps the mark in front of the next word, such as the minus sign in
  "-5".
- The backups of `tools/work.sh` (`backup`, `update`, `restore`) now include the journal photos, which a database dump
  does not hold. They are copied once, encrypted with the backup key, to `deploy/work/backups/media/`, which is never
  pruned, and `restore` puts back the missing ones. Sets taken before this have no photo files: take a new backup.
- Automations: the facts a run read and their source labels are now emptied 30 days after they were noted, as intended.
  Until now they were kept for good. A suggestion that can still be decided keeps them until it runs out. After the
  update the automation worker works through the older rows, 500 every five minutes.
- Automations: what a suggestion proposed, and why, is now erased 30 days after you decided on it or after it ran out.
  Undo of what it created still works; an old suggestion is then listed by its kind alone.
- Journal: when a change to an entry is refused, the line that says why now comes into view and takes the focus, also in
  a long entry.
- Journal: the choice to keep a new entry out of memory is now kept also before any word of it is written.
- Work: an open AI plan is read again when a step is changed in the task's step list.
- Work: when someone else changed who a task waits on while you did too, you now choose between the two, as for the
  other fields.
- Suggestions: with large text, the card with several suggestions or fact cards now grows, up to about a phone screen,
  before it cuts rows, so that more of them can be approved straight from the card.
- Priorities: the tasks and Communications matters of an archived, completed or trashed project or process no longer
  take the priority tier of its area (#101).
- Work, Contacts and Journal: the field for a new tag looks like the app's other fields, in light and dark.
- Work and Contacts: letters such as "g" are no longer cut at the bottom of a task row's second line, the color of an
  area with a long name stands beside the name, and with large text the magnifier stays in the middle of the search field.

## [0.3.0] - 2026-12-02

### Upgrade notes

- This release has a one-way (`breaking`) database migration, `126_external_reference_slack_microsoft`. It widens the
  allowed external reference providers to Slack and Microsoft by replacing a database constraint. The other new
  migrations (125, 127 and 128) only add tables and columns.
- Take a backup before you update. The updater takes one itself, and it stops before a breaking migration unless you
  allow it with `--allow-breaking-migration`.
- A 0.2.x image keeps working against the updated database: migration 126 only accepts more values. Its rollback
  fails while Slack or Microsoft references exist; remove or change them first, or restore the backup.

### Added

- Priorities (#62): a short board in the Start room with three tiers, Top, Important and Not now, and at most three
  entries in each. Entries are your own short text. Add, reword, reorder (also with Alt and the arrow keys), move
  between tiers and remove, with undo.
- Priority links (#62): an entry can link to an area, project, process, contact or task, up to three links. A link
  the assistant proposes stays unverified until you confirm it, and goes back to unverified when the linked item is
  finished or trashed.
- Priorities steer the order (#62): tasks linked to a confirmed Top priority get a small dot in Work and on Start, and
  tiers break ties in the agenda and the review queue. Communications matters use the tier to order "waiting on me".
- Priority history (#62): board changes are kept, so a past day in the Journal shows the Top and Important entries that
  were in force that day, as a folded row.
- Priority shortcuts (#62): "Make a priority" in the ⋯ menu of a project, process or contact, and "Lift to priority"
  on an ambition, open the card with that record already linked.
- Start insights (#62): two new insight lines, one when the board has not changed for 42 days and one when a top
  priority with a confirmed link has had no linked task finished in 14 days.
- Review and conversations (#62): reviewing many tasks, the day brief and ready conversations read the board first, so
  Claude weighs what you have said matters most.
- The Start room: the first room, with what needs attention now, today's tasks to tick off with undo, a suggestion
  inbox and your automations.
- Ready conversations: a standing prompt, such as a morning review, that Claude can offer on a schedule. Its summary is
  composed from your own records when it starts and nothing is stored; an instruction you did not write yourself is
  shown as unverified text.
- Automations, off by default: Claude drafts a recurring automation, you approve its exact spec in the app, and each run
  only proposes suggestions. Nothing changes until you decide, and suggestions are approved in groups of at most three.
  Applying cleared suggestions without a click is a separate opt-in with its own confirmation and daily caps. Runs can
  be read as a report, with a seen mark and an HTML export.
- Communications room (#61), off unless named in the room list: one place for the conversations that need something
  from you. Claude records what needs a reply, a decision or a follow-up and drafts answers you edit beside it. The
  queue is grouped by whose move it is, and each matter links to a contact, project or task.
- Communications App Tools: the room lets Claude open a matter, select matters, set the filter and open the next draft,
  as view changes only. The setting `SIDEKICK_MCP_APP_TOOLS` is on by default, and a host without the feature never
  calls these tools.
- Journal: a day shows the Communications matters touched that day in a folded Communications row.
- Journal photos: add photos to an entry or a day, shown in a strip, a grid and a viewer with each photo's time, place
  and camera. Photos can also be added from the Android app.
- Android app: the Start room and its suggestion inbox.
- Shopping: adding an item that matches one already bought puts that item back on the list instead of creating a second
  row; a looser match is offered as a possible match.
- Repeating tasks can follow a fixed calendar: the next due date is the first scheduled occurrence after both the
  previous due date and today. Counting from completion stays the default.
- Control: a Connections view lists the connections that reach Sidekick over MCP (personal tokens, paired devices and
  webhook tokens) with their last use and expiry, and revokes one after a confirmation.
- Neutral test copy: `restore.sh --neutral` makes a restored copy unable to reach your phone, model account, memory
  bank or backups. Pushes, model calls, webhooks, memory sending and scheduled backups are off, updates and memory wipes
  are refused, and the app says so.

### Changed

- On a wide screen, Work, Journal, Shopping, Contacts and Control open a record beside its list, and every room shares
  one head with keyboard shortcuts and a help sheet.
- The Journal week view keeps its arrows in place, folds empty days and steps with the arrow keys.
- Decisions in the app (approving an AI plan, an automation or a group of suggestions, and revoking a connection)
  are proven by a signed ticket that works once and lasts 15 minutes.
- Owner exports and backups carry the new records: automations, journal photos, priorities, ready conversations and
  Communications.

### Fixed

- Approving an AI plan in the app no longer fails with "You do not have permission" when Claude Desktop runs Sidekick
  over stdio (#53).
- A repeating task keeps its due time of day when it is reopened from completion, and the repeat preview shows the next
  occurrence with its time.
- Shopping: a bare number after a one-word item is read as its amount, and sent text leaves the add field at once.
- Contacts: Esc never discards edits without asking, the Save row no longer hides the focused field, and a contact's
  email link has the right label.
- The weekday and day row in Start and in the day brief follow the app language.
- Work agenda: each row is led by the date that groups it, and move-all also moves reached follow-ups.
- Backups never overlap, and journal photos keep their time through a backup.

## [0.2.1] - 2026-11-22

### Added

- Repeating tasks on chosen weekdays, every other week, or the last weekday of the month (a weekend falls back to the
  Friday before); the rule is shown in plain words on the task.
- A calendar week view (Monday to Sunday) in the full-screen journal, beside the day view, which stays the default.
- In the full-screen shopping list and store view: step an item's amount with + and −, and move an item to another list
  from its row, with undo.
- Contact and project names in inline cards open the record in the full view.
- Waiting-on for tasks; due times shown and settable, kept when the date changes or tasks are moved in bulk; follow-ups
  stand in the agenda on their day.
- Journal: an entry written by hand keeps your own words and says whose summary it is; an entry can be kept out of
  memory.
- `update_shopping_item` can move an item to another list.
- One shared look across the apps: every change is confirmed in a small bar at the foot of the view, with undo where
  it can be undone, and rows keep their place and height while it shows. Inline cards end in one "Open …" link.
- On a computer: rows, tabs, chips and buttons answer the mouse, keyboard focus has one clear ring, and the ⋯ menus open
  as small menus by their button that close with Esc or a click outside.
- The phone board shows one column at a time with tabs; a task's details read as a list of properties.
- Contacts show who you are waiting on and when they were last in the journal, and offer a new task for that person.
- On a computer: a list-and-detail layout for tasks, a room header with keyboard shortcuts (`g` then a number
  switches room), a month rail in the journal, an "Att sortera" (To sort) tab for unsorted items, and Contacts
  and Shopping laid out for the desktop.
- A "More" menu in the room strip for the less used rooms (opened with `g 5`).
- Review cards in Claude: flip cards and question cards for going through tasks one at a time.
- A guided task review prompt (`review_tasks_walkthrough`) that lets Claude go through many tasks in few calls.
- A page on the website about AI costs: why a Claude subscription is recommended, what it does not cover, and how
  to pick providers and models with care when OpenRouter is used.

### Changed

- A monthly repeat without a day now follows the task's due date. It counts from the month the task was due and skips
  occurrences that have already passed, instead of counting from the day it was completed.
- The status board reads tasks only, most overdue first, and its column totals come from the server.
- History rows name the right actor (you, not Claude, for changes made in the app), one row per action, with the
  record's name.
- After a conflicting change, the app reloads the fresh state quietly instead of showing an error.
- The agenda groups a task by the earlier of its due date and follow-up, and moving overdue tasks also moves
  follow-ups.
- A repeating task shows when it comes next.
- Dependencies updated (frontend, website, Android and backend).
- The database gets new tables prepared for coming features (automations and journal photos); nothing uses
  them yet and existing data is untouched.

### Fixed

- A row in an inline card opens that record, not the start view.
- Slack, e-mail and phone links on a contact open through the host instead of emptying the app.
- Contact search matches what a row shows, archived contacts can be opened, and creating a contact with an existing
  name warns you.
- The compact shopping card and add flow work one-handed on a phone.
- Typing the next shopping item while the last one is still saving no longer merges or cuts the two.
- The shopping lists overview shows the right counts, and new lists at once.
- Editing a contact: Save and Cancel no longer cover a field, the name is not hidden after saving, and Esc never drops
  unsaved changes.

## [0.2.0] - 2026-11-17

### Added

- AI-delegated task steps (#26): Claude plans the steps, you approve them, they run, and you review the result.
  Planning, approving, running and reviewing are all available as tools.
- Optional server runner for AI steps, off by default: a separate `ai-worker` in the `ai` Compose profile, with your
  Anthropic key in a file that only the worker reads, a monthly and a per-task spending cap, and attempts counted per
  cycle.
- Opt-in "AI this month" row in Control with the month's AI cost (`SIDEKICK_MCP_APP_SHOW_AI_USAGE`, off by default).
- Android app: tasks, projects and journal entries written without a network are kept and sent when the connection
  returns; queued journal entries are encrypted.
- Completing a task completes its open steps, and a repeating task starts its steps over for the next run.
- Board column headings show the server's real totals, and inline board and agenda cards have a refresh button.
- Compact `list_tasks` rows, and per-task project, domain and description in `create_tasks`.
- Contacts: an optional Slack profile link (`https://<workspace>.slack.com/team/<member id>`) shown under ways to
  reach a contact; it opens the person in Slack, one tap from a direct message.

### Changed

- Update tools (breaking for MCP clients, #29): `null` in `changes` now means "not sent". To empty a field, name it in
  the new `clear` list. Replies list the nulls that were ignored. The companion API is unchanged.

### Fixed

- Update tools accept a `changes` object that carries schema defaults, and a refused change names the failing path.
- Shopping: a null quantity in an item update is refused, as the schema has never allowed it.
- AI steps: accepting a result is bound to the approved plan, only the client that started a run may report it, the
  cost of erased runs still counts toward the spending caps, and a model call is capped at the time the worker has
  left when it is stopped.
- Work app: a Task marked done goes back only to the list it was opened from.
- Android app: an emptied journal queue is erased, edits are sent whole, and Back is registered before the first paint.
- `license_issue` treats only a real git repository as a git working tree.
- Transitive npm dependencies flagged by Dependabot are updated.

## [0.1.2] - 2026-11-15

### Added

- Android app: create and edit tasks and edit projects from the app, through new companion routes and the device
  capability `companion:work:write` (in `--preset app`; a device paired earlier needs a new pairing or a grant).
- Android app: move tasks, journal entries and shopping items to the trash with Undo, a trash screen in the settings,
  and permanent removal of trashed tasks behind its own capability `companion:work:erase` and an explicit confirmation.
- Android app: share text and links from other apps to Sidekick as a task or a journal entry.
- Guided review of many tasks for voice mode: `get_review_queue`, `review_tasks` and `restore_task`, and Ambitions,
  tasks you want to keep in view without reminders.
- Token-protected webhooks for home and phone automation (`/webhooks/v1/`, off by default): add a shopping item or
  create a task, one revocable token per integration, managed with `python -m sidekick.webhooks.cli`.
- Self-hosting: a `tailscale` Compose profile that publishes Sidekick through Tailscale Funnel from a home machine.

### Changed

- ADR-005: the Android app may now create, edit and delete, as a fallback when you cannot talk to Claude.

### Fixed

- Property-based fuzzing found and fixed four bugs: license keys signed as UTF-8, CSS escaping in the host style,
  prefixed routing and an invalid-day edge in the owner's noon.
- CodeQL findings fixed in code.

## [0.1.1] - 2026-11-15

The first public release.

Version 0.1.0 was never released. A release run stopped at the image scan after it had already pushed an unsigned `v0.1.0` image tag, and a version tag is never moved, so the first release is 0.1.1. The release workflow now scans, signs and attests the image by digest before it creates the version tag.

### Added

- MCP-first backend (FastAPI and FastMCP over one set of application use cases) with PostgreSQL storage and migrations.
- MCP Apps rooms for Claude: Work (agenda, status board, domains, processes, projects, tasks, steps), Journal,
  Contacts, Shopping and Control (trash and restore, recent changes, memory controls).
- Work records with dates, priorities, tags, estimates, waiting context and recurring work.
- Optional derived memory through Hindsight (off by default, so the local route needs no model server), with per-source switches, pause and per-record exclusion.
- Native Android companion app: pairing, Today widget, Work, Journal and Shopping rooms, and reminders over
  UnifiedPush (ntfy).
- Self-hosting with Docker Compose: a VPS profile with Caddy and TLS, a home profile behind your own HTTPS tunnel,
  optional memory, backup and push profiles, and a digest-pinned, signed-image updater. The self-hosting guide
  includes a local check, the authentication mode for personal access tokens and recovery from a failed first start.
- Work-laptop package that runs Sidekick and a private Hindsight in Docker and talks to Claude Desktop over a local
  MCP server. Its backups are encrypted with a key kept outside the backup directory, and `restore` needs the same
  key. An opt-in `work.sh claude-config` previews and merges only the Sidekick entry into Claude Desktop's
  configuration, with a timestamped backup.
- Public MCP authentication with scoped access, server-side authorisation, correlation ids on every request and
  sanitised structured logs.
- Owner data export as a server command, with encrypted owner backups (the self-hosted `backup` profile).
- License key handling for the source-available license, and Swedish and English user documentation.
- Release pipeline: one version for server, web bundle and Android app, a multi-architecture image signed with
  cosign, a signed APK, checksums, an image SBOM and release notes in one bundle; see [docs/maintainers/release.md](docs/maintainers/release.md).

### Security

- Permanent deletion is not offered as a public tool; deletion goes through trash and restore.
- Entering the license key (`set_license_key`) needs the `license:write` scope. A personal token or a
  `SIDEKICK_MCP_OAUTH_SCOPES` list must include it for the key to be entered in the app.

### Notes

- The database starts from a single schema baseline (see
  [The 0.1.0 schema baseline](docs/explanation/schema-baseline.md)).
- First-release status: in daily use with Claude, with the Android app on a real phone and on Linux. macOS has not been
  tried yet; see [docs/maintainers/release.md](docs/maintainers/release.md).
