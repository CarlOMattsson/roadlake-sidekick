import { act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { resetKeptTextsForTest } from "@/features/mcp-apps/kept-text";
import {
  forgetWrite,
  rememberUncertain,
  resetUncertainWritesForTest,
  uncertainWrite,
  writesOf,
} from "@/features/mcp-apps/uncertain-writes";
import {
  keepPlanDraft,
  planDraft,
  rowsOf,
} from "@/features/work-app/ai/plan-draft";
import {
  keepPlanReview,
  planReview,
  reviewAfter,
} from "@/features/work-app/ai/plan-review";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { plan } from "@tests/helpers/ai-plan-fixtures";
import { fakeNative } from "@tests/helpers/fake-native";

// What the page keeps on the phone so that it survives the app being killed: the open writes and an AI plan's review and
// changes, each in its own encrypted slot. A restart is a new page over the same phone: memory is gone, the store is not.

const OPERATION = "write_journal_entry";
const SECRET = "Hemlig rubrik om Anna";

const phone = () =>
  fakeNative(() => {
    throw new Error("no request in this test");
  });

/** Lets every settled promise run its callbacks. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));

/** The page is put away and shown again: what is due is written. */
const show = () =>
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });

/** The page is started again over the same phone: memory is emptied and the phone's stores are offered anew. */
async function restart(native: ReturnType<typeof phone>) {
  resetKeptTextsForTest();
  resetUncertainWritesForTest();
  const transport = new CompanionRoomTransport(native);
  await settle();
  return transport;
}

function remember(key = "k-1") {
  rememberUncertain({
    operation: OPERATION,
    key,
    object: "2026-10-24",
    before: ["e-1", "e-2"],
    title: SECRET,
  });
}

describe("open writes on the phone", () => {
  it("are kept in their own slot and still open after the app is started again", async () => {
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();

    expect(native.keepText.mock.calls.map(([kept]) => kept.slot)).toEqual([
      "uncertain-writes",
    ]);
    expect(native.texts.has("uncertain-writes")).toBe(true);
    expect(native.texts.has("plan-reviews")).toBe(false);

    await restart(native);
    expect(uncertainWrite(OPERATION, "2026-10-24")).toMatchObject({
      key: "k-1",
      state: "unknown",
      before: ["e-1", "e-2"],
      checking: false,
      checkFailed: false,
    });
  });

  it("keep what a check found, and are erased from the phone once settled", async () => {
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();
    forgetWrite(OPERATION, "2026-10-24");
    await settle();

    expect(native.texts.has("uncertain-writes")).toBe(false);
    await restart(native);
    expect(uncertainWrite(OPERATION, "2026-10-24")).toBeUndefined();
  });

  it("are forgotten, in memory and on the phone, when the pairing ends, and nothing is written again", async () => {
    const native = phone();
    const transport = new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();

    transport.offline.pairingEnded!();
    // The phone erases its slots as the pairing ends; the page then writes nothing more of the old pairing.
    native.texts.clear();
    const before = native.keepText.mock.calls.length;
    expect(uncertainWrite(OPERATION, "2026-10-24")).toBeUndefined();
    await settle();
    expect(native.keepText.mock.calls.length).toBe(before);
    expect(native.texts.size).toBe(0);
    await restart(native);
    expect(uncertainWrite(OPERATION, "2026-10-24")).toBeUndefined();
  });

  it("are forgotten when the server refuses the pairing", async () => {
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();

    native.losePairing();
    expect(uncertainWrite(OPERATION, "2026-10-24")).toBeUndefined();
    expect(native.texts.size).toBe(0);
  });

  it("are written one at a time, and the latest state is written after an earlier one", async () => {
    const native = phone();
    const answers: ((kept: boolean) => void)[] = [];
    native.keepText.mockImplementation(
      () => new Promise((answer) => answers.push((kept) => answer({ kept }))),
    );
    new CompanionRoomTransport(native);
    await settle();

    remember("k-1");
    await settle();
    remember("k-2");
    await settle();
    // The first write is still on its way: the second waits for it.
    expect(native.keepText).toHaveBeenCalledTimes(1);
    answers[0]!(true);
    await settle();
    expect(native.keepText).toHaveBeenCalledTimes(2);
    const last = native.keepText.mock.calls[1]![0].text;
    expect(writesOf(last).map((write) => write.key)).toEqual(["k-2"]);
  });

  it("are not written before the phone's store has been read, so a failed read never replaces what it holds", async () => {
    const native = phone();
    native.texts.set(
      "uncertain-writes",
      JSON.stringify([
        {
          operation: OPERATION,
          key: "k-old",
          object: "2026-10-01",
          at: 1,
          state: "not_done",
        },
      ]),
    );
    // The phone's key store cannot answer for this slot, at the start or when the change asks again.
    const answer = native.readText.getMockImplementation()!;
    let keystoreDown = true;
    native.readText.mockImplementation((options) =>
      keystoreDown && options.slot === "uncertain-writes"
        ? Promise.reject(new Error("keystore"))
        : answer(options),
    );
    new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();
    expect(native.keepText).not.toHaveBeenCalled();

    // The key store answers again and the page is shown: the store is read, merged under memory, and then written.
    keystoreDown = false;
    show();
    await settle();
    expect(
      writesOf(native.texts.get("uncertain-writes")).map((write) => write.key),
    ).toEqual(["k-1", "k-old"]);
  });

  it("leave out what the phone's text holds that is not an open write", () => {
    expect(writesOf("not json")).toEqual([]);
    expect(writesOf(JSON.stringify({ key: "k" }))).toEqual([]);
    expect(
      writesOf(
        JSON.stringify([{ operation: OPERATION, key: "k", object: "o" }]),
      ),
    ).toEqual([]);
  });

  it("keep nothing in the page's own storage and nothing in a log", async () => {
    const log = vi.spyOn(console, "log");
    const warn = vi.spyOn(console, "warn");
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    remember();
    await settle();
    expect(
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ).not.toContain(SECRET);
    expect(JSON.stringify(log.mock.calls)).not.toContain(SECRET);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
  });
});

