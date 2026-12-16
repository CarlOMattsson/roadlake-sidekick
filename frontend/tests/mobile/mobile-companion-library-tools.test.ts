import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { createLibraryTransport } from "@/features/library-app/transport";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const ITEM = "0192f0e0-1234-7abc-8def-0123456789ab";
const PROPOSAL = "0192f0e0-1234-7abc-8def-0123456789ac";
const FACT = "0192f0e0-1234-7abc-8def-0123456789ad";
const TICKET = "v1.1893456000.nonce-one.mac-one";
const KEY = "library-key-0001";
const READS = [
  "list_library",
  "search_library",
  "get_library_item",
  "get_library_page",
  "list_review_facts",
];
const WRITES = [
  "save_to_library",
  "update_library_item",
  "save_library_page",
  "update_library_settings",
  "propose_review_facts",
  "trash_review_fact",
  "process_library_capture",
  "decide_review_facts",
];
const FORBIDDEN = {
  status: 403,
  body: { code: "forbidden", api_version: "companion.v1" },
};

function wrapped(
  tool: string,
  structured: unknown,
  tickets?: Record<string, string>,
) {
  return ok({
    api_version: "companion.v1",
    tool,
    structured,
    ...(tickets ? { tickets } : {}),
  });
}

describe("the Library tools of the device tool gateway (ADR-016)", () => {
  it("offers every Library tool a person uses, and keeps the share route and the download apart", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of [...READS, ...WRITES]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    // The share sheet's save keeps its own route (and the encrypted outbox), not the gateway.
    expect(GATEWAY_TOOLS).not.toContain("capture_to_library");
    expect(transport.supportsTool("capture_to_library")).toBe(true);
    expect(GATEWAY_TOOLS).not.toContain("export_library_vault");
    expect(transport.supportsTool("export_library_vault")).toBe(false);
  });

  it("sends a read as a body without a key and a write with its key in the header, never in the body", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("list_library", { view: "all", limit: 25 });
    await transport.call("update_library_item", {
      item_id: ITEM,
      expected_version: 2,
      changes: { reading_state: "read" },
      idempotency_key: KEY,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/list_library",
        body: { view: "all", limit: 25 },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/update_library_item",
        body: {
          item_id: ITEM,
          expected_version: 2,
          changes: { reading_state: "read" },
        },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("classes each tool by its name: the reads go without a key and every other tool with one", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    for (const name of [...READS, ...WRITES]) await transport.call(name, {});

    const keyed = new Map(
      native.requests.map((request) => [
        request.path.split("/").pop(),
        request.idempotencyKey,
      ]),
    );
    for (const name of READS) expect(keyed.get(name), name).toBeUndefined();
    for (const name of WRITES) expect(keyed.get(name), name).toBeTruthy();
  });

  it("hands the ticket a proposal came with to its decision, once", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/propose_review_facts")
        ? wrapped(
            "propose_review_facts",
            { proposal_id: PROPOSAL },
            { [`decide_review_facts:${PROPOSAL}`]: TICKET },
          )
        : wrapped("decide_review_facts", { facts: [] }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("propose_review_facts", {
      item_id: ITEM,
      facts: [{ prompt: "F", answer: "S" }],
      idempotency_key: KEY,
    });
    await transport.call("decide_review_facts", {
      proposal_id: PROPOSAL,
      accepted_ids: [FACT],
      idempotency_key: "library-key-0002",
    });

    const decision = native.requests.find((request) =>
      request.path.endsWith("/decide_review_facts"),
    );
    expect(decision).toMatchObject({
      body: {
        proposal_id: PROPOSAL,
        accepted_ids: [FACT],
        decision_ticket: TICKET,
      },
      idempotencyKey: "library-key-0002",
    });
    expect(decision?.body).not.toHaveProperty("idempotency_key");
  });

  it("reads the proposed facts for a fresh ticket when the phone holds none", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/list_review_facts")
        ? wrapped(
            "list_review_facts",
            { facts: [] },
            { [`decide_review_facts:${PROPOSAL}`]: TICKET },
          )
        : wrapped("decide_review_facts", { facts: [] }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("decide_review_facts", {
      proposal_id: PROPOSAL,
      rejected_ids: [FACT],
      idempotency_key: KEY,
    });

    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual(["list_review_facts", "decide_review_facts"]);
    expect(native.requests[0]?.body).toEqual({
      proposal_id: PROPOSAL,
      state: "proposed",
    });
    expect(native.requests[1]?.body).toMatchObject({ decision_ticket: TICKET });
  });

  it("lets the Library room read, change and trash facts through its own transport", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/list_review_facts")
        ? wrapped("list_review_facts", {
            facts: [{ id: FACT, prompt: "Fråga", answer: "Svar" }],
          })
        : wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const library = createLibraryTransport(new CompanionRoomTransport(native));

    expect(await library.facts?.(ITEM)).toEqual([
      { id: FACT, prompt: "Fråga", answer: "Svar" },
    ]);
    await library.trashFact?.(FACT, KEY);
    await library.enable?.("library-key-0003");

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/list_review_facts",
        body: { item_id: ITEM },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/trash_review_fact",
        body: { fact_id: FACT },
        idempotencyKey: KEY,
      },
      {
        method: "POST",
        path: "/companion/v1/tools/update_library_settings",
        body: { enabled: true },
        idempotencyKey: "library-key-0003",
      },
    ]);
  });

  it("lets the server's refusal reach the room", async () => {
    const transport = new CompanionRoomTransport(fakeNative(() => FORBIDDEN));

    const error = await transport
      .call("list_library", { view: "all" })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
  });
});
