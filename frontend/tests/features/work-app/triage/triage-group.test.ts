import { describe, expect, it } from "vitest";

import {
  approvedTogether,
  effectsOf,
  examplesRead,
  groupMoved,
  groupsMade,
  lookAt,
  offeredIn,
  takenBack,
  takesAway,
} from "@/features/work-app/triage/triage-group";
import type { HeldPage } from "@/features/work-app/triage/triage-model";
import type {
  TriageChapterPage,
  TriageDetail,
  TriageRow,
} from "@/features/work-app/triage/triage-transport";
import { TriageServer } from "../../../fixtures/triage-server";

const KEY = "already_answered:1" as const;
const pageOf = (server = new TriageServer()): TriageChapterPage =>
  structuredClone(
    (
      server.handle("get_triage_chapter", {
        chapter: "already_answered",
        part: 1,
        surface: "desktop",
      }) as { structuredContent: TriageChapterPage }
    ).structuredContent,
  );
const held = (page: TriageChapterPage): HeldPage => ({
  page,
  newer: {},
  old: false,
});
const detail = (row: TriageRow) => ({
  phase: "ready" as const,
  value: { row } as TriageDetail,
});

describe("what is offered", () => {
  it("is the server's group, less what was decided since it was read", () => {
    const page = pageOf();
    expect(offeredIn(held(page))).toHaveLength(25);
    page.rows[0]!.state = "approved";
    page.rows[1]!.blocked = "stale";
    expect(offeredIn(held(page))).toHaveLength(23);
  });

  it("is nothing without a group, and nothing for one row", () => {
    const page = pageOf();
    expect(offeredIn(undefined)).toEqual([]);
    expect(offeredIn(held({ ...page, group: null }))).toEqual([]);
    for (const row of page.rows.slice(1)) row.state = "rejected";
    expect(offeredIn(held(page))).toEqual([]);
  });
});

describe("what the owner looks at", () => {
  it("has the rows in the server's order, whatever the page's is", () => {
    const page = pageOf();
    page.group!.item_ids.reverse();
    expect(lookAt(KEY, page)!.rows.map((row) => row.item_id)).toEqual(
      page.group!.item_ids,
    );
  });

  it.each<[string, (page: TriageChapterPage) => void]>([
    ["there is no group", (page) => (page.group = null)],
    ["a row of it is not on the page", (page) => page.rows.pop()],
    [
      "a row of it cannot be approved",
      (page) => (page.rows[3]!.blocked = "question"),
    ],
    ["it has no examples", (page) => (page.group!.example_item_ids = [])],
    [
      "an example is not a row of it",
      (page) => (page.group!.example_item_ids = ["other"]),
    ],
    [
      "a row beside it cannot be named",
      (page) => page.group!.left_out_item_ids.push("other"),
    ],
  ])("is nothing when %s", (_name, spoil) => {
    const page = pageOf();
    spoil(page);
    expect(lookAt(KEY, page)).toBeUndefined();
  });

  it("has moved when the part has another group, or an example another text", () => {
    const page = pageOf();
    const look = lookAt(KEY, page)!;
    const [first] = look.rows.filter((row) =>
      look.offer.example_item_ids.includes(row.item_id),
    );
    const read = { [first!.item_id]: detail(first!) };
    expect(groupMoved(look, held(page), read)).toBe(false);
    expect(groupMoved(look, held({ ...page, group: null }), read)).toBe(true);
    const other = { ...first!, digest: "f".repeat(64) };
    expect(
      groupMoved(look, held(page), { [first!.item_id]: detail(other) }),
    ).toBe(true);
  });

  it("is read when every example is", () => {
    const look = lookAt(KEY, pageOf())!;
    const ids = look.offer.example_item_ids;
    expect(ids).toHaveLength(3);
    const all = Object.fromEntries(
      ids.map((id) => [
        id,
        detail(look.rows.find((row) => row.item_id === id)!),
      ]),
    );
    expect(examplesRead(look, all)).toBe(true);
    expect(
      examplesRead(look, { ...all, [ids[2]!]: { phase: "reading" } }),
    ).toBe(false);
  });
});

it("counts what becomes of the rows, and knows what takes something away", () => {
  const { rows } = pageOf();
  rows[0]!.proposal!.verdict = "merge";
  rows[1]!.proposal!.verdict = "let_go";
  rows[2]!.proposal!.verdict = "drop";
  expect(effectsOf(rows)).toEqual([
    { verdict: "done", count: 22 },
    { verdict: "drop", count: 1 },
    { verdict: "let_go", count: 1 },
    { verdict: "merge", count: 1 },
  ]);
  expect(effectsOf(rows).filter((one) => takesAway(one.verdict))).toHaveLength(
    2,
  );
});

describe("what the rows say of a group afterwards", () => {
  function approved() {
    const { rows } = pageOf();
    rows.forEach((row, at) => {
      row.state = "approved";
      row.outcome = {
        decision_id: at < 20 ? "group" : `single-${at}`,
        decision_version: 1,
        decision_kind: at < 20 ? "group" : "single",
        decision_item_count: at < 20 ? 20 : 1,
        decision_undone: false,
        decided_at: "2026-07-21T10:00:00Z",
        final_verdict: "done",
        merge_into: null,
      };
    });
    return rows;
  }

  it("finds the group and leaves decisions on single rows alone", () => {
    const rows = approved();
    const ids = rows.slice(0, 20).map((row) => row.item_id);
    expect(groupsMade(rows)).toEqual([
      { id: "group", version: 1, itemIds: ids },
    ]);
    expect(approvedTogether(rows, ids)).toMatchObject({ id: "group" });
    // Another set of rows is another decision: nothing is claimed of it.
    expect(approvedTogether(rows, ids.slice(1))).toBeUndefined();
    expect(approvedTogether(rows, [...ids, rows[20]!.item_id])).toBeUndefined();
  });

  it("knows a group that was taken back, also when rows were left", () => {
    const rows = approved();
    expect(takenBack(rows, "group")).toBe(false);
    for (const row of rows) row.outcome!.decision_undone = true;
    expect(takenBack(rows, "group")).toBe(true);
    expect(groupsMade(rows)).toEqual([]);
  });
});
