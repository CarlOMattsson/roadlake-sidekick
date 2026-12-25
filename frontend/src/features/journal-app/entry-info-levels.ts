import type { MemoryStatusRead } from "./memory-transport";

/**
 * The three levels of what happens to an entry, kept apart because each can stand in its own state at the same time:
 * where its original is kept (storage and sync), whether Sidekick's memory processes it, and who may read it (access).
 * Each level says only what the app can know: the entry's own fields, the phone's outbox, and get_memory_status. The
 * memory says nothing per entry beyond `memory_excluded`, so no level claims that this very entry is processed or waits.
 * A fourth statement, the next step (entryNext), says what comes on its own once the network returns or the memory's
 * state changes, and only where that is known.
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
    // An entry kept out is never processed, so nothing is promised for after the send.
    return {
      storage: "phone",
      memory: memoryExcluded === true ? "excluded" : "afterSync",
      access: "phoneOnly",
    };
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

/** What the phone's outbox sends once there is a network: the new entry, or a change to one already on the server. */
export type NextSend = "entry" | "change";

/**
 * What the memory does next, from the entry's own choice and the memory's settings. After a send:
 * - `processed`: the journal is on and nothing paused, so the memory processes what arrives.
 * - `waitsForResume`: memory is paused; what arrives is processed once the owner resumes it.
 * - `sourceOff`: the journal is off as a source; what arrives is not processed.
 * For an entry already on the server, only where the owner's next choice changes it:
 * - `onResume`: memory is paused; resuming it processes the entry unless that has already happened.
 * - `onSourceOn`: the journal is off as a source; turning it on processes the entry.
 * - `keptOutOnResume`, `keptOutOnSourceOn`: the entry is kept out, and stays out through that choice.
 * A memory service that is off says nothing of what comes next: whether it returns is the server's setup, not a state
 * the app can see change.
 */
export type NextMemory =
  | "processed"
  | "waitsForResume"
  | "sourceOff"
  | "onResume"
  | "onSourceOn"
  | "keptOutOnResume"
  | "keptOutOnSourceOn";

/**
 * The entry's next automatic step, told only where one is known to come: the outbox's send, then what the memory does.
 * A send also carries the outbox's one loss: the phone empties its outbox when it is disconnected or its access is
 * revoked, so what waits there then never reaches the server.
 */
export type EntryNext = { send: NextSend | null; memory: NextMemory | null };

/**
 * The entry's next step, or null when nothing is known to come. Follows the memory's reconcile pass: a paused memory or
 * a journal switched off sends nothing new, and resuming or switching on brings every entry not kept out in line, while
 * an entry kept out stays out. Settings not (yet) read say nothing of the memory.
 */
export function entryNext({
  queued,
  memoryExcluded,
  status,
}: {
  queued: boolean | "phone";
  memoryExcluded: boolean | undefined;
  status: MemoryStatusState;
}): EntryNext | null {
  const send: NextSend | null =
    queued === "phone" ? "entry" : queued ? "change" : null;
  const memory = nextMemory(send !== null, memoryExcluded, status);
  return send || memory ? { send, memory } : null;
}

function nextMemory(
  sent: boolean,
  memoryExcluded: boolean | undefined,
  status: MemoryStatusState,
): NextMemory | null {
  if (status.phase !== "ready") return null;
  const { settings, provider } = status.status;
  if (memoryExcluded === true) {
    if (sent) return null;
    if (!settings.journal) return "keptOutOnSourceOn";
    return settings.paused ? "keptOutOnResume" : null;
  }
  if (!settings.journal) return sent ? "sourceOff" : "onSourceOn";
  if (settings.paused) return sent ? "waitsForResume" : "onResume";
  if (provider === "off") return null;
  return sent ? "processed" : null;
}
