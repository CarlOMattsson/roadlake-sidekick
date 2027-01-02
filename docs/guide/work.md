# Work

[Svenska](work.sv.md)

<!-- description: The Work room shows an agenda, a status board and projects. How to create tasks, check them off, change dates and split them into steps. -->

Work (Arbete) is the room for tasks and projects. It has three tabs: Agenda, Status and Projects (Projekt).

![The Work room with the status board in dark mode and a To do group of fictitious tasks.](../images/rooms/work-status-board-dark.png)

*Simulated host, fictitious data*

## What the room shows

- **Agenda** shows tasks with dates: overdue, today, upcoming and later.
- **Status** shows the tasks grouped by state: To do, In progress, Blocked and Done.
- **Projects** shows your projects and the tasks in them.

## Create a task

1. Tap + at the top right.
2. Type the task.
3. Press Return. The field stays open, so you can type the next one straight away.

## Check off a task

Tap the ring in front of the task. The row stays for a short while with an "Ångra" (Undo) button, in case you tapped by mistake.

## Change status or date

1. Press and hold a task in the list. On a computer, right-click or press Shift+F10.
2. Choose a new status, or a date: today, tomorrow, next week or a day you pick.

You can also open the task and tap the date or the status under the title.

## Move overdue tasks to tomorrow

When the agenda has overdue tasks, the row "Flytta alla N till imorgon" (Move all N to tomorrow), or "Flytta 1 försenad till imorgon" when there is one, sits after the last overdue task. Tap it and the tasks move to tomorrow at once, without a question; a line "N uppgifter flyttades till imorgon." (N tasks were moved to tomorrow.) with "Ångra" (Undo) stays for a short while, so you can put them back on their own dates.

## Review what Claude proposes for many tasks

Say "Gå igenom mina öppna uppgifter och föreslå vilka som kan avslutas" (Go through my open tasks and suggest which can be closed) to Claude. Claude looks for what has happened with each task and proposes what to do with it. No task changes until you decide.

