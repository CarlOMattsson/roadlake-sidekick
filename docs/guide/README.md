# The conversation and the rooms

[Svenska](README.sv.md)

<!-- description: How Sidekick works. Claude does most things when you ask, and the rooms show the result and let you tap things directly. -->

Sidekick has no web interface of its own. You use it in a conversation with Claude, and the rooms open in the conversation when you want to see and change something yourself.

## Claude does most things

You ask Claude for what you want done, in plain words. Claude then calls tools on your server through MCP (Model Context Protocol), the protocol that lets Claude use tools outside the conversation. You do not need to know the tools' names.

Many changes are easiest to make by asking. Ask for a new task, a journal entry or ten items on a list, and Claude takes care of it. What Claude may read and change is decided by the scopes, meaning permissions, that you gave the connector.

## Talk your day through with Claude

The most effective way to use Sidekick is a conversation with Claude in voice mode while you walk, cycle or drive. Don't dictate commands: let Claude ask about your day and talk freely about whatever is on your mind. Ten minutes of conversation usually turns into a good number of tasks, journal entries and links, and clears your head of the things that keep going round in it.

- Start with something like: "Ask me how my day has been, and help me get on top of everything I need to do."
- Claude asks follow-up questions: who is involved, when it has to happen, what belongs together. Then it creates the tasks, journal entries and contacts in Sidekick and links them.
- With other connectors in Claude, it can also go through Slack, email and your calendar to add tasks you missed and book meetings.
- Only talk when it is safe, for example hands-free in the car.
- To have mail read every day without asking, see [A daily routine with automations](../operate/daily-routine.md): Claude runs a routine you approved and leaves suggestions for you to decide on.

## The rooms show and let you tap

The rooms are Start, Work (Arbete), Journal (Dagbok), Shopping (Inköp) and Contacts (Kontakter), plus Control, with the heading "Minne och kontroll" (Memory and control). A room is a view that Claude shows inside the conversation. There you check things off, change dates, write by hand and move between records.

Two more rooms are off until the server names them in `SIDEKICK_ENABLED_ROOMS`: Communications (Kommunikation), for the conversations that wait on you, and Library (Bibliotek), for what you want to read and remember. The Library is on `main` and not in a release yet.

At the top of every room is a strip with Start, Work, Journal and Shopping, and a last cell, "Mer" (More), that opens Contacts and the two optional rooms. So you can switch rooms without asking Claude. "Minne och kontroll", the last item in the ⋯ menu of every room, opens Control on Sidekick's memory.

## Cards in the conversation and full screen

An answer from Claude can contain a card: a compact box with a few rows. The card ends with a link that opens the whole room, for example "Öppna Status" (Open Status). In full screen you see the whole list and every control.

## Changes without a new answer from Claude

When you tap in a room, the change goes straight to the server. You do not need to wait for Claude to answer, and you do not need to type anything. When something has changed, the rooms that can show the change read their data again.

The server checks every change, whether it comes from Claude or from a room. The same rules apply to both.

## The pace for today

Above the next step on Start you can choose Calmer, As usual or Extra energy. You can also tell Claude. The choice lasts for today. Among tasks that are otherwise equal (same due time, same priority), a calmer day puts the ones with a smaller time estimate first and extra energy the ones with a larger. A task without an estimate keeps its place, deadlines still come first, and nothing is rescheduled. Sidekick keeps only today's choice: no history, nothing in the export or in a database dump. This is on `main` and not in a release yet.

On a calmer day your phone also gets no morning summary and no repetition reminder. Reminders for a task's due time, also ones you have put off, and the test notification arrive as usual. Nothing is lost or sent later: the tasks and cards are in the app as before, and the next day is ordinary again. A reminder sent before you chose stays. If you change the pace the same day, reminders come again from then on, though a morning summary is only sent within two hours of its set time.

## What is stored

What is stored is your records: tasks, entries, contacts and items. The text of the conversation is not stored in Sidekick automatically. If you want to keep something from the conversation, ask Claude to write it in the journal.

## Language in the rooms

The rooms' labels are Swedish by default. Set `SIDEKICK_MCP_APP_LOCALE=en` on the server for English.

| Swedish | English |
| --- | --- |
| Start | Home |
| Arbete | Work |
| Dagbok | Journal |
| Inköp | Shopping |
| Kontakter | Contacts |
| Kommunikation | Communications |
| Bibliotek | Library |
| Minne och kontroll | Memory and control |

The Android app has its own language setting. [Read more about language in the rooms, the app and the server](../reference/languages.md).

## The rooms one at a time

- [Start](start.md)
- [Work](work.md)
- [Journal](journal.md)
- [Contacts](contacts.md)
- [Shopping](shopping.md)
- [Communications](communications.md)
- [Library](library.md)
- [Control and memory](control-and-memory.md)
- [The Android app](android-app.md)
- [The Today widget and reminders](today-widget.md)
