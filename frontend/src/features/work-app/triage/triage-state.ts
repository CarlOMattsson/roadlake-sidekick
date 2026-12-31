/**
 * What the triage review holds, and how it changes: pure functions over one state, so the rules (what stays under the
 * owner's eyes, where the review goes after a decision) are tested without a host. use-triage.ts reads and writes.
 */
import type { Read } from "../../mcp-apps/ui/use-read";
import { groupMoved, type GroupLook, type GroupUndo } from "./triage-group";
import {
  decidable,
  leftIn,
  nextRow,
  putRows,
  readFirst,
  recount,
  rereadPage,
  sectionKey,
  type FormVerdict,
  type HeldPage,
  type SectionKey,
} from "./triage-model";
import type {
  TriageAnswer,
  TriageChapterPage,
  TriageDetail,
  TriageOverview,
  TriageRow,
  TriageRun,
  TriageTally,
} from "./triage-transport";

/** A decision of this session that can be taken back, the newest last. `group`: the rows it approved together. */
export type Made = {
  itemId: string;
  group?: readonly string[];
  section: SectionKey;
  title: string;
  decision: { id: string; version: number };
};

/**
 * A write whose answer never came: a decision on a row, or on the rows of a `group` (`itemId` is then the first of
 * them), or with `undoes` the taking back of that decision.
 */
export type Unsure = {
  itemId: string;
  group?: readonly string[];
  title: string;
  /** The section it was made in. */
  section: SectionKey;
  undoes?: string;
};

/** Where the focus is asked to go: the row the review stands on, the foot of a finished chapter, or the way into its group. */
export type FocusWish = { n: number; target: "row" | "foot" | "group" };

export type TriageState = {
  read: Read<TriageOverview>;
  section?: SectionKey;
  pages: ReadonlyMap<SectionKey, HeldPage>;
  /** Why the section shown could not be read. */
  pageFailure?: unknown;
  /** The row the review stands on; the keys act on it. */
  currentId?: string;
  openId?: string;
  /** The choices of "change" are out on the opened row, and which of them asks for more. */
  changing?: { form?: FormVerdict };
  details: Readonly<Record<string, Read<TriageDetail>>>;
  /** What is being saved: a row's decision, or the end of the run. One at a time. */
  busy?: { itemId?: string; what: string };
  /** The last call got no answer: nothing is sent until one does. `unsure` is the write it was. */
  lost?: { unsure?: Unsure; retrying?: boolean };
  /** Why the last decision was not saved; on a row, or on the run without one. */
  notice?: { itemId?: string; text: string };
  /** What assistive technology is told; `n` tells two equal texts apart. */
  said: { n: number; text: string };
  focus: FocusWish;
  /** The rows wait for their page before the focus can go to them. */
  focusOnPage?: boolean;
  made: readonly Made[];
  /** A newer run than the ended one shown, which the owner is offered while they are in the middle of the old one. */
  newer?: TriageOverview;
  /** The group the owner looks at before it is approved; it stands in place of the section's rows. */
  group?: GroupLook;
  /** What taking a group back met, told over the section's rows. */
  groupUndo?: GroupUndo;
};

export const startState = (initial?: TriageOverview): TriageState =>
  withOverview(
    {
      read: { phase: "reading" },
      pages: new Map(),
      details: {},
      said: { n: 0, text: "" },
      focus: { n: 0, target: "row" },
      made: [],
    },
    initial,
  );

export const overviewOf = (state: TriageState): TriageOverview | undefined =>
  state.read.phase === "ready" ? state.read.value : undefined;
export const runOf = (state: TriageState): TriageRun | undefined =>
  overviewOf(state)?.run ?? undefined;
export const heldPage = (state: TriageState): HeldPage | undefined =>
  state.section && state.pages.get(state.section);
export const rowsOf = (state: TriageState): readonly TriageRow[] =>
  heldPage(state)?.page.rows ?? [];
export const currentRow = (state: TriageState): TriageRow | undefined =>
  rowsOf(state).find((row) => row.item_id === state.currentId);
export const tallyOf = (state: TriageState): TriageTally | undefined =>
  overviewOf(state)?.chapters.find(
    (tally) => sectionKey(tally) === state.section,
  );

