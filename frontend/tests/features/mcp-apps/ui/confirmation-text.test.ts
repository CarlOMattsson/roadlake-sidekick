import { describe, expect, it } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  confirmationRefusalOf,
  confirmationRefusalOfError,
} from "@/features/mcp-apps/ui/confirmation-text";
import { writeFailure } from "@/lib/mcp/errors";

describe("a refused confirmation is not a generic failure", () => {
  it("maps the two closed codes to their own write failures", () => {
    expect(writeFailure(new HostToolError("confirmation_declined"))).toBe(
      "declined",
    );
    expect(writeFailure(new HostToolError("confirmation_unavailable"))).toBe(
      "no_lock",
    );
    expect(writeFailure(new HostToolError("internal_error"))).toBe("failed");
  });

  it("recognises the refusal in a failure and in an error, and nothing else", () => {
    expect(confirmationRefusalOf("declined")).toBe("declined");
    expect(confirmationRefusalOf("no_lock")).toBe("no_lock");
    for (const other of ["failed", "forbidden", "conflict", undefined] as const)
      expect(confirmationRefusalOf(other)).toBeUndefined();
    expect(
      confirmationRefusalOfError(new HostToolError("confirmation_declined")),
    ).toBe("declined");
    expect(
      confirmationRefusalOfError(new HostToolError("conflict")),
    ).toBeUndefined();
  });
});
