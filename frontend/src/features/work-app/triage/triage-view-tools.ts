import {
  quoted,
  textResult,
  VIEW_ONLY,
  type AppTool,
} from "../../mcp-apps/app-tools";
import {
  decidable,
  leftIn,
  nextRow,
  sectionKey,
  type SectionKey,
} from "./triage-model";
import { heldPage, overviewOf, rowsOf, type TriageState } from "./triage-state";

/**
 * The four App Tools of the triage review: what is open, and three that move the view. They approve, change and write
 * nothing: they are given no transport, only the moves of `TriageControl`, which the owner makes with a tap. Every name,
 * title, description and schema is a constant (the host's "Always allow" is per definition), and the answers hold ids,
 * counts and codes, never a title or a text.
 */

export const CURRENT_ROW_TOOL = "current_triage_row";
export const OPEN_ROW_TOOL = "open_triage_row";
export const GO_TO_CHAPTER_TOOL = "go_to_triage_chapter";
export const OPEN_NEXT_CHECK_TOOL = "open_next_triage_check";

const CHAPTERS = [
  "check_yourself",
  "already_answered",
  "replaced",
  "moment_passed",
  "quiet",
  "someone_else",
  "no_longer_relevant",
  "stays",
] as const;

/** What the tools see of the review and the only things they can do to it. */
export type TriageControl = {
  state: TriageState;
  /** The owner is in the middle of something here: a decision on its way, a choice, a form, a menu or a question. */
  busy: () => boolean;
  /** Opens a row of the section shown. */
  open: (itemId: string) => void;
  go: (key: SectionKey) => void;
};

const NOT_OPEN = "The Sidekick task review is not open.";
const BUSY =
  "The owner is busy in the review: a decision, a choice or a dialog is open. Nothing was moved. Wait, or ask them.";

export function triageViewTools(
  read: () => TriageControl | undefined,
): AppTool[] {
  return [
    {
      name: CURRENT_ROW_TOOL,
      title: "Current triage row",
      description:
        "Which triage run, chapter and row the Sidekick task review shows, and how much is left to decide, as ids and counts only.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      run: () => {
        const state = read()?.state;
        const overview = state && overviewOf(state);
        const run = overview?.run;
        if (!state || !run) return textResult(NOT_OPEN);
        const left = overview.chapters.reduce(
          (sum, tally) => sum + leftIn(tally),
          0,
        );
        const facts = {
          run_id: run.id,
          run_state: run.state,
          chapter: state.section ?? null,
          item_id: state.currentId ?? null,
          open: state.openId !== undefined,
          left,
        };
        return textResult(
          `Triage run ${run.id} (${run.state}). Chapter ${facts.chapter ?? "none"}. Row ${facts.item_id ?? "none"}${facts.open ? ", open" : ""}. ${left} left to decide.`,
          facts,
        );
      },
    },
    {
      name: OPEN_ROW_TOOL,
      title: "Open triage row",
      description:
        "Open a row of the chapter now shown in the Sidekick task review. Changes only what the view shows; decides nothing.\nitem_id: id of a row in that chapter.",
      inputSchema: {
        type: "object",
        properties: { item_id: { type: "string" } },
        required: ["item_id"],
      },
      annotations: { ...VIEW_ONLY, idempotentHint: true },
      run: ({ item_id: id }) => {
        const review = read();
        if (!review) return textResult(NOT_OPEN);
        if (review.busy()) return textResult(BUSY, { busy: true });
        const row = rowsOf(review.state).find((one) => one.item_id === id);
        if (!row)
          return textResult(
            `No row ${quoted(id)} in the chapter now shown. Nothing was changed.`,
          );
        review.open(row.item_id);
        return textResult(`Opened row ${row.item_id}.`, {
          opened: row.item_id,
        });
      },
    },
    {
      name: GO_TO_CHAPTER_TOOL,
      title: "Go to triage chapter",
      description:
        "Show a chapter of the Sidekick task review. Changes only what the view shows; decides nothing.\nchapter: the chapter's code. part: 1 (default) or a later part of a long chapter.",
      inputSchema: {
        type: "object",
        properties: {
          chapter: { type: "string", enum: [...CHAPTERS] },
          part: { type: "integer", minimum: 1 },
        },
        required: ["chapter"],
      },
      annotations: { ...VIEW_ONLY, idempotentHint: true },
      run: ({ chapter, part = 1 }) => {
        const review = read();
        if (!review) return textResult(NOT_OPEN);
        if (review.busy()) return textResult(BUSY, { busy: true });
        const tally = overviewOf(review.state)?.chapters.find(
          (one) => one.chapter === chapter && one.part === part,
        );
        if (!tally)
          return textResult(
            `The run has no chapter ${quoted(chapter)} part ${quoted(part)}. Nothing was changed.`,
          );
        review.go(sectionKey(tally));
        return textResult(
          `The review shows ${tally.chapter}, part ${tally.part}. ${leftIn(tally)} left to decide.`,
          { chapter: tally.chapter, part: tally.part, left: leftIn(tally) },
        );
      },
    },
    {
      name: OPEN_NEXT_CHECK_TOOL,
      title: "Open next triage row to check",
      description:
        "Open the next undecided row the owner must check personally in the Sidekick task review. Changes only what the view shows; decides nothing.",
      inputSchema: { type: "object", properties: {} },
      annotations: VIEW_ONLY,
      run: () => {
        const review = read();
        if (!review) return textResult(NOT_OPEN);
        if (review.busy()) return textResult(BUSY, { busy: true });
        const { state } = review;
        const tally = overviewOf(state)?.chapters.find(
          (one) => one.chapter === "check_yourself" && leftIn(one) > 0,
        );
        if (!tally) return textResult("No row is left to check personally.");
        const key = sectionKey(tally);
        if (state.section !== key || !heldPage(state)) {
          review.go(key);
          return textResult(
            "The review now shows the rows to check personally. Call again to open the next one.",
            { chapter: tally.chapter, left: leftIn(tally) },
          );
        }
        const next = nextRow(rowsOf(state), state.openId, decidable);
        if (!next) return textResult("No other row is left to check.");
        review.open(next.item_id);
        return textResult(`Opened row ${next.item_id}.`, {
          opened: next.item_id,
        });
      },
    },
  ];
}
