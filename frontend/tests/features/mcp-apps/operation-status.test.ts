import { describe, expect, it, vi } from "vitest";

import { createCommunicationsTransport } from "@/features/communications-app/transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  createOperationStatusCheck,
  statusRefused,
} from "@/features/mcp-apps/operation-status";

describe("the question whether a write was recorded", () => {
  it("sends the room to reading only for a refusal or an older server without the tool", () => {
    for (const code of ["forbidden", "not_found", "method_not_allowed"])
      expect(statusRefused(new HostToolError(code))).toBe(true);
    for (const code of ["internal_error", "unavailable", "conflict"])
      expect(statusRefused(new HostToolError(code))).toBe(false);
    expect(statusRefused(new Error("offline"))).toBe(false);
  });

  it("names the key and the tool, and answers the status", async () => {
    const call = vi.fn(() =>
      Promise.resolve({ status: "unknown", result_ref: null }),
    );
    const check = createOperationStatusCheck(call as never, true);
    await expect(check?.("key-1", "write_journal_entry")).resolves.toBe(
      "unknown",
    );
    expect(call).toHaveBeenCalledWith("get_operation_status", {
      idempotency_key: "key-1",
      operation: "write_journal_entry",
    });
  });

  it("is absent where the host does not answer the tool", () => {
    expect(createOperationStatusCheck(vi.fn() as never, false)).toBeUndefined();
    const call = vi.fn();
    expect(
      createCommunicationsTransport(
        call as never,
        (name) => name !== "get_operation_status",
      ).decisionStatus,
    ).toBeUndefined();
  });

  it("asks about a decision of a communication draft", async () => {
    const call = vi.fn(() =>
      Promise.resolve({ status: "recorded", result_ref: null }),
    );
    const transport = createCommunicationsTransport(call as never);
    await expect(transport.decisionStatus?.("key-2")).resolves.toBe("recorded");
    expect(call).toHaveBeenCalledWith("get_operation_status", {
      idempotency_key: "key-2",
      operation: "decide_communication_draft",
    });
  });
});
