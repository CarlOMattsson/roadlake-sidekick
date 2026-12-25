import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useShiftedRows } from "@/features/shopping-app/shopping-view-parts/use-shifted-rows";

// A tap aimed at a row that has just moved away is not a tap on the row that took its place.

function mount() {
  const tops: Record<string, number> = { milk: 100, bread: 152 };
  const rows = {
    current: Object.fromEntries(
      Object.keys(tops).map((id) => {
        const node = document.createElement("button");
        document.body.append(node);
        node.getBoundingClientRect = () => ({ top: tops[id] }) as DOMRect;
        return [id, node];
      }),
    ),
  };
  const guard = { shifted: vi.fn(), allows: () => true };
  const view = renderHook(
    ({ cause }: { cause: unknown }) => useShiftedRows(guard, rows, [cause]),
    { initialProps: { cause: 0 } },
  );
  return { tops, guard, rows, ...view };
}

describe("rows that moved by themselves", () => {
  it("make the next tap wait", () => {
    const { tops, guard, rerender } = mount();
    expect(guard.shifted).not.toHaveBeenCalled();
    tops.bread = 210;
    rerender({ cause: 1 });
    expect(guard.shifted).toHaveBeenCalledTimes(1);
  });

  it("do not when they stand still, or a row leaves without moving the others", () => {
    const { rows, guard, rerender } = mount();
    rerender({ cause: 1 });
    rows.current.bread!.remove();
    rerender({ cause: 2 });
    expect(guard.shifted).not.toHaveBeenCalled();
  });
});
