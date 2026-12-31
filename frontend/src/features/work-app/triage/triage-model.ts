/**
 * The pure parts of the triage review: which rows can be decided, which comes next, what a key means for a row, and
 * how an answer changes the rows and counts held. No React and no clock.
 */
import { webAddress } from "../../mcp-apps/web-address";
import type {
  FinalVerdict,
  TriageChapter,
  TriageChapterPage,
  TriageChoice,
  TriageOverview,
  TriageProposal,
  TriageRow,
  TriageRun,
  TriageTally,
} from "./triage-transport";

/** One part of a chapter: what the rail lists and the list shows. */
export type SectionKey = `${TriageChapter}:${number}`;
export type Section = Pick<TriageTally, "chapter" | "part">;

export const sectionKey = ({ chapter, part }: Section): SectionKey =>
  `${chapter}:${part}`;

/** The rows the owner can still decide in a section: a row whose Task changed since is not one of them. */
export const leftIn = (tally: TriageTally): number =>
  Math.max(0, tally.proposed - tally.stale);

/** How many of the run's rows the owner has decided. */
export const decidedIn = (run: TriageRun): number =>
  run.approved + run.changed + run.rejected;

/** The owner or time has ended the run: nothing in it is decided any more, and Claude may begin another. */
export const isOver = (run: TriageRun): boolean =>
  run.state !== "investigating" && run.state !== "ready";

/** The choices of "change", in the order of their digits 1 to 7. */
export const FINAL_VERDICTS: readonly FinalVerdict[] = [
  "done",
  "drop",
  "let_go",
  "merge",
  "keep",
  "waiting",
  "move",
];

/** The choices that need more than a press: a Task to merge into, a person and a day, or a new date. */
export const FORM_VERDICTS = ["merge", "waiting", "move"] as const;
export type FormVerdict = (typeof FORM_VERDICTS)[number];
type PlainVerdict = Exclude<FinalVerdict, FormVerdict>;

export const needsForm = (verdict: FinalVerdict): verdict is FormVerdict =>
  (FORM_VERDICTS as readonly string[]).includes(verdict);

/** Whether the row waits for the owner and may be decided at all. */
export const decidable = (row: TriageRow): boolean =>
  row.state === "proposed" &&
  row.blocked !== "run_not_ready" &&
  row.blocked !== "stale" &&
  row.blocked !== "unavailable";

/** Whether the proposal itself can be approved as it stands. */
export const approvable = (row: TriageRow): boolean =>
  decidable(row) && row.blocked === null && row.proposal !== null;

/** Whether the seven choices of "change" stand on the row: asked for, or the only way on where nothing can be approved. */
export const choicesOut = (
  { openId, changing }: { openId?: string; changing?: { form?: FormVerdict } },
  row: TriageRow,
): boolean =>
  openId === row.item_id &&
  decidable(row) &&
  changing?.form === undefined &&
  (changing !== undefined || !approvable(row));

/** Whether the decision archived the Task: Drop, Let go and Merge do, and an archived Task has no page to open. */
export const archivedHere = (row: TriageRow): boolean =>
  ["drop", "let_go", "merge"].includes(row.outcome?.final_verdict ?? "");

export const isDecided = (row: TriageRow): boolean => row.outcome !== null;

/** A row the owner must open and read before it is approved: its chapter says so. */
export const readFirst = (row: TriageRow): boolean =>
  row.chapter === "check_yourself";

/** Why a choice is not offered for the row, or undefined when it is. */
export function refusedChoice(
  row: TriageRow,
  verdict: FinalVerdict,
): "repeating" | undefined {
  // A repeating Task marked done starts its next round, which cannot be taken back.
  return verdict === "done" && row.task.repeats ? "repeating" : undefined;
}

/**
 * The choice a press on one of the plain verdicts means: approving, when it is what Claude proposed and the proposal can
 * be approved, else a change to it.
 */
export function plainChoice(
  row: TriageRow,
  verdict: PlainVerdict,
): TriageChoice {
  return approvable(row) && row.proposal?.verdict === verdict
    ? { decision: "approve" }
    : { decision: "change", final_verdict: verdict };
}

/** The Task Claude proposed to merge into, when it can still take the merge. Never the row's own Task. */
export function proposedTarget(
  row: TriageRow,
): { id: string; title: string } | undefined {
  const target = row.proposal?.merge_into;
  if (!target?.available || target.title === null) return undefined;
  if (target.task_id === row.task.id || row.blocked === "merge_unavailable")
    return undefined;
  return { id: target.task_id, title: target.title };
}

