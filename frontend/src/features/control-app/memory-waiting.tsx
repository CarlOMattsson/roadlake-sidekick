import type { ControlLabels } from "./labels";
import { NotebookIcon } from "../mcp-apps/ui/icons";
import {
  DOMAIN_KIND,
  MEMORY_DOMAINS,
  type MemoryDomain,
  type MemoryStatus,
} from "./transport";

/** What waits for a source that is on: the domain and how many of its records. */
export type WaitingCount = { domain: MemoryDomain; count: number };

/**
 * What resuming will send, per source that is on, from get_memory_status: each source's `pending` records. A source
 * that is off is left out, since nothing of it is processed. The server says nothing per record and nothing about
 * when a record started to wait, so only the counts are known.
 */
export function waitingCounts(status: MemoryStatus): WaitingCount[] {
  return MEMORY_DOMAINS.flatMap((domain) => {
    if (!status.settings[domain]) return [];
    const source = status.sources.find(
      (row) => row.kind === DOMAIN_KIND[domain],
    );
    return source && source.pending > 0
      ? [{ domain, count: source.pending }]
      : [];
  });
}

/**
 * Before "Resume memory": what will be processed, per kind, or that nothing waits. On a host with an outbox (the
 * phone) it says the count is the server's, so what is still on the phone comes on top. When entries wait and the card
 * can open other rooms, "Open Journal" leads to where an entry is kept out of memory (its menu), before the resume.
 * The inline card without that way (`brief`) says in a line where to do it.
 */
export function MemoryWaiting({
  status,
  labels,
  outbox,
  onOpenJournal,
  brief = false,
}: {
  status: MemoryStatus;
  labels: ControlLabels;
  /** The host keeps writes on the device until they are sent. */
  outbox: boolean;
  onOpenJournal: (() => void) | undefined;
  /** The inline card. */
  brief?: boolean;
}) {
  const waiting = waitingCounts(status);
  const journal = waiting.some((row) => row.domain === "journal");
  return (
    <div className="control-waiting">
      {waiting.length > 0 ? (
        <>
          <h3 className="control-waiting-title">{labels.waitingTitle}</h3>
          <p className="control-waiting-count">
            {labels.waitingCount(waiting)}
          </p>
        </>
      ) : (
        <p className="control-waiting-count">{labels.waitingNone}</p>
      )}
      {outbox ? <p className="control-explain">{labels.waitingScope}</p> : null}
      {journal && onOpenJournal ? (
        <>
          <button
            type="button"
            className="sk-action-row control-waiting-open"
            onClick={onOpenJournal}
          >
            <NotebookIcon />
            {labels.waitingOpenJournal}
          </button>
          <p className="control-explain control-pause-note">
            {labels.waitingExclude}
          </p>
        </>
      ) : journal && brief ? (
        <p className="control-explain">{labels.waitingExcludeThere}</p>
      ) : null}
    </div>
  );
}
