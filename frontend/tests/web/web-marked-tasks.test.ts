import { beforeEach, describe, expect, it } from "vitest";

import { readText, repoDir, fileExists } from "@tests/helpers/source-files";
import { MarkedTasks, MAX_MARKED } from "@/web/marked-tasks";

const rows = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => `t${from + at}`);

let marks: MarkedTasks;
const ids = () => marks.marked().ids;

beforeEach(() => {
  marks = new MarkedTasks();
  marks.allow(true);
  marks.show("agenda");
  marks.list("agenda", rows(1, 40), true);
});

describe("the Tasks marked on the page", () => {
  const domain = `${repoDir}/backend/src/sidekick/open_view/domain.py`;
  it.skipIf(!fileExists(domain))("are as many as the server takes", () => {
    expect(readText(domain)).toContain(
      `MAX_MARKED_TASKS: Final = ${MAX_MARKED}\n`,
    );
  });

  it("are marked and unmarked one by one", () => {
    marks.toggle("t3");
    marks.toggle("t1");
    expect(ids()).toEqual(["t3", "t1"]);
    marks.toggle("t3");
    expect(ids()).toEqual(["t1"]);
  });

  it("are a run of rows from the last one pressed, either way", () => {
    marks.toggle("t9");
    marks.toggle("t4");
    marks.extend(rows(1, 40), "t6");
    expect(ids()).toEqual(["t9", "t4", "t5", "t6"]);
    marks.extend(rows(1, 40), "t2");
    expect(ids()).toEqual(["t9", "t4", "t3", "t2"]);
  });

  it("follow the steps of a run there and back", () => {
    expect(marks.step(rows(1, 40), "t4", 1)).toBe("t5");
    expect(marks.step(rows(1, 40), "t5", 1)).toBe("t6");
    expect(ids()).toEqual(["t4", "t5", "t6"]);
    expect(marks.step(rows(1, 40), "t6", -1)).toBe("t5");
    expect(ids()).toEqual(["t4", "t5"]);
    // From another row a new run begins, and what is marked stays.
    marks.step(rows(1, 40), "t40", 1);
    expect(ids()).toEqual(["t4", "t5", "t40"]);
  });

  it("stop at the limit and say how many were left out", () => {
    marks.toggle("t1");
    marks.extend(rows(1, 40), "t30");
    expect(ids()).toEqual(rows(1, MAX_MARKED));
    expect(marks.marked().refused).toBe(5);
    marks.toggle("t40");
    expect(ids()).toHaveLength(MAX_MARKED);
    expect(marks.marked().refused).toBe(1);
    marks.toggle("t1");
    expect(marks.marked()).toMatchObject({ refused: 0 });
  });

  it("stay when the list is read again in another order, and go with a Task that is gone", () => {
    marks.toggle("t2");
    marks.toggle("t3");
    marks.list("agenda", ["t9", "t3", "t1"], true);
    expect(ids()).toEqual(["t3"]);
    // The run from before does not bring it back.
    marks.extend(["t9", "t3", "t1"], "t1");
    expect(ids()).toEqual(["t3", "t1"]);
  });

  it("stay when only the first page was read again", () => {
    marks.toggle("t30");
    marks.list("agenda", rows(1, 20), false);
    expect(ids()).toEqual(["t30"]);
    marks.list("agenda", rows(1, 20), true);
    expect(ids()).toEqual([]);
  });

  it("are cleared with another view, and a hidden view holds none", () => {
    marks.list("board", rows(1, 40), true);
    marks.toggle("t1");
    marks.show("agenda");
    marks.show(undefined);
    expect(ids()).toEqual(["t1"]);
    marks.show("hierarchy");
    expect(ids()).toEqual([]);

    marks.list("a project", ["t1", "t2"], true);
    marks.toggle("t1");
    marks.list("a project", ["t2", "t1"], true);
    expect(ids()).toEqual(["t1"]);
    marks.drop("a project");
    expect(ids()).toEqual([]);
  });

  it("say how many have no row now", () => {
    const gone = marks.drawn("t1");
    marks.toggle("t1");
    expect(marks.marked().unseen).toBe(0);
    gone();
    expect(marks.marked().unseen).toBe(1);
  });

  it("are none where nothing can be marked", () => {
    marks.toggle("t1");
    marks.allow(false);
    expect(marks.marked()).toMatchObject({ on: false, ids: [] });
  });
});
