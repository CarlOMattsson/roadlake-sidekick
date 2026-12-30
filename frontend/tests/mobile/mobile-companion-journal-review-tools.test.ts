import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { createReviewTransport } from "@/features/start-app/review/transport";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";

const ID = "0192f0e0-1234-7abc-8def-0123456789ab";
const FORBIDDEN = {
  status: 403,
  body: { code: "forbidden", api_version: "companion.v1" },
};

function wrapped(tool: string, structured: unknown) {
  return ok({ api_version: "companion.v1", tool, structured });
}

describe("the Journal, Shopping and Repetition tools of the device tool gateway (ADR-016)", () => {
  it("offers the tools the room's own routes do not answer, and never a photo's file", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of [
      "get_daily_journal_summary",
      "set_daily_journal_summary",
      "list_pending_journal",
      "create_journal_source",
      "create_manual_journal_entry",
      "get_journal_draft",
      "update_journal_draft",
      "reject_journal_draft",
      "finalize_journal_draft",
      "set_shopping_items_purchased",
      "get_review",
      "get_review_card",
      "answer_review",
      "suspend_review_card",
      "update_review_settings",
    ]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    // A photo's files have routes of their own; its caption and its removal carry none.
    for (const name of ["add_journal_photo", "get_journal_photo"])
      expect(GATEWAY_TOOLS).not.toContain(name);
    for (const name of [
      "update_journal_photo",
      "trash_journal_photo",
      "restore_journal_photo",
    ])
      expect(GATEWAY_TOOLS).toContain(name);
    // The Start room offers its repetition once the card and the answer are there.
    expect(createReviewTransport(transport).offered).toBe(true);
  });

  it("keeps the entries and the shopping items on their own routes", async () => {
    const native = fakeNative(() => ok({ entry: { id: ID } }));
    const transport = new CompanionRoomTransport(native);

    await transport.call("write_journal_entry", {
      journal_date: "2026-07-21",
      title: "En dag",
      source_text: "Text",
      idempotency_key: "journal-0001",
    });
    await transport.call("set_shopping_item_purchased", {
      item_id: ID,
      version: 1,
      purchased: true,
      idempotency_key: "shop-0001",
    });

    expect(
      native.requests.map((request) => request.path.includes("/tools/")),
    ).toEqual([false, false]);
  });

  it("sends a write with its key in the header, and a read of the same room with none", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("reject_journal_draft", {
      draft_id: ID,
      expected_version: 1,
      idempotency_key: "draft-0001",
    });
    await transport.call("get_journal_draft", { draft_id: ID });
    await transport.call("get_review_card", { card_id: ID });
    await transport.call("answer_review", {
      card_id: ID,
      grade: "good",
      reviewed_at: "2026-12-16T10:00:00Z",
      idempotency_key: "review-0001",
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/reject_journal_draft",
        body: { draft_id: ID, expected_version: 1 },
        idempotencyKey: "draft-0001",
      },
      {
        method: "POST",
        path: "/companion/v1/tools/get_journal_draft",
        body: { draft_id: ID },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/get_review_card",
        body: { card_id: ID },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/answer_review",
        body: {
          card_id: ID,
          grade: "good",
          reviewed_at: "2026-12-16T10:00:00Z",
        },
        idempotencyKey: "review-0001",
      },
    ]);
  });

  it("keeps one key for a write that came without one, so its retry repeats it", async () => {
    const native = fakeNative(() => {
      throw nativeError("network");
    });
    const transport = new CompanionRoomTransport(native);
    const args = {
      items: [{ item_id: ID, version: 2 }],
      purchased: true,
    };

    await transport.call("set_shopping_items_purchased", args).catch(() => {});
    await transport.call("set_shopping_items_purchased", args).catch(() => {});

    const keys = native.requests.map((request) => request.idempotencyKey);
    expect(keys[0]).toBeDefined();
    expect(keys[1]).toBe(keys[0]);
  });

  it("lets the server's refusal reach the room, and sends no word of the draft in the error", async () => {
    const native = fakeNative(() => FORBIDDEN);
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("finalize_journal_draft", {
        draft_id: ID,
        expected_version: 1,
        title: "Hemlig titel",
        idempotency_key: "draft-0002",
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
    expect(String((error as HostToolError).message)).not.toContain(
      "Hemlig titel",
    );
  });
});
