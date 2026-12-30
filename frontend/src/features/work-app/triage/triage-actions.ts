import { inGroup } from "./triage-group";
import type { TriageLabels } from "./triage-labels";
import {
  approvable,
  choicesOut,
  decidable,
  isDecided,
  leftIn,
  needsForm,
  plainChoice,
  readFirst,
  refusedChoice,
  sectionKey,
  sourceLink,
} from "./triage-model";
import { currentRow, overviewOf, rowsOf, runOf } from "./triage-state";
import type { FinalVerdict, TriageChoice, TriageRow } from "./triage-transport";
import type { Triage } from "./use-triage";

export type TriageActions = ReturnType<typeof triageActions>;

/** The approval word of a row's own proposal, and what a decision is called while it is saved. */
export type DecideWhat = "approve" | "reject" | FinalVerdict;

/**
 * How long a row must have stood before a press decides it: longer than a double press takes, shorter than reading it. A
 * row to check waits the full time of `useSettled`, counted from when its text came.
 */
export const ROW_SETTLE_MS = 350;

/**
 * What a key, a button or an App Tool does in the review, on the row the review stands on. The rules that keep a press
 * from deciding something unread stand here, so the keyboard and the pointer follow the same ones: a row to check is
 * opened before it is approved, a blocked row says why, and a choice that needs more unfolds instead of guessing. `still`
 * tells whether what is shown has stood for some time: a press that comes sooner was aimed at what stood there before.
 */
export function triageActions(
  triage: Triage,
  t: TriageLabels,
  openLink: ((url: string) => void) | undefined,
  still: (ms?: number) => boolean,
) {
  const { state } = triage;
  const row = currentRow(state);
  const isOpen = row !== undefined && state.openId === row.item_id;
  const undoable = runOf(state)?.text_erased === false;

  /** The row when a decision on it means something now; otherwise why not is said. */
  function ready(target: TriageRow | undefined): TriageRow | undefined {
    if (!target) return undefined;
    if (decidable(target)) return target;
    triage.say(
      isDecided(target)
        ? t.alreadyDecided
        : target.blocked
          ? t.blocked[target.blocked]
          : t.noProposal,
    );
    if (!isDecided(target)) triage.stand(target.item_id, true);
    return undefined;
  }

  /** Opens a row that has to be read before it is decided, and says so; false when it is open already. */
  function readsFirst(target: TriageRow): boolean {
    if (!readFirst(target) || state.openId === target.item_id) return false;
    triage.stand(target.item_id, true);
    triage.say(t.readFirst);
    return true;
  }

  /** Whether a press on the row is about what the owner sees of it. One that is not is dropped, and nothing is said. */
  function settled(target: TriageRow): boolean {
    if (!readFirst(target) || isDecided(target)) return still(ROW_SETTLE_MS);
    const detail = state.details[target.item_id];
    // The text could not be read, and says so where it should stand: the row is not decided without it.
    if (detail?.phase === "failed") triage.say(t.readFirst);
    return detail?.phase === "ready" && still();
  }

  function send(target: TriageRow, choice: TriageChoice, what: DecideWhat) {
    if (settled(target)) void triage.decide(target, choice, what);
  }

  function approve(target = row) {
    const wanted = ready(target);
    if (!wanted || readsFirst(wanted) || !settled(wanted)) return;
    if (!approvable(wanted)) {
      triage.stand(wanted.item_id, true);
      triage.change({});
      triage.say(wanted.blocked ? t.blocked[wanted.blocked] : t.approveNot);
      return;
    }
    send(wanted, { decision: "approve" }, "approve");
  }

  function reject(target = row) {
    const wanted = ready(target);
    if (!wanted || readsFirst(wanted)) return;
    send(wanted, { decision: "reject" }, "reject");
  }

  /** Opens the choices of "change" on the row, and the row with them; closes them when they are out. */
  function change(target = row) {
    const wanted = ready(target);
    if (!wanted) return;
    const isOut = state.openId === wanted.item_id && state.changing;
    triage.stand(wanted.item_id, true);
    triage.change(
      isOut && !state.changing?.form && approvable(wanted) ? undefined : {},
    );
  }

  /** One of the seven choices, which the owner has in front of them: without them nothing is chosen. */
  function choose(verdict: FinalVerdict, target = row) {
    const wanted = ready(target);
    if (!wanted || !choicesOut(state, wanted) || !settled(wanted)) return;
    if (refusedChoice(wanted, verdict)) {
      triage.say(t.blocked.repeating);
      return;
    }
    if (needsForm(verdict)) {
      triage.stand(wanted.item_id, true);
      triage.change({ form: verdict });
      return;
    }
    const choice = plainChoice(wanted, verdict);
    send(wanted, choice, choice.decision === "approve" ? "approve" : verdict);
  }

  /** Takes back one row's decision. A group is taken back where the chapter offers it, with its number in view. */
  function undo(target = row) {
    const { made } = state;
    if (target && inGroup(target)) {
      triage.say(
        target.outcome?.decision_undone ? t.leftInGroup : t.inGroupHint,
      );
      return;
    }
    const outcome = undoable ? target?.outcome : undefined;
    if (target && outcome && state.section) {
      void triage.undo({
        itemId: target.item_id,
        section: state.section,
        title: target.task.title ?? t.noTitle,
        decision: {
          id: outcome.decision_id,
          version: outcome.decision_version,
        },
      });
      return;
    }
    const last = made.at(-1);
    if (last?.group) triage.say(t.undoGroupWhere);
    else if (last && undoable) void triage.undo(last);
    else triage.say(t.nothingToUndo);
  }

  /** A button on the row's own line: the review stands on the row from then on, unless the press is dropped. */
  function press(what: "approve" | "reject" | "undo", target: TriageRow) {
    if (!settled(target)) return;
    const stays = what === "undo" && state.openId === target.item_id;
    triage.stand(target.item_id, stays);
    ({ approve, reject, undo })[what](target);
  }

  /** The first press opens the row, where the title and address of its source stand; the next one opens the link. */
  function source() {
    const link = row?.proposal?.sources
      .map((one) => sourceLink(one.url))
      .find((one) => one !== undefined);
    if (!row || !link || !openLink) triage.say(t.noSource);
    else if (!isOpen) triage.stand(row.item_id, true);
    else if (still(ROW_SETTLE_MS)) openLink(link.href);
  }

  function step(by: 0 | 1 | -1) {
    const rows = rowsOf(state);
    const at = rows.findIndex((one) => one.item_id === state.currentId);
    const next = rows[Math.min(Math.max(at + by, 0), rows.length - 1)];
    // Reading goes on in the next row when this one was open.
    if (next) triage.stand(next.item_id, isOpen, true);
  }

  function chapter(by: 1 | -1) {
    const chapters = overviewOf(state)?.chapters ?? [];
    const at = chapters.findIndex((one) => sectionKey(one) === state.section);
    const next = chapters[at + by];
    if (!next) return;
    triage.go(sectionKey(next), true);
    triage.say(`${t.chapter[next.chapter]}, ${t.left(leftIn(next))}`);
  }

  return {
    approve,
    reject,
    change,
    choose,
    undo,
    step,
    chapter,
    send,
    press,
    toggle: () => {
      if (row) triage.stand(row.item_id, !isOpen);
    },
    source,
    close: triage.close,
  };
}
