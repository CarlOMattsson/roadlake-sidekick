import { useRef, useState } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { withId, withoutId } from "./sets";

/**
 * The home view's writes of one record at a time: `busy` holds the records with a write under way (a second press waits
 * for the first), and a press that failed keeps its idempotency key, so the same press again replays it.
 */
export function useRecordWrites() {
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const keys = useRef(new Map<string, PendingKey>());
  const running = useRef(new Set<string>());

  /**
   * One write of the record `id`: `send` is the tool call; the signature keeps its key across a retry of the same
   * press. Resolves once `done` or `fail` has run.
   */
  const write = <Reply>(
    id: string,
    signature: string,
    send: (key: string) => Promise<Reply>,
    done: (reply: Reply) => void,
    fail: (cause: unknown) => void,
  ): Promise<void> => {
    if (running.current.has(id)) return Promise.resolve();
    const pending = keyFor(keys.current.get(signature), signature);
    keys.current.set(signature, pending);
    running.current.add(id);
    setBusy((now) => withId(now, id));
    return send(pending.key).then(
      (reply) => {
        running.current.delete(id);
        keys.current.delete(signature);
        setBusy((now) => withoutId(now, id));
        done(reply);
      },
      (cause: unknown) => {
        running.current.delete(id);
        setBusy((now) => withoutId(now, id));
        fail(cause);
      },
    );
  };
  return { busy, write };
}