/**
 * What a press would be about, as one value: it changes when the review moves, when a row shown changes, when a form
 * takes the place of the choices, and in a row that has to be read when its text arrives. A press must come some time after that.
 */
export function standsOn(state: TriageState): string {
  const row = currentRow(state);
  const read =
    row && readFirst(row) && state.openId === row.item_id
      ? state.details[row.item_id]?.phase
      : undefined;
  return JSON.stringify([
    state.section,
    state.currentId,
    state.openId,
    state.changing?.form,
    state.group?.step,
    state.focus.n,
    state.newer?.run?.id,
    read,
    rowsOf(state).map((one) => [one.item_id, one.digest, one.state]),
  ]);
}

/** Whether what the owner looks at before approving a group is no longer what would be approved. */
export const groupIsOld = (state: TriageState): boolean =>
  state.group !== undefined &&
  groupMoved(state.group, heldPage(state), state.details);

/** Leaves the group unapproved; the review stands where it stood before. */
export const closeGroup = (state: TriageState): TriageState =>
  state.group ? wishFocus({ ...state, group: undefined }, "group") : state;

/** Something about a group did not happen: said where the owner looks, in the group itself while it is open. */
export const tellGroup = (state: TriageState, text: string): TriageState =>
  say(
    state.group
      ? { ...state, group: { ...state.group, notice: text } }
      : { ...state, notice: { text } },
    text,
  );

/** The decision can no longer be taken back. */
export const withoutMade = (state: TriageState, id: string): TriageState => ({
  ...state,
  made: state.made.filter((made) => made.decision.id !== id),
});

/** Rows of a group changed after it was approved: `done` tells whether the others were taken back or still can be. */
export function withGroupUndo(
  state: TriageState,
  { section, decision }: Made,
  itemIds: readonly string[],
  changed: readonly string[],
  done: boolean,
): TriageState {
  const rows = state.pages.get(section)?.page.rows ?? [];
  return {
    ...state,
    groupUndo: {
      section,
      decision,
      itemIds,
      changed: changed.map(
        (id) => rows.find((row) => row.item_id === id)?.task.title ?? null,
      ),
      rest: itemIds.length - changed.length,
      done,
    },
  };
}

/** The rows the owner has in front of them: a later read does not change their text by itself. */
const reading = (state: TriageState): ReadonlySet<string> =>
  new Set([state.currentId, state.openId].filter((id) => id !== undefined));

export const say = (state: TriageState, text: string): TriageState => ({
  ...state,
  said: { n: state.said.n + 1, text },
});

export const wishFocus = (
  state: TriageState,
  target: FocusWish["target"],
): TriageState => ({ ...state, focus: { n: state.focus.n + 1, target } });

/** The overview as read now. The section shown stays when the run still has it, else the first with something left. */
export function withOverview(
  state: TriageState,
  overview: TriageOverview | undefined,
): TriageState {
  if (!overview) return state;
  const before = runOf(state);
  const other = before !== undefined && before.id !== overview.run?.id;
  const kept = other ? undefined : state.section;
  const { chapters } = overview;
  const section = chapters.some((tally) => sectionKey(tally) === kept)
    ? kept
    : chapters.length > 0
      ? sectionKey(chapters.find((tally) => leftIn(tally) > 0) ?? chapters[0]!)
      : undefined;
  const same = section === state.section && !other;
  return {
    ...state,
    read: { phase: "ready", value: overview },
    section,
    ...(same
      ? {}
      : {
          currentId: undefined,
          openId: undefined,
          changing: undefined,
          group: undefined,
          groupUndo: undefined,
        }),
    // A run that is no longer open for decisions has no group to look at.
    ...(overview.run?.state === "ready" ? {} : { group: undefined }),
    ...(other
      ? {
          pages: new Map(),
          details: {},
          made: [],
          notice: undefined,
          newer: undefined,
        }
      : {}),
  };
}

const eachPage = (
  state: TriageState,
  change: (held: HeldPage) => HeldPage,
): TriageState["pages"] =>
  new Map([...state.pages].map(([key, held]) => [key, change(held)]));

/** Every page and every row's text may have changed; each is read again when it is shown. What is being read stays. */
export const outdated = (state: TriageState): TriageState => ({
  ...state,
  pages: eachPage(state, (held) => ({ ...held, old: true })),
  details: Object.fromEntries(
    Object.entries(state.details).filter(
      ([id]) =>
        id === state.openId ||
        state.group?.offer.example_item_ids.includes(id) === true,
    ),
  ),
});

