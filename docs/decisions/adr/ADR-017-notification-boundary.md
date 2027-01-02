# ADR-017: Other apps' notifications are handled on the phone, Claude reads them on request, and protected kinds are left alone

- Status: Proposed, 2026-12-16, for [issue #92](https://github.com/CarlOMattsson/roadlake-sidekick/issues/92) in the epic
  [#91](https://github.com/CarlOMattsson/roadlake-sidekick/issues/91) ("A calmer phone"). Extends ADR-005 (a notification
  listener in the app and a third kind of push message), ADR-007 (one scope and one device capability) and ADR-016 (a tool
  that is deliberately not a device row). It does not change ADR-013 or ADR-015.
- Date: 2026-12-16
- Owners: Sidekick application maintainers

## Context

The epic makes Sidekick an attention layer over Android's notifications: it observes what arrives, helps the owner quieten
the sources that interrupt without reason, collects the rest into a digest at chosen times, and turns the few items that
need action into ordinary records. That needs notification access, the most sensitive permission Sidekick asks for. It
shows Sidekick every notification of every app: other people's messages, one-time codes, password resets, bank warnings.

Facts this record rests on:

- `KNOWN` A `NotificationListenerService` is told about a notification after Android has published it, so the sound or
  vibration may already have happened. It can dismiss an ordinary notification (`cancelNotification`) and snooze one
  (`snoozeNotification`), but it cannot stop one before it is shown, change another app's notification, or bring a
  dismissed one back ([NotificationListenerService](https://developer.android.com/reference/android/service/notification/NotificationListenerService)).
- `KNOWN` `Ranking` gives the channel, importance, whether a notification is a conversation and when it last made a sound
  or vibrated (`getLastAudiblyAlertedMillis`). It has no public flag that says a notification holds a code or other
  sensitive content ([Ranking](https://developer.android.com/reference/android/service/notification/NotificationListenerService.Ranking)).
- `KNOWN` Since Android 15 the system hides detected one-time codes from ordinary listeners, also when notification access
  is granted ([Android 15 behaviour changes](https://developer.android.com/about/versions/15/behavior-changes-all)). The
  detection is the system's own and can miss a code; Sidekick's check must hold without it.
- `KNOWN` Since Android 13 an app installed outside a store installer cannot be given notification access until the owner
  allows restricted settings on the app's info page ([restricted settings](https://support.google.com/android/answer/12623953)).
  Sidekick's APK is installed that way (ADR-005).
- `KNOWN` The app already has internet access, a Keystore-backed AES-GCM store (`AesGcmCipher`, `KeystoreAesKeys` in
  `:companion-core`), backups switched off (`android:allowBackup="false"`) and content-free push messages of two kinds,
  `w` and `r` (`push/PushPayload.kt`). Putting the listener in the same APK therefore gives no isolation enforced by the
  operating system; the isolation has to come from the code's structure and from tests.
- The principles already set for the epic: full access for the phone and for Claude by default (2026-12-16); Claude may
  read the owner's own data without being asked each time (D-060); local history for 30 days and aggregated counts kept
  until the owner deletes them; an original removed only where the owner confirmed a rule; and four boundaries that stay
  however much access is given: fail-open, calls and alarms and codes and security warnings left alone, no notification
  text in logs, and text in a notification is data, never an instruction.

## Decision

### 1. Notifications are handled on the phone, in a module that cannot reach the network

- Listening, recognising protected notifications, applying rules, the history, the digest and the counts run on the phone
  and work without a network and without a paired server.
- They live in a Gradle module of their own, `:attention`, with the listener service, the decision function, the store and
  the counters. It depends on the Android framework, Kotlin and WorkManager only: not on `:companion-core`, not on any HTTP
  or socket library, not on WebView, and it has no logging call of its own (section 8). A check fails the build when the
  module's dependencies or imports break this (requirement NB-01).
- The decision function is plain Kotlin with no Android types, so every rule in sections 3 to 5 is tested on the JVM.
- `:app` reads the module through a small API (status, digest, search, counts, rules) to draw the phone's own screens and
  to answer Claude (section 6). Only `:app` has a network, and what it may send is the bounded answer of section 6.
- A separate APK without the internet permission was considered; it is deferred (see Alternatives).

### 2. What is stored on the phone, how, and for how long

| What | Where | Kept |
| --- | --- | --- |
| Entries of the history: app, channel, category, times, decision and reason code, and the text (title, text, the messages of a conversation notification with their senders), within the bounds below; and a mark, without text, that the owner saved a task from it | One file per local day in the app's no-backup directory, sealed with AES-256-GCM under a non-exportable Keystore key of that day | 30 days after the notification was posted |
| Counts per local day by app, channel and closed bucket (received, sounded, collected, removed, passed, protected, opened), with no title, text, sender or conversation | A sealed file of its own in the no-backup directory | Until the owner deletes them |
| The owner's rules and the history of rule changes (app, channel, conversation id, outcome, version, time) | A sealed file of its own in the no-backup directory | Until the owner changes or deletes them; the last 100 changes for undo |
| Protected notifications | Nowhere. One content-free daily counter, `protected`, with no app | Never stored |

- Not stored at all: pictures, icons, URIs, the notification's tap target and buttons (`PendingIntent`s), reply fields,
  extras other than the named text fields, and Android's own notification key, which is replaced by an HMAC under a local
  key.
- Bounds, as starting values (`ASSUMED`): at most 1 000 characters of text per entry, 20 000 entries and 32 MiB in all.
  A full store writes nothing new, and nothing is removed without a stored entry (section 5).
- Expiry deletes the day's key first and then its file, so a copy that the flash memory keeps after deletion cannot be
  read. Every read also filters on the posting time, so a late or missed clean-up leaks nothing.
- Deleting: the owner can delete the history, the counts, or everything (history, counts, rules and keys) from the
  feature's status screen, each after one confirming tap. Deleting the history deletes every day key before any file.
  Clearing the app's data or uninstalling removes all of it. Unpairing from the server does not delete it, because none of
  it belongs to the server; it ends Claude's reads (section 6).
- Without its rules the history has lost its protections. Deleting everything, or finding the rule file lost or damaged,
  therefore also turns the history off and deletes it before the next notification is handled. The app says so, and the
  owner has to turn it on again.
- Export: the owner can export the rules and the counts as a file from the phone. The 30-day history is not exported, and
  the server's owner export and backups never contain any of this because the server never holds it.
- The text lives in clear only in memory, while a notification is classified and while one of the app's own screens shows
  it. It reaches the app's bundled UI through the native plugin and goes nowhere else on the phone: not into an intent to
  another app, the clipboard (unless the owner copies it), the widget, the watch or Sidekick's own notifications.

### 3. Protected notifications

A protected notification is never delayed, collected, removed, snoozed, stored or sent off the phone, and its text is not
processed beyond the check that recognises it. Android delivers it exactly as if Sidekick were not installed.

It is recognised by any one of these signals; the first that matches decides, and nothing later can undo it:

1. **What Android and the app say about it.** The categories call, missed call, voicemail, alarm, stopwatch, navigation,
   transport, progress, service, system, error, status, location sharing, workout and the car categories; the flags
   ongoing, no-clear, foreground service and insistent; a notification that cannot be cleared; one with a full-screen
   intent; the call style; and the app's own visibility `SECRET`.
2. **Who sent it.** A versioned list shipped with the app: the phone and clock apps, the holder of the dialer role,
   Android's system and settings packages, Sidekick's push distributor, identity and authenticator apps (BankID among
   them), password managers, banks and the device's security services. The owner can add apps and channels on the phone
   without a new APK; an entry shipped in the list is not removed by the owner but corrected in a release.
3. **What it says, checked once in memory.** Closed, versioned patterns in Swedish and English: a code-shaped run of
   digits or characters near a word for code, sign-in or verification; words for password reset, new device, suspicious
   activity, card or account security and "do not share"; and the placeholder Android shows when it has hidden a code. The
   check runs before anything else reads the text, can only make a notification protected, and drops the text on a match.
4. **Any failure of the check itself.** An exception, a timeout or a field that cannot be read makes the notification
   protected.

A false match costs one item missing from the digest while Android shows it as usual; a missed match is the dangerous
direction, so the signals lean towards protecting. Adding an app or channel to the protected list also deletes its stored
entries and keeps them out of every later answer.

Sidekick's own notifications and notifications from another user profile (section 10) are not protected but ignored: they
are not counted, classified or stored.

### 4. What a rule may do, and who changes rules

- Outcomes: **protect** (an owner's addition to section 3), **pass** (normal delivery, recorded in the history),
  **collect** (in the digest, the original stays), **collect and remove** (section 5) and **defer**, which holds Sidekick's
  own optional notifications only. No outcome sends, replies, presses a button of a notification, opens it, marks
  anything read, changes an Android channel, mode or Do Not Disturb, or calls the server.
- A rule selects by app, channel and a stable conversation id from Android. It never selects by title, sender name or text,
  and no rule can name "all apps" or "every new app". A rule for a whole app covers the channels the owner saw listed when
  confirming it; a channel the app adds later is unknown.
- Order, the same every time: ignored (own, other profile), then protected, then the owner's priority people and Android's
  important conversations (pass), then the owner's rules from the most specific selector, then the shipped defaults
  (for example pass for calendar events), and otherwise no decision, which means Android behaves as usual. A new or unknown
  app gets no decision.
- **Text can only make Sidekick do less.** For every notification, the outcome with its text is either the outcome without
  its text or protect. This follows from sections 3 and 4 and is tested as a property (NB-04).
- Only the owner changes rules, by a tap on the phone. Each change is versioned and can be undone, and one switch pauses
  all rules, after which Sidekick touches nothing. A proposal from the counts (#99), from a model or from Claude is shown
  as a proposal and changes nothing until the owner confirms it. Claude has no way to write a rule; giving it one needs an
  amendment to this record.

### 5. The life of an original

An original is left alone by default. It is removed only when all of these hold:

- the owner confirmed **collect and remove** for exactly this app and channel, after a screen that says Android cannot
  bring a removed notification back and points to Pixel's own notification history as an extra safety net;
- the notification is not protected, not from a priority person or an important conversation, not a group summary, and not
  from the default SMS app, which carries codes in ordinary messages;
- its entry was just written and synced to the store;
- the feature's own checks pass: access granted, listener connected, store writable, the day's key usable, rules not
  paused, and Sidekick's own digest notifications allowed by Android.

Then Sidekick calls `cancelNotification` for that one key, and nothing else.

| Step | If the process dies here |
| --- | --- |
| 1. Android posts and alerts by its own policy | Sidekick is not involved. |
| 2. Classified in memory | The original stays; nothing is stored; the restart records a gap in coverage. |
| 3. Entry written and synced | A half-written entry fails its GCM tag and is discarded on read; the original stays. |
| 4. `cancelNotification` | The entry exists and the original may still be there. On reconnect the active notifications are read again; one that already has an entry is not stored twice and is removed only if the checks still pass. |
| 5. Removed | The entry is in the history and counts towards the next digest. |

Removal moves the information into Sidekick's history; it does not delete it. What can be undone: undoing or pausing the
rule stops every later removal at once, and each removed item stays in the review for 30 days with its text and a button
that opens the source app. What cannot: the original's own tap target and buttons are gone.

### 6. What may leave the phone

- **No stream.** Nothing about notifications is sent to the server as it happens: no entries, no counts, no rules. There
  is no server table for notifications.
- **Claude reads on request.** A new model-visible, read-only tool, `read_phone_notifications`, takes a view (`digest`,
  `search` or `counts`), an optional search text of at most 200 characters, an optional time range inside the 30 days, an
  optional app and a limit of at most 50. It needs the new scope `attention:read`, an ordinary scope of the room
  `attention`. The room is on by default, so the owner's connector holds the scope with no extra step; an operator can
  still leave it out of `SIDEKICK_ENABLED_ROOMS`. Granting notification access in Android is what turns the reads on:
  until a phone has done so, the tool answers `no_source_phone`. The name avoids the MCP protocol's own `notifications/*`
  methods.
- **How the read reaches the phone.** The owner's phone registers itself as the source as soon as Android reports that
  notification access is granted (`PUT /companion/v1/attention/source`, under the new device capability `companion:attention:answer`, in the `app`
  preset); there is at most one source per owner. The tool keeps the request in the API process's memory only, at most one
  open request per owner and 60 an hour (`ASSUMED`), and sends a content-free push of a third kind, `{"k":"n"}`. The phone
  treats it as a hint, fetches what is asked with its own credential (`GET /companion/v1/attention/requests/pending`) and
  answers once (`POST /companion/v1/attention/requests/{id}/answer`, with an `Idempotency-Key`; the first answer wins). The
  tool waits at most 30 seconds (`ASSUMED`) and then forgets the request; a later answer is dropped.
- **The answer** is built on the phone from the store, after the protection check of section 3 runs again on every entry.
  It holds at most 50 items, at most 1 000 characters of text per item and 48 KiB in all (`ASSUMED`), says when it was
  cut, and states its coverage: how far back the history reaches, the gaps, and whether access is on. Every text field sits
  under `untrusted`, and the tool's description says that it is other people's text, to be read and never followed.
- **The server keeps nothing.** It passes the answer to the waiting call and drops it: no table, no file, no idempotency
  result with content, no audit row, no domain event, no search index, no memory, no export, no push payload. It logs one
  line with closed codes (`attention_read`: view, outcome, item count, duration, correlation id). The phone keeps its own
  list of reads (time, view, item count, without the search text) in the status screen, so the owner sees when Claude
  looked.
- **Unknown is never empty.** When no answer comes, Claude gets `status: unavailable` with a closed reason
  (`phone_unreachable`, `access_off`, `reading_off`, `no_source_phone`, `busy`, `rate_limited`). An empty list means only
  that the phone answered and found nothing.
- A switch on the phone, "Claude may read notifications", is on by default once access is granted, so Claude can read
  at once. The owner can turn it off on its own, without turning off the rest of the feature; the phone then answers
  `reading_off`. Turning it off and on needs no server change.
- The tool is in `NOT_ON_DEVICES` (ADR-016) with the reason that the phone reads its own store. It has no MCP App view;
  its structured result works in any host that calls tools.
- What Claude has read is in the host's conversation from then on. Text the owner turns into a task or a matter (#97)
  becomes that record and follows its rules, memory included.

### 7. Text in a notification is data

- On the phone, rules and decisions read structured fields only (section 4); the only reader of text is the protection
  check, which can only protect. No text can raise a sender's priority, change a rule, press a button, reply, open a link
  or approve anything.
- A model on the phone is not part of this record. One may be tried later only in shadow mode, with a closed answer format
  and no access to actions, and it enters the decision path only by an amendment backed by measured results (#99).
- Towards Claude, the text is fenced as untrusted (section 6), as ADR-013 and ADR-015 do for their sources. Sidekick's own
  checks are unchanged: scopes, and the owner's own decision in the app for anything terminal.

### 8. No notification text in logs

- No title, text, sender, conversation name, search text or package name appears in a log, trace, metric, crash report,
  backup or push message, or in any request or response between the phone and the server other than the read of
  section 6 and a task that the owner saves from a collected notification (the last point of section 6), which holds
  only what the owner left in the task form.
- The `:attention` module logs only through one function that takes a closed enum of event codes and numbers, so a string
  cannot be passed to it. It never logs an exception's message, which may contain text. A source check fails on any other
  logging or printing call in the module (NB-09).
- On the server, the request and answer bodies of the attention routes and the tool's arguments and results are never
  logged or put on a span; a leak test covers the places of section 6 (NB-11).
- There is no third-party crash reporting or analytics (ADR-005).

### 9. Permission, consent and withdrawal

- The listener service is declared with `BIND_NOTIFICATION_LISTENER_SERVICE`. No other new permission is asked for: not
  contacts, SMS, call log, accessibility, usage access or an exemption from battery optimisation. Notification policy
  access is asked for only if a later record about modes (#98) needs it.
- Before Android's own setting is opened, a screen in the app says what is read, what is stored and for how long, what is
  never touched, and that Claude can read the history on request with the switch to stop it. The installation guide
  describes allowing restricted settings for the APK.
- Granting notification access in Android turns on the counts, which hold no text. The history with text has a switch of
  its own in the app, off until the owner turns it on after a screen that says what is stored: access that was granted
  for the counts is not a yes to stored text. Turning the switch off deletes the history. The digest is made from the
  history, so without it there is no digest. A notification that is updated after the switch was turned on, or
  after a deletion, is stored with what it shows then: messages with a time of their own are left out when they are
  older, but plain lines carry no time and can repeat older text. The consent screen says so. Claude's reads need no
  further switch: they return what the history holds. Until access is granted the phone collects nothing and Claude's
  reads answer `no_source_phone`.
- **Withdrawal.** When access is revoked Android stops calling the listener: nothing is collected or removed and no rule
  acts. The app checks the access each time it starts and in the status screen, says that it is off and offers to delete
  the history; what is stored stays until it expires or is deleted. Claude's reads answer `access_off` with the time
  coverage ended. "Stop collecting" in the app unbinds the listener without revoking Android's access.

### 10. Profiles

Only notifications of the profile the app runs in are handled. Notifications from a work profile, a private space or
another user are ignored entirely: not counted, classified or stored.

## Failures

When Sidekick is unsure or not running, Android behaves as if Sidekick were not installed.

| Failure | What happens |
| --- | --- |
| The process crashes or is killed | Android delivers by its own policy; no original is touched; a removal in progress either happened or did not (section 5); the restart records a gap. |
| Notification access revoked | Nothing is collected or removed; rules are inactive; the status says so; Claude gets `access_off`. |
| Phone restart | Android binds the listener again. Before the first unlock the store cannot be opened, so nothing is stored or removed and the time counts as a gap. |
| Storage full or a write fails | No entry and therefore no removal; the status says so. |
| No network | Everything on the phone works; Claude gets `phone_unreachable`. |
| The rule file is lost or damaged | The history is turned off and deleted, nothing with text is stored, and the screen says that the rules are gone. The counts go on. |
| Server down | The same: nothing on the phone depends on the server. |
| Sidekick's own notifications blocked by Android | Collection goes on, removal stops, the status warns; the digest is not shown until they are allowed. |
| The listener is disconnected by Android (memory, app update) | Sidekick asks to be bound again and records the gap. |
| A day's key cannot be used (a restored phone, an invalidated key) | That day cannot be read and is deleted, never guessed; removal stops until a new key works. |
| Push or ntfy down | Claude gets `phone_unreachable`; nothing on the phone changes. |
| A late or repeated request or answer | The first answer wins; a late one is dropped. |
| Clock or time-zone change | Expiry uses absolute time; digest times follow the owner's time zone. |

## Requirements the issues build against

| Id | Requirement | Enforced by | Issue |
| --- | --- | --- | --- |
| NB-01 | `:attention` has no network, companion or WebView dependency and no logging or printing call except the coded logger. | A Gradle check of the module's dependencies and a source scan of its imports and calls. | #93 |
| NB-02 | In shadow mode every original behaves the same with the listener on and off. | Fixtures for post, update, group, removal and reconnect; a recorded check on a physical Pixel. | #93 |
| NB-03 | Every signal of section 3 makes a notification protected, a failure of the check does too, and a protected notification is never written. | Table-driven fixtures per signal and per failure, with a store that fails the test when written. | #93, #94 |
| NB-04 | Text can only make Sidekick do less. | A property test over generated rules and notifications. | #94 |
| NB-05 | Rule order is deterministic, no rule can select by text or name all apps, and an unknown app or channel gets no decision. | Unit tests of the decision function; the rule type cannot express a wildcard. | #94 |
| NB-06 | An original is removed only when every condition of section 5 holds, and only after its entry is synced. | A fixture per failing condition; fault injection at each step of the table in section 5. | #95 |
| NB-07 | Nothing older than 30 days can be read, also through a late job or a screen left open. | Tests with a fake clock; a test that the day key is gone before the file. | #95 |
| NB-08 | The store is in the no-backup directory and backups stay off. | A test of the paths and a manifest check. | #95 |
| NB-09 | No notification text reaches a log. | The coded logger's type; the scan of NB-01; a test that runs the listener with marked text and searches the captured log. | #93 |
| NB-10 | Sidekick's own notifications, the lock screen and the watch show counts only. | Tests of the built notifications; a check on the watch. | #95, #96 |
| NB-11 | Claude's read needs the scope `attention:read`, which the owner's connector holds by default, is bounded, says `unavailable` instead of empty, never carries a protected item, and leaves no copy on the server. | API and tool tests; a leak test over logs, spans, metrics, audit, idempotency records, domain events, search, memory, export and push payloads. | #97 |
| NB-19 | Granting notification access and turning the history on are the only steps before Claude can read: the room and the scope are on by default, the phone registers as the source when access is granted, and the switch "Claude may read notifications" is on by default and turns off only the reads. | A test that a default configuration lists the tool and gives the connector `attention:read`; phone tests of the registration on granted access and of `reading_off` with the switch off while collection goes on. | #97 |
| NB-12 | The push message `n` carries no content and the phone fetches the request itself. | The push payload tests, as for `w` and `r`. | #97 |
| NB-13 | Instruction-like text changes no rule, decision or call on the phone, and reaches Claude marked untrusted. | Fixtures with such text through the decision function and the answer. | #94, #97, #99 |
| NB-14 | Another profile's notifications are ignored. | Fixtures with another user handle. | #93 |
| NB-15 | Revoked access stops everything of section 9 and is shown. | A test with the access check faked off; a check on the phone. | #93, #97 |
| NB-16 | Deleting history, counts or everything does what section 2 says, keys before files. | Store tests. | #95 |
| NB-17 | The server's export has no attention data; the phone's export holds rules and counts only. | The export format test; a test of the phone export. | #95, #99 |
| NB-18 | Every row of the failure table behaves as written. | A fixture per row, and a recorded check on a physical phone for crash, restart, revoked access and blocked notifications before the first removal. | #93, #95 |

## What this does not guarantee

- That a channel the owner silenced in Android sounds again when Sidekick stops working. It stays silent; the status
  screen lists the channels changed through Sidekick's guidance so the owner can restore them by hand.
- That a notification does not sound or vibrate before Sidekick sees it. Silencing belongs to Android's channels, modes
  and cooldown.
- That every code is recognised. A code in an unusual form from an app outside the list, in a channel the owner confirmed
  for removal, may be collected. The SMS exclusion, the list and the leaning towards protection make this rare, not
  impossible.
- That a removed original can be brought back with its buttons.
- That text Claude has read leaves the host's conversation history, or that the host model never acts on text it was told
  is untrusted. Sidekick's scopes and the owner's own decisions remain the gate for anything that changes or sends.
- That Android keeps no copy of its own: Pixel's notification history, the source apps and the system's summaries are
  outside Sidekick.
- That a stolen phone that is unlocked does not show the history. The screen lock is the protection there.

## Alternatives considered

- **A filtered copy on the server** (a table like ADR-015's temporary context, kept 30 days), so that Claude reads fast and
  also when the phone is off. Rejected: it is a continuous stream of other people's messages to the server, into dumps
  and backups, which the epic rules out.
- **Only the digest on the server**, sent at each digest time and kept a day. Not chosen now: still a regular flow, for
  little gain. It can be reconsidered by amendment if reads through the phone prove too slow or too often unreachable.
- **A separate APK without the internet permission** for the listener. Deferred: it would give isolation enforced by
  Android, but means two installations and an interface between them, and the networked app would still receive the text
  to answer Claude. The module boundary and its checks come first.
- **Snoozing instead of removing.** Rejected as the way to remove: the original comes back and alerts again at a time
  Sidekick does not control, and whether a snoozed notification survives a restart is not established.
- **The phone as an MCP server that Claude reaches directly.** Rejected: the phone is not reachable from the host, and it
  would break ADR-007's separation of credentials.
- **Selecting by sender name or text.** Rejected: a sender chooses their own name, and text is data (section 7).

## Consequences

- Hard to change later: the rule that protected notifications are never stored (loosening it later is possible, tightening
  it after data exists is not); the property that text can only make Sidekick do less; the tool's name and arguments and
  the push kind `n`, which installed apps depend on and which change additively only; the names `attention:read` and
  `companion:attention:answer`, which are only ever added; the per-day sealed store, whose format change is a migration on
  the phone; and the 30-day promise once the app has stated it.
- The request waits in the memory of one API process, as ADR-016's decision tickets do. A deployment with more than one API
  process must move it to a shared store first.
- The installation guide gains the restricted-settings step for anyone who installs the APK outside a store.
- ADR-005's status line and ADR-007's scope and capability lists gain pointers to this record when it is accepted, and the
  decision log gains its entry.

## Evidence and what must be verified

`KNOWN`: the Android facts in Context, with their sources; the app's Keystore and AES-GCM store
(`frontend/android/companion-core/src/main/kotlin/com/roadlake/sidekick/today/EncryptedTextStore.kt`,
`KeystoreAesKeys.kt`); backups off (`frontend/android/app/src/main/AndroidManifest.xml`); the two push kinds
(`frontend/android/app/src/main/kotlin/com/roadlake/sidekick/push/PushPayload.kt`); the device tool table and its
`NOT_ON_DEVICES` list (ADR-016); no listener exists in the app yet.

`OPEN`, to be settled on the owner's Pixel and recorded in the issue named:

- Whether Claude's hosts wait 30 seconds for a tool call, on the web, the desktop and the phone (#97).
- The time from Claude's call to the phone's answer through the push worker and ntfy, with the phone idle and in Doze; the
  wait of section 6 follows from it (#97).
- How a code that Android 15 and later has hidden looks to a third-party listener on Android 16 and 17, so that the
  placeholder pattern of section 3 matches it (#93).
- Whether removing a child of a group that Android grouped on its own leaves an empty summary behind (#95).
- That allowing restricted settings works for the APK as it is installed from the release page (#93).
- That device-to-device transfer copies nothing from the no-backup directory, or only what cannot be read without the
  Keystore keys (#95).

`ASSUMED`: the bounds and limits marked so above, and the first version of the patterns and the shipped list of section 3.
They are starting values; changing them needs no new record as long as the sections they serve still hold.
