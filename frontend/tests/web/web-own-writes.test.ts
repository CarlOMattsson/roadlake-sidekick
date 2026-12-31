import { describe, expect, it } from "vitest";

import { OwnWrites } from "@/web/own-writes";

const id = (n: number) =>
  `019f0000-0000-7000-8000-${String(n).padStart(12, "0")}`;

describe("telling the page's own writes from Claude's", () => {
  it("leaves out what the page wrote, the first time a poll tells of it", () => {
    const own = new OwnWrites();
    own
      .begin({ task_id: id(1) })
      .done({ task: { id: id(1), steps: [{ id: id(2) }] } });
    expect(own.others([id(1), id(2), id(3)])).toEqual([id(3)]);
    // A later change of the same record is news.
    expect(own.others([id(1)])).toEqual([id(1)]);
  });

  it("forgets a write that no poll has told of for a while", () => {
    let now = 0;
    const own = new OwnWrites(() => now);
    own.begin({ task_id: id(1) }).done(undefined);
    now = 16_000;
    expect(own.others([id(1)])).toEqual([id(1)]);
  });

  it("tells of Claude's change of the same record when a poll came before the write's own answer", () => {
    const own = new OwnWrites();
    const write = own.begin({ task_id: id(1) });
    expect(own.others([id(1), id(2)])).toEqual([id(2)]);
    write.done({
      task: { id: id(1) },
      note: { id: id(2) },
      step: { id: id(3) },
    });
    expect(own.others([id(1), id(2), id(3)])).toEqual([id(1), id(2)]);
  });

  it("does not take a refused write for a change", () => {
    const own = new OwnWrites();
    own.begin({ task_id: id(1) }).refused();
    expect(own.others([id(1)])).toEqual([id(1)]);
  });
});
