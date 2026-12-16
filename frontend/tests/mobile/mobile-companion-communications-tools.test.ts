import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const ITEM = "0192f0e0-1234-7abc-8def-0123456789ab";
const READS = ["get_communications", "get_communication_item"];
const SAVES = ["save_communication_items", "save_communication_draft"];
const SEARCH = ["search", "recall_memory", "get_today_brief"];
const FORBIDDEN = {
  status: 403,
  body: { code: "forbidden", api_version: "companion.v1" },
};

function wrapped(tool: string, structured: unknown) {
  return ok({ api_version: "companion.v1", tool, structured });
}

describe("search and Communications through the device tool gateway (ADR-016)", () => {
  it("offers the reads, the saves, the decision and the three search tools, and never a hand-over", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of [
      ...READS,
      ...SAVES,
      ...SEARCH,
      "decide_communication_draft",
    ]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    for (const name of [
      "begin_communication_delivery",
      "record_communication_delivery",
      "poll_communications",
      "set_communication_context",
      "record_communication_review",
    ]) {
      expect(GATEWAY_TOOLS).not.toContain(name);
      expect(transport.supportsTool(name)).toBe(false);
    }
  });

  it("sends a read as a body without a key, and a save with its key in the header and never in the body", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("get_communication_item", { item_id: ITEM });
    await transport.call("search", { query: "hyra", kinds: ["task"] });
    await transport.call("save_communication_draft", {
      item_id: ITEM,
      body: "Hej",
      state: "ready_for_review",
      idempotency_key: "comm-draft-0001",
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/get_communication_item",
        body: { item_id: ITEM },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/search",
        body: { query: "hyra", kinds: ["task"] },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/save_communication_draft",
        body: { item_id: ITEM, body: "Hej", state: "ready_for_review" },
        idempotencyKey: "comm-draft-0001",
      },
    ]);
  });

  it("gives a save the room did not key one key for the action, and a read none", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    for (const name of SAVES) await transport.call(name, { items: [] });
    for (const name of [...READS, ...SEARCH])
      await transport.call(name, { query: "hyra" });

    const keyed = native.requests.map((request) => request.idempotencyKey);
    expect(keyed.slice(0, SAVES.length).every((key) => !!key)).toBe(true);
    expect(keyed.slice(SAVES.length).every((key) => key === undefined)).toBe(
      true,
    );
  });

  it("lets the server's refusal reach the room", async () => {
    const transport = new CompanionRoomTransport(fakeNative(() => FORBIDDEN));

    const error = await transport
      .call("get_communications", {})
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
  });
});
