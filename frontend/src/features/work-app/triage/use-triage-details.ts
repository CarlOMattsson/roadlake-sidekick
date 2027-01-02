import { useCallback, useEffect } from "react";

import { maybeConnection } from "../../mcp-apps/ui/states";
import { heldPage, runOf, type TriageState } from "./triage-state";
import type { TriageTransport } from "./triage-transport";

/**
 * The text of the rows' Tasks (description, steps and Claude's passes): read when a row is opened or shown as an example
 * of a group. A read that fails is the row's own: it is told there, with a way to ask again, and never closes the review.
 * One that got no answer is also made again by itself when the contact turns out to be there, or is back.
 */
export function useTriageDetails({
  state,
  now,
  latest,
  update,
  readFailed,
}: {
  state: TriageState;
  now: () => TriageState;
  latest: () => { api: TriageTransport };
  update: (change: (state: TriageState) => TriageState) => void;
  readFailed: (cause: unknown) => void;
}) {
  const put = useCallback(
    (itemId: string, detail: TriageState["details"][string]) =>
      update((held) => ({
        ...held,
        details: { ...held.details, [itemId]: detail },
      })),
    [update],
  );

  /** Reads a text already shown, or told as failed, again: what stands is left until the answer is here. */
  const readBehind = useCallback(
    (itemId: string) => {
      const before = now().details[itemId];
      // An answer that comes after the text has been asked for or dropped since is of no more use.
      const replace = (detail: TriageState["details"][string]) =>
        update((held) =>
          held.details[itemId] !== before
            ? held
            : { ...held, details: { ...held.details, [itemId]: detail } },
        );
      latest()
        .api.readItem(itemId)
        .then(
          (value) => replace({ phase: "ready", value }),
          (cause: unknown) => replace({ phase: "failed", cause }),
        );
    },
    [latest, now, update],
  );

  const readDetail = useCallback(
    (itemId: string) => {
      const read = async (): Promise<void> => {
        try {
          const value = await latest().api.readItem(itemId);
          put(itemId, { phase: "ready", value });
        } catch (cause) {
          put(itemId, { phase: "failed", cause });
          if (!maybeConnection(cause)) return;
          // No answer: either the contact is gone, or only this text got none. Reading the run tells which.
          try {
            await latest().api.readRun(runOf(now())?.id);
          } catch (lost) {
            readFailed(lost);
            return;
          }
          readBehind(itemId);
        }
      };
      put(itemId, { phase: "reading" });
      void read();
    },
    [latest, now, put, readBehind, readFailed],
  );

  /**
   * After a read of the review: the opened row's text again, with the old text standing until the new one is here, and
   * every text shown that could not be read. Not the opened row's when the row itself has news: then all of it waits for
   * the owner to ask for it. Nothing waits for these reads: a text that gets no answer holds up its own row only.
   */
  const rereadDetails = useCallback(() => {
    const { openId, group, details } = now();
    const newer = openId !== undefined && heldPage(now())?.newer[openId];
    for (const id of new Set([
      openId,
      ...(group?.offer.example_item_ids ?? []),
    ])) {
      if (id === undefined) continue;
      const phase = details[id]?.phase;
      if (phase === "failed" || (phase === "ready" && id === openId && !newer))
        readBehind(id);
    }
  }, [now, readBehind]);

  const { openId, group: look } = state;
  const lacksDetail = openId !== undefined && !state.details[openId];
  useEffect(() => {
    if (openId && lacksDetail) readDetail(openId);
  }, [openId, lacksDetail, readDetail]);

  // The examples of a group are read whole before it can be approved.
  useEffect(() => {
    for (const id of look?.offer.example_item_ids ?? [])
      if (!now().details[id]) readDetail(id);
  }, [look, now, readDetail]);

  return { readDetail, rereadDetails };
}
