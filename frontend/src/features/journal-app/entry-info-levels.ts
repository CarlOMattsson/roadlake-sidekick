import type { MemoryStatusRead } from "./memory-transport";

/**
 * The three levels of what happens to an entry, kept apart because each can stand in its own state at the same time:
 * where its original is kept (storage and sync), whether Sidekick's memory processes it, and who may read it (access).
 * Each level says only what the app can know: the entry's own fields, the phone's outbox, and get_memory_status. The
 * memory says nothing per entry beyond `memory_excluded`, so no level claims that this very entry is processed or waits.
 */

/** Where the original is: on the server, on the server with a change waiting in this phone's outbox, or only on the phone. */
export type StorageLevel = "server" | "serverChangeWaiting" | "phone";

/**
 * What the memory does with the entry, as far as it can be known:
 * - `afterSync`: the entry is only on the phone, so the memory cannot see it yet.
 * - `excluded`: the entry is kept out of memory (`memory_excluded`).
 * - `sourceOff`: the journal is off as a memory source.
 * - `paused`: the whole memory is paused.
 * - `serviceDown`: the memory's service does not answer (provider "off").
 * - `included`: the journal is on, nothing paused, and the entry is not kept out.
 * - `sourceOn`: the journal is on and nothing paused; the server did not say whether the entry is kept out.
 * - `notExcluded`: the memory's settings could not be read; the entry is not kept out.
 * - `loading`: the settings are being read.
 * - `unknown`: neither the settings nor the entry's own choice is known.
 */
export type MemoryLevel =
  | "afterSync"
  | "excluded"
  | "sourceOff"
  | "paused"
  | "serviceDown"
  | "included"
  | "sourceOn"
  | "notExcluded"
  | "loading"
  | "unknown";

/** Who may read the entry: only this phone (still in its outbox), or Claude and the connections that read the journal. */
export type AccessLevel = "phoneOnly" | "connections";

/** The read of get_memory_status: not offered, under way, failed, or answered. */
export type MemoryStatusState =
  | { phase: "none" | "loading" | "failed" }
  | { phase: "ready"; status: MemoryStatusRead };

export type EntryInfoLevels = {
  storage: StorageLevel;
  memory: MemoryLevel;
  access: AccessLevel;
};

/**
 * The entry's three levels. `queued`: "phone" while the entry exists only in the phone's outbox, true while a change to
 * it waits there, false otherwise (use-queued-records.ts). The entry's own choice comes before the settings, a source
 * that is off before a pause, and a pause (the owner's choice) before a service that does not answer.
 */
export function entryInfoLevels({
  queued,
  memoryExcluded,
  status,
}: {
  queued: boolean | "phone";
  memoryExcluded: boolean | undefined;
  status: MemoryStatusState;
}): EntryInfoLevels {
  if (queued === "phone")
    return { storage: "phone", memory: "afterSync", access: "phoneOnly" };
  return {
    storage: queued ? "serverChangeWaiting" : "server",
    memory: memoryLevel(memoryExcluded, status),
    access: "connections",
  };
}

function memoryLevel(
  memoryExcluded: boolean | undefined,
  status: MemoryStatusState,
): MemoryLevel {
  if (memoryExcluded === true) return "excluded";
  if (status.phase === "ready") {
    const { settings, provider } = status.status;
    if (!settings.journal) return "sourceOff";
    if (settings.paused) return "paused";
    if (provider === "off") return "serviceDown";
    return memoryExcluded === false ? "included" : "sourceOn";
  }
  if (status.phase === "loading") return "loading";
  return memoryExcluded === false ? "notExcluded" : "unknown";
}