describe("the journal's unsaved draft on the phone", () => {
  it("is kept in its own slot and read back from it", async () => {
    const native = phone();
    const { journalDrafts } = new CompanionRoomTransport(native).offline;
    expect(await journalDrafts!.keep("[]x")).toBe(true);
    expect(native.keepText).toHaveBeenCalledWith({
      slot: "journal-drafts",
      text: "[]x",
    });
    expect(await journalDrafts!.read()).toBe("[]x");
    expect(await journalDrafts!.keep("")).toBe(true);
    expect(await journalDrafts!.read()).toBeUndefined();
  });

  it("has no store on an older phone build, which keeps the draft in the page only", () => {
    const old = { ...phone(), readText: undefined, keepText: undefined };
    expect(
      new CompanionRoomTransport(old).offline.journalDrafts,
    ).toBeUndefined();
  });
});

describe("an AI plan's review and changes on the phone", () => {
  const TASK = "019f0000-0000-7000-8000-0000000000aa";
  const read = plan();
  const draft = { rows: rowsOf(read), base: "[]" };

  it("are kept in their own slots, not in the frame's session storage, and come back after a restart", async () => {
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    const review = reviewAfter({}, read, false);
    keepPlanReview(TASK, review);
    keepPlanDraft(TASK, draft);
    show();
    await settle();

    expect(native.texts.has("plan-reviews")).toBe(true);
    expect(native.texts.has("plan-drafts")).toBe(true);
    expect(sessionStorage.length).toBe(0);

    await restart(native);
    expect(planReview(TASK)).toEqual(review);
    expect(planDraft(TASK)).toEqual(draft);
    // Dropped again: the slot is erased, not left with an empty list.
    keepPlanDraft(TASK, undefined);
    show();
    await settle();
    expect(native.texts.has("plan-drafts")).toBe(false);
    expect(native.texts.has("plan-reviews")).toBe(true);
  });

  it("are forgotten when the pairing ends, and nothing of them is written again", async () => {
    const native = phone();
    const transport = new CompanionRoomTransport(native);
    await settle();
    keepPlanReview(TASK, reviewAfter({}, read, false));
    keepPlanDraft(TASK, draft);
    show();
    await settle();
    expect(native.texts.size).toBe(2);

    transport.offline.pairingEnded!();
    native.texts.clear();
    expect(planReview(TASK)).toEqual({});
    expect(planDraft(TASK)).toBeUndefined();
    const before = native.keepText.mock.calls.length;
    show();
    await settle();
    expect(native.keepText.mock.calls.length).toBe(before);
    expect(native.texts.size).toBe(0);
  });

  it("stay in the frame's session storage where the host has no store for them", () => {
    keepPlanReview(TASK, reviewAfter({}, read, false));
    expect(
      sessionStorage.getItem(`sidekick.work.aiPlanReview:${TASK}`),
    ).not.toBeNull();
    keepPlanReview(TASK, undefined);
  });

  it("take what an earlier build left in the session storage out of it", async () => {
    sessionStorage.setItem(
      `sidekick.work.aiPlanReview:${TASK}`,
      JSON.stringify({ seen: read }),
    );
    const native = phone();
    new CompanionRoomTransport(native);
    await settle();
    expect(sessionStorage.length).toBe(0);
  });

  it("are not written by an older phone build that has no such store", async () => {
    const native = phone();
    const old = { ...native, readText: undefined, keepText: undefined };
    new CompanionRoomTransport(old);
    await settle();
    keepPlanReview(TASK, reviewAfter({}, read, false));
    expect(native.keepText).not.toHaveBeenCalled();
    expect(
      sessionStorage.getItem(`sidekick.work.aiPlanReview:${TASK}`),
    ).not.toBeNull();
    keepPlanReview(TASK, undefined);
  });
});
