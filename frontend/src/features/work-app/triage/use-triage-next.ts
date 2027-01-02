import { useCallback, useState } from "react";

import type { TriageLabels } from "./triage-labels";
import { isOver } from "./triage-model";
import { runOf, say, withOverview, type TriageState } from "./triage-state";
import type { TriageOverview } from "./triage-transport";

/** How the review goes on from the run shown to another that Claude has begun or opened. */
export function useTriageNext({
  now,
  latest,
  update,
  named,
}: {
  now: () => TriageState;
  latest: () => { t: TriageLabels; occupied: () => boolean };
  update: (change: (state: TriageState) => TriageState) => void;
  /** The run the room was opened for by its id. */
  named: string | undefined;
}) {
  // An ended run that was asked for by its id is what the owner wants to see: a newer one never takes its place by itself.
  const [askedFor] = useState(() => {
    const run = runOf(now());
    return named !== undefined && run && isOver(run) ? run.id : undefined;
  });

  /** Shows another run than the one shown; its rows are read as in any run just opened. */
  const showRun = useCallback(
    (overview: TriageOverview) =>
      update((held) =>
        say(withOverview(held, overview), latest().t.newRunShown),
      ),
    [latest, update],
  );

  /**
   * Another run than the one shown takes its place, or is offered while the owner has something open there. `asked`:
   * the owner had Claude open it, so it also takes the place of a run asked for by its id.
   */
  const follow = useCallback(
    (overview: TriageOverview, asked = false) => {
      const { busy, openId, group: look, groupUndo, lost } = now();
      const held = runOf(now());
      if (
        (asked || held?.id !== askedFor) &&
        !busy &&
        !openId &&
        !look &&
        !groupUndo &&
        !lost?.unsure &&
        !latest().occupied()
      ) {
        showRun(overview);
        return;
      }
      update((state) => {
        const next = { ...state, newer: overview };
        return state.newer?.run?.id === overview.run?.id
          ? next
          : say(next, latest().t.newerRun);
      });
    },
    [askedFor, latest, now, showRun, update],
  );

  /** Claude has opened a run: a view that shows none takes it as it is. */
  const openRun = useCallback(
    (overview: TriageOverview) =>
      runOf(now()) ? follow(overview, true) : showRun(overview),
    [follow, now, showRun],
  );

  return { showRun, follow, openRun };
}
