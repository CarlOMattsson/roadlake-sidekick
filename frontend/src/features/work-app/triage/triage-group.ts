/**
 * The pure parts of approving many rows at once: what the owner is shown before it, whether that still holds, and what
 * the rows say of a group decision afterwards. No React and no clock.
 */
import type { StoppedRow } from "../../mcp-apps/error-fields";
import type { Read } from "../../mcp-apps/ui/use-read";
import {
  approvable,
  FINAL_VERDICTS,
  type HeldPage,
  type SectionKey,
} from "./triage-model";
import type {
  FinalVerdict,
  TriageChapterPage,
  TriageDetail,
  TriageRow,
  Verdict,
} from "./triage-transport";

type GroupOffer = NonNullable<TriageChapterPage["group"]>;

/**
 * A group as it was read for the owner: a later read changes nothing in it. First the rows and the examples are looked
 * at (`look`), then what will happen is asked about by itself (`ask`); `stopped` is a group the server did not approve.
 */
export type GroupLook = {
  section: SectionKey;
  offer: GroupOffer;
  /** The rows of the group in its order, and the ones that wait beside it. */
  rows: readonly TriageRow[];
  leftOut: readonly TriageRow[];
  step: "look" | "ask" | "stopped";
  /** The rows that stood in the way; none when the group as a whole was no longer the one offered. */
  stopped: readonly StoppedRow[];
  /** Why the last try did not go through, when nothing is wrong with the group itself. */
  notice?: string;
};

/** What taking a group back met: rows changed since, which either stopped it (`rest` can still be taken back) or were left. */
export type GroupUndo = {
  section: SectionKey;
  decision: { id: string; version: number };
  itemIds: readonly string[];
  /** The titles of the rows changed since; null for a Task that is gone. */
  changed: readonly (string | null)[];
  rest: number;
  done: boolean;
};

/** Fewer rows than this are not a group. */
const SMALLEST = 2;

/**
 * The rows the part can offer to approve together: those the server put in its group which still wait, or none. The group
 * is read again when it is opened, so this is what the button says and nothing else.
 */
export function offeredIn(held: HeldPage | undefined): TriageRow[] {
  const ids = new Set(held?.page.group?.item_ids);
  const waiting = (held?.page.rows ?? []).filter(
    (row) => ids.has(row.item_id) && approvable(row),
  );
  return waiting.length < SMALLEST ? [] : waiting;
}

/** The rows of `ids` in that order; undefined when the page lacks one. */
function rowsBy(
  page: TriageChapterPage,
  ids: readonly string[],
): TriageRow[] | undefined {
  const byId = new Map(page.rows.map((row) => [row.item_id, row]));
  const rows = ids.flatMap((id) => byId.get(id) ?? []);
  return rows.length === ids.length ? rows : undefined;
}

/** What the owner is to look at, from a page as just read; undefined when it offers no group that can be shown whole. */
export function lookAt(
  section: SectionKey,
  page: TriageChapterPage,
): GroupLook | undefined {
  const { group } = page;
  if (!group || group.item_ids.length < SMALLEST) return undefined;
  const rows = rowsBy(page, group.item_ids);
  const leftOut = rowsBy(page, group.left_out_item_ids);
  if (!rows || !leftOut || !rows.every(approvable)) return undefined;
  const examples = new Set(group.example_item_ids);
  if (examples.size === 0 || !rowsBy(page, group.example_item_ids))
    return undefined;
  if (rows.filter((row) => examples.has(row.item_id)).length !== examples.size)
    return undefined;
  return { section, offer: group, rows, leftOut, step: "look", stopped: [] };
}

/** The rows a refusal names, as the bridge read them out of it. */
export const stoppedBy = (cause: unknown): readonly StoppedRow[] =>
  (cause as { stoppedRows?: readonly StoppedRow[] } | null)?.stoppedRows ?? [];

type Details = Readonly<Record<string, Read<TriageDetail>>>;

/** The rows shown in full. */
export const examplesOf = ({ offer, rows }: GroupLook): TriageRow[] =>
  offer.example_item_ids.flatMap(
    (id) => rows.find((row) => row.item_id === id) ?? [],
  );

/** Whether every example stands there with its whole text. */
export const examplesRead = (look: GroupLook, details: Details): boolean =>
  examplesOf(look).every((row) => details[row.item_id]?.phase === "ready");

/** Whether the group is another now than the one shown: a later read of the part, or of an example, says so. */
export function groupMoved(
  look: GroupLook,
  held: HeldPage | undefined,
  details: Details,
): boolean {
  if (held && held.page.group?.digest !== look.offer.digest) return true;
  return examplesOf(look).some((row) => {
    const detail = details[row.item_id];
    return detail?.phase === "ready" && detail.value.row.digest !== row.digest;
  });
}

/** How many rows get which end, in the order of the choices. */
export function effectsOf(
  rows: readonly TriageRow[],
): { verdict: FinalVerdict; count: number }[] {
  return FINAL_VERDICTS.map((verdict) => ({
    verdict,
    count: rows.filter((row) => row.proposal?.verdict === verdict).length,
  })).filter(({ count }) => count > 0);
}

/** The ends that take something away without it being done: a chapter of these has to be seen before it is approved. */
export const takesAway = (
  verdict: Verdict | FinalVerdict | undefined,
): verdict is "let_go" | "merge" => verdict === "let_go" || verdict === "merge";

/** A row approved in a group. It has no undo of its own. */
export const inGroup = (row: TriageRow): boolean =>
  row.outcome?.decision_kind === "group";

/** The group decisions among a part's rows that can still be taken back. */
export function groupsMade(
  rows: readonly TriageRow[],
): { id: string; version: number; itemIds: string[] }[] {
  const made = new Map<
    string,
    { id: string; version: number; itemIds: string[] }
  >();
  for (const { item_id, outcome } of rows) {
    if (outcome?.decision_kind !== "group" || outcome.decision_undone) continue;
    const { decision_id: id, decision_version: version } = outcome;
    const group = made.get(id) ?? { id, version, itemIds: [] };
    group.itemIds.push(item_id);
    made.set(id, group);
  }
  return [...made.values()];
}

/** The decision that approved exactly these rows together, when the rows say so. */
export function approvedTogether(
  rows: readonly TriageRow[],
  itemIds: readonly string[],
): { id: string; version: number } | undefined {
  return groupsMade(rows).find(
    (made) =>
      made.itemIds.length === itemIds.length &&
      itemIds.every((id) => made.itemIds.includes(id)),
  );
}

/** Whether the rows say that this decision was taken back. */
export const takenBack = (
  rows: readonly TriageRow[],
  decisionId: string,
): boolean => !groupsMade(rows).some((made) => made.id === decisionId);
