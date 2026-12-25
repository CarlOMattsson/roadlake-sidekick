import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  OfflineSupport,
  RefusedPurchase,
} from "../../mcp-apps/room-types";
import type { ShoppingRead } from "./use-shopping-read";

type Params = {
  offline: OfflineSupport | undefined;
  /** The refused purchases as the phone holds them, oldest first (use-purchases.ts reads them with the outbox). */
  entries: readonly RefusedPurchase[];
  read: Pick<ShoppingRead, "detail" | "busy" | "copiedAt">;
  waiting: Readonly<Record<string, boolean>>;
  wanted: Readonly<Record<string, boolean>>;
  /** Rows are held in place while the receipt bar shows (use-purchases.ts). */
  holding: boolean;
};

/**
 * The purchases the phone could not get through, by the item they belong to, until the owner has settled them. The item's
 * row tells of each (refused-notice.tsx); the phone keeps them, so they are there again after the app was closed. Of
 * several for one item only the newest is what the owner last asked for.
 *
 * One is settled, and forgotten on the phone (it shows until the phone no longer holds it), when the owner leaves the item as it is, ticks it again so that a new
 * purchase waits, or when the server's list shows the item in the state that was asked for. The phone's offline copy
 * proves nothing of the last kind.
 *
 * While rows are held no row starts to tell (the receipt bar says it), and a row that already tells goes on doing so:
 * either change would move the rows under the thumb that is ticking.
 */
export function useRefusedPurchases({
  offline,
  entries,
  read,
  waiting,
  wanted,
  holding,
}: Params) {
  const byItem = useMemo(() => {
    const items = new Map<string, RefusedPurchase[]>();
    for (const entry of entries)
      items.set(entry.itemId, [...(items.get(entry.itemId) ?? []), entry]);
    return items;
  }, [entries]);

  const settle = useCallback(
    (itemIds: readonly string[]) => {
      const keys = itemIds.flatMap((id) =>
        (byItem.get(id) ?? []).map((entry) => entry.key),
      );
      if (keys.length > 0) void offline?.forgetRefused?.(keys);
    },
    [byItem, offline],
  );

  const items = read.detail?.items;
  const fromServer = !read.busy && read.copiedAt === null;
  // What the list has answered is asked for once: a removal that failed would otherwise be tried again at every read.
  const answered = useRef(new Set<string>());
  useEffect(() => {
    if (!fromServer || !items) return;
    const done = items.filter((item) => {
      const last = byItem.get(item.id)?.at(-1);
      return (
        !(item.id in waiting) &&
        last?.purchased === item.purchased &&
        !answered.current.has(last.key)
      );
    });
    for (const item of done)
      answered.current.add(byItem.get(item.id)!.at(-1)!.key);
    settle(done.map((item) => item.id));
  }, [fromServer, items, waiting, byItem, settle]);

  // What the rows tell: not while a newer tick of the item is on its way or waits, nor where the item is as asked.
  const [telling, setTelling] = useState("");
  const refused: Record<string, RefusedPurchase> = {};
  for (const item of items ?? []) {
    const entry = byItem.get(item.id)?.at(-1);
    if (
      entry &&
      entry.purchased !== item.purchased &&
      !(item.id in waiting) &&
      !(item.id in wanted) &&
      (!holding || telling.split(" ").includes(item.id))
    )
      refused[item.id] = entry;
  }
  const tellingNow = Object.keys(refused).join(" ");
  if (tellingNow !== telling) setTelling(tellingNow);
  return { refused, byItem, settle };
}

/**
 * Tells the host which refused purchases the room on screen answers for: those of the items whose rows are drawn
 * (`rows`), also while a new tick of one is on its way. None while the room is hidden, or once it is gone.
 */
export function useRefusedShown(
  offline: OfflineSupport | undefined,
  active: boolean,
  { byItem }: ReturnType<typeof useRefusedPurchases>,
  rows: ReadonlySet<string>,
) {
  const drawn = [...byItem]
    .filter(([itemId]) => rows.has(itemId))
    .flatMap(([, entries]) => entries.map((entry) => entry.key));
  const keys = active ? drawn.join(" ") : "";
  const tell = offline?.refusedShown;
  useEffect(() => {
    if (!tell || keys === "") return undefined;
    tell(keys.split(" "));
    return () => tell([]);
  }, [tell, keys]);
}
