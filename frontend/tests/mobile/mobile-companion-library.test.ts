// The Library capture of the share sheet over the companion transport: one tool, one route, no argument outside what the
// route takes, and the phone's encrypted queue when no answer comes. The plugin here is simulated, not a real Android run.
import { describe, expect, it } from "vitest";

import {
  CAPTURE_TEXT_MAX,
  CAPTURE_TITLE_MAX,
  LIBRARY_ROUTES,
  LIBRARY_TOOLS,
} from "@/mobile/companion-library";
import { queuedRecordIds } from "@/mobile/companion-queued-records";
import {
  COMPANION_TOOLS,
  CompanionRoomTransport,
} from "@/mobile/companion-transport";
import { libraryCaptureArgs } from "@/mobile/share-capture";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";

const KEY = "capture-key-0001";
const LINK = "https://example.org/article";

function setup(handler = () => ok({ capture: { id: "c1" } })) {
  const native = fakeNative(handler);
  return { native, transport: new CompanionRoomTransport(native) };
}

describe("capture_to_library over the companion transport", () => {
  it("is on the closed list, answered, and has the one route", () => {
    const { transport } = setup();
    for (const tool of LIBRARY_TOOLS) {
      expect(COMPANION_TOOLS).toContain(tool);
      expect(transport.supportsTool(tool)).toBe(true);
    }
    expect(Object.keys(LIBRARY_ROUTES).sort()).toEqual([...LIBRARY_TOOLS]);
  });

  it("maps to POST with the link, the title and the text in the body and the key in the header", async () => {
    const { native, transport } = setup();
    await transport.call("capture_to_library", {
      url: LINK,
      title: "How the harbour was built",
      text: `Read this ${LINK}`,
      idempotency_key: KEY,
    });
    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/library/captures",
        body: {
          url: LINK,
          title: "How the harbour was built",
          text: `Read this ${LINK}`,
        },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("leaves out what is not given or blank, and takes a text without a link", async () => {
    const { native, transport } = setup();
    await transport.call("capture_to_library", {
      url: null,
      title: "  ",
      text: "Remember this",
    });
    expect(native.requests[0]?.body).toEqual({ text: "Remember this" });
  });

  it.each([
    ["nothing to keep", {}],
    ["a title alone", { title: "Only a title" }],
    ["a title over the limit", { url: LINK, title: "x".repeat(201) }],
    ["a text over the limit", { text: "x".repeat(10_001) }],
    ["a link that is not text", { url: 7 }],
    ["an argument the route does not take", { url: LINK, tags: ["a"] }],
  ])("refuses %s before anything is sent", async (_name, args) => {
    const { native, transport } = setup();
    await expect(
      transport.call("capture_to_library", args),
    ).rejects.toMatchObject({ code: "validation_error" });
    expect(native.requests).toEqual([]);
  });

  it("takes a title and a text at their limits", async () => {
    const { native, transport } = setup();
    await transport.call("capture_to_library", {
      title: "x".repeat(CAPTURE_TITLE_MAX),
      text: "y".repeat(CAPTURE_TEXT_MAX),
    });
    expect(native.requests).toHaveLength(1);
  });

  it("sends the same key again when the same capture is sent again", async () => {
    let calls = 0;
    const { native, transport } = setup(() => {
      calls += 1;
      return calls === 1 ? { status: 503, body: {} } : ok({ capture: {} });
    });
    const args = { url: LINK, title: "Harbour" };
    await expect(transport.call("capture_to_library", args)).rejects.toThrow();
    await transport.call("capture_to_library", args);
    const [first, second] = native.requests;
    expect(first?.idempotencyKey).toBeTruthy();
    expect(second?.idempotencyKey).toBe(first?.idempotencyKey);
  });

  it("fails with the closed code of a refusal, whatever the server's words", async () => {
    for (const [status, code] of [
      [403, "forbidden"],
      [404, "not_found"],
      [409, "conflict"],
      [422, "validation_error"],
    ] as const) {
      const { transport } = setup(() => ({
        status,
        body: { detail: "private words" },
      }));
      await expect(
        transport.call("capture_to_library", { url: LINK }),
      ).rejects.toMatchObject({ code });
    }
  });

  it("puts a capture that got no answer in the phone's queue with its key, and answers with a stand-in that holds no words", async () => {
    const { native, transport } = setup(() => {
      throw nativeError("network", 0);
    });
    const answer = await transport.call<{ capture: { id: string } }>(
      "capture_to_library",
      { url: LINK, title: "Harbour" },
    );

    const [kept] = [...native.records.values()];
    expect(kept).toMatchObject({
      kind: "capture_to_library",
      generation: 0,
      body: { url: LINK, title: "Harbour" },
    });
    expect(kept?.idempotencyKey).toBe(native.requests[0]?.idempotencyKey);
    expect(answer.capture.id).toBe(`queued-${kept?.idempotencyKey}`);
    expect(JSON.stringify(answer)).not.toContain("Harbour");
    expect(JSON.stringify(answer)).not.toContain(LINK);
  });

  it("fails with the connection error when the phone cannot keep it", async () => {
    const { native, transport } = setup(() => {
      throw nativeError("network", 0);
    });
    native.queueRecordWrite.mockResolvedValue({ queued: false });
    await expect(
      transport.call("capture_to_library", { url: LINK }),
    ).rejects.toMatchObject({ name: "CompanionNetworkError" });
  });

  it("is never drawn as a waiting record of a room", () => {
    expect(
      queuedRecordIds([
        {
          key: KEY,
          kind: "capture_to_library",
          queuedAt: 0,
          body: { url: LINK },
        },
      ]).size,
    ).toBe(0);
  });
});

describe("libraryCaptureArgs", () => {
  it("sends the link as the url and the title as the owner left it, and leaves out a text that is only the link", () => {
    expect(
      libraryCaptureArgs({ title: "Shared", text: LINK, link: LINK }, "Mine"),
    ).toEqual({ url: LINK, title: "Mine" });
  });

  it("leaves out a text that only repeats the title and the link", () => {
    expect(
      libraryCaptureArgs(
        { title: "Harbour", text: `Harbour – ${LINK}`, link: LINK },
        "Harbour",
      ),
    ).toEqual({ url: LINK, title: "Harbour" });
  });

  it("keeps a text that says more than the link and the title", () => {
    expect(
      libraryCaptureArgs(
        {
          title: "Harbour",
          text: `Worth reading before Friday ${LINK}`,
          link: LINK,
        },
        "Harbour",
      ),
    ).toEqual({
      url: LINK,
      title: "Harbour",
      text: `Worth reading before Friday ${LINK}`,
    });
  });

  it("keeps a text without a link, and falls back to the title when it adds nothing", () => {
    expect(
      libraryCaptureArgs({ title: "Note", text: "Buy flowers" }, "Note"),
    ).toEqual({ title: "Note", text: "Buy flowers" });
    expect(
      libraryCaptureArgs(
        { title: "Buy flowers", text: "Buy flowers" },
        "Buy flowers",
      ),
    ).toEqual({ title: "Buy flowers", text: "Buy flowers" });
    expect(
      libraryCaptureArgs({ title: "Subject", text: "" }, "Subject"),
    ).toEqual({ title: "Subject", text: "Subject" });
  });

  it("keeps the text within its limit", () => {
    const long = `${"word ".repeat(3_000)}${LINK}`.slice(0, CAPTURE_TEXT_MAX);
    const args = libraryCaptureArgs(
      { title: "T", text: long, link: LINK },
      "T",
    );
    expect(args.text?.length).toBeLessThanOrEqual(CAPTURE_TEXT_MAX);
  });
});