/** A page's rows arrive: the review stands on the first row to decide, unless it stands on one already. */
export function withPage(
  state: TriageState,
  key: SectionKey,
  page: TriageChapterPage,
): TriageState {
  const shown = key === state.section;
  const held = rereadPage(
    state.pages.get(key),
    page,
    shown ? reading(state) : new Set(),
  );
  const next = { ...state, pages: new Map(state.pages).set(key, held) };
  if (!shown) return next;
  const stands = held.page.rows.some((row) => row.item_id === state.currentId);
  const placed: TriageState = {
    ...next,
    pageFailure: undefined,
    currentId: stands
      ? state.currentId
      : (nextRow(held.page.rows, undefined) ?? held.page.rows[0])?.item_id,
  };
  return state.focusOnPage
    ? wishFocus({ ...placed, focusOnPage: false }, "row")
    : placed;
}

/** Shows another section, standing on its first row to decide. `focus` moves the focus there when its rows are held. */
export function toSection(
  state: TriageState,
  key: SectionKey,
  focus: boolean,
  itemId?: string,
): TriageState {
  const rows = state.pages.get(key)?.page.rows;
  const next: TriageState = {
    ...state,
    section: key,
    pageFailure: undefined,
    notice: undefined,
    changing: undefined,
    openId: undefined,
    group: undefined,
    groupUndo: undefined,
    currentId:
      itemId ?? (rows && (nextRow(rows, undefined) ?? rows[0])?.item_id),
    focusOnPage: focus && !rows,
  };
  return focus && rows ? wishFocus(next, "row") : next;
}

/** Stands on a row. What was opened on another row closes, unless `open` says the new one opens too. */
export function standOn(
  state: TriageState,
  itemId: string,
  open: boolean,
): TriageState {
  const same = state.currentId === itemId && state.openId === itemId;
  if (same && open) return state;
  return {
    ...state,
    currentId: itemId,
    openId: open ? itemId : undefined,
    changing: undefined,
    notice: state.notice?.itemId === itemId ? state.notice : undefined,
  };
}

/** The newer text of a row takes the place of the one the owner had read. */
export function showNewer(state: TriageState, itemId: string): TriageState {
  const held = heldPage(state);
  const row = held?.newer[itemId];
  if (!held || !row || !state.section) return state;
  return {
    ...state,
    pages: new Map(state.pages).set(state.section, putRows(held, [row])),
    details: Object.fromEntries(
      Object.entries(state.details).filter(([id]) => id !== itemId),
    ),
    changing: undefined,
    notice: undefined,
  };
}

/** Rows an answer carried, in place, with the counts they change. */
export function withAnswer(
  state: TriageState,
  { rows, run }: Pick<TriageAnswer, "rows" | "run">,
): TriageState {
  const overview = overviewOf(state);
  const known = [...state.pages.values()].flatMap((held) => held.page.rows);
  return {
    ...state,
    pages: eachPage(state, (held) => putRows(held, rows)),
    ...(overview
      ? {
          read: {
            phase: "ready",
            value: recount(overview, known, rows, run),
          },
        }
      : {}),
  };
}

/**
 * After a decision: on to the next row to decide, opened when this one was, else to the foot of the chapter. An owner
 * who went on to another row while it was saved stays there. After a group the review goes to the rows left out of it.
 */
export function advance(
  state: TriageState,
  { itemId, group, section }: Pick<Made, "itemId" | "group" | "section">,
): TriageState {
  if (group) {
    if (state.section !== section) return state;
    const on = { ...state, group: undefined, openId: undefined };
    const left = nextRow(rowsOf(state), undefined, decidable);
    return left
      ? wishFocus(standOn(on, left.item_id, false), "row")
      : wishFocus(standOn(on, itemId, false), "foot");
  }
  if (state.currentId !== itemId) return state;
  const wasOpen = state.openId === itemId;
  const next = nextRow(rowsOf(state), itemId, decidable);
  if (!next)
    return wishFocus(
      { ...state, openId: undefined, changing: undefined, notice: undefined },
      "foot",
    );
  return wishFocus(standOn(state, next.item_id, wasOpen), "row");
}
