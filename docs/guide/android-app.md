# The Android app

[Svenska](android-app.sv.md)

<!-- description: The Android app shows Work, Journal and Shopping from the same server as Claude. What the app does, what it does not do, and how to get started. -->

The Android app is a second surface for the same Sidekick server, next to Claude. It shows the same records from the same database. From the first release on, every release on GitHub Releases carries a signed APK, `sidekick-X.Y.Z.apk`, that you install directly. You can also build the app yourself from the source code.

:::note[First release]
The app is in daily use on a real phone against a real server. It is also built and tested automatically, including on an emulator.
:::

## What the app does

- **Start:** today's tasks, what is waiting, ready conversations and how many suggestions there are, with the suggestion inbox for suggestions from automations. Approving, dismissing or undoing a suggestion needs the permission `companion:suggestions:decide`, which every phone holds (new pairings get `--preset app`, and a phone paired earlier is widened when the server starts).
- **Work:** today's agenda, projects, tasks and steps. You can read them, check them off and reopen them, add a task with + and change a task's title, note, due date, place and priority, and change a project's title, status, description and dates. Claude is still the main way in; the forms are for when you cannot talk.
- **Shopping:** lists and items. You can create lists, add, edit, tick off and undo.
- **Journal:** read days and entries, and write or edit entries by hand.
- **Share to Sidekick:** share a link or a text from another app to Sidekick. A small sheet shows what you shared and a title you can edit. You choose Task, Today's journal or, when the server has the Library turned on, Library. Nothing is written until you press Save. A shared link starts on Library when it is offered. Without a network the save waits on the phone and is sent when there is one (a Library save and a journal entry wait in an encrypted file that is removed once the server has taken them), and a save the server refuses stays visible with its title, to copy, try again or remove. A phone paired before the Library existed needs one permission once: `python -m sidekick.companion.cli grant --device-id ID --scope companion:library:write`. Without it the sheet says so and keeps your text. The app has no Library screen yet.
- **Trash:** you can move a task, a journal entry or a shopping item to the trash and undo it at once. Under Settings you see what is in the trash, and you can restore it. A task can also be deleted for good there, after a confirmation, if the phone has been given the separate permission for it. A task that still has steps or links must have them removed in Claude first. Journal entries and shopping items can never be deleted for good, not from the app and not from Claude. Deleting for good needs a connection.
- **The Today widget:** today's tasks on your home screen. [Read about the widget and reminders](today-widget.md).
- **Settings:** notification status, a test notification, the app's language, what the room bar shows, the phone's connection, switching phones, the option to disconnect the phone and the license key.

## What the app does not do

- It does not create projects, domains or processes. It does not delete them either, and it does not delete contacts or steps. You do that in Claude.
- A phone paired earlier with the app preset gets every permission when the server starts; no `grant` is needed. A device paired with its own narrower list keeps it until you grant more.
- It runs no AI and does not talk to Claude.
- It does not show Contacts or Control.
- It does not change tags and has no tag filter, and it does not show the actions on a step.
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
3. The screen counts what is still on the phone, by kind: changes waiting to be sent, changes the server did not accept, drafts that are only on the phone and changes that got no answer. It does not show their content.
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
