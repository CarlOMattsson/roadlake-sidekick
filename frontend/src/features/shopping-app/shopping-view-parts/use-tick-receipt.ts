import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { ReceiptState } from "../../mcp-apps/ui/receipt";
import { useTapGuard } from "../../mcp-apps/tap-guard";
import type { ShoppingLabels } from "../labels";
import type { ShoppingItem } from "../transport";
import type { usePurchases } from "./use-purchases";
import { useShiftedRows } from "./use-shifted-rows";

/**
 * The name of the ring of the row next to the held row that has focus (the one after it, else the one before it that is
 * not held itself), or undefined when focus is not in a held row. Read before the held rows leave: the row that has
 * focus goes under the Köpta fold with its ring, and focus would fall on the page.
 */
function neighbourRing(): string | undefined {
  const active = document.activeElement;
  const row =
    active instanceof HTMLElement
      ? active.closest<HTMLElement>(".shopping-held-item")
      : null;
  if (!row) return undefined;
  for (const near of [row.nextElementSibling, row.previousElementSibling]) {
    if (near?.classList.contains("shopping-held-item")) continue;
    const label = near
      ?.querySelector(".shopping-ring")
      ?.getAttribute("aria-label");
    if (label) return label;
  }
  return undefined;
}

/** Puts focus on the ring called `label` once the rows have moved, unless the user has moved it meanwhile. */
function focusRing(label: string) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    for (const ring of document.querySelectorAll<HTMLElement>(
      "button.shopping-ring",
    ))
      if (ring.getAttribute("aria-label") === label) {
        ring.focus({ preventScroll: true });
        return;
      }
  });
}

type Params = {
  labels: ShoppingLabels;
  receipt: ReceiptState;
  purchases: ReturnType<typeof usePurchases>;
  /** The items as drawn now (asked purchases included). */
  items: ShoppingItem[];
  /** The rows' buttons as drawn, by item id. */
  rows: RefObject<Record<string, HTMLElement | null>>;
  /** When the phone's offline copy on screen was read, or null for the server's list: its note stands over the rows. */
  copiedAt: number | null;
  error: { rowId: string | null } | null;
  conflict: { rowId: string | null } | null;
};

/**
 * A tick of the ring, confirmed in the view's receipt bar (designsystem §3 Ångra): the row shows its new state in its
 * place, and the bar says what happened with Ångra. The held rows stay where they are while the bar shows (a run of
 * ticks replaces one receipt with the next) and all go where they belong together once it is empty, so nothing moves
 * under the thumb while ticking. When the bar empties the held rows go where they belong, and the rows below slide up:
 * a tap in the next moment was aimed at what stood there before (or is the second half of a double tap) and ticks
 * nothing (`useTapGuard`). A refused tick takes its receipt back. Answers the row's `onToggle`.
 */
export function useTickReceipt({
  labels: t,
  receipt,
  purchases,
  items,
  rows,
  copiedAt,
  error,
  conflict,
}: Params) {
  const { held, waiting, togglePurchase, releaseAll, canTakeBack } = purchases;
  const { refused } = purchases.refusals;
  const shown = receipt.current;
  const guard = useTapGuard();
  useShiftedRows(guard, rows, [
    items,
    held,
    waiting,
    copiedAt,
    Object.keys(refused).join(" "),
  ]);
  const heldNow = useRef(held);
  useEffect(() => {
    heldNow.current = held;
  });
  useEffect(() => {
    if (shown) return;
    // Rows that were held go to their places now: the list moves under the thumb.
    const anyHeld = Object.keys(heldNow.current).length > 0;
    if (anyHeld) guard.shifted();
    // Focus that stood on a held row's ring goes to the next row's ring, not to the page.
    const next = anyHeld ? neighbourRing() : undefined;
    releaseAll();
    if (next) focusRing(next);
  }, [shown, releaseAll, guard]);
  // The bar's Ångra runs long after the tap that showed it: it ticks the row as it is drawn then, with the newest
  // purchase handler (which knows the row is held).
  const toggleNow = useRef(togglePurchase);
  const itemsNow = useRef(items);
  useEffect(() => {
    toggleNow.current = togglePurchase;
    itemsNow.current = items;
  });
  // The receipt of the last tick, so a refusal of that write takes its receipt back.
  const tickReceipt = useRef<{ itemId: string; receiptId: number } | null>(
    null,
  );
  const { dismiss } = receipt;
  useEffect(() => {
    const tick = tickReceipt.current;
    const failed = error?.rowId ?? conflict?.rowId;
    if (!tick || failed !== tick.itemId) return;
    tickReceipt.current = null;
    dismiss(tick.receiptId);
  }, [error, conflict, dismiss]);

  return function toggle(item: ShoppingItem) {
    // A row waiting in the phone's outbox takes a tap only when the tap takes its purchase back out of it.
    if ((item.id in waiting && !canTakeBack(item.id)) || !guard.allows())
      return;
    // A tap on a held row takes its change back: that is the undo, so its receipt offers none.
    const undoing = item.id in held;
    void togglePurchase(item);
    const message = (item.purchased ? t.notBoughtReceipt : t.boughtReceipt)(
      item.name,
    );
    const receiptId = receipt.show(
      undoing
        ? { message }
        : {
            message,
            undo: {
              label: t.undoPurchase,
              // The bar holds (Ångra busy) until the row's write has run: the held rows are not let go under it.
              onUndo: () => {
                const now = itemsNow.current.find(
                  (entry) => entry.id === item.id,
                );
                return now ? toggleNow.current(now) : undefined;
              },
            },
          },
    );
    tickReceipt.current = { itemId: item.id, receiptId };
  };
}
