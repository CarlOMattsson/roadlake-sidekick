import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import {
  CONFIRMED_TOOL_NAMES,
  confirmationFor,
} from "@/mobile/decision-confirm";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";
import { readRepoFile } from "@tests/helpers/source-files";

const ID = "0192f0e0-1234-7abc-8def-0123456789ab";
const TICKET = "v1.1893456000.nonce-one.mac-one";
const NEXT_TICKET = "v1.1893456000.nonce-two.mac-two";
const DENIED = { confirmed: false, reason: "canceled" } as const;
const NO_LOCK = { confirmed: false, reason: "no_lock" } as const;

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

describe("the decisions the phone asks about first (ADR-016)", () => {
  it("asks about approving a reply, and never about withdrawing or reopening one", () => {
    expect(
      confirmationFor("decide_communication_draft", { decision: "approve" }),
    ).toBe("send");
    for (const decision of ["revoke", "reopen", undefined])
      expect(
        confirmationFor("decide_communication_draft", { decision }),
      ).toBeUndefined();
  });

  it("asks about the other decisions, the revocation and what is taken away for good", () => {
    expect(confirmationFor("approve_automation", {})).toBe("approve");
    expect(confirmationFor("approve_ai_plan", {})).toBe("approve");
    expect(
      confirmationFor("decide_review_facts", {
        accepted_ids: ["f1"],
        rejected_ids: ["f2"],
      }),
    ).toBe("approve");
    expect(
      confirmationFor("decide_review_facts", { rejected_ids: ["f2"] }),
    ).toBeUndefined();
    expect(confirmationFor("approve_suggestion_group", {})).toBe("approve");
    expect(confirmationFor("undo_suggestion", {})).toBe("approve");
    expect(confirmationFor("run_ai_plan", {})).toBe("run");
    expect(confirmationFor("revoke_connection", {})).toBe("revoke");
    for (const name of [
      "remove_contact_alias",
      "unlink_contact_from_project",
      "unlink_contact_from_task",
      "unlink_external_reference_from_task",
      "reject_journal_draft",
      "finalize_journal_draft",
      "erase_trashed_task",
      "empty_trash",
      "process_library_capture",
    ])
      expect(confirmationFor(name, {})).toBe("erase");
    // The memory settings delete documents only with the room's own confirm.
    expect(confirmationFor("set_memory_settings", { confirm: true })).toBe(
      "erase",
    );
    expect(
      confirmationFor("set_memory_settings", { confirm: false }),
    ).toBeUndefined();
  });

  it("asks about approving suggestions, and never about dismissing them", () => {
    const card = { suggestion_id: ID, expected_version: 1 };
    expect(
      confirmationFor("decide_suggestions", {
        items: [
          { ...card, decision: "dismiss" },
          { ...card, decision: "approve" },
        ],
      }),
    ).toBe("approve");
    expect(
      confirmationFor("decide_suggestions", {
        items: [{ ...card, decision: "dismiss" }],
      }),
    ).toBeUndefined();
    expect(confirmationFor("decide_suggestions", {})).toBeUndefined();
  });

  it("asks about nothing else", () => {
    for (const name of [
      "get_communication_item",
      "save_communication_draft",
      "list_connections",
      "set_priorities",
      "complete_task",
      "constructor",
      "__proto__",
    ])
      expect(confirmationFor(name, { decision: "approve" })).toBeUndefined();
  });

  it("covers every decision, erase and admin tool of the published contract", () => {
    const contract = JSON.parse(
      readRepoFile("contracts/companion-api.generated.json"),
    ) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    const guarded = new Set<string>();
    for (const [route, item] of Object.entries(contract.paths)) {
      for (const operation of Object.values(item)) {
        const given = operation["x-sidekick-capability"];
        const capability = typeof given === "string" ? given : "";
        const kind = capability.split(":").pop();
        if (kind !== "decide" && kind !== "erase" && kind !== "admin") continue;
        // The gateway rows, the phone's own erase routes of the trash and its suggestion decisions.
        const tool = /\/tools\/([a-z_]+)$/.exec(route)?.[1];
        if (tool) guarded.add(tool);
        else if (route.endsWith("/erase")) guarded.add("erase_trashed_task");
        else if (route.endsWith("/trash/empty")) guarded.add("empty_trash");
        else if (route.endsWith("/suggestions/decisions"))
          guarded.add("decide_suggestions");
        else if (route.endsWith("/suggestions/group-approvals"))
          guarded.add("approve_suggestion_group");
        else if (route.endsWith("/undo")) guarded.add("undo_suggestion");
      }
    }
    // Listing the connections reads; it shares the admin capability with revoking one.
    guarded.delete("list_connections");
    expect(guarded.size).toBeGreaterThan(10);
    expect(
      [...guarded].filter((tool) => !CONFIRMED_TOOL_NAMES.includes(tool)),
    ).toEqual([]);
  });
});

