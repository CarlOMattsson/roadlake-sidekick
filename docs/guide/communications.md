# Communications

[Svenska](communications.sv.md)

<!-- description: The Communications room tracks conversations that wait on you and replies you approve before Claude sends them. Sidekick never fetches or sends a message. -->

Communications (Kommunikation) is the room for what waits on you in mail and chat: a reply you owe, a decision, a follow-up. It holds your working notes about those conversations, not the conversations.

**Sidekick never fetches and never sends a message.** It has no access to your mail or chat. Claude reads them with its own connectors and notes in Sidekick what needs you. A reply leaves through Claude's connector too, and only after you have approved it in the app.

![The Communications room with matters grouped under Väntar på mig, Väntar på andra and För kännedom.](../images/rooms/communications-queue.png)

*Simulated host, fictitious data*

## Turn the room on

The room is off by default. Add `communications` to `SIDEKICK_ENABLED_ROOMS` on the server and recreate the API. The room is then under "Mer" (More).

```bash
docker compose --env-file selfhost.env up -d --force-recreate api
```

## What the room shows

- **Ärenden** (matters), one row per conversation you follow, grouped by whose move it is: "Väntar på mig" (Waiting on me), "Väntar på andra" (Waiting on others) and "För kännedom" (For your information).
- **Tabs** for Öppna (Open), Senare (Later) and Lösta (Resolved).
- A line at the bottom that says what the list is: "Här finns bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt." (Only what you or Claude added. Sidekick reads no mail or chat.)

## Get the first matters in

Ask Claude, with a mail or chat connector connected in Claude:

> Note what is waiting on me in my mail.

Claude adds one matter per conversation, with a short title in its own words. To add one yourself, tap + and type a title under "Nytt ärende" (New matter).

## Work on a matter

Open a matter to see and change it.

- "Behöver" (Needs) says what it asks of you: a reply, a decision or a follow-up. "Vem agerar" (Who acts) says whose move it is.
- "Följ upp" (Follow up) sets a day to come back to it.
- "Arbetsanteckning" (Work note) is for your own words. Do not paste message text there.
- "Kopplat till" (Linked to) links the matter to a contact, a project or a task.
- "Löst" (Resolved) closes it, and "Senare" (Later) puts it away until a day you choose. The ring in the list resolves a matter directly.

## Write and approve a reply

Ask Claude to draft a reply, or tap "Skriv utkast" (Write a draft). You and Claude can both edit the text. "Markera som klart" (Mark as ready) says that it is ready to be read through.

*Not yet released:* the approval itself. The room shows the reply as it would go, with its recipients, subject, thread and any attachments, and you choose one of two buttons.

- "Godkänn att skicka" (Approve for sending): Claude may send exactly this reply.
- "Godkänn att lägga som utkast" (Approve for saving as draft): Claude may save it as a draft at the mail service, and you send it from there yourself.

Nothing is sent when you approve. Afterwards you ask Claude to send it, with "Be Claude skicka" (Ask Claude to send) or in your own words. Claude is given the approved text once and sends it through its own connector.

- The approval holds for 24 hours and for exactly the reply you read. Any change to the text, the recipients, the subject, the thread or the attachments takes it back, and the room says what changed.
- One reply is approved at a time. Claude cannot approve, and there is no way to approve several at once.
- Attachments, at most 10, are shown as file name, type and size. Sidekick never receives the files, so it cannot tell whether the file that is sent is the one you approved.

## A recurring review

"Skapa återkommande genomgång" (Create a recurring review) makes a ready conversation that shows up in [Start](start.md) on weekdays from 08:30. When you start it, Claude goes through your mail and chat, adds matters and writes drafts. Nothing is sent.

## What you would rather ask Claude for

- Going through a mailbox or a channel and noting what waits on you.
- Drafting a reply, or rewriting one in another tone.
- Checking in the source whether a reply was sent, when the room says it is unclear.

## Limits worth knowing

- The approval is a step in how you and Claude work, not a lock. Sidekick cannot see what Claude sends and cannot stop Claude from sending with its own connector. Keep that connector's own send confirmation on.
- What became of a reply (sent, failed, saved as a draft) is what Claude reports. Sidekick has no way to look in your mailbox.
- Sidekick keeps no copy of your messages. For Gmail and Outlook the room can keep a short excerpt next to a matter for at most 24 hours, when `SIDEKICK_COMMUNICATIONS_CONTEXT` names the source (not yet released). The text of a sent reply is erased after 24 hours unless that setting names the source.
- A paired phone can approve a reply. It never sends one.

## Scopes the room needs

| To | Scopes |
| --- | --- |
| Read matters and drafts | `communications:read` |
| Add and change matters, write drafts | `communications:write` |
| Let Claude take an approved reply to send | `communications:deliver` |

Approving needs your tap in the app, not a scope. [Read how to change what the session may do](../operate/connect-claude.md).
