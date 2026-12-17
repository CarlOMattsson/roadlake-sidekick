import { describe, expect, it, vi } from "vitest";

import { trashItem } from "@tests/helpers/trash-item";
import {
  MAX_EXPECTED,
  expectedTasks,
} from "@/features/control-app/trash-scope";
import type { TrashList } from "@/features/control-app/transport";

const tasks = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) =>
    trashItem({
      kind: "task",
      id: `task-${from + index}`,
      label: null,
      version: 1,
    }),
  );

const list = (
  items: TrashList["items"],
  next: string | null = null,
): TrashList => ({ items, has_more: next !== null, next_cursor: next });

describe("expectedTasks", () => {
  it("names the Tasks of a whole list without reading, and no other kind", async () => {
    const read = vi.fn();
    const note = trashItem({ kind: "journal_entry", id: "n", label: null });

    await expect(
      expectedTasks(list([...tasks(2), note]), read),
    ).resolves.toEqual([
      { id: "task-0", version: 1 },
      { id: "task-1", version: 1 },
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads on from the cursor and keeps the shown version of a Task it meets again", async () => {
    const read = vi.fn((cursor: string) =>
      Promise.resolve(
        cursor === "c2"
          ? list(
              [
                trashItem({
                  kind: "task",
                  id: "task-0",
                  label: null,
                  version: 7,
                }),
                ...tasks(1, 5),
              ],
              "c3",
            )
          : list(tasks(1, 6)),
      ),
    );

    await expect(expectedTasks(list(tasks(1), "c2"), read)).resolves.toEqual([
      { id: "task-0", version: 1 },
      { id: "task-5", version: 1 },
      { id: "task-6", version: 1 },
    ]);
    expect(read.mock.calls).toEqual([["c2"], ["c3"]]);
  });

  it("names none past the server's limit, nor when a page gives no way on", async () => {
    const read = vi.fn(() => Promise.resolve(list([])));

    await expect(
      expectedTasks(list(tasks(MAX_EXPECTED + 1)), read),
    ).resolves.toBeUndefined();
    await expect(
      expectedTasks(list(tasks(MAX_EXPECTED)), read),
    ).resolves.toHaveLength(MAX_EXPECTED);
    await expect(
      expectedTasks({ items: [], has_more: true, next_cursor: null }, read),
    ).resolves.toBeUndefined();
  });

  it("stops reading after a bounded number of pages", async () => {
    let page = 0;
    const read = vi.fn(() => Promise.resolve(list([], `c${++page}`)));

    await expect(
      expectedTasks(list(tasks(1), "c0"), read),
    ).resolves.toBeUndefined();
    expect(read.mock.calls.length).toBeLessThanOrEqual(25);
  });
});
