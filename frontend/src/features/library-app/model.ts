/** The Library's rows and targets in words (pure): what a source's line says, and where a press on it leads. */
import type { RoomTarget } from "../mcp-apps/room-types";
import { workDate } from "../mcp-apps/ui/due";
import type { LibraryRow, TopicRef } from "./contract";
import type { LibraryLabels } from "./labels";
import { parseInline, wordsOf } from "./markdown-inline";

/** A source's title. One Claude has not tidied may have its address as title: without the scheme, as a browser says it. */
export function titleOf(row: { title: string }): string {
  return row.title.replace(/^https?:\/\/(?:www\.)?(\S+?)\/?$/, "$1");
}

export function itemTarget(row: { id: string; title: string }): RoomTarget {
  return { room: "library", view: "item", id: row.id, label: titleOf(row) };
}

export function pageTarget(page: TopicRef): RoomTarget {
  return { room: "library", view: "page", id: page.id, label: page.title };
}

/** "idag", "3 dec": the day something happened, as part of a line. */
export function dayText(at: string, t: LibraryLabels): string {
  return workDate(at, new Date(), t.dateLocale, {
    inline: true,
    weekday: false,
  });
}

/**
 * Where a source comes from: its site, or how the owner's own text came in. One Claude saved without an address (a book,
 * a lecture) says nothing: what it is, is not known.
 */
export function originOf(
  row: LibraryRow,
  t: LibraryLabels,
): string | undefined {
  if (row.source_domain) return row.source_domain;
  const via = row.captured_via;
  return via && via !== "claude" ? t.ownText[via] : undefined;
}

/**
 * A search hit's piece of text in plain words: the marks of its Markdown are not part of what it says. The piece may
 * begin or end inside a `[[Title|words]]`, whose brackets are then left over.
 */
export function snippetText(snippet: string | null | undefined): string {
  const plain = (snippet ?? "").replace(/(^|\s)#{1,6}\s+/g, "$1");
  return wordsOf(parseInline(plain, { wiki: true }))
    .replace(/^[^[\]]*\|([^[\]]*\]\])/, "$1")
    .replace(/\[\[(?:[^\]|]*\|)?|\]\]/g, "")
    .trim();
}

/** The furthest step as a word: "Memorerad" over the reading step, and nothing while it is only added. */
export function stepOf(row: LibraryRow, t: LibraryLabels): string | undefined {
  if (row.memorised) return t.memorised;
  return row.reading_state === "added" ? undefined : t.state[row.reading_state];
}

/**
 * A row's line: "example.com · 6 min · Skummad". One that waits for Claude has no reading time worth saying: "example.com
 * · sparad idag". Nor is a line ever empty: with nothing else to say it is the day it was saved.
 */
export function rowMeta(row: LibraryRow, t: LibraryLabels): string {
  const saved = t.savedOn(dayText(row.created_at, t));
  const rest =
    row.processing === "unprocessed"
      ? [saved]
      : [
          row.reading_minutes ? t.minutes(row.reading_minutes) : undefined,
          stepOf(row, t),
        ];
  return [originOf(row, t), ...rest].filter(Boolean).join(" · ") || saved;
}

/** The rows of a list without those shown in another one. */
export function without(
  rows: readonly LibraryRow[],
  shown: readonly LibraryRow[],
): LibraryRow[] {
  const ids = new Set(shown.map((row) => row.id));
  return rows.filter((row) => !ids.has(row.id));
}
