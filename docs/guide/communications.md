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

- **Ärenden** (matters), one row per conversation you follow, grouped by whose move it is: "Väntar på mig" (Waiting on me), "Väntar på andra" (Waiting on others) and "För kännedom" (For your information). Under "Väntar på mig" the pressing ones come first: a reply that was not sent, one where it is unclear, an approval that ran out or was taken back by a change, a reply that is approved but not sent, a late follow-up, then replies to approve and replies saved as drafts at their service. Each says so on a line of its own. The matters that only wait on you follow, the nearest follow-up day first and then those without one, latest change first. Under "Väntar på andra" the nearest return day comes first, then those without one, the longest wait first.
- A sent reply moves the matter to "Väntar på andra" by itself, with the day it has waited since.
- **Search**, in the head of the room or with the key `/`, finds a matter by its title, person, project or task among those the list has loaded.
- **Tabs** for Öppna (Open), Senare (Later) and Lösta (Resolved).
- *Not yet released:* Sidekick works out whose move it is. A reply that has been sent moves the matter to "Väntar på andra" (Waiting on others) until you or Claude give it back to you. A failed or unclear outcome, an approval that lapsed or was taken back, an approved reply you have not yet asked Claude to send, a follow-up day that has come and a draft to review put it with you, in that order. A delivery that fails or becomes unclear after you put the matter off brings it back. Discarding a reply whose outcome is unclear does not settle it: the matter still says so until Claude has checked the source. "Öppna igen" (Open again) gives a resolved matter back to you, while "Ångra" (Undo) right after "Löst" puts it back where it was. If Claude changes a text you wrote, the room says that it changed before you can approve it.
- A line under the list that says which sources a review has covered. Unfolded it says what the list is: "Här finns bara det du eller Claude lagt in. Sidekick läser ingen e-post eller chatt." (Only what you or Claude added. Sidekick reads no mail or chat.)

## Get the first matters in

Ask Claude, with a mail or chat connector connected in Claude:

> Note what is waiting on me in my mail.

Claude adds one matter per conversation, with a short title in its own words. To add one yourself, tap + and type a title under "Nytt ärende" (New matter).

## Work on a matter

Open a matter to see and change it.

- "Arbetsanteckning" (Work note) is for your own words. Do not paste message text there.
- "Löst" (Resolved) closes it. The ring in the list resolves a matter directly.
- "Väntar på andra" (Waiting on others) says that someone else has the next move. The matter comes back to you in three weekdays, or on a day you choose. When they have answered, tap "De har svarat" (They have answered). To remind them, tap "Skriv en påminnelse" (Write a reminder).
- "Senare" (Later) puts the matter away until a day you choose.
- "Gör en uppgift" (Make a task) makes a task with the matter's title, project and contact, and links it. "Ångra" (Undo) moves the task to the trash.
- "Sortering och kopplingar" (Sorting and links) holds what the matter needs, who acts, and links to a contact, a project or a task you already have.

## Write and approve a reply

Ask Claude to draft a reply, or tap "Skriv utkast" (Write a draft). You and Claude can both edit the text. "Markera som klart" (Mark as ready) says that it is ready to be read through.

Where the draft stands you can also change its recipients and subject, or tap "Be Claude ändra" (Ask Claude to change it) and say how. Any change takes back an approval. If Claude changed the recipients or subject while you did, both versions are shown and you choose one.

*Not yet released:* the approval itself. A tap on a matter with a reply to approve opens the reply, with what you answer over it: your note and, when it is kept, the latest excerpt from the source. The room shows the reply as it would go, with its recipients, subject, thread and any attachments. The button stands at the foot of the screen, or after the reply where the window is too low for both. It reads "Läs vidare" (Read on) and leads through the reply until all of it has been in view, and then becomes one of two.

- "Godkänn att skicka" (Approve for sending): Claude may send exactly this reply.
- "Godkänn att lägga som utkast" (Approve for saving as draft): Claude may save it as a draft at the mail service, and you send it from there yourself.

Nothing is sent when you approve. Afterwards you ask Claude to send it, with "Be Claude skicka" (Ask Claude to send) or in your own words. On an Android phone that button hands the instruction to the Claude app, or to the share sheet when that app is not installed, and you send it there. Claude is given the approved text once and sends it through its own connector.

- The approval holds for 24 hours and for exactly the reply you read. Any change to the text, the recipients, the subject, the thread or the attachments takes it back, and the room says what changed. When the time runs out the room says when, and that nothing was sent.
- If a reply was not sent, "Granska utkastet igen" (Review the draft again) opens it for a new approval. If it is unclear whether it was sent, look in the thread or tap "Be Claude kontrollera" (Ask Claude to check) first. Nothing new can be sent before Claude has checked that attempt in the source.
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
