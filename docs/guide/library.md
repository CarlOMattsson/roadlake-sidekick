# Library

[Svenska](library.sv.md)

<!-- description: The Library room keeps articles, pages and texts: how to save, choose what to read next, let Claude keep wiki pages, and remember what you read. -->

Library (Bibliotek) is the room for what you want to read and remember: articles, web pages and texts. You save a source, read it when you have time, and Claude gathers what your sources say about a topic on a page of its own.

:::note[Not yet released]
The Library is on `main` and not in a release yet. This page describes it as it is there.
:::

## Turn the Library on

It takes two steps, the first by whoever runs the server.

1. Add `library` to `SIDEKICK_ENABLED_ROOMS` on the server and recreate the API. The room is then under "Mer" (More).
2. Open the room and tap "Slå på biblioteket" (Turn on the library), or ask Claude to turn it on.

```bash
docker compose --env-file selfhost.env up -d --force-recreate api
```

Turning it off again keeps everything you have saved.

## Save something to read

- **With Claude.** Paste a link in the chat and say "Save this to my library". Claude reads the page with its own tools and saves the cleaned text with a summary and topics.
- **In the room.** Tap + and paste a link or a text under "Spara en länk eller text" (Save a link or text).
- **From the phone.** Share a page or a text and choose Sidekick.
- **From Obsidian.** Let Web Clipper save into your vault. See [Open the library in Obsidian](../operate/library-vault.md).

The server never fetches an address itself. What you save in the room or from the phone is kept as you gave it and waits under "Obearbetade" (Not yet tidied) until Claude has read it. "Be Claude bearbeta" (Ask Claude to tidy) asks for that.

## Choose what to read

The room has three tabs: "Att läsa" (To read), "Ämnen" (Topics) and "Alla" (All).

- Open a source and switch on "Läs härnäst" (Read next) to put it at the top of "Att läsa".
- "Lässtatus" (Reading status) is Oläst (Unread), Skummad (Skimmed) or Läst (Read). "Markera som läst" (Mark as read) also takes the source off "Läs härnäst". What you have read stays under "Alla".
- "Sök i biblioteket" (Search the library) finds a title, a topic or a word in the texts.
- "Ta bort ur biblioteket" (Remove from the library), in the source's ⋯ menu, moves it to the trash, with "Ångra" (Undo).

## Wiki pages by topic

Under "Ämnen" there is one page per topic. Claude writes a page from the sources that belong to it, and the page says so: "Skriven av Claude från dina källor" (Written by Claude from your sources). A page lists its sources, links to other pages, and keeps its earlier versions. Where a topic has no page yet, "Be Claude skriva den" (Ask Claude to write it) asks for one.

## Remember what you read

Open a source and tap "Be Claude föreslå kort" (Ask Claude to suggest cards). Claude proposes short question and answer cards from the text. Under "Vilka vill du minnas?" (Which do you want to remember?) you choose the ones to keep and tap "Skapa N kort" (Create N cards).

The cards then come back in "Repetition" (Review) in [Start](start.md), a few each day. A paired phone gets at most one reminder a day, with the number of cards and no text.

## What you would rather ask Claude for

- Saving a page: Claude is the one that can read it.
- Tidying what waits under "Obearbetade".
- "Have I saved anything about…?"
- Writing or updating a topic page.

## What only you do

Only you make a proposed fact into a card, in the app. Claude can propose cards and cannot keep them for you.

## Limits worth knowing

- A source is only as good as what was saved. A long page can be cut to its main part, and the source then says "Bara källans huvuddel sparades." (Only the main part of the source was saved.)
- A link saved without Claude has no text to read until Claude has processed it.
- A topic page is written by a model from your sources. Check it against the source when it matters.

## Scopes the room needs

| To | Scopes |
| --- | --- |
| Read sources, pages and cards | `library:read` |
| Save and change sources and pages, propose cards | `library:write` |
| Review cards in Start | `review:read`, `review:write` |
