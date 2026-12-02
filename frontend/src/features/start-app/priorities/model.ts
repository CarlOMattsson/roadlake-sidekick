/**
 * The priorities board's model (issue #62), pure: the shapes get_priorities and set_priorities answer, the changes
 * the card sends, and the words and dates it draws from them. Nothing here invents an entry: the board is what the
 * server answered.
 */

import type {
  PriorityHistoryRecord,
  PriorityLinkRecord,
  PriorityRecord,
  ToolInputs,
  ToolResults,
} from "../../../lib/mcp/tool-results.generated";
import { workDate } from "../../mcp-apps/ui/due";

/** The three tiers, in the order they are drawn: Viktigast, Viktigt, Inte nu. */
export const TIERS = ["top", "important", "not_now"] as const;
export type PriorityTier = (typeof TIERS)[number];

/** At most three entries in a tier; a fixed rule, not a setting (design §3). */
export const TIER_MAX = 3;
/** At most three changes in one set_priorities call (MAX_CHANGES_PER_CALL on the server). */
export const MAX_CHANGES_PER_CALL = 3;
/** The longest title and note the server keeps (§3). */
export const TITLE_MAX = 80;
export const NOTE_MAX = 280;
/** The most ended entries "Tidigare" asks for (get_priorities' `limit`). */
export const HISTORY_LIMIT = 20;

/** The most links one entry carries (owner's addition on #62: a project plus a contact is common). */
export const LINKS_MAX = 3;

/**
 * A link of an entry, as the contract gives it. One the assistant proposed is `unverified`: an assumption the owner
 * confirms with one tap (`verify_link`) or removes (`remove_link`). Only a `verified` link steers the server's derived
 * tier. `label` is given only with the read scope for the link's kind; `trashed` says the record is in the trash.
 */
export type PriorityLink = PriorityLinkRecord;
export type PriorityLinkKind = PriorityLink["kind"];
export type PriorityEntry = PriorityRecord;
/** An ended entry under "Tidigare": the entry, the tier it stood in and when it ended. */
export type PriorityHistoryEntry = PriorityHistoryRecord;
/** What get_priorities answers. */
export type PrioritiesBoard = ToolResults["get_priorities"];
/** What set_priorities answers: the board after the write, and what was applied. */
export type PrioritiesWrite = ToolResults["set_priorities"];
/** get_start's compact `priorities` part (titles and link kinds); absent without priorities:read. */
export type StartPriorities = NonNullable<
  ToolResults["get_start"]["priorities"]
>;

/** A link as a change names it: its kind and the record's id. */
export type LinkRef = { kind: PriorityLinkKind; id: string };

/**
 * One change of set_priorities as the card sends it (design §4.2 plus the link status on #62): a closed `op` with only
 * the fields that op takes. `note: ""` clears a note. Checked against the contract's change type below.
 */
export type PriorityChange =
  | {
      op: "add";
      tier: PriorityTier;
      title: string;
      note?: string;
      links?: LinkRef[];
    }
  | { op: "reword"; id: string; title?: string; note?: string }
  | { op: "relink"; id: string; links: LinkRef[] }
  | { op: "verify_link"; id: string; link: LinkRef }
  | { op: "remove_link"; id: string; link: LinkRef }
  | { op: "reorder"; id: string; position: number }
  | { op: "move"; id: string; tier: PriorityTier }
  | { op: "remove"; id: string }
  | { op: "confirm" };

export type PrioritiesWriteArgs = Omit<
  ToolInputs["set_priorities"],
  "changes"
> & { changes: PriorityChange[] };

/** Every change the card sends is one the contract takes: a compile error here when the contract narrows. */
export const CHANGES_FIT_CONTRACT: PriorityChange extends ToolInputs["set_priorities"]["changes"][number]
  ? true
  : never = true;

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isEntry = (value: unknown): value is PriorityEntry =>
  isObj(value) &&
  typeof value.id === "string" &&
  typeof value.title === "string";

/** A board: a version and the three tiers as lists of entries. */
export function isPrioritiesBoard(value: unknown): value is PrioritiesBoard {
  return (
    isObj(value) &&
    typeof value.version === "number" &&
    TIERS.every(
      (tier) => Array.isArray(value[tier]) && value[tier].every(isEntry),
    )
  );
}

/** The entries of a tier, never more than three even if a server sent more. */
export function entriesOf(
  board: PrioritiesBoard,
  tier: PriorityTier,
): PriorityEntry[] {
  return board[tier].slice(0, TIER_MAX);
}

export function isFull(board: PrioritiesBoard, tier: PriorityTier): boolean {
  return board[tier].length >= TIER_MAX;
}

export function isEmptyBoard(board: PrioritiesBoard): boolean {
  return TIERS.every((tier) => board[tier].length === 0);
}

/** The entry with this id and where it stands (its tier and its 1-based position). */
export function findEntry(
  board: PrioritiesBoard,
  id: string,
): { entry: PriorityEntry; tier: PriorityTier; position: number } | undefined {
  for (const tier of TIERS) {
    const index = board[tier].findIndex((entry) => entry.id === id);
    if (index >= 0)
      return { entry: board[tier][index]!, tier, position: index + 1 };
  }
  return undefined;
}

/** An entry's links, never more than LINKS_MAX even if a server sent more. */
export function linksOf(entry: PriorityEntry): PriorityLink[] {
  return (entry.links ?? []).slice(0, LINKS_MAX);
}

