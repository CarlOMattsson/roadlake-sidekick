import { useEffect, useState } from "react";
import { ChevronRightIcon } from "../mcp-apps/ui/icons";
import { entryInfoLevels, type MemoryStatusState } from "./entry-info-levels";
import type { JournalLabels } from "./labels";
import type { MemoryTransport } from "./memory-transport";
import "./entry.css";

/** The two views of the Control room the information leads on to. */
export type ControlView = "memory" | "connections";

/**
 * Reads the memory's settings once, when the information is shown (the entry's ⋯ mounts it as it opens, so each
 * opening reads them anew). Without the read, or for an entry only on the phone, nothing is asked.
 */
function useMemoryStatus(
  read: MemoryTransport["memoryStatus"],
  wanted: boolean,
): MemoryStatusState {
  const [state, setState] = useState<MemoryStatusState>(
    read && wanted ? { phase: "loading" } : { phase: "none" },
  );
  useEffect(() => {
    if (!read || !wanted) return undefined;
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
  }, [read, wanted]);
  return state;
}

/**
 * "About this entry" at the foot of the entry's ⋯: the three levels apart, under their names. Storage and sync says
 * where the original is kept; Sidekick's memory says what the memory does with it, from the entry's own choice and the
 * memory's settings; Access says who may read it. A level says only what is known (entry-info-levels.ts). Where the
 * shell can open the Control room, the memory level leads on to its settings and the access level to Connections, each a
 * row the size of a menu entry. The entry view itself stays as it is.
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
  const status = useMemoryStatus(readMemoryStatus, queued !== "phone");
  const levels = entryInfoLevels({ queued, memoryExcluded, status });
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
      </dl>
    </div>
  );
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
