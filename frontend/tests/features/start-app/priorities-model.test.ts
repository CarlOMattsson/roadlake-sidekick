import { describe, expect, it } from "vitest";

import { TOOL_ROUTES, routeForShape } from "@/features/mcp-apps/router";
import { PRIORITIES_LABELS } from "@/features/start-app/priorities/labels";
import {
  boardOf,
  changeSignature,
  cleanTitle,
  findEntry,
  hasDetail,
  interpretationOf,
  isEmptyBoard,
  isFull,
  isPrioritiesBoard,
  linkRef,
  linksOf,
  modelContextLine,
  otherTiers,
  periodText,
  rewordChange,
  topTitles,
} from "@/features/start-app/priorities/model";
import {
  emptyBoard,
  fullBoard,
  partBoard,
  prioIds,
  startPart,
} from "../../e2e/priorities-fixtures";

const keysOf = (value: object): string[] =>
  Object.entries(value).flatMap(([key, inner]) =>
    typeof inner === "object" && inner !== null
      ? keysOf(inner as object).map((sub) => `${key}.${sub}`)
      : [key],
  );

describe("the priorities model", () => {
  it("knows a board by its version and its three tiers", () => {
    expect(isPrioritiesBoard(fullBoard)).toBe(true);
    expect(isPrioritiesBoard(emptyBoard)).toBe(true);
    expect(isPrioritiesBoard({ version: 1, top: [] })).toBe(false);
    expect(isPrioritiesBoard({ ...fullBoard, top: [{ id: 1 }] })).toBe(false);
    expect(isPrioritiesBoard(null)).toBe(false);
  });

  it("routes get_priorities and set_priorities to the Start room's priorities view, by name or by shape", () => {
    for (const tool of ["get_priorities", "set_priorities"])
      expect(TOOL_ROUTES[tool]).toEqual({ room: "start", view: "priorities" });
    expect(routeForShape(fullBoard)).toEqual({
      room: "start",
      view: "priorities",
    });
    expect(routeForShape({ ...partBoard, applied: [] })).toEqual({
      room: "start",
      view: "priorities",
    });
  });

  it("finds an entry with its tier and place, and says which tiers are full", () => {
    expect(findEntry(fullBoard, prioIds.garden)).toMatchObject({
      tier: "important",
      position: 2,
    });
    expect(findEntry(fullBoard, "missing")).toBeUndefined();
    expect(isFull(fullBoard, "top")).toBe(true);
    expect(isFull(partBoard, "top")).toBe(false);
    expect(isEmptyBoard(emptyBoard)).toBe(true);
    expect(isEmptyBoard(partBoard)).toBe(false);
    expect(otherTiers("important")).toEqual(["top", "not_now"]);
  });

  it("rewords only what changed, and never to an empty title", () => {
    const thesis = fullBoard.top[0]!;
    expect(rewordChange(thesis, "Avsluta uppsatsen", thesis.note ?? "")).toBe(
      undefined,
    );
    expect(rewordChange(thesis, "  Skriva klart  ", thesis.note ?? "")).toEqual(
      { op: "reword", id: thesis.id, title: "Skriva klart" },
    );
    expect(rewordChange(thesis, thesis.title, "")).toEqual({
      op: "reword",
      id: thesis.id,
      note: "",
    });
    expect(rewordChange(thesis, "   ", "x")).toBeUndefined();
  });

  it("keeps a title on one line and within 80 characters", () => {
    expect(cleanTitle("a\n b\tc")).toBe("a b c");
    expect(cleanTitle("x".repeat(100))).toHaveLength(80);
  });

  it("gives Start the titles of Viktigast, and nothing for an empty or missing board", () => {
    expect(topTitles(fullBoard)).toEqual([
      "Avsluta uppsatsen",
      "Familjemiddagar varje söndag",
      "Morgonlöpning tre dagar i veckan",
    ]);
    expect(topTitles(emptyBoard)).toEqual([]);
    expect(topTitles(undefined)).toEqual([]);
    expect(
      topTitles(startPart({ ...emptyBoard, important: partBoard.important })),
    ).toEqual([]);
  });

  it("says an ended entry's period in the owner's words", () => {
    const now = new Date("2026-11-23T08:00:00Z");
    expect(
      periodText("2026-09-12T08:00:00Z", "2026-11-03T08:00:00Z", "sv-SE", now),
    ).toBe("12 sep – 3 nov");
    expect(
      periodText("2026-09-12T08:00:00Z", "2026-11-03T08:00:00Z", "en-GB", now),
    ).toBe("12 Sep – 3 Nov");
  });

  it("signs an action by version and changes, so a retry reuses its key and a new version does not", () => {
    const change = [{ op: "remove" as const, id: prioIds.runs }];
    expect(changeSignature(7, change)).toBe(changeSignature(7, change));
    expect(changeSignature(8, change)).not.toBe(changeSignature(7, change));
  });

  it("drops the write's applied list from the board it keeps", () => {
    const applied = [
      { op: "confirm" as const, id: null, tier: null, succeeded_by: null },
    ];
    expect(boardOf({ ...partBoard, applied })).toEqual(partBoard);
  });

  it("reads an entry's links (at most three) and its reading, and calls a text-only entry plain", () => {
    const [thesis, dinners, runs] = fullBoard.top;
    expect(linksOf(thesis!).map((link) => link.status)).toEqual([
      "verified",
      "unverified",
    ]);
    expect(linkRef(linksOf(thesis!)[1]!)).toEqual({
      kind: "contact",
      id: linksOf(thesis!)[1]!.id,
    });
    const many = {
      ...thesis!,
      links: [1, 2, 3, 4].map((n) => ({
        kind: "project" as const,
        id: String(n),
        status: "verified" as const,
        label: null,
        trashed: false,
      })),
    };
    expect(linksOf(many)).toHaveLength(3);
    expect(interpretationOf(dinners!)).toBe(
      "Tid med familjen, inget särskilt projekt",
    );
    expect(interpretationOf({ ...dinners!, interpretation: "  " })).toBe(
      undefined,
    );
    expect(hasDetail(thesis!)).toBe(true);
    expect(hasDetail(dinners!)).toBe(true);
    expect(hasDetail(runs!)).toBe(false);
  });

  it("tells the host model the version and the counts, never a title or a note", () => {
    const line = modelContextLine(fullBoard);
    expect(line).toContain("version 7");
    expect(line).toContain("top=3");
    for (const tier of ["top", "important", "not_now"] as const)
      for (const entry of fullBoard[tier]) {
        expect(line).not.toContain(entry.title);
        if (entry.note) expect(line).not.toContain(entry.note);
        if (entry.interpretation)
          expect(line).not.toContain(entry.interpretation);
      }
  });

  it("has the same label keys in Swedish and English", () => {
    expect(keysOf(PRIORITIES_LABELS.sv).sort()).toEqual(
      keysOf(PRIORITIES_LABELS.en).sort(),
    );
    expect(PRIORITIES_LABELS.sv.tiers).toEqual({
      top: "Viktigast",
      important: "Viktigt",
      not_now: "Inte nu",
    });
    expect(PRIORITIES_LABELS.en.tiers).toEqual({
      top: "Top",
      important: "Important",
      not_now: "Not now",
    });
  });
});