While something is left to decide, the row "Granska Claudes förslag (N)" (Review Claude's suggestions) stands above the agenda. The review has one chapter per reason, and "Kontrollera själv" (Check yourself) comes first: open those rows and read them before you decide.

- Each row has the task's title, what Claude proposes and why. Open it for the reasoning, the sources and your own text.
- Approve, reject, or tap "Ändra" (Change) to choose something else: done, drop (it is not needed), let go (you choose not to do it), merge, keep, waiting or another day. Drop and let go both archive the task. If you reject, the task stays as it is.
- Merging archives only the duplicate. Its description and steps are not moved.
- "Ångra" (Undo) on a decided row puts the task back as it was, unless you have changed it since.

On a computer you can approve many at once. When a chapter has tasks that are safe enough, "Godkänn de N" (Approve N together) stands at its top, for at most 25 tasks, with what would happen to them. The button never stands in "Kontrollera själv", and never on a phone or a tablet.

1. Press "Godkänn de N". You see how many will be marked done, archived, let go or merged, three examples in full, and every task by name. The tasks that are not included are named too, with the reason. Press a task that looks wrong to decide it by itself.
2. Press "Gå vidare" (Continue). A question of its own says once more what will happen.
3. Press "Ja, godkänn N" (Yes, approve N). All of them are approved, or none: if a task changed in the meantime, nothing is changed and you see which one and why.

"Ångra alla N" (Undo all N) at the top of the chapter takes the whole group back. A single task in a group has no undo of its own. Tasks you have changed since are named, and you choose whether to undo the others.

With a keyboard: J and K or the arrow keys move between rows, Space opens one, O opens the row and then its source, A approves, R rejects, E shows the choices for a change and 1 to 7 pick one of them, U undoes, and [ and ] or the left and right arrow keys change chapter. ? shows them all. A key pressed right after a row comes up decides nothing, so a double press never approves a row you have not seen. No single key approves or undoes a group.

## Split a task into steps

1. Open the task.
2. Tap "+ Lägg till steg" (Add step).
3. Type the step and press Return.

You check steps off inside the task, one at a time. Press and hold a step (on a computer, right-click or press Shift+F10) to move it up or down or archive it.

## Actions on a step

A step can have actions (åtgärder), smaller things to do within the step. A step that has actions says how many under its title, for example "2 åtgärder" (2 actions), and once any is done "1 av 2 åtgärder klara" (1 of 2 actions done). Tap that line to show or hide the actions.

- Tick the box in front of an action to mark it done, and untick it to open it again. The row stays for a short while with "Ångra" (Undo).
- Under the title an action shows its due day, red once it has passed, and its note.
- Press and hold an action (on a computer, right-click or press Shift+F10) to move it up or down or archive it.

You add actions and set their due day and note by asking Claude.

## Tags and tag filters

Tasks and projects can carry tags. Chips show on the rows, and under the title of an open task or project you tap "Lägg till tagg" (Add tag), or "Ändra taggar" (Edit tags) if it already has some, to change them in place. Type a tag and press Return, or tap one of "Dina taggar" (Your tags) to reuse one.

When any task or project has a tag, Agenda and Status show a row "Filtrera på tagg" (Filter by tag). Tap one or more tags, at most five at once, to narrow the list to the items that have all of them. "Rensa (N)" (Clear (N)), where N is the number of tags chosen, takes you back.

## Saved views

In the full-screen Work room, "Sparade vyer" (Saved views) is the first item in the ⋯ menu ("Fler val", More options) at the end of the tab row. "Spara nuvarande vy" (Save current view) stores the filters the list shows right now, including the tags you chose, under a name of up to 120 characters. You can open, rename and archive a view later, and show the archived ones again with "Visa arkiverade". A single project's board cannot be saved as a view.

## Edit a task, its place or how it repeats

Open the task and choose ⋯ and then "Redigera" (Edit) to change the title, description, priority and date. *Not yet released:* there you also say whether the task may move to another day, "Kan flyttas" (Can be moved); it is used only on a day with [a calmer pace](README.md#the-pace-for-today). You can also tap the title. Under the title, the chip "Plats" (Place) moves the task to a project, process or domain, and the repeat chip makes it repeat every day, week, month or year.

*Not yet released:* an area has no page of its own. Choose ⋯ beside its name under "Projekt" (Projects) and then "Redigera" to change the name, or "Gör till prioritering" (Make it a priority) to put it on [your priorities](start.md).

## Link a contact to a task

Open the task and tap "+ Koppla kontakt" (Link contact). The link then shows both in the task and on the contact.

## Let AI do some of the steps

Some steps of a task can be done by AI: a first draft, research, a summary. Mark the task "Möjlig med AI" (Possible with AI) in its ⋯ menu, ask Claude to plan it, and tap "Godkänn planen" (Approve the plan) in the room. Your own Claude Code or your server then runs the AI steps, and every result waits for you to review it. An AI step only writes text inside Sidekick; sending, buying and deleting stay with you. [Run AI steps](../operate/ai-steps.md) has the setup and the costs.

## What you would rather ask Claude for

- Creating several tasks at once, for example from a list or a photo of a whiteboard.
- Setting up projects, domains and processes.
- Repeating on given weekdays or at other intervals.
- Setting tags and time estimates.
- Adding actions to a step, with a due day or a note.
- Moving many tasks to a given date.
- Finding a task when you only remember roughly what it was about.

## Scopes the room needs

A scope is a permission that the server checks on every call.

| To | Scopes |
| --- | --- |
| Read | `tasks:read`, `projects:read` |
| Change tasks and steps | `tasks:write` |
| Change projects and domains | `projects:write` |

Every tool and its scopes are listed in the [MCP tool reference](../reference/mcp/index.md).
