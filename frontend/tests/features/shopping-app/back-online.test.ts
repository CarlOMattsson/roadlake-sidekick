import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { shoppingEn, shoppingSv } from "@/features/shopping-app/labels";
import { useBackOnline } from "@/features/shopping-app/shopping-view-parts/use-back-online";
import type { ShoppingItem } from "@/features/shopping-app/transport";

// Back on the network: what the purchases that waited on the phone came to, said once on the list read after them.

const item = (id: string, name: string, purchased: boolean) =>
  ({ id, name, purchased }) as ShoppingItem;

type Props = {
  waiting: Record<string, boolean>;
  items: ShoppingItem[];
  busy: boolean;
  copiedAt: number | null;
};

function mount(first: Props) {
  const show = vi.fn();
  const view = renderHook(
    ({ waiting, items, busy, copiedAt }: Props) =>
      useBackOnline(
        { detail: { items } as never, busy, copiedAt },
        waiting,
        { show } as never,
        shoppingEn,
      ),
    { initialProps: first },
  );
  return { show, ...view };
}

const offline = {
  waiting: { milk: true, bread: true },
  items: [item("milk", "Milk", false), item("bread", "Bread", false)],
  busy: false,
  copiedAt: 1,
};

describe("back online", () => {
  it("says how many waiting purchases reached the list, and names one that did not", () => {
    const { show, rerender } = mount(offline);
    // The outbox ran: both left it, and the list is read again.
    rerender({ ...offline, waiting: {}, busy: true });
    expect(show).not.toHaveBeenCalled();
    rerender({
      waiting: {},
      items: [item("milk", "Milk", true), item("bread", "Bread", false)],
      busy: false,
      copiedAt: null,
    });
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith({
      message:
        "1 change synced when the network came back. Not changed: Bread. The list shows where things stand.",
    });
  });

  it("says nothing of a purchase taken back while the list is still the offline copy", () => {
    const { show, rerender } = mount(offline);
    rerender({ ...offline, waiting: { bread: true }, busy: true });
    rerender({ ...offline, waiting: { bread: true } });
    // Later the network comes back with nothing of it left to say.
    rerender({
      ...offline,
      waiting: { bread: true },
      copiedAt: null,
      items: [item("milk", "Milk", false), item("bread", "Bread", false)],
    });
    expect(show).not.toHaveBeenCalled();
  });

  it("has the same words in Swedish", () => {
    expect(shoppingSv.backOnline(2, [])).toBe(
      "2 ändringar synkades när nätet kom tillbaka.",
    );
    expect(shoppingSv.backOnline(0, ["Bröd"])).toBe(
      "Ändrades inte: Bröd. Listan visar läget nu.",
    );
  });
});
