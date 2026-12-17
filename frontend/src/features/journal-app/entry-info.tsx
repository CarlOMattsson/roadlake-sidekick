import { useEffect, useState } from "react";
import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import {
  entryInfoLevels,
  entryNext,
  type EntryNext,
  type MemoryStatusState,
} from "./entry-info-levels";
import type { JournalLabels } from "./labels";
import type { MemoryTransport } from "./memory-transport";
import "./entry.css";

/** The two views of the Control room the information leads on to. */
export type ControlView = "memory" | "connections";

/**
 * Reads the memory's settings once, when the information is shown (the entry's ⋯ mounts it as it opens, so each
 * opening reads them anew). Without the read nothing is asked. An entry only on the phone asks too: the settings say what
 * the memory will do once it arrives, and a read that fails offline leaves that unsaid.
 */
function useMemoryStatus(
  read: MemoryTransport["memoryStatus"],
): MemoryStatusState {
  const [state, setState] = useState<MemoryStatusState>(
    read ? { phase: "loading" } : { phase: "none" },
  );
  useEffect(() => {
    if (!read) return undefined;
    let current = true;
    void Promise.resolve()
      .then(() => read())
      .then((status): MemoryStatusState => ({ phase: "ready", status }))
      .catch((): MemoryStatusState => ({ phase: "failed" }))
      .then((value) => {
        if (current) setState(value);
      });
    return () => {
      current = false;
    };
  }, [read]);
  return state;
}

/**
 * "About this entry" at the foot of the entry's ⋯: the three levels apart, under their names. Storage and sync says
 * where the original is kept; Sidekick's memory says what the memory does with it, from the entry's own choice and the
 * memory's settings; Access says who may read it. Last, and only where one is known, Next says what comes on its own:
 * the send once there is a network, what the memory then does, and what would lose the send on the way. A level says
 * only what is known (entry-info-levels.ts). Where the shell can open the Control room, the memory level leads on to its
 * settings and the access level to Connections, each a row the size of a menu entry. The entry view itself stays as it
 * is.
 */
export function EntryInfo({
  labels: t,
  queued,
  memoryExcluded,
  readMemoryStatus,
  onOpenControl,
}: {
  labels: JournalLabels;
  /** "phone": only in the phone's outbox; true: a change to it waits there; false: neither. */
  queued: boolean | "phone";
  /** The entry's own memory choice, as the server answered it; undefined when it did not say. */
  memoryExcluded?: boolean;
  readMemoryStatus?: MemoryTransport["memoryStatus"];
  /** Opens a view of the Control room; absent where the shell cannot (no links are drawn). */
  onOpenControl?: (view: ControlView) => void;
}) {
  const status = useMemoryStatus(readMemoryStatus);
  const levels = entryInfoLevels({ queued, memoryExcluded, status });
  const next = entryNext({ queued, memoryExcluded, status });
  const links = onOpenControl && levels.access === "connections";
  return (
    <div className="journal-entry-info">
      <p className="journal-entry-info__head">{t.entryInfo}</p>
      <dl className="journal-entry-info__levels">
        <div>
          <dt>{t.entryInfoStorage}</dt>
          <dd>{t.entryStorage[levels.storage]}</dd>
        </div>
        <div>
          <dt>{t.entryInfoMemory}</dt>
          <dd aria-live="polite">
            {levels.memory === "loading"
              ? t.loading
              : t.entryMemory[levels.memory]}
          </dd>
          {links && (
            <dd>
              <InfoLink
                text={t.entryMemorySettings}
                onClick={() => onOpenControl("memory")}
              />
            </dd>
          )}
        </div>
        <div>
          <dt>{t.entryInfoAccess}</dt>
          <dd>{t.entryAccess[levels.access]}</dd>
          {links && (
            <dd>
              <InfoLink
                text={t.entryConnections}
                onClick={() => onOpenControl("connections")}
              />
            </dd>
          )}
        </div>
        {next && (
          <div>
            <dt>{t.entryInfoNext}</dt>
            <dd aria-live="polite">{nextStatement(t, next)}</dd>
            {next.send && (
              <dd className="journal-entry-info__loss">
                {t.entryNextLoss[next.send]}
              </dd>
            )}
          </div>
        )}
      </dl>
    </div>
  );
}

/** The next step as one statement: the send, then what the memory does. What would lose the send stands apart. */
function nextStatement(t: JournalLabels, next: EntryNext): string {
  return [
    next.send && t.entryNextSend[next.send],
    next.memory && t.entryNextMemory[next.memory],
  ]
    .filter(Boolean)
    .join(" ");
}

/** A way on from the information: the name and a chevron, a full row tall enough to press. */
function InfoLink({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="journal-entry-info__link"
      onClick={onClick}
    >
      {text}
      <ChevronRightIcon />
    </button>
  );
}
