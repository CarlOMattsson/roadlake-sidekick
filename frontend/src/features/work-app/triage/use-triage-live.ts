import { useCallback, useEffect, useRef } from "react";

import { useShownPoller } from "../../mcp-apps/use-shown-poller";
import { isOver } from "./triage-model";
import type { TriageTransport } from "./triage-transport";
import type { Triage } from "./use-triage";
import { runOf } from "./triage-state";

/** A review is worked in while Claude works beside it, so it asks a little more often than a room at rest. */
export const TRIAGE_POLL_MS = 3_000;

/** A run that has ended changes no more by itself: it is only asked whether Claude has begun another. */
export const TRIAGE_ENDED_POLL_MS = 10_000;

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
 * only the app's own writes reads the run and the section shown again, in place. A review that has ended is asked about at
 * a calmer pace, for the one Claude begins after it.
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
      const run = runOf(held.state);
      // The first poll only says where the news begins: a run begun before it, after the ended one was read, is looked for.
      if (cursor.current === undefined && run && isOver(run))
        owed.current = true;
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
  const run = runOf(triage.state);
  return useShownPoller(
    active &&
      api.poll !== undefined &&
      (read.phase === "ready" || lost !== undefined),
    tick,
    run && isOver(run) && !lost ? TRIAGE_ENDED_POLL_MS : TRIAGE_POLL_MS,
  );
}