describe("the transport asks before it sends a guarded call", () => {
  const approve = {
    draft_id: ID,
    digest: "a".repeat(64),
    decision: "approve",
  };

  it("approves a reply only after a yes, with the ticket the read handed out, once", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/get_communication_item")
        ? wrapped(
            "get_communication_item",
            { drafts: [] },
            { [`decide_communication_draft.approve:${ID}`]: TICKET },
          )
        : wrapped("decide_communication_draft", {
            draft: { state: "approved" },
          }),
    );
    const transport = new CompanionRoomTransport(native);
    await transport.call("get_communication_item", { item_id: ID });

    await transport.call("decide_communication_draft", {
      ...approve,
      idempotency_key: "decide-draft-0001",
    });

    expect(native.confirmDecision).toHaveBeenCalledExactlyOnceWith({
      reason: "send",
    });
    expect(native.requests[1]).toEqual({
      method: "POST",
      path: "/companion/v1/tools/decide_communication_draft",
      body: { ...approve, decision_ticket: TICKET },
      idempotencyKey: "decide-draft-0001",
    });
    // The question came before the request.
    const asked = native.confirmDecision.mock.invocationCallOrder[0] ?? 0;
    const sent = native.request.mock.invocationCallOrder[1] ?? 0;
    expect(asked).toBeLessThan(sent);
  });

  it("asks whether it may be saved as a draft when that is what the reply on screen says", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/get_communication_item")
        ? wrapped(
            "get_communication_item",
            {
              drafts: [
                {
                  digest: approve.digest,
                  destination: { delivery_mode: "provider_draft" },
                },
                {
                  digest: "b".repeat(64),
                  destination: { delivery_mode: "send" },
                },
              ],
            },
            { [`decide_communication_draft.approve:${ID}`]: TICKET },
          )
        : wrapped("decide_communication_draft", {}),
    );
    const transport = new CompanionRoomTransport(native);
    await transport.call("get_communication_item", {
      item_id: ID,
      shows_digest: "v3",
    });
    // What the room says it shows goes through the phone unchanged.
    expect(native.requests[0]?.body).toEqual({
      item_id: ID,
      shows_digest: "v3",
    });
    native.confirmDecision.mockResolvedValue(DENIED);
    for (const digest of [approve.digest, "b".repeat(64), "c".repeat(64)])
      await transport
        .call("decide_communication_draft", { ...approve, digest })
        .catch(() => undefined);
    expect(native.confirmDecision.mock.calls.map(([asked]) => asked)).toEqual([
      { reason: "draft" },
      { reason: "send" },
      { reason: "send" },
    ]);
  });

  it("sends nothing on a no, and keeps the ticket for the next try", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/get_communication_item")
        ? wrapped(
            "get_communication_item",
            { drafts: [] },
            { [`decide_communication_draft.approve:${ID}`]: TICKET },
          )
        : wrapped("decide_communication_draft", {}),
    );
    const transport = new CompanionRoomTransport(native);
    await transport.call("get_communication_item", { item_id: ID });
    native.confirmDecision.mockResolvedValueOnce(DENIED);

    const refused = await transport
      .call("decide_communication_draft", approve)
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(HostToolError);
    expect((refused as HostToolError).code).toBe("confirmation_declined");
    expect(native.requests.map((request) => request.path)).toEqual([
      "/companion/v1/tools/get_communication_item",
    ]);

    // A yes the second time sends the same ticket: the no spent nothing.
    await transport.call("decide_communication_draft", approve);
    expect(
      (native.requests.at(-1)?.body as Record<string, unknown>).decision_ticket,
    ).toBe(TICKET);
  });

  it("does not ask about withdrawing a reply, and does not ask for a read", async () => {
    const native = fakeNative(() => wrapped("any", {}));
    const transport = new CompanionRoomTransport(native);

    await transport.call("decide_communication_draft", {
      ...approve,
      decision: "revoke",
    });
    await transport.call("get_communication_item", { item_id: ID });

    expect(native.confirmDecision).not.toHaveBeenCalled();
    expect(native.requests).toHaveLength(2);
  });

  it("says so when the phone has no screen lock, and sends nothing", async () => {
    const native = fakeNative(() => wrapped("any", {}));
    native.confirmDecision.mockResolvedValueOnce(NO_LOCK);
    const transport = new CompanionRoomTransport(native);

    const refused = await transport
      .call("decide_communication_draft", approve)
      .catch((error: unknown) => error);

    expect((refused as HostToolError).code).toBe("confirmation_unavailable");
    expect(native.requests).toEqual([]);
  });

  it("treats a question that could not be asked, and a phone build that cannot ask, as a no", async () => {
    const native = fakeNative(() => wrapped("any", {}));
    native.confirmDecision.mockRejectedValueOnce(nativeError("internal"));
    const transport = new CompanionRoomTransport(native);
    const failed = await transport
      .call("decide_communication_draft", approve)
      .catch((error: unknown) => error);
    expect((failed as HostToolError).code).toBe("confirmation_declined");

    const { confirmDecision: _omitted, ...older } = fakeNative(() =>
      wrapped("any", {}),
    );
    void _omitted;
    const oldRequests: unknown[] = [];
    const oldTransport = new CompanionRoomTransport({
      ...older,
      request: (request) => {
        oldRequests.push(request);
        return Promise.resolve(wrapped("any", {}));
      },
    });
    const none = await oldTransport
      .call("decide_communication_draft", approve)
      .catch((error: unknown) => error);
    expect((none as HostToolError).code).toBe("confirmation_declined");
    expect(oldRequests).toEqual([]);
  });

  it.each([
    ["approve_automation", { automation_id: ID, spec_digest: "d" }, "approve"],
    ["approve_ai_plan", { task_id: ID, digest: "d" }, "approve"],
    ["run_ai_plan", { task_id: ID, digest: "d" }, "run"],
    [
      "revoke_connection",
      { kind: "companion_device", connection_id: ID },
      "revoke",
    ],
    [
      "remove_contact_alias",
      { contact_id: ID, value: "x", expected_version: 1 },
      "erase",
    ],
    ["set_memory_settings", { expected_version: 1, confirm: true }, "erase"],
    ["empty_trash", { confirmed: true }, "erase"],
    ["process_library_capture", { item_id: ID, expected_version: 1 }, "erase"],
    [
      "approve_suggestion_group",
      { group_digest: "a".repeat(64), suggestion_ids: [ID] },
      "approve",
    ],
    ["undo_suggestion", { suggestion_id: ID, expected_version: 2 }, "approve"],
    [
      "decide_suggestions",
      {
        items: [
          { suggestion_id: ID, expected_version: 1, decision: "approve" },
        ],
      },
      "approve",
    ],
    ["decide_review_facts", { proposal_id: ID, accepted_ids: [ID] }, "approve"],
    [
      "erase_trashed_task",
      { task_id: ID, version: 3, confirmed: true },
      "erase",
    ],
  ] as const)(
    "%s asks first and sends nothing when the answer is no",
    async (name, args, reason) => {
      const native = fakeNative(() => wrapped(name, {}));
      const transport = new CompanionRoomTransport(native);

      // A yes goes through, after one question (a decision tool first reads what hands it a ticket, which asks nothing).
      await transport.call(name, args);
      expect(native.confirmDecision).toHaveBeenCalledExactlyOnceWith({
        reason,
      });
      expect(native.requests.length).toBeGreaterThan(0);

      native.requests.length = 0;
      native.confirmDecision.mockResolvedValueOnce(DENIED);
      const refused = await transport
        .call(name, args)
        .catch((error: unknown) => error);

      expect((refused as HostToolError).code).toBe("confirmation_declined");
      expect(native.requests).toEqual([]);
    },
  );

  it("never leaves a ticket in the answer to the room or the question", async () => {
    const native = fakeNative(() =>
      wrapped(
        "approve_ai_plan",
        { plan: {} },
        { [`approve_ai_plan:${ID}`]: NEXT_TICKET },
      ),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("approve_ai_plan", { task_id: ID, digest: "d" });

    expect(JSON.stringify(native.confirmDecision.mock.calls)).not.toContain(
      NEXT_TICKET,
    );
  });
});
