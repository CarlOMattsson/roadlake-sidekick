import { useCallback } from "react";

import { errorReason, isForbidden } from "../../../lib/mcp/errors";
import { stoppedBy } from "./triage-group";
import type { TriageLabels } from "./triage-labels";
import type { SectionKey } from "./triage-model";
import {
  say,
  standOn,
  tellGroup,
  toSection,
  wishFocus,
  withGroupUndo,
  withoutMade,
  type Made,
  type TriageState,
  type Unsure,
} from "./triage-state";
import type {
  TriageAnswer,
  TriageChapterPage,
  TriageTransport,
} from "./triage-transport";

/**
 * Taking a decision back, of one row or of a whole group, on the reads and the one write of the review (use-triage.ts).
 * It is all of a group or nothing, unless the owner asks to leave the rows that changed since.
 */
export function useTriageUndo({
  latest,
  update,
  readPage,
  readFailed,
  write,
}: {
  latest: () => { api: TriageTransport; t: TriageLabels };
  update: (change: (state: TriageState) => TriageState) => void;
  readPage: (key: SectionKey) => Promise<TriageChapterPage | undefined>;
  readFailed: (cause: unknown) => void;
  write: (
    target: Unsure & { what: string },
    signature: unknown,
    send: (key: string) => Promise<TriageAnswer>,
    refusal?: (cause: unknown) => Promise<void>,
  ) => Promise<TriageAnswer | undefined>;
}) {
  /** The server did not take a group back. When rows changed since, they are named and the others offered. */
  const undoRefused = useCallback(
    async (cause: unknown, made: Made, group: readonly string[]) => {
      const { t: words } = latest();
      const changed = stoppedBy(cause).map((row) => row.itemId);
      if (
        errorReason(cause) === "changed_since_decision" &&
        changed.length > 0
      ) {
        update((held) =>
          say(
            withGroupUndo(held, made, group, changed, false),
            words.groupUndoStopped(changed.length),
          ),
        );
        return;
      }
      const text = isForbidden(cause) ? words.forbidden : words.groupNotUndone;
      update((held) => tellGroup(held, text));
      await readPage(made.section);
    },
    [latest, readPage, update],
  );

  /** Which rows a group can be taken from again is the server's to say: after an undo the section is read once more. */
  const offerAgain = useCallback(
    (key: SectionKey) => {
      if (latest().api.groups()) readPage(key).catch(readFailed);
    },
    [latest, readFailed, readPage],
  );

  return useCallback(
    async (made: Made, skipChanged = false) => {
      const { itemId, title, section, decision, group } = made;
      const send = (key: string) =>
        latest().api.undo(decision, key, skipChanged);
      const answer = await write(
        {
          itemId,
          title,
          section,
          undoes: decision.id,
          ...(group ? { group, what: "undo_group" } : { what: "undo" }),
        },
        ["undo", decision, skipChanged],
        (key) =>
          send(key).catch(async (cause: unknown) => {
            // The ticket was spent or too old: the row is read again, which brings a new one, and asked once more.
            if (errorReason(cause) !== "app_only") throw cause;
            await latest().api.readItem(itemId);
            return send(key);
          }),
        group && ((cause) => undoRefused(cause, made, group)),
      );
      if (!answer) return;
      const left = answer.skipped_item_ids;
      update((held) => {
        const on = withoutMade(held, decision.id);
        const { t: words } = latest();
        if (group && left.length > 0)
          return say(
            withGroupUndo(on, made, group, left, true),
            words.groupUndonePartly(group.length - left.length, left.length),
          );
        const back =
          held.section === section
            ? standOn(on, itemId, held.openId !== undefined)
            : toSection(on, section, false, itemId);
        return say(
          wishFocus(back, "row"),
          group ? words.groupUndone(group.length) : words.undone(title),
        );
      });
      offerAgain(section);
    },
    [latest, offerAgain, undoRefused, update, write],
  );
}
