import { useCallback, useEffect, useRef } from "react";

import { useShownPoller } from "../../mcp-apps/use-shown-poller";
import type { TriageTransport } from "./triage-transport";
import type { Triage } from "./use-triage";
import { runOf } from "./triage-state";

/** A review is worked in while Claude works beside it, so it asks a little more often than a room at rest. */
export const TRIAGE_POLL_MS = 3_000;

/** The kinds of record whose change can show in the review. */
const KINDS: ReadonlySet<string> = new Set([
  "triage_run",
  "triage_item",
  "task",
  "step",
  "action",
  "task_contact",
  "project",
  "domain",
  "contact",
]);

/**
 * Keeps the review current while it is seen: poll_changes every three seconds, and at once on focus. News that is not
 * only the app's own writes reads the run and the section shown again, in place. A review that has ended no longer
 * changes and is not polled, unless the contact was lost and has to be found again.
 */
export function useTriageLive(
  api: TriageTransport,
  triage: Triage,
  active: boolean,
) {
  const cursor = useRef<string | undefined>(undefined);
  // News that was told once and could not be read yet.
  const owed = useRef(false);
  const latest = useRef({ api, triage });
  useEffect(() => {
    latest.current = { api, triage };
  });

  const tick = useCallback(async (): Promise<"news" | "calm"> => {
    const { api: read, triage: held } = latest.current;
    if (!read.poll) return "calm";
    try {
      const news = await read.poll(cursor.current);
      cursor.current = news.cursor;
      if (
        news.resync ||
        (news.kinds.some((kind) => KINDS.has(kind)) && !held.onlyOwn(news.ids))
      )
        owed.current = true;
      if (!owed.current && !held.state.lost) return "calm";
      // Not while a decision is on its way: its answer is newer than this read would be.
      if (latest.current.triage.state.busy) return "news";
      if (await held.refresh()) owed.current = false;
      return "news";
    } catch (cause) {
      held.readFailed(cause);
      throw cause;
    }
  }, []);

  const { read, lost } = triage.state;
  const state = runOf(triage.state)?.state;
  const open =
    read.phase === "ready" &&
    (state === undefined || state === "investigating" || state === "ready");
  return useShownPoller(
    active && api.poll !== undefined && (open || lost !== undefined),
    tick,
    TRIAGE_POLL_MS,
  );
}
