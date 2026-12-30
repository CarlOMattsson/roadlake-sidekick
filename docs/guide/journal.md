# Journal

[Svenska](journal.sv.md)

<!-- description: The Journal room shows a day or a week, with a summary, entries and photos. How to change day, write by hand and let Claude write for you. -->

Journal (Dagbok) is the room for what you want to remember. It opens on one day, with several entries per day; in full screen you can switch to a week view. Entries can have photos.

![The Journal room showing one day with week navigation, a daily summary and two entries.](../images/rooms/journal-day.png)

*Simulated host, fictitious data*

## What the room shows

- **The date** as the heading, with a strip for the days of the week below it. A dot under a day means the day has notes.
- **Dagen i korthet** (The day in brief), a summary of the day when there is one.
- **Anteckningar** (Notes), the day's entries. Under a short title you see the start of the summary. Under a long title it is folded: tap "Sammanfattning" (Summary), or "Din text" (Your text) if you wrote it yourself, to read it in place.
- **Gjort** (Done), a folded row with what you finished that day: tasks, steps and items bought. Open, each kind shows its first three rows, and "+N fler · Visa alla" (+N more · Show all) opens the rest of that kind.
- **Filtrera på tagg** (Filter by tag), a row under the week strip. It shows once any entry has a tag.

## Change day

Tap a day in the strip. The arrows next to the week step one week at a time. The strip shows no future days.

## Write an entry by hand

1. Tap + next to the date.
2. Write the entry.
3. Save.

What you write by hand does not pass through any AI.

## Edit an entry

Open the entry, choose ⋯ and then "Redigera" (Edit). You can also tap the title.

## Photos

Add a photo to the day with "Add photo" and, if you like, a caption. The caption is also the text a screen reader says. Tap a photo to see it larger; the arrows step through the day's photos. In the Android app you can also share pictures to Sidekick from another app; they go to today.

In the large view, ⋯ has:

- **Edit caption.** Save it empty to take the caption away.
- **Remove photo.** It goes without a question, and "Undo" takes it back right away, one at a time with the latest first. A removed photo is not listed in the Trash in Control, so once the Undo row is gone, for example after you have left the view, it cannot be brought back from the app. Its file is erased when [the trash is emptied](../operate/empty-trash.md) on the server, and a backup made before that may still hold it.

The week view shows each day's photos as a row of small pictures under its entries, with "+N" when there are more than the row holds. Tap one to open it.

Photos and captions are never sent to Claude's memory.

## Tell Claude about your day

An empty day shows the button "Berätta om dagen" (Tell me about the day). Claude then asks about the day and saves it in the journal. You can also write straight in the conversation, for example "write in my journal that …".

## Tag an entry and find entries by tag

Open the entry and tap "Lägg till tagg" (Add tag), or "Ändra taggar" (Edit tags) if it already has some. Type a tag and press Return, or tap one of "Dina taggar" (Your tags) to reuse one. An archived entry shows its tags but cannot be changed. A draft can be tagged while you review it.

Tap one or more tags in "Filtrera på tagg", at most five at once, and the day is replaced by "Taggade anteckningar" (Tagged entries): the entries that have all the chosen tags from the last 12 months, sorted by their day with the newest day first. Within a day, an entry without a time comes last. The list shows 50 entries at a time. "Visa fler" (Show more) shows the next 50 (if that fails, "Det gick inte att hämta fler." (Couldn't load more.) stands under the list with "Försök igen" (Try again), and the entries already shown stay), and once all are shown it adds the 12 months before the oldest year shown. "Rensa (N)" (Clear (N)), where N is the number of tags chosen, returns to the day.

## Review a draft

When an entry has been derived from a source text with the help of AI, it stays a draft. It remains a draft until you have edited it, approved it or rejected it.

## What you would rather ask Claude for

- Writing an entry for you from what you tell it.
- Adding something to today's entry.
- Writing or replacing the summary of a day.
- Linking an entry to a contact or a project.
- Finding what you wrote about a person or a period.
- Tagging entries and finding entries by tag. `list_journal_entries` filters with `tags` and `tag_match` (`any` or `all`); Claude reuses existing tags with `list_tags`, which needs `projects:read` and shows only the kinds of record you may read.

## Scopes the room needs

A scope is a permission that the server checks on every call.

| To | Scopes |
| --- | --- |
| Read | `journal:read` |
| Write and edit | `journal:write` |

Unless you set a list of scopes, the Claude connector has both. [Read what the connector may do](../operate/connect-claude.md).

:::caution[Claude reads the journal text]
With `journal:read` Claude can read your entries, including the text itself. What Claude reads leaves your server and is shared with Claude. [Read who sees what](../explanation/security-and-privacy.md).
:::
