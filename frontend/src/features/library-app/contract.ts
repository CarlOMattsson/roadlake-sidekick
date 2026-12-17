/**
 * The library's tool results as this room reads them, and the narrow checks that tell them apart. The text in them is
 * third-party text the server has neutralised: it is drawn as plain text or through markdown-view.tsx, never as HTML.
 *
 * These types stand in for the generated ones (src/lib/mcp/tool-results.generated.ts) until the library tools are in
 * contracts/mcp-tools.generated.json; transport.ts is the only file that names a tool or an argument.
 */

/** How far the owner has come with a source. "Memorised" is not a step: it is `memorised`, worked out from the cards. */
export type ReadingState = "added" | "skimmed" | "read";
export const READING_STATES: readonly ReadingState[] = [
  "added",
  "skimmed",
  "read",
];

/** A wiki page a source belongs to. */
export type TopicRef = { id: string; title: string };

/** One source as every list carries it. */
export type LibraryRow = {
  id: string;
  title: string;
  url: string | null;
  source_domain: string | null;
  summary: string | null;
  reading_state: ReadingState;
  read_next: boolean;
  /** When the source was skimmed and its place in Read next: what an Undo gives back. Absent from older servers. */
  skimmed_at?: string | null;
  read_next_at?: string | null;
  /** True when every card made from the source sits. Shown, never set. */
  memorised: boolean;
  /** How many fact cards the owner has kept from the source. */
  facts: number;
  topics: TopicRef[];
  reading_minutes: number | null;
  /** `unprocessed`: captured as it came, and Claude has not cleaned it yet. */
  processing: "unprocessed" | "processed";
  /** Who brought it in: pasted in the app, shared from the phone, read from the Obsidian vault, or saved by Claude. */
  captured_via?: "claude" | "app" | "companion" | "vault";
  created_at: string;
  version: number;
};

/** One wiki page in the list of topics. */
export type TopicRow = {
  id: string;
  title: string;
  /** How many sources belong to it. */
  items: number;
  updated_at: string;
};

export type LibraryView =
  "read_next" | "unread" | "all" | "unprocessed" | "topics";

/** list_library: the rows of one view. `topics` is filled in the topics view only; `total` counts the whole view. */
export type LibraryList = {
  view: LibraryView;
  items: LibraryRow[];
  topics?: TopicRow[] | null;
  next_cursor: string | null;
  total?: number | null;
};

/** The words around a match: a piece of the text as it was written, Markdown and all (model.ts snippetText). */
type Matched = { snippet?: string | null };
export type SourceHit = LibraryRow & Matched;
export type TopicHit = TopicRef & Matched;

/** search_library: the sources and the wiki pages that match the query, at most ten in all; `total` counts both. */
export type LibrarySearch = {
  query: string;
  items: SourceHit[];
  pages?: TopicHit[] | null;
  total?: number | null;
};

/** A part of a source's text; `next_offset` reads on. */
export type LibraryBody = { markdown: string; next_offset: number | null };

/** A part of what was captured, of a source Claude has not tidied: never Markdown to render, only its own characters. */
export type LibraryCapture = { text: string; next_offset: number | null };

export type LibraryItemResult = {
  item: LibraryRow & { body_truncated?: boolean };
  body?: LibraryBody | null;
  /** In place of `body` while the source waits for Claude; null when only its link was saved. */
  capture?: LibraryCapture | null;
  /** The answer of a save: the source was already there. */
  already_saved?: boolean;
};

export type LibraryPage = {
  id: string;
  title: string;
  body_markdown: string;
  revision: number;
  written_by: "claude" | "you";
  updated_at: string;
  version: number;
};

/** get_library_page: the page, its sources, and the pages its `[[links]]` lead to. A link to no page is left out. */
export type LibraryPageResult = {
  page: LibraryPage;
  sources: LibraryRow[];
  links?: TopicRef[] | null;
};

export type LibrarySettings = { settings: { enabled: boolean } };

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const LIST_VIEWS: ReadonlySet<unknown> = new Set<LibraryView>([
  "read_next",
  "unread",
  "all",
  "unprocessed",
  "topics",
]);

export function isLibraryList(value: unknown): value is LibraryList {
  return (
    isObj(value) && LIST_VIEWS.has(value.view) && Array.isArray(value.items)
  );
}

export function isLibrarySearch(value: unknown): value is LibrarySearch {
  return (
    isObj(value) &&
    typeof value.query === "string" &&
    Array.isArray(value.items)
  );
}

/** A whole item result; `{ item: { id } }` alone, which a link carries, is not one. */
export function isLibraryItem(value: unknown): value is LibraryItemResult {
  return (
    isObj(value) &&
    isObj(value.item) &&
    typeof value.item.id === "string" &&
    typeof value.item.reading_state === "string"
  );
}

export function isLibraryPage(value: unknown): value is LibraryPageResult {
  return (
    isObj(value) &&
    isObj(value.page) &&
    typeof value.page.id === "string" &&
    typeof value.page.body_markdown === "string"
  );
}

export function isLibrarySettings(value: unknown): value is LibrarySettings {
  return (
    isObj(value) &&
    isObj(value.settings) &&
    typeof value.settings.enabled === "boolean"
  );
}

/** The id of the record a result or a link names (`{ item: { id } }`, `{ page: { id } }`). */
export function recordId(
  value: unknown,
  key: "item" | "page",
): string | undefined {
  const record = isObj(value) ? value[key] : undefined;
  return isObj(record) && typeof record.id === "string" ? record.id : undefined;
}
