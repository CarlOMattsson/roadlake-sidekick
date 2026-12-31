# Start

[Svenska](start.sv.md)

<!-- description: The Start room shows what needs you now: today's tasks, what matters most, conversations that are ready, and what your automations suggest. -->

Start is the first room. It gathers what needs you right now from the other rooms, so that you can begin the day in one place. It is always on. In English the room is called Home.

![The priorities card in the Start room, with the tiers Viktigast, Viktigt and Inte nu.](../images/rooms/priorities-card.png)

*Simulated host, fictitious data*

## What the room shows

- **Viktigast nu** (Most important now): the top of your priorities, in one line.
- **Redo att prata** (Ready to talk): conversations that are ready to start today.
- **Idag och försenat** (Today and overdue): the tasks that are due, to tick off.
- **Väntar på andra** (Waiting on others): tasks that wait for someone else, with how long.
- Rows that lead on: **Förslag** (Suggestions), **Automationer** (Automations), **Repetition** (Review) and, when the room is on, **Kommunikation** (Communications).

A part with nothing in it is left out. On a quiet day the room says "Inget som väntar på dig just nu." (Nothing is waiting for you right now.)

## Tick off today's tasks

Tap the ring in front of a task. The receipt has "Ångra" (Undo). "Öppna Agenda" (Open Agenda) leads to the Work room for the rest.

## Say what matters most

Tap the line "Viktigast nu", or "Säg vad som är viktigast just nu" (Say what matters most right now) while the board is empty. The board has three tiers: Viktigast (Top), Viktigt (Important) and Inte nu (Not now), with at most three entries in each.

- "Lägg till" (Add) adds an entry in your own words. The ⋯ menu on an entry changes it, moves it and removes it.
- "Stämmer fortfarande" (Still right) says that the board still holds, without changing it.
- "Tidigare" (Earlier) lists what you moved or removed, with "Lägg tillbaka" (Put back).

Claude reads the board to judge what comes first, and the tiers break ties between your tasks in the agenda.

## Start a ready conversation

A ready conversation is a standing prompt, such as a morning review, that shows up on the days you chose. Ask Claude to set one up. On its day it stands under "Redo att prata" with two buttons: "Starta" (Start) and "Inte idag" (Not today). Where the room cannot send a message to Claude, "Kopiera startfras" (Copy start phrase) gives you a phrase to paste.

## Suggestions and automations

"Förslag" holds what your automations propose, for you to approve or dismiss. "Automationer" lists the automations and says what they did since you last looked. [A daily routine with automations](../operate/daily-routine.md) goes through both.

## Review what you want to remember

*Not yet released.* "Repetition" shows the cards that are due today. Tap "Visa svaret" (Show the answer), then "Kunde" (Got it) or "Igen" (Again). The cards come from what you read in the [Library](library.md) and from your contacts. Both sides of a card are shown in the app only, never to Claude.

## Next step

*Not yet released.* "Nästa steg" (Next step) shows one suggestion at a time, at most three in a round, drawn from your tasks and your Communications matters. Open it, or tap "Hoppa över" (Skip). A suggestion is read-only: it changes nothing and sends nothing.

*Not yet released.* Under the heading you can set [today's pace](README.md#the-pace-for-today): Calmer, As usual or Extra energy. Among tasks with the same due time and priority, "Nästa steg" then prefers the ones with a smaller or a larger time estimate; the choice lasts for today and changes no task.

*Not yet released.* With Calmer, "Dagens arbetsmängd" (Today's workload) shows how much the day holds and one task at a time that could move to a day with more room. "Flytta" (Move) moves it, with Undo. "Låt ligga kvar" (Leave it) changes nothing. Only tasks where you have answered Yes to "Kan flyttas" (Can be moved) are suggested. See [the pace for today](README.md#the-pace-for-today).

## What you would rather ask Claude for

- Setting up or changing a ready conversation, and the days it shows.
- Rewording several priorities at once, or linking a priority to a project or a contact.
- "What should I do first today?"

## What only you do

Approving an automation, and approving several suggestions together, happens in the app. Claude cannot do it for you.

## Scopes the room needs

Each part of Start needs the scope of the room its data comes from.

| To | Scopes |
| --- | --- |
| Read and start ready conversations | `start:read`, `start:write` |
| See and tick off today's tasks | `tasks:read`, `tasks:write` |
| Read and change the priorities | `priorities:read`, `priorities:write` |
| Read and decide on suggestions | `automation:read`, `automation:write` |
| Review cards | `review:read`, `review:write` |
