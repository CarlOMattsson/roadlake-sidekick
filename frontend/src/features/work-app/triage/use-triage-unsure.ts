import { useCallback } from "react";

import { approvedTogether, takenBack } from "./triage-group";
import type { TriageLabels } from "./triage-labels";
import type { SectionKey } from "./triage-model";
import {
  say,
  tellGroup,
  withAnswer,
  withGroupUndo,
  withoutMade,
  type Made,
  type TriageState,
  type Unsure,
} from "./triage-state";
import type {
  TriageChapterPage,
  TriageRow,
  TriageTransport,
} from "./triage-transport";

/** An undo got through after all; the rows it left, because they had changed, are named. */
function tookBack(
  state: TriageState,
  { group = [], ...unsure }: Unsure,
  id: string,
  left: readonly string[],
  t: TriageLabels,
): TriageState {
  const on = withoutMade(state, id);
  if (left.length === 0) return say(on, t.groupUndone(group.length));
  // It is undone for good, so its version is of no more use.
  const made: Made = { ...unsure, decision: { id, version: 0 } };
  return say(
    withGroupUndo(on, made, group, left, true),
    t.groupUndonePartly(group.length - left.length, left.length),
  );
}

/** Finds out what became of the write whose answer was lost: the rows it was about are read before anything is said of it. */
export function useTriageUnsure({
  now,
  latest,
  update,
  readPage,
  onArrived,
  onDecided,
}: {
  now: () => TriageState;
  latest: () => {
    api: TriageTransport;
    t: TriageLabels;
    onSaved: (rows: readonly TriageRow[], made: Made) => void;
  };
  update: (change: (state: TriageState) => TriageState) => void;
  readPage: (key: SectionKey) => Promise<TriageChapterPage | undefined>;
  /** The write got through: sending it again would be another one. */
  onArrived: () => void;
  onDecided: (state: TriageState, made: Made, t: TriageLabels) => TriageState;
}) {
  /** Whether an unanswered write about the rows of a group got through: the rows of its section say it. */
  const settleGroup = useCallback(
    async (unsure: Unsure, group: readonly string[]) => {
      const { undoes, section } = unsure;
      const page = await readPage(section);
      if (!page) return;
      const { t: words } = latest();
      const ids = new Set(group);
      const rows = page.rows.filter((row) => ids.has(row.item_id));
      // Also the row the owner stands on, whose text a read alone leaves as it was.
      update((held) => withAnswer(held, { rows, run: page.run }));
      const decision = approvedTogether(rows, group);
      if (!undoes && decision) {
        onArrived();
        const made: Made = { ...unsure, decision };
        update((held) => onDecided(held, made, words));
        latest().onSaved(rows, made);
      } else if (undoes && takenBack(rows, undoes)) {
        onArrived();
        const left = rows
          .filter((row) => row.outcome?.decision_id === undoes)
          .map((row) => row.item_id);
        update((held) => tookBack(held, unsure, undoes, left, words));
      } else {
        const text = undoes ? words.groupNotUndone : words.groupNotArrived;
        update((held) => tellGroup(held, text));
      }
    },
    [latest, onArrived, onDecided, readPage, update],
  );

  /**
   * Whether an unanswered write got through: its row says it. A saved decision then counts as any other: it can be taken
   * back, has its receipt, and the review goes on.
   */
  return useCallback(async () => {
    const unsure = now().lost?.unsure;
    if (!unsure) return;
    if (unsure.group) return settleGroup(unsure, unsure.group);
    const { itemId, title, section, undoes } = unsure;
    const { row, run } = await latest().api.readItem(itemId);
    const words = latest().t;
    const { outcome } = row;
    const arrived = undoes
      ? outcome?.decision_id !== undoes
      : row.state !== "proposed";
    if (arrived) onArrived();
    const answered = (held: TriageState) =>
      withAnswer(held, { rows: [row], run });
    if (!arrived || undoes || !outcome) {
      const text = arrived
        ? words.undone(title)
        : (undoes ? words.notUndone : words.notArrived)(title);
      update((held) => ({
        ...say(answered({ ...held, notice: { itemId, text } }), text),
        made: arrived && undoes ? withoutMade(held, undoes).made : held.made,
      }));
      return;
    }
    const made: Made = {
      itemId,
      section,
      title,
      decision: { id: outcome.decision_id, version: outcome.decision_version },
    };
    update((held) => onDecided(answered(held), made, words));
    latest().onSaved([row], made);
  }, [latest, now, onArrived, onDecided, settleGroup, update]);
}
