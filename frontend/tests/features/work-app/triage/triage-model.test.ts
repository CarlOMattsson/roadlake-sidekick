import { describe, expect, it } from "vitest";

import {
  approvable,
  decidable,
  FINAL_VERDICTS,
  leftIn,
  nextRow,
  nextSection,
  plainChoice,
  proposedTarget,
  recount,
  refusedChoice,
  rereadPage,
  sectionKey,
  signalsToTell,
  sourceLink,
} from "@/features/work-app/triage/triage-model";
import { triageOverviewOf } from "@/features/work-app/triage/triage-transport";
import { TriageServer } from "../../../fixtures/triage-server";

const mixed = () => new TriageServer("mixed");
const ready = () => new TriageServer("ready");
const byBlocked = (blocked: string | null) =>
  mixed().rows.find(
    (row) => row.state === "proposed" && row.blocked === blocked,
  )!;

describe("what can be decided on a row", () => {
  it("is nothing on a row whose Task changed or is gone", () => {
    expect(decidable(byBlocked("stale"))).toBe(false);
    expect(decidable(byBlocked("unavailable"))).toBe(false);
  });

  it("is a choice, not an approval, on a question", () => {
    const question = byBlocked("question");
    expect(decidable(question)).toBe(true);
    expect(approvable(question)).toBe(false);
  });

  it("is nothing on a row that is decided already", () => {
    expect(
      mixed()
        .rows.filter((row) => row.state !== "proposed")
        .some(decidable),
    ).toBe(false);
  });

  it("is not done for a repeating Task, which cannot be taken back", () => {
    const row = byBlocked(null);
    const repeating = { ...row, task: { ...row.task, repeats: true } };
    expect(refusedChoice(repeating, "done")).toBe("repeating");
    expect(refusedChoice(repeating, "drop")).toBeUndefined();
    expect(refusedChoice(row, "done")).toBeUndefined();
  });

  it("approves when the choice is what Claude proposed, else changes", () => {
    const row = byBlocked(null);
    expect(plainChoice(row, "done")).toEqual({ decision: "approve" });
    expect(plainChoice(row, "keep")).toEqual({
      decision: "change",
      final_verdict: "keep",
    });
  });

  it("keeps the digits in one order", () => {
    expect(FINAL_VERDICTS).toEqual([
      "done",
      "drop",
      "let_go",
      "merge",
      "keep",
      "waiting",
      "move",
    ]);
  });
});

describe("the Task to merge into", () => {
  const row = ready().rows.find((one) => one.proposal?.merge_into)!;
  const { proposal } = row;
  const into = proposal!.merge_into!;
  const withTarget = (change: Partial<typeof into>) => ({
    ...row,
    proposal: { ...proposal!, merge_into: { ...into, ...change } },
  });

  it("is the one Claude named while it can take the merge", () => {
    expect(proposedTarget(row)).toEqual({
      id: into.task_id,
      title: into.title,
    });
  });

  it("is never guessed: none when it is gone, or is the Task itself", () => {
    expect(proposedTarget(withTarget({ available: false }))).toBeUndefined();
    expect(proposedTarget(withTarget({ title: null }))).toBeUndefined();
    expect(
      proposedTarget(withTarget({ task_id: row.task.id })),
    ).toBeUndefined();
    expect(
      proposedTarget({ ...row, blocked: "merge_unavailable" }),
    ).toBeUndefined();
  });
});

describe("a source's link", () => {
  it("is a web address with its host", () => {
    expect(sourceLink("https://mail.example.com/a?b=1")).toEqual({
      href: "https://mail.example.com/a?b=1",
      host: "mail.example.com",
    });
  });

  it.each([
    "http://mail.example.com/a",
    "javascript:alert(1)",
    "data:text/html,x",
    "https://bank.example@evil.example/",
    "not an address",
  ])("is none for %s", (url) => {
    expect(sourceLink(url)).toBeUndefined();
  });
});

describe("the way on", () => {
  it("goes to the next row to decide, then around to the first", () => {
    const { rows } = ready().chapters[0]!;
    expect(nextRow(rows, rows[0]!.item_id)).toBe(rows[1]);
    expect(nextRow(rows, rows.at(-1)!.item_id)).toBe(rows[0]);
    expect(nextRow(rows, undefined)).toBe(rows[0]);
    expect(nextRow([rows[0]!], rows[0]!.item_id)).toBeUndefined();
  });

  it("skips a section where only rows that cannot be decided are left", () => {
    const { chapters } = mixed().overview();
    const stuck = chapters.map((tally, at) =>
      at === 1 ? { ...tally, stale: tally.proposed } : tally,
    );
    expect(leftIn(stuck[1]!)).toBe(0);
    expect(nextSection(stuck, sectionKey(stuck[0]!))).toBe(stuck[2]);
  });
});

describe("a section read again", () => {
  const page = () => structuredClone(ready().chapters[0]!);
  const held = { page: page(), newer: {}, old: true };
  const id = held.page.rows[0]!.item_id;
  const changed = page();
  changed.rows[0] = { ...changed.rows[0]!, digest: "f".repeat(64) };

  it("keeps the text the owner reads and holds the new one beside it", () => {
    const next = rereadPage(held, changed, new Set([id]));
    expect(next.page.rows[0]!.digest).toBe(held.page.rows[0]!.digest);
    expect(next.newer[id]!.digest).toBe("f".repeat(64));
  });

  it("changes the rows the owner is not reading", () => {
    const next = rereadPage(held, changed, new Set());
    expect(next.page.rows[0]!.digest).toBe("f".repeat(64));
    expect(next.newer).toEqual({});
  });

  it("drops an answer older than the row held", () => {
    const older = page();
    older.rows[0] = { ...older.rows[0]!, version: 0, digest: "0".repeat(64) };
    expect(rereadPage(held, older, new Set()).page.rows[0]!.digest).not.toBe(
      "0".repeat(64),
    );
  });
});

it("counts a decision in its section and leaves the others", () => {
  const server = ready();
  const overview = server.overview();
  const row = server.rows[0]!;
  const after = { ...row, state: "approved" as const };
  const next = recount(overview, [row], [after], overview.run!);
  expect(next.chapters[0]).toMatchObject({
    proposed: overview.chapters[0]!.proposed - 1,
    approved: 1,
  });
  expect(next.chapters.slice(1)).toEqual(overview.chapters.slice(1));
});

it("tells a doubt by its own words, not twice", () => {
  const row = ready().rows.find((one) => one.proposal?.doubts.length)!;
  const flagged = {
    ...row,
    signals: [{ flag: "doubt" as const, points: 1 }],
  };
  expect(signalsToTell(flagged)).toEqual([]);
});

describe("a result", () => {
  it("is an overview only with a run it can read", () => {
    expect(triageOverviewOf({ run: null, chapters: [] })).toBeDefined();
    expect(triageOverviewOf(ready().overview())).toBeDefined();
    expect(triageOverviewOf({ run: {}, chapters: [] })).toBeUndefined();
    expect(triageOverviewOf({ run: null })).toBeUndefined();
    expect(triageOverviewOf(undefined)).toBeUndefined();
  });
});
