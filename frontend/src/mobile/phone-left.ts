/**
 * What this phone holds that the server may not have (LeftHere), by kind and count and never its content: the phone's
 * queues (`leftOnPhone`), and what the page keeps for itself in the phone's encrypted store, the drafts that are never
 * sent and the writes whose answer never came, and what the health plugin has not got through. Text there that cannot be
 * read is told by the phone as `damaged`. It is read before the owner switches phones or disconnects this one.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

import { journalDraftCount } from "@/features/journal-app/draft-store";
import { unsentPhotoCount } from "@/features/journal-app/photo-transport";
import type { KeptSlot } from "@/features/mcp-apps/kept-text";
import { useRead, type Read } from "@/features/mcp-apps/ui/use-read";
import { openWriteCount } from "@/features/mcp-apps/uncertain-writes";
import { planDraftCount } from "@/features/work-app/ai/plan-draft";
import type { SidekickHealthPlugin } from "./health-native";
import type { LeftOnPhone, SidekickNativePlugin } from "./sidekick-native";

export type LeftNative = Pick<
  SidekickNativePlugin,
  "leftOnPhone" | "readText" | "addListener"
>;

/** The phone's health plugin, for what it has not got through. Absent (a browser): there is none. */
export type LeftHealth = Pick<SidekickHealthPlugin, "status" | "refresh">;
export const LeftHealthContext = createContext<LeftHealth | undefined>(
  undefined,
);

export type LeftHere = LeftOnPhone & {
  journalDrafts: number;
  journalPhotos: number;
  planDrafts: number;
  /** Writes that were sent and got no answer, so the server may have them or not: new entries, and decisions on replies. */
  openEntries: number;
  openDecisions: number;
  /** Days and answers about health that wait to be sent. The days can be read again on another phone, the answers not. */
  healthWaiting: number;
  /** What was stopped or deleted under Hälsa and the server has not confirmed: until then it still has it. */
  healthDeleting: number;
};

const sum = (counts: Partial<Record<string, number>>) =>
  Object.values(counts).reduce<number>((all, n) => all + (n ?? 0), 0);

/** How many changes are lost if the phone is cleared now: what waits, what was not sent and the drafts. */
export function unsentCount(left: LeftHere): number {
  return (
    sum(left.waiting) +
    sum(left.failed) +
    left.journalDrafts +
    left.journalPhotos +
    left.planDrafts
  );
}

/** How many writes were sent and got no answer: the server may have them or not. */
export function unansweredCount(left: LeftHere): number {
  return left.openEntries + left.openDecisions;
}

/** What would be lost, or may be, by what it is: each kind of queued change, the drafts and the unanswered writes. */
export function countsByKind(left: LeftHere): Record<string, number> {
  const counts: Record<string, number> = {
    journalDrafts: left.journalDrafts,
    journalPhotos: left.journalPhotos,
    planDrafts: left.planDrafts,
    openEntries: left.openEntries,
    openDecisions: left.openDecisions,
    healthWaiting: left.healthWaiting,
    healthDeleting: left.healthDeleting,
  };
  for (const queue of [left.waiting, left.failed])
    for (const [kind, count] of Object.entries(queue))
      counts[kind] = (counts[kind] ?? 0) + count;
  return counts;
}

/** Whether the server lacks something about health, or has yet to delete something. */
export function healthLeft(left: LeftHere): boolean {
  return left.healthWaiting + left.healthDeleting > 0;
}

/** Whether anything is known not to have arrived, or not known to have. */
export function hasOpen(left: LeftHere): boolean {
  return (
    unsentCount(left) + unansweredCount(left) + left.lostTaps > 0 ||
    healthLeft(left)
  );
}

/**
 * Reads all of it, or rejects when any part cannot be read: what is not known is never told as nothing. The page's own
 * state is counted both in its memory and in the phone's store, whichever holds more: memory is ahead of the store for a
 * moment after a change, and empty until the room that owns it has been opened.
 */
export async function readLeft(
  native: LeftNative,
  health: LeftHealth | undefined,
): Promise<LeftHere> {
  if (!native.leftOnPhone) throw new Error("unavailable");
  const kept = async (slot: KeptSlot) =>
    native.readText ? (await native.readText({ slot })).text : undefined;
  const [queues, journal, plans, writes, body] = await Promise.all([
    native.leftOnPhone(),
    kept("journal-drafts"),
    kept("plan-drafts"),
    kept("uncertain-writes"),
    health?.status(),
  ]);
  return {
    ...queues,
    journalDrafts: journalDraftCount(journal),
    journalPhotos: unsentPhotoCount(),
    planDrafts: planDraftCount(plans),
    openEntries: openWriteCount("write_journal_entry", writes),
    openDecisions: openWriteCount("decide_communication_draft", writes),
    healthWaiting: body?.waiting ?? 0,
    healthDeleting: body?.deleting.length ?? 0,
  };
}

/**
 * `readLeft`, read again after every run of the phone's outbox and when `refreshKey` changes; then a read on demand, and a
 * way to put in what the caller has just read itself.
 */
export function useLeft(
  native: LeftNative,
  refreshKey = 0,
): [Read<LeftHere>, () => void, (value: LeftHere) => void] {
  const health = useContext(LeftHealthContext);
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    const handle = native.addListener("queueChanged", again);
    return () => {
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }, [native, again]);
  const read = useCallback(() => readLeft(native, health), [native, health]);
  // Both counters only count up, so the sum changes whenever either does.
  const [left, , replace] = useRead(read, refreshKey + tick);
  return [left, again, replace];
}
