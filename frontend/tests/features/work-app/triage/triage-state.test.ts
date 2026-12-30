import { describe, expect, it } from "vitest";

import { sectionKey } from "@/features/work-app/triage/triage-model";
import {
  advance,
  currentRow,
  outdated,
  rowsOf,
  showNewer,
  standOn,
  startState,
  toSection,
  withAnswer,
  withOverview,
  withPage,
  type TriageState,
} from "@/features/work-app/triage/triage-state";
import { TriageServer } from "../../../fixtures/triage-server";

const server = new TriageServer();
const keys = server.overview().chapters.map(sectionKey);
const page = (at: number) => structuredClone(server.chapters[at]!);
const opened = (): TriageState =>
  withPage(startState(server.overview()), keys[0]!, page(0));

/** The decision of one row of the first section, as far as the way on needs it. */
const made = (itemId: string) => ({ itemId, section: keys[0]! });

describe("where the review stands", () => {
  it("starts on the first section with something left, on its first row", () => {
    const state = opened();
    expect(state.section).toBe(keys[0]);
    expect(currentRow(state)).toEqual(server.chapters[0]!.rows[0]);
    expect(state.openId).toBeUndefined();
  });

  it("does not move the focus for a read", () => {
    const state = opened();
    const again = withPage(
      withOverview(outdated(state), server.overview()),
      keys[0]!,
      page(0),
    );
    expect(again.focus).toBe(state.focus);
    expect(again.currentId).toBe(state.currentId);
  });

  it("keeps an open row open through a read that changed it", () => {
    const [first] = rowsOf(opened());
    const state = standOn(opened(), first!.item_id, true);
    const changed = page(0);
    changed.rows[0] = { ...changed.rows[0]!, digest: "f".repeat(64) };
    const read = withPage(state, keys[0]!, changed);
    expect(read.openId).toBe(first!.item_id);
    expect(currentRow(read)!.digest).toBe(first!.digest);
    expect(currentRow(showNewer(read, first!.item_id))!.digest).toBe(
      "f".repeat(64),
    );
  });

  it("goes to the next row after a decision, open when this one was", () => {
    const [first, second] = rowsOf(opened());
    const decided = { ...first!, state: "approved" as const, version: 9 };
    const saved = withAnswer(standOn(opened(), first!.item_id, true), {
      rows: [decided],
      run: server.run!,
    });
    const next = advance(saved, made(first!.item_id));
    expect(next.currentId).toBe(second!.item_id);
    expect(next.openId).toBe(second!.item_id);
    expect(next.focus.target).toBe("row");
  });

  it("stays with an owner who went on while the decision was saved", () => {
    const [first, , third] = rowsOf(opened());
    const elsewhere = standOn(opened(), third!.item_id, false);
    expect(advance(elsewhere, made(first!.item_id))).toBe(elsewhere);
  });

  it("goes to the foot when the section has nothing more to decide", () => {
    const only = page(0);
    only.rows = only.rows.slice(0, 1);
    const state = withPage(startState(server.overview()), keys[0]!, only);
    expect(advance(state, made(only.rows[0]!.item_id)).focus.target).toBe(
      "foot",
    );
  });

  it("waits for the rows before it sends the focus to another section", () => {
    const state = opened();
    const gone = toSection(state, keys[1]!, true);
    expect(gone.focus).toBe(state.focus);
    const arrived = withPage(gone, keys[1]!, page(1));
    expect(arrived.focus.n).toBe(state.focus.n + 1);
    expect(arrived.currentId).toBe(server.chapters[1]!.rows[0]!.item_id);
  });

  it("starts over for another run", () => {
    const other = new TriageServer("mixed").overview();
    const state = withOverview(opened(), other);
    expect(state.pages.size).toBe(0);
    expect(state.currentId).toBeUndefined();
  });
});