/** The web address of a source as the app may open it, and the host the owner is shown; undefined for any other. */
export function sourceLink(
  url: string,
): { href: string; host: string } | undefined {
  const address = webAddress(url);
  if (!address?.startsWith("https:")) return undefined;
  const { username, password, host } = new URL(address);
  return username || password ? undefined : { href: address, host };
}

/** The next row to decide: after `from` in the order shown, else from the top. */
export function nextRow(
  rows: readonly TriageRow[],
  from: string | undefined,
  wanted: (row: TriageRow) => boolean = decidable,
): TriageRow | undefined {
  const at = rows.findIndex((row) => row.item_id === from);
  return [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0))].find(
    wanted,
  );
}

/** The next section with something left to decide: after `from` in reading order, else from the top. */
export function nextSection(
  chapters: readonly TriageTally[],
  from: SectionKey | undefined,
): TriageTally | undefined {
  const at = chapters.findIndex((tally) => sectionKey(tally) === from);
  return [
    ...chapters.slice(at + 1),
    ...chapters.slice(0, Math.max(at, 0)),
  ].find((tally) => leftIn(tally) > 0);
}

/** Whether two reads of a row would tell the owner the same thing. */
const sameRow = (a: TriageRow, b: TriageRow): boolean =>
  a.digest === b.digest &&
  a.state === b.state &&
  a.blocked === b.blocked &&
  a.stale === b.stale;

/** A section as it is held: its rows, and newer versions of the rows the owner is reading. */
export type HeldPage = {
  page: TriageChapterPage;
  /**
   * What a later read says of a row the owner had in front of them: the shown text stays until they ask for the new one,
   * so nothing changes under their eyes unnoticed.
   */
  newer: Readonly<Record<string, TriageRow>>;
  /** Something may have changed since the page was read; it is read again when it is shown. */
  old: boolean;
};

/**
 * A page read again. Rows are matched on their id and an answer older than the row held (a read that started before a
 * decision) is dropped. A row in `reading` keeps the text shown, and what the read says of it waits in `newer`.
 */
export function rereadPage(
  held: HeldPage | undefined,
  page: TriageChapterPage,
  reading: ReadonlySet<string>,
): HeldPage {
  if (!held) return { page, newer: {}, old: false };
  const shown = new Map(held.page.rows.map((row) => [row.item_id, row]));
  const newer: Record<string, TriageRow> = {};
  const rows = page.rows.map((row) => {
    const now = shown.get(row.item_id);
    if (!now) return row;
    if (row.version < now.version) return now;
    if (!reading.has(row.item_id)) return row;
    if (sameRow(now, row)) return row;
    newer[row.item_id] = row;
    return now;
  });
  return { page: { ...page, rows }, newer, old: false };
}

/** The rows an answer carried, put in place; they are what the owner is told now, so nothing waits in `newer`. */
export function putRows(held: HeldPage, rows: readonly TriageRow[]): HeldPage {
  const given = new Map(rows.map((row) => [row.item_id, row]));
  if (!held.page.rows.some((row) => given.has(row.item_id))) return held;
  return {
    ...held,
    page: {
      ...held.page,
      rows: held.page.rows.map((row) => given.get(row.item_id) ?? row),
    },
    newer: Object.fromEntries(
      Object.entries(held.newer).filter(([id]) => !given.has(id)),
    ),
  };
}

const TALLIED = ["proposed", "approved", "changed", "rejected"] as const;

/** The section counts after these rows went from what they were to what they are: the answer to a decision has none. */
export function recount(
  overview: TriageOverview,
  before: readonly TriageRow[],
  after: readonly TriageRow[],
  run: TriageRun,
): TriageOverview {
  const was = new Map(before.map((row) => [row.item_id, row]));
  const chapters = overview.chapters.map((tally) => {
    const next = { ...tally };
    for (const row of after) {
      const old = was.get(row.item_id);
      if (!old || row.chapter !== tally.chapter || row.part !== tally.part)
        continue;
      for (const state of TALLIED) {
        if (old.state === state) next[state] -= 1;
        if (row.state === state) next[state] += 1;
      }
      next.stale += Number(row.stale) - Number(old.stale);
    }
    return next;
  });
  return { run, chapters };
}

/** What a row's risk signals say beside its verdict; a doubt is told by its own words, so its signal is left out. */
export function signalsToTell(
  row: TriageRow,
): TriageRow["signals"][number]["flag"][] {
  const doubts = row.proposal?.doubts.length ?? 0;
  return row.signals
    .map((signal) => signal.flag)
    .filter((flag) => !(flag === "doubt" && doubts > 0));
}

export type Doubt = TriageProposal["doubts"][number];
