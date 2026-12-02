import { useCallback, useEffect, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { useRead, type Read } from "../../mcp-apps/ui/use-read";
import {
  MAX_CHANGES_PER_CALL,
  boardOf,
  changeSignature,
  type PrioritiesBoard,
  type PriorityChange,
  type PriorityHistoryEntry,
  type PriorityTier,
} from "./model";
import {
  isConflict,
  isTierFull,
  refusalOf,
  type PrioritiesTransport,
  type RefusalReason,
} from "./transport";

/**
 * Why the last write did not land: the board moved on, a tier was full, the server refused it for a reason the card
 * names (a contact into Inte nu, a link that is gone), or the write failed.
 */
export type BoardProblem =
  | { kind: "conflict" }
  | { kind: "full"; tier: PriorityTier; at: string }
  | { kind: "refused"; reason: RefusalReason; at: string }
  | { kind: "failed"; at: string; retry: () => void };

/**
 * The board the card shows and its writes. It reads get_priorities (or starts from the result that opened the card), and
 * every tap sends one change to set_priorities against the version shown, with one idempotency key per action: the
 * same action sent again (Försök igen) reuses its key, so the server replays instead of writing twice. The answer is
 * the board as the server holds it now and replaces the one shown. A stale version reads the board again in place and
 * says so (the conflict view shows the current board); a full tier reads it again too, as do ⋯ Uppdatera and a new
 * `refreshKey`. While a write runs the card takes no other change. `at` names where the write was started (an entry
 * id, `add:<tier>`, `confirm`, `restore:<id>`), so the card holds that control and puts a failure under it.
 */
export function usePrioritiesBoard({
  api,
  initial,
  refreshKey = 0,
  onChanged,
}: {
  api: PrioritiesTransport;
  initial?: PrioritiesBoard;
  refreshKey?: number;
  /** After a write landed: the board as it is now (the card tells the host model the new version). */
  onChanged?: (board: PrioritiesBoard) => void;
}) {
  const [state, retryRead, replace] = useRead(api.read, 0, initial);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<BoardProblem | undefined>(undefined);
  const [history, setHistory] = useState<
    Read<PriorityHistoryEntry[]> | undefined
  >(undefined);
  const pending = useRef<PendingKey | undefined>(undefined);
  const busyRef = useRef(false);
  const board = state.phase === "ready" ? state.value : undefined;
  // The board shown now, for a write started from an older render (a receipt's Ångra, a retry), and whether
  // Tidigare is open, so a write reads it again.
  const latest = useRef(board);
  const historyOpen = useRef(false);
  useEffect(() => {
    latest.current = board;
    historyOpen.current = history !== undefined;
  });

  const loadHistory = useCallback(() => {
    setHistory({ phase: "reading" });
    api.history().then(
      (read) => {
        replace(boardOf(read));
        setHistory({ phase: "ready", value: read.history ?? [] });
      },
      (cause: unknown) => setHistory({ phase: "failed", cause }),
    );
  }, [api, replace]);

  /** Reads the board again and keeps the one shown until the answer comes (never a skeleton). */
  const reread = useCallback(() => {
    if (historyOpen.current) {
      loadHistory();
      return;
    }
    api.read().then(replace, () => undefined);
  }, [api, replace, loadHistory]);

  const refresh = useCallback(() => {
    setProblem(undefined);
    reread();
  }, [reread]);

  const seen = useRef(refreshKey);
  useEffect(() => {
    if (seen.current === refreshKey) return;
    seen.current = refreshKey;
    reread();
  }, [refreshKey, reread]);

  // The send of the newest render, for a retry of a write that failed in an older one.
  const sendRef = useRef<
    | ((
        changes: PriorityChange[],
        at: string,
        tier?: PriorityTier,
      ) => Promise<boolean>)
    | undefined
  >(undefined);
  /**
   * Sends up to MAX_CHANGES_PER_CALL changes in one call against the version shown. Resolves true when the server took
   * them; the card closes its field then. A second send while one runs is dropped.
   */
  const send = useCallback(
    (
      changes: PriorityChange[],
      at: string,
      tier?: PriorityTier,
    ): Promise<boolean> => {
      const write = api.write;
      const shown = latest.current;
      if (!write || !shown || busyRef.current || changes.length === 0)
        return Promise.resolve(false);
      const batch = changes.slice(0, MAX_CHANGES_PER_CALL);
      pending.current = keyFor(
        pending.current,
        changeSignature(shown.version, batch),
      );
      const args = {
        expected_version: shown.version,
        idempotency_key: pending.current.key,
        changes: batch,
      };
      busyRef.current = true;
      setBusy(at);
      setProblem(undefined);
      return write(args)
        .then(
          (result) => {
            const next = boardOf(result);
            replace(next);
            pending.current = undefined;
            onChanged?.(next);
            if (historyOpen.current) loadHistory();
            return true;
          },
          (cause: unknown) => {
            if (isConflict(cause)) {
              setProblem({ kind: "conflict" });
              reread();
            } else if (isTierFull(cause) && tier) {
              setProblem({ kind: "full", tier, at });
              reread();
            } else if (refusalOf(cause)) {
              setProblem({ kind: "refused", reason: refusalOf(cause)!, at });
              reread();
            } else
              setProblem({
                kind: "failed",
                at,
                retry: () => void sendRef.current?.(batch, at, tier),
              });
            return false;
          },
        )
        .finally(() => {
          busyRef.current = false;
          setBusy(undefined);
        });
    },
    [api, replace, onChanged, loadHistory, reread],
  );

  useEffect(() => {
    sendRef.current = send;
  });

  return {
    state,
    board,
    busy,
    problem,
    history,
    canWrite: Boolean(api.write),
    send,
    refresh,
    retryRead,
    loadHistory,
    closeHistory: () => setHistory(undefined),
  };
}

export type PrioritiesBoardState = ReturnType<typeof usePrioritiesBoard>;
