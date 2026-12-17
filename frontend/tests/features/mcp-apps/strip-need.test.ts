import { expect, it } from "vitest";

import { stripNeed } from "@/features/mcp-apps/shell-parts/use-shell-measures";

// Start, three rooms and Mer at large text, names alone: a room's cell grows a little while it is open (its name at
// 600), and Mer grows the most, from "Mer" to the longest room it can carry.
const cells = [
  { rest: 58, open: 61 },
  { rest: 66, open: 70 },
  { rest: 72, open: 76 },
  { rest: 60, open: 63 },
  { rest: 50, open: 170 },
];

it("asks for every cell at rest, the gaps, and the one cell that grows the most", () => {
  expect(stripNeed(cells, 4)).toBe(58 + 66 + 72 + 60 + 50 + 4 * 4 + 120);
});

it("is the same whichever room is open, so the strip and the picker never trade places on a room change", () => {
  const need = stripNeed(cells, 0);
  // Each room's own form of the row is never wider than what is asked for.
  for (let open = 0; open < cells.length; open += 1) {
    const row = cells.reduce(
      (sum, cell, index) => sum + (index === open ? cell.open : cell.rest),
      0,
    );
    expect(row).toBeLessThanOrEqual(need);
  }
  expect(Math.max(...cells.map((cell) => cell.open - cell.rest))).toBe(120);
});

it("asks nothing of an empty row", () => {
  expect(stripNeed([], 4)).toBe(0);
});
