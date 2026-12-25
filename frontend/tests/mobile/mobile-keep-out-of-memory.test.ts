import { describe, expect, it } from "vitest";
import {
  entryInfoLevels,
  entryNext,
} from "@/features/journal-app/entry-info-levels";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import type { NativeRequest, NativeResponse } from "@/mobile/sidekick-native";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";

// The owner's choice to keep a new journal entry out of memory travels with the entry itself: in the request, in the
// outbox while there is no network, and in the stand-in the room draws meanwhile.

const DAY = "2026-11-15";
const DAY_PATH = `/companion/v1/journal/days/${DAY}`;
const ENTRIES_PATH = "/companion/v1/journal/entries";
const WRITE = {
  journal_date: DAY,
  title: "Kväll",
  source_text: "En lugn dag.",
};

function phone(write?: () => NativeResponse) {
  const sent: NativeRequest[] = [];
  const native = fakeNative((request: NativeRequest): NativeResponse => {
    if (request.method === "GET" && request.path === DAY_PATH)
      return ok({ journal_date: DAY, entries: [] });
    sent.push(request);
    if (write) return write();
    throw nativeError("network", 0);
  });
  return { native, sent, transport: new CompanionRoomTransport(native) };
}

const queued = (native: ReturnType<typeof phone>["native"]) => [
  ...native.records.values(),
];

describe("keeping a new entry out of memory on the phone", () => {
  it("sends the choice with the entry, and keeps it in the outbox without a network", async () => {
    const { native, sent, transport } = phone();

    const { entry } = await transport.call<{
      entry: Record<string, unknown>;
    }>("write_journal_entry", { ...WRITE, memory_excluded: true });

    expect(sent[0]).toMatchObject({
      path: ENTRIES_PATH,
      body: { memory_excluded: true },
    });
    expect(queued(native)).toMatchObject([
      { kind: "write_journal_entry", body: { memory_excluded: true } },
    ]);
    expect(entry.memory_excluded).toBe(true);
    const day = await transport.call<{
      entries: { memory_excluded?: boolean }[];
    }>("get_journal_day", { journal_date: DAY });
    expect(day.entries).toMatchObject([{ memory_excluded: true }]);
  });

  it("leaves a false choice out, so the request and its key are the ones from before", async () => {
    const plain = phone(() => ok({ entry: {} }));
    const unchosen = phone(() => ok({ entry: {} }));
    const chosen = phone(() => ok({ entry: {} }));

    await plain.transport.call("write_journal_entry", WRITE);
    await unchosen.transport.call("write_journal_entry", {
      ...WRITE,
      memory_excluded: false,
    });
    await chosen.transport.call("write_journal_entry", {
      ...WRITE,
      memory_excluded: true,
    });

    expect(unchosen.sent[0]!.body).toEqual(plain.sent[0]!.body);
    expect(unchosen.sent[0]!.body).not.toHaveProperty("memory_excluded");
    expect(chosen.sent[0]!.body).toHaveProperty("memory_excluded", true);
  });

  it("is refused by a server that does not know the choice, and is never sent again without it", async () => {
    // A server from before the field refuses an unknown one (422) instead of saving the entry without it.
    const { native, sent, transport } = phone(() => ({
      status: 422,
      body: {},
    }));

    await expect(
      transport.call("write_journal_entry", {
        ...WRITE,
        memory_excluded: true,
      }),
    ).rejects.toMatchObject({ code: "validation_error" });

    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toHaveProperty("memory_excluded", true);
    expect(queued(native)).toEqual([]);
  });

  it("does not say that a waiting entry kept out of memory is processed later", () => {
    const status = { phase: "loading" } as const;
    expect(
      entryInfoLevels({ queued: "phone", memoryExcluded: true, status }).memory,
    ).toBe("excluded");
    expect(
      entryInfoLevels({ queued: "phone", memoryExcluded: false, status })
        .memory,
    ).toBe("afterSync");
    expect(
      entryNext({ queued: "phone", memoryExcluded: true, status })?.memory,
    ).toBeNull();
  });
});
