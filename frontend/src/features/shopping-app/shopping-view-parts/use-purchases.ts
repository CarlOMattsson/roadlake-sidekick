import { useCallback, useEffect, useRef, useState } from "react";
import {
  isConflict,
  isNoConnection,
  queuedPurchase,
  writeKey,
} from "../transport";
import type { ShoppingItem, ShoppingTransport } from "../transport";
import { useRowQueue } from "../../mcp-apps/ui/row-queue";
import type { ShoppingRead } from "./use-shopping-read";
import type { ShoppingWrites } from "./use-shopping-writes";
import type { RefusedPurchase } from "../../mcp-apps/room-types";
import { useRefusedPurchases } from "./use-refused-purchases";

const NONE_REFUSED: readonly RefusedPurchase[] = [];

type Params = {
  transport: ShoppingTransport;
  read: ShoppingRead;
  writes: ShoppingWrites;
  /** Called when a purchase reply was stored in `written`, also by a view that has since been replaced. */
  onWritten?: () => void;
};

/**
 * Buying and undoing a purchase: one write per row, queued per row, drawn at once (`wanted`) and held in
 * place with its Undo (`held`) until the server's reply replaces the row.
 *
 * Offline (the mobile app): a purchase that got no answer waits in the phone's outbox (`waiting`, item id → the state
 * that will be sent). The row keeps that state and says `waitingToSync` instead of going back. A new tap on it (its
 * ring, or the bar's Ångra) takes the purchase back out of the outbox before it is sent (`canTakeBack`), so nothing reaches
 * the server twice; where the phone cannot take it back the row takes no tap until the outbox has sent it. When the
 * outbox has run and the row has left it, the list is read again. What the outbox could not get through is read with it
 * (`refusals`, use-refused-purchases.ts).
 */
