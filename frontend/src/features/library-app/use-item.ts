import { useCallback, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import { useRead, type Read } from "../mcp-apps/ui/use-read";
import type { LibraryItemResult, LibraryRow } from "./contract";
import { isStale, type ItemChange, type LibraryTransport } from "./transport";

/** Why the line under the controls speaks: a write that failed, or a version someone else had moved on from. */
export type ChangeNotice = "failed" | "changed" | undefined;

/**
 * The owner's one-tap changes of a source (its reading step, "Läs härnäst"). The tap is drawn at once and goes back
 * when the write fails; the answer's own record is then what `onSaved` gets. One write at a time; a retry of the same
 * change at the same version reuses its key. A version that has moved on calls `onStale`, so the caller reads again.
 */
export function useItemChange(
  api: LibraryTransport,
  item: LibraryRow | undefined,
  onSaved: (item: LibraryRow) => void,
  onStale?: () => void,
) {
  const [pending, setPending] = useState<ItemChange>();
  const [notice, setNotice] = useState<ChangeNotice>();
  const key = useRef<PendingKey | undefined>(undefined);

  /** Resolves true once the server has the change, false when it was not sent or did not land. */
  function change(changes: ItemChange): Promise<boolean> {
    if (!item || pending) return Promise.resolve(false);
    key.current = keyFor(
      key.current,
      JSON.stringify([item.id, item.version, changes]),
    );
    setPending(changes);
    setNotice(undefined);
    return api
      .update(item.id, item.version, changes, key.current.key)
      .then(
        (result) => {
          onSaved({ ...item, ...result.item });
          return true;
        },
        (error: unknown) => {
          const stale = isStale(error) && onStale !== undefined;
          setNotice(stale ? "changed" : "failed");
          if (stale) onStale();
          return false;
        },
      )
      .finally(() => setPending(undefined));
  }

  return {
    /** The source as the owner's tap left it. */
    shown: item && {
      ...item,
      ...(pending?.reading_state && { reading_state: pending.reading_state }),
      ...(pending?.read_next !== undefined && { read_next: pending.read_next }),
    },
    busy: pending !== undefined,
    notice,
    change,
  };
}

/** One source with its text, read part by part. */
export type ItemState = {
  read: Read<LibraryItemResult>;
  retry: () => void;
  /** Reads the source again in place. */
  reload: () => void;
  replace: (item: LibraryRow) => void;
  /** The text read so far, or what was captured when Claude has not tidied it; undefined when there is none. */
  text: string | undefined;
  /** More of the text waits on the server; `more` says how the last ask for it went. */
  hasMore: boolean;
  more: "idle" | "busy" | "failed";
  readOn: () => void;
};

/** The part of the text a result carries: the tidied text, or else the capture. */
function partOf(
  result: LibraryItemResult | undefined,
): { text: string; next: number | null } | undefined {
  if (result?.body)
    return { text: result.body.markdown, next: result.body.next_offset };
  if (result?.capture)
    return { text: result.capture.text, next: result.capture.next_offset };
  return undefined;
}

export function useItem(
  api: LibraryTransport,
  id: string,
  refreshKey: number | undefined,
  initial?: LibraryItemResult,
): ItemState {
  // A result without the text (a save's answer, Claude's read of the summary) is read again for it.
  const whole = partOf(initial) ? initial : undefined;
  const [tick, setTick] = useState(0);
  const read = useCallback(() => api.item(id), [api, id]);
  const [state, retry, replaceResult] = useRead(
    read,
    (refreshKey ?? 0) + tick,
    whole,
  );
  const value = state.phase === "ready" ? state.value : undefined;
  const body = partOf(value);
  // The parts after the first belong to the text they followed: a source whose text changed starts over.
  const [tail, setTail] = useState<{
    of: string;
    text: string;
    next: number | null;
  }>();
  const [more, setMore] = useState<ItemState["more"]>("idle");
  const after = body && tail?.of === body.text ? tail : undefined;
  const next = after ? after.next : (body?.next ?? null);

  function readOn() {
    if (!body || next === null || more === "busy") return;
    setMore("busy");
    api.item(id, next).then(
      (result) => {
        const part = partOf(result);
        setTail({
          of: body.text,
          text: (after?.text ?? "") + (part?.text ?? ""),
          next: part?.next ?? null,
        });
        setMore("idle");
      },
      () => setMore("failed"),
    );
  }

  return {
    read: state,
    retry,
    reload: () => setTick((count) => count + 1),
    replace: (item) => value && replaceResult({ ...value, item }),
    text: body && body.text + (after?.text ?? ""),
    hasMore: next !== null,
    more,
    readOn,
  };
}
