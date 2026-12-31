import { useCallback, useEffect, useRef } from "react";

import { maybeConnection } from "../../mcp-apps/ui/states";
import { heldPage, type TriageState } from "./triage-state";
import type { TriageTransport } from "./triage-transport";

/**
 * The text of the rows' Tasks (description, steps and Claude's passes): read when a row is opened or shown as an example
 * of a group. A read that got no answer is made again by itself once there is contact, so no row is left with a text that
 * could not be read when everything else works again.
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
  // Counts the times the review was read again whole: a read that fails after one began before the contact came back.
  const reread = useRef(0);
  const put = useCallback(
    (itemId: string, detail: TriageState["details"][string]) =>
      update((held) => ({
        ...held,
        details: { ...held.details, [itemId]: detail },
      })),
    [update],
  );

  const readDetail = useCallback(
    (itemId: string) => {
      const read = async (): Promise<void> => {
        const began = reread.current;
        try {
          const value = await latest().api.readItem(itemId);
          put(itemId, { phase: "ready", value });
        } catch (cause) {
          if (maybeConnection(cause) && began !== reread.current) return read();
          put(itemId, { phase: "failed", cause });
          // Told as any call without an answer, so the contact is looked for and the text then read again.
          if (maybeConnection(cause)) readFailed(cause);
        }
      };
      put(itemId, { phase: "reading" });
      void read();
    },
    [latest, put, readFailed],
  );

  /**
   * After a read of the review: the opened row's text again, with the old text standing until the new one is here, and
   * every text shown that could not be read. Not the opened row's when the row itself has news: then all of it waits for
   * the owner to ask for it.
   */
  const rereadDetails = useCallback(async () => {
    reread.current += 1;
    const { openId, group, details } = now();
    const newer = openId !== undefined && heldPage(now())?.newer[openId];
    const again = [
      ...new Set([openId, ...(group?.offer.example_item_ids ?? [])]),
    ].filter((id) => {
      const phase = id === undefined ? undefined : details[id]?.phase;
      return (
        phase === "failed" || (phase === "ready" && id === openId && !newer)
      );
    }) as string[];
    await Promise.all(
      again.map(async (id) => {
        try {
          const value = await latest().api.readItem(id);
          update((held) =>
            held.details[id] === undefined ||
            held.details[id].phase === "reading"
              ? held
              : {
                  ...held,
                  details: { ...held.details, [id]: { phase: "ready", value } },
                },
          );
        } catch (cause) {
          // An answer that this one text cannot be read is no reason to call the rest unread.
          if (details[id]?.phase === "ready" || maybeConnection(cause))
            throw cause;
        }
      }),
    );
  }, [latest, now, update]);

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
