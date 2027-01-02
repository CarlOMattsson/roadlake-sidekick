# The Android app

[Svenska](android-app.sv.md)

<!-- description: The Android app shows the rooms from the same server as Claude. What the app does, what it does not do, and how to get started. -->

The Android app is a second surface for the same Sidekick server, next to Claude. It shows the same records from the same database. Every release on GitHub Releases carries a signed APK, `sidekick-X.Y.Z.apk`, that you install directly. You can also build the app yourself from the source code.

:::note[Ahead of the release]
This page describes the app as it is on `main`. The 0.3.0 APK does not have these yet: the rooms under More, Library and pictures in the share sheet, changing or removing a photo, Interruptions, the count on the "Switch phones" screen, and the In 15 min button on reminders.
:::

## What the app does

- **Start:** today's tasks, what is waiting, ready conversations, how many suggestions there are and your [pace for today](README.md#the-pace-for-today), with the suggestion inbox for suggestions from automations. Approving, dismissing or undoing a suggestion needs the permission `companion:suggestions:decide`, which every phone holds (new pairings get `--preset app`, and a phone paired earlier is widened when the server starts).
- **Work:** today's agenda, projects, tasks and steps. You can read them, check them off and reopen them, add a task with + and change a task's title, note, due date, place and priority, and change a project's title, status, description and dates. Claude is still the main way in; the forms are for when you cannot talk.
- **Shopping:** lists and items. You can create lists, add, edit, tick off and undo.
- **Journal:** read days and entries, and write or edit entries by hand. You can add photos to a day, change a photo's caption and remove it with Undo; adding and changing need the network. One that has not uploaded is kept while the app is open, also if you leave the Journal, and is lost if the app is closed.
- **Share to Sidekick:** share a link or a text from another app to Sidekick. A small sheet shows what you shared and a title you can edit. You choose Task, Today's journal or, when the server has the Library turned on, Library. Nothing is written until you press Save. A shared link starts on Library when it is offered. You can also share up to ten pictures at once: they are previewed, made smaller on the phone without their location and other details, and added to today's journal when you press the button; this needs the network. Without a network the save waits on the phone and is sent when there is one (a Library save and a journal entry wait in an encrypted file that is removed once the server has taken them), and a save the server refuses stays visible with its title, to copy, try again or remove.
- **More:** the last cell of the room bar opens Contacts, Control and, when the server has them turned on, Communications and Library. In Communications you can approve a reply; the phone first asks for the screen lock or a fingerprint, and it never sends anything itself. A matter can be moved to the trash, undone and restored. In Library you read your sources and wiki pages; the day's repetition cards are on Start.
- **Interruptions:** under Settings, a count of which apps and channels send notifications and which of them make a sound or vibrate. It is off until you give notification access, and needs Android 10 or newer. It puts the source to silence first at the top, with a button to Android's own setting for it, and lets you protect a channel or an app or say that it should always come through. It can also collect the notifications you choose in a summary twice a day, while the originals stay. For that you turn on, on a screen of its own, that the text of notifications is stored on the phone for at most 30 days; without it no message text, title or sender is kept. It is all encrypted on the phone, and nothing of it is sent to your server or to Claude on its own. Under each collected notification, **Create task** opens the task form with a suggested title that you can edit. The text of the notification comes along only if you turn that on, and you can edit it first; the task's note says that it came from a notification. Nothing is saved until you press Save, and without a network the task waits on the phone like any other. The notification stays, and the list says that a task was created from it. [Read what is counted](../operate/pair-android.md#see-what-interrupts-you).
- **Trash:** you can move a task, a journal entry or a shopping item to the trash and undo it at once. Under Settings you see what is in the trash, and you can restore it. A task can also be deleted for good there, after a confirmation, if the phone has been given the separate permission for it. A task that still has steps or links must have them removed in Claude first. Journal entries and shopping items can never be deleted for good, not from the app and not from Claude. Deleting for good needs a connection.
- **The Today widget:** today's tasks on your home screen. [Read about the widget and reminders](today-widget.md).
- **Reminders:** a notification about a task has the buttons Done, Tomorrow and In 15 min, which also work from a watch that shows the phone's notifications. In 15 min shows the reminder again and leaves the task as it is. [Read how the buttons work](today-widget.md#how-reminders-reach-you).
- **Settings:** notification status, a test notification, the app's language, what the room bar shows, the phone's connection, switching phones, the option to disconnect the phone and the license key.

## What the app does not do

- It does not create projects, domains or processes. It does not delete them either, and it does not delete contacts or steps. You do that in Claude.
- A phone paired earlier with the app preset gets every permission when the server starts; no `grant` is needed. A device paired with its own narrower list keeps it until you grant more.
- It does not talk to Claude and runs no AI itself. An AI plan you approve in the app runs on the server.
- It does not send a reply in Communications. Claude does that through its own connector, after your approval.
- It does not change tags on tasks or journal entries and has no journal tag filter.
- It has no QR scanner and does not ask for the camera.
- It does not back up its connection or transfer it to a new phone.

There is no iOS app.

## What you need

- A phone with Android 7.0 or newer and an up-to-date Android System WebView, version 123 or newer.
- A Sidekick server that the phone reaches over HTTPS at a public address.
- The signed APK from a release, or a computer where you build the app yourself.

The work-laptop package has no route to a phone.

## Get started

1. Download the APK from the release, or build it yourself, and install it on the phone.
2. Turn on the app's connection on the server.
3. Create a pairing code on the server. The code works once and for ten minutes.
4. Open the app, enter the server's address and the code, and tap Connect.

Every command is in the operations guide. [Read how to install and pair the Android app](../operate/pair-android.md). [Read how to check a release's files](../maintainers/release.md#verifying-a-release).

## Find Settings

Settings is the last item in the ⋯ menu of every room. There you see whether notifications work, and you can send a test notification. A line about the lock screen, saying that it shows titles only if your phone allows sensitive content there, is shown only when notifications are on.

## Switch phones

1. Pair the new phone.
2. On the old phone, open Settings and choose "Switch phones". You can also open it from the phone's own row under Connections.
3. The screen counts what is still on the phone, by kind: changes waiting to be sent, changes the server did not accept, drafts and unsent journal photos that are only on the phone, and changes that got no answer. It does not show their content.
4. When it says "Everything has arrived", nothing is waiting and the server has answered. Then disconnect the old phone.

If the server does not answer, or if something saved on the phone cannot be read, the screen says so and gives no receipt. If the connection has been revoked from the server, the pairing form appears and says how many changes did not arrive. Text in a form you have not saved is not counted. You can disconnect the phone at any time, but what has not been sent is then lost. The question first says how many changes that is, or that they could not be counted.

## Disconnect a phone

Choose "Disconnect this phone" in Settings. If you have lost the phone, revoke it from the server instead. The app then has to start again from pairing the next time it contacts the server.

## The phone's connection

When pairing, the phone gets its own credential that is valid for that phone only. It can be revoked and lasts 30 days unless you set something else. As long as you use the app it renews itself.

## Language

The app's language is its own setting and does not follow the phone's language. Swedish is the default. You choose Svenska or English on the pairing screen or in Settings. [Read more about languages](../reference/languages.md).

## Room bar

The bar at the top shows each room's icon, and the name of the room you are in after its icon, as in Claude on a phone. With large text, or on a tablet, it shows the names instead. That is Auto, the default under Room bar in Settings. You can also choose Text, the names alone; Both, an icon before the name of the room you are in and icons for the others; or Icons, the icons alone. The choice is kept on the phone. In Claude the same choice is the server setting `SIDEKICK_MCP_APP_NAV_ICONS`: `auto` (the default), `off`, `label` or `only`.

## License in the app

Without a license key, the Today widget shows a small coin as a reminder that this is the free version. You enter a key at the bottom of Settings. [Read what the key does](../explanation/licensing.md).
