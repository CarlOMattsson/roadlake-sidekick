import { useEffect, useRef } from "react";

import type { useReceipt } from "../../mcp-apps/ui/receipt";
import type { ShoppingLabels } from "../labels";
import type { ShoppingRead } from "./use-shopping-read";

/**
 * Back on the network: purchases that waited on the phone (`waiting`, item id → the state that will be sent) have left
 * its outbox, and the list read after that (`items`, as the server holds them) shows what came of them. The receipt bar
 * says how many reached the list and names those that did not, so the owner need not remember what was ticked off
 * without a connection. A row that left the outbox and is no longer on the list is not counted, and nothing is said
 * while the list read is the phone's offline copy: a purchase taken back out of the outbox was never sent.
 */
export function useBackOnline(
  read: Pick<ShoppingRead, "detail" | "busy" | "copiedAt">,
  waiting: Readonly<Record<string, boolean>>,
  receipt: ReturnType<typeof useReceipt>,
  labels: ShoppingLabels,
) {
  const items = read.detail?.items;
  const { busy } = read;
  // The list on screen is the phone's offline copy.
  const offline = read.copiedAt !== null;
  const before = useRef(waiting);
  const left = useRef(new Map<string, boolean>());
  useEffect(() => {
    for (const [id, state] of Object.entries(before.current))
      if (!(id in waiting)) left.current.set(id, state);
    before.current = waiting;
  }, [waiting]);
  useEffect(() => {
    if (busy || !items || left.current.size === 0) return;
    if (offline) return void left.current.clear();
    let synced = 0;
    const missed: string[] = [];
    for (const [id, state] of left.current) {
      const item = items.find((row) => row.id === id);
      if (!item) continue;
      if (item.purchased === state) synced += 1;
      else missed.push(item.name);
    }
    left.current.clear();
    if (synced > 0 || missed.length > 0)
      receipt.show({ message: labels.backOnline(synced, missed) });
  }, [busy, items, offline, receipt, labels]);
}