export function usePurchases({ transport, read, writes, onWritten }: Params) {
  const { written, detailNow, setDetail, setError, reload } = read;
  const { setConflict, setFailedWrite } = writes;
  // A purchase is a write of its own row, not of the whole list: a tap while the row's write runs
  // waits behind it (shown as `queued`), other rows are free. `wanted` is the state the user asked for, drawn
  // at once; the server's reply replaces it, a refusal takes it back.
  const rowQueue = useRowQueue();
  const [wanted, setWanted] = useState<Record<string, boolean>>({});
  // Items ticked off or back in this view, as each purchase write returned them (with the new version; `purchased` is
  // what the row's line says: "Bought" or "Not bought"). While the view's receipt bar shows, the row stays in its place
  // with that line (designsystem §3 Ångra); the bar carries its Ångra. They hold until the bar is empty (`releaseAll`)
  // or the list or page changes; a reload and other writes keep them.
  const [held, setHeld] = useState<Record<string, ShoppingItem>>({});
  const purchaseKeys = useRef(new Map<string, string>());
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});
  // The same, for the handlers: every change of `waiting` is made through it first.
  const waitingNow = useRef(waiting);
  // The ids whose waiting change this view saw queued as a purchase. A queued undo waits as "not bought", the same state
  // an item added offline waits in; only these ids tell the two apart, so a tap after a queued undo is a purchase again.
  const queuedHere = useRef(new Set<string>());
  // The ids whose purchase was taken back out of the outbox: never sent, so nothing is to be said of them later.
  const withdrawn = useRef(new Set<string>());
  const offline = transport.offline;
  const [entries, setEntries] = useState(NONE_REFUSED);
  const refusals = useRefusedPurchases({
    offline,
    entries,
    read,
    waiting,
    wanted,
    holding: Object.keys(held).length > 0,
  });
  /** The outbox as read; a row that has left it was sent (or refused), so the list is read again. */
  const applyOutbox = useCallback(
    (
      queued: ReadonlyMap<string, boolean>,
      refused: readonly RefusedPurchase[],
    ) => {
      const sent = Object.keys(waitingNow.current).some(
        (id) => !queued.has(id),
      );
      waitingNow.current = Object.fromEntries(queued);
      for (const id of queuedHere.current)
        if (!queued.has(id)) queuedHere.current.delete(id);
      setWaiting(waitingNow.current);
      setEntries(refused);
      if (sent) void reload();
    },
    [reload],
  );
  // Which read of the outbox is the newest: an older answer may predate a run of the outbox that a newer one has seen.
  const outboxRead = useRef(0);
  const supersedeReads = useCallback(() => {
    outboxRead.current++;
  }, []);
  const refreshOutbox = useCallback(async () => {
    if (!offline) return;
    const mine = ++outboxRead.current;
    const [queued, refused] = await Promise.all([
      offline.queuedPurchases(),
      offline.refusedPurchases?.() ?? NONE_REFUSED,
    ]);
    if (mine === outboxRead.current) applyOutbox(queued, refused);
  }, [offline, applyOutbox]);
  // The outbox is read at mount (it survives a restart of the app) and after every run of it.
  useEffect(() => {
    if (!offline) return;
    void refreshOutbox();
    const stop = offline.onQueueChanged(() => void refreshOutbox());
    return () => {
      supersedeReads();
      stop();
    };
  }, [offline, refreshOutbox, supersedeReads]);
  // A purchase whose delivery is unknown (no answer): the server may have applied it. The next write of the row
  // replays it with its own key first, so the row's state is known before that write is judged.
  const unsure = useRef(
    new Map<
      string,
      { base: ShoppingItem; buying: boolean; key: string; fingerprint: string }
    >(),
  );
  /**
   * Whether a tap on a row waiting in the outbox takes its purchase back: the phone can do it, and the row is a purchase
   * (a queued buy, a queued undo of one, or a change ticked in this view; an item added offline also waits, as not
   * bought, and is no purchase).
   */
  const canTakeBack = (id: string) =>
    Boolean(offline?.takeBackPurchase) &&
    (waitingNow.current[id] === true ||
      id in held ||
      (id in waitingNow.current && queuedHere.current.has(id)));
  /** Forgets every purchase of the list that was left (held rows, asked states, keys, unsure deliveries). */
  function resetPurchases() {
    setHeld({});
    setWanted({});
    written.clear();
    purchaseKeys.current.clear();
    unsure.current.clear();
  }
  // Buying or undoing a purchase is one write of that row, against the newest version this view knows
  // of the row. The row shows the asked state at once. A tap while the row's write runs waits behind it (`queued`);
  // other rows and the rest of the list stay free. The reply replaces the row, with no read of the list. A reply that
  // does not show the asked state is a failure ("Try again"), and a refusal puts the row back as it was.
  // The answer settles once the row's write has run (or was given up), for a caller that waits on it (the bar's Ångra).
  function togglePurchase(row: ShoppingItem): Promise<void> {
    const id = row.id;
    // A row waiting in the outbox is sent as it is, unless the tap takes it back: a purchase sent beside it would race
    // it with a version it does not know yet.
    if (id in waitingNow.current && !canTakeBack(id)) return Promise.resolve();
    const buying = !row.purchased;
    // A tap on a row that holds its Undo (Undo itself, or the ring of the row) takes the change back; any other tap
    // holds the row in its place with the line of what happened and its Undo.
    const undoing = id in held;
    setWanted((before) => ({ ...before, [id]: buying }));
    if (!undoing)
      setHeld((before) => ({ ...before, [id]: { ...row, purchased: buying } }));
    setConflict(null);
    setError(null);
    const settle = () => {
      if (rowQueue.pending(id) <= 1)
        setWanted((before) => {
          const rest = { ...before };
          delete rest[id];
          return rest;
        });
    };
    const back = () => {
      if (rowQueue.pending(id) <= 1 && !undoing)
        setHeld((before) => {
          const rest = { ...before };
          delete rest[id];
          return rest;
        });
    };
    // One purchase write with its key. A refusal that is not a conflict leaves delivery unknown: it is kept to replay.
    const send = async (
      row_: ShoppingItem,
      want: boolean,
      key: string,
      fingerprint: string,
      takesBack: boolean,
    ) => {
      let reply: { item: ShoppingItem };
      try {
        reply = await transport.purchase(row_, key);
      } catch (caught) {
        if (!isConflict(caught))
          unsure.current.set(id, {
            base: row_,
            buying: want,
            key,
            fingerprint,
          });
        throw caught;
      }
      unsure.current.delete(id);
      purchaseKeys.current.delete(fingerprint);
      const result = reply.item;
      if (result.purchased !== want) throw new Error("purchase not applied");
      written.set(id, result);
      onWritten?.();
      setFailedWrite(null);
      setDetail(
        (before) =>
          before && {
            ...before,
            items: before.items.map((entry) =>
              entry.id === id && result.version >= entry.version
                ? result
                : entry,
            ),
          },
      );
      // A row whose time ran out, or whose list was left, is not held again by a late reply.
      setHeld((before) => {
        if (!(id in before)) return before;
        const next = { ...before };
        if (takesBack) delete next[id];
        else next[id] = result;
        return next;
      });
    };
    return rowQueue.enqueue(id, async () => {
      // The purchase still waits in the outbox: either it leaves it and the row is the server's again (nothing is sent),
      // or the phone is sending it (or has tried) and the opposite purchase is queued behind it, so the server ends
      // in the asked state. The row then keeps waiting, with the state that will be sent last.
      if (id in waitingNow.current) {
        const taken = (await offline?.takeBackPurchase?.(id)) ?? "none";
        if (taken !== "none") {
          if (taken === "removed") {
            const rest = { ...waitingNow.current };
            delete rest[id];
            waitingNow.current = rest;
            queuedHere.current.delete(id);
            withdrawn.current.add(id);
            setWaiting(rest);
          }
          settle();
          if (undoing)
            setHeld((before) => {
              const next = { ...before };
              delete next[id];
              return next;
            });
          // What the outbox holds now is the truth: the row waits with the state it will end in, or it left the outbox.
          await refreshOutbox();
          return;
        }
        // Nothing could be queued (the phone is sending it and its queue is full or unwritable, or it has been sent
        // meanwhile). "Try again" taps again, then a plain purchase when the outbox has sent it meanwhile.
        settle();
        back();
        setFailedWrite(() => () => {
          const now = detailNow.current?.items.find((entry) => entry.id === id);
          void togglePurchase(now ? { ...now, purchased: !buying } : row);
        });
        setError({ rowId: id, sending: true });
        await refreshOutbox();
        return;
      }
      try {
        const replay = unsure.current.get(id);
        if (replay)
          await send(
            replay.base,
            replay.buying,
            replay.key,
            replay.fingerprint,
            false,
          );
        const known = detailNow.current?.items.find((entry) => entry.id === id);
        const own = written.get(id);
        const base =
          own && (!known || own.version >= known.version)
            ? own
            : (known ?? row);
        if (base.purchased === buying) {
          settle();
          return;
        }
        const fingerprint = JSON.stringify([
          "purchase",
          id,
          base.version,
          buying,
        ]);
        const key = purchaseKeys.current.get(fingerprint) ?? writeKey();
        purchaseKeys.current.set(fingerprint, key);
        await send(base, buying, key, fingerprint, undoing);
        settle();
      } catch (caught) {
        const queued = queuedPurchase(caught);
        if (queued) {
          // No answer, and the outbox now holds the write with its key: the row keeps the state that will be sent.
          unsure.current.delete(id);
          for (const fp of [...purchaseKeys.current.keys()])
            if (fp.includes(`"${id}"`)) purchaseKeys.current.delete(fp);
          waitingNow.current = {
            ...waitingNow.current,
            [id]: queued.purchased,
          };
          queuedHere.current.add(id);
          withdrawn.current.delete(id);
          setWaiting(waitingNow.current);
          settle();
          // The new purchase takes the place of one of this item that was refused before the tap.
          refusals.settle([id]);
          // The outbox may have run before this answer came (its change was handled first and did not know the row):
          // read what it holds now, so a row it already sent is not left waiting until the next run.
          await refreshOutbox();
          return;
        }
        settle();
        back();
        if (isConflict(caught)) {
          // The stored version moved on: the old write can never succeed. Read the list again; the next tap is new.
          unsure.current.delete(id);
          for (const fp of [...purchaseKeys.current.keys()])
            if (fp.includes(`"${id}"`)) purchaseKeys.current.delete(fp);
          setFailedWrite(null);
          setConflict({ rowId: id });
          await reload();
          return;
        }
        // "Try again" repeats this tap; the same version and state reuse the key of this attempt.
        setFailedWrite(() => () => togglePurchase(row));
        setError({ rowId: id, offline: isNoConnection(caught) || undefined });
      }
    });
  }
  /**
   * The receipt bar is empty again (its time ran out, or the list moved on): every held row goes where it belongs (the
   * open rows, or the `boughtCount` fold) in one step. While a run of ticks goes on, each tick's receipt replaces the
   * last and the bar stays, so no row moves under the thumb until the run is over.
   */
  const releaseAll = useCallback(() => {
    setHeld((before) => (Object.keys(before).length ? {} : before));
  }, []);
  return {
    rowQueue,
    wanted,
    waiting,
    held,
    setHeld,
    releaseAll,
    resetPurchases,
    togglePurchase,
    canTakeBack,
    withdrawn,
    refusals,
  };
}