/** The link as a change names it. */
export function linkRef(link: PriorityLink): LinkRef {
  return { kind: link.kind, id: link.id };
}

/** The assistant's reading of an entry, or undefined when it gave none. */
export function interpretationOf(entry: PriorityEntry): string | undefined {
  const text = entry.interpretation?.trim();
  return text ? text : undefined;
}

/** Whether an entry has more than its title to show: the assistant's reading or a link. */
export function hasDetail(entry: PriorityEntry): boolean {
  return interpretationOf(entry) !== undefined || linksOf(entry).length > 0;
}

/**
 * A link while the owner adds or edits an entry, before it is sent: the record, the name to show (null when the read
 * gave none) and, for a link the entry already has, its status. A link picked here has no status: the server keeps it
 * as `verified`, since the owner set it in the app.
 */
export type DraftLink = LinkRef & {
  label: string | null;
  status?: PriorityLink["status"];
};

export const draftOf = (link: PriorityLink): DraftLink => ({
  kind: link.kind,
  id: link.id,
  label: link.label,
  status: link.status,
});

export const sameLink = (a: LinkRef, b: LinkRef) =>
  a.kind === b.kind && a.id === b.id;

/** Whether one of the links is a person: the server refuses those under Inte nu (`contact_not_in_not_now`). */
export function hasContact(links: readonly LinkRef[]): boolean {
  return links.some((link) => link.kind === "contact");
}

/** Whether a tier can hold an entry with these links: Inte nu takes no person. */
export function tierTakes(tier: PriorityTier, links: readonly LinkRef[]) {
  return tier !== "not_now" || !hasContact(links);
}

/** The relink of an entry to the links the owner left, or undefined when they are the links it has, in that order. */
export function relinkChange(
  entry: PriorityEntry,
  links: readonly LinkRef[],
): PriorityChange | undefined {
  const now = linksOf(entry);
  if (
    now.length === links.length &&
    now.every((link, index) => sameLink(link, links[index]!))
  )
    return undefined;
  return {
    op: "relink",
    id: entry.id,
    links: links.slice(0, LINKS_MAX).map((link) => ({
      kind: link.kind,
      id: link.id,
    })),
  };
}

/** The other tiers an entry can move to, in board order. */
export function otherTiers(tier: PriorityTier): PriorityTier[] {
  return TIERS.filter((other) => other !== tier);
}

/** The title as the server will keep it: one line, no surrounding space, at most TITLE_MAX characters. */
export function cleanTitle(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim())
    .slice(0, TITLE_MAX)
    .join("");
}

/** The note as the server will keep it: one line, at most NOTE_MAX characters (empty clears it). */
export function cleanNote(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim())
    .slice(0, NOTE_MAX)
    .join("");
}

/**
 * The reword of an entry from what the owner typed: only the fields that changed, or undefined when nothing did (or
 * the title was emptied, which the server refuses).
 */
export function rewordChange(
  entry: PriorityEntry,
  title: string,
  note: string,
): PriorityChange | undefined {
  const nextTitle = cleanTitle(title);
  const nextNote = cleanNote(note);
  if (nextTitle === "") return undefined;
  const titleChanged = nextTitle !== entry.title;
  const noteChanged = nextNote !== (entry.note ?? "");
  if (!titleChanged && !noteChanged) return undefined;
  return {
    op: "reword",
    id: entry.id,
    ...(titleChanged ? { title: nextTitle } : {}),
    ...(noteChanged ? { note: nextNote } : {}),
  };
}

/** The board as one closed signature, so a retry of the same action against the same version reuses its key. */
export function changeSignature(
  version: number,
  changes: readonly PriorityChange[],
): string {
  return `${version}:${JSON.stringify(changes)}`;
}

/** The board without the write's own `applied` list: what the card keeps. */
export function boardOf(
  write: PrioritiesWrite | PrioritiesBoard,
): PrioritiesBoard {
  const board: Partial<PrioritiesWrite> & PrioritiesBoard = { ...write };
  delete board.applied;
  return board;
}

/**
 * The titles of Viktigast, for Start's one line ("Viktigast nu: A · B · C"). Empty when the tier is.
 */
export function topTitles(
  board: Pick<StartPriorities, "top"> | null | undefined,
): string[] {
  if (!board || !Array.isArray(board.top)) return [];
  return board.top
    .slice(0, TIER_MAX)
    .map((entry) => entry.title)
    .filter((title) => typeof title === "string" && title.trim() !== "");
}

/** The period an ended entry stood, in the owner's zone: "12 sep – 3 nov" (the year only when it is not this one). */
export function periodText(
  from: string,
  until: string,
  locale: string,
  now: Date,
): string {
  const day = (value: string) =>
    workDate(value, now, locale, { relative: false, weekday: false });
  return `${day(from)} – ${day(until)}`;
}

/**
 * The line the card gives the host model after the owner changed the board here: the version only, never a title or a
 * note, so Claude reads the board again before it relies on what it saw.
 */
export function modelContextLine(board: PrioritiesBoard): string {
  const counts = TIERS.map((tier) => `${tier}=${board[tier].length}`).join(" ");
  return `Sidekick Priorities: the owner changed the board in the app; it is at version ${board.version} (${counts}). Read get_priorities before relying on an earlier answer.`;
}
