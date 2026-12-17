import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  draftsOf,
  dropDraft,
  putDraft,
  useJournalDrafts,
} from "@/features/journal-app/draft-store";
import type { DraftKeeper } from "@/features/mcp-apps/room-types";
import {
  rememberUncertain,
  uncertainWrite,
} from "@/features/mcp-apps/uncertain-writes";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { fakeNative } from "@tests/helpers/fake-native";

const DAY = "2026-10-24";
const OTHER = "2026-10-23";

/** A store whose answers the test gives: each read and keep waits until the test settles it. */
function controlled() {
  const reads: {
    resolve: (text: string | undefined) => void;
    reject: () => void;
  }[] = [];
  const keeps: { text: string; answer: (kept: boolean) => void }[] = [];
  const ended = new Set<() => void>();
  const store = {
    read: vi.fn(
      () =>
        new Promise<string | undefined>((resolve, reject) =>
          reads.push({ resolve, reject: () => reject(new Error("keystore")) }),
        ),
    ),
    keep: vi.fn(
      (text: string) =>
        new Promise<boolean>((answer) => keeps.push({ text, answer })),
    ),
    onEnded: (listener: () => void) => {
      ended.add(listener);
      return () => void ended.delete(listener);
    },
  } satisfies DraftKeeper;
  return {
    store,
    reads,
    keeps,
    end: () => ended.forEach((listener) => listener()),
  };
}

/** Lets every settled promise run its callbacks. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));

/** The page goes to the background: what is due is written now. */
async function hide() {
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
  });
}

afterEach(() => vi.restoreAllMocks());

describe("the draft store and the phone's encrypted store", () => {
  it("forgets the drafts when the pairing ends and writes nothing of them again", async () => {
    const { store, reads, keeps, end } = controlled();
    const { result } = renderHook(() => useJournalDrafts(store));
    reads[0]!.resolve(undefined);
    await settle();
    act(() => putDraft(DAY, { title: "A:s text", text: "privat" }));
    await hide();
    keeps[0]!.answer(true);
    await settle();

    act(() => putDraft(DAY, { title: "A:s text", text: "privat, mer" }));
    act(() => end());
    expect(result.current).toEqual([]);
    await hide();
    await settle();
    // The change typed before the end is not written: the timer was stopped and memory is empty.
    expect(keeps).toHaveLength(1);
  });

  it("empties memory when another store is taken into use, and reads that one", async () => {
    const first = controlled();
    const second = controlled();
    const { result, rerender } = renderHook(
      ({ store }: { store: DraftKeeper }) => useJournalDrafts(store),
      { initialProps: { store: first.store } },
    );
    first.reads[0]!.resolve(undefined);
    await settle();
    act(() => putDraft(DAY, { title: "Förra", text: "kopplingen" }));
    rerender({ store: second.store });
    expect(result.current).toEqual([]);
    expect(second.store.read).toHaveBeenCalledTimes(1);
  });

  it("writes nothing until a read has succeeded, reads again, and keeps what the store held", async () => {
    const { store, reads, keeps } = controlled();
    const { result } = renderHook(() => useJournalDrafts(store));
    reads[0]!.reject();
    await settle();

    act(() => putDraft(DAY, { title: "Ny", text: "i dag" }));
    await hide();
    await settle();
    // The failed read is not taken for an empty store: no write could replace what it holds.
    expect(keeps).toHaveLength(0);
    expect(reads).toHaveLength(2);
    reads[1]!.resolve(
      JSON.stringify([
        { date: OTHER, title: "Kvar", text: "sedan i går", at: 1 },
      ]),
    );
    await settle();

    expect(result.current.map((draft) => draft.date).sort()).toEqual([
      OTHER,
      DAY,
    ]);
    expect(keeps).toHaveLength(1);
    expect(
      draftsOf(keeps[0]!.text)
        .map((draft) => draft.title)
        .sort(),
    ).toEqual(["Kvar", "Ny"]);
  });

  it("has one write in flight at a time, and writes the latest state after it", async () => {
    const { store, reads, keeps } = controlled();
    renderHook(() => useJournalDrafts(store));
    reads[0]!.resolve(undefined);
    await settle();

    act(() => putDraft(DAY, { title: "Första", text: "1" }));
    await hide();
    act(() => putDraft(DAY, { title: "Andra", text: "2" }));
    await hide();
    act(() => putDraft(DAY, { title: "Tredje", text: "3" }));
    await hide();
    expect(keeps).toHaveLength(1);

    keeps[0]!.answer(true);
    await settle();
    expect(keeps).toHaveLength(2);
    expect(draftsOf(keeps[1]!.text)[0]!.title).toBe("Tredje");
  });

  it("keeps a write that failed due, and tries it again when the page is hidden or shown", async () => {
    const { store, reads, keeps } = controlled();
    renderHook(() => useJournalDrafts(store));
    reads[0]!.resolve(undefined);
    await settle();

    act(() => putDraft(DAY, { title: "T", text: "x" }));
    await hide();
    keeps[0]!.answer(false);
    await settle();
    expect(keeps).toHaveLength(1);
    await hide();
    expect(keeps).toHaveLength(2);
    expect(draftsOf(keeps[1]!.text)[0]!.title).toBe("T");
  });

  it("writes a discarded or saved draft's removal at once", async () => {
    const { store, reads, keeps } = controlled();
    renderHook(() => useJournalDrafts(store));
    reads[0]!.resolve(
      JSON.stringify([{ date: DAY, title: "T", text: "x", at: 1 }]),
    );
    await settle();
    act(() => dropDraft(DAY));
    await settle();
    expect(keeps.map((keep) => keep.text)).toEqual([""]);
  });
});

describe("the phone transport's draft store", () => {
  it("tells the draft store when the owner disconnects or the server refuses the pairing", async () => {
    const native = fakeNative(() => {
      throw new Error("no request in this test");
    });
    const transport = new CompanionRoomTransport(native);
    const ended = vi.fn();
    transport.offline.journalDrafts!.onEnded!(ended);

    transport.offline.pairingEnded!();
    expect(ended).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    native.losePairing();
    expect(ended).toHaveBeenCalledTimes(2);
  });
});

describe("open writes on the phone", () => {
  it("are forgotten when the pairing ends, so none follows to a new pairing", () => {
    const transport = new CompanionRoomTransport(
      fakeNative(() => {
        throw new Error("no request in this test");
      }),
    );
    rememberUncertain({
      operation: "decide_communication_draft",
      key: "k-1",
      object: "item-1",
    });
    transport.offline.pairingEnded!();
    expect(
      uncertainWrite("decide_communication_draft", "item-1"),
    ).toBeUndefined();
  });
});
