import { describe, expect, it } from "vitest";
import { createAutomationTransport } from "@/features/start-app/automations/transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const ID = "0192f0e0-1234-7abc-8def-0123456789ab";
const DIGEST = "a".repeat(64);
const TICKET = "v1.1893456000.nonce-one.mac-one";
const NEXT_TICKET = "v1.1893456000.nonce-two.mac-two";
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

describe("the automation tools of the device tool gateway (ADR-016)", () => {
  it("offers the five automation tools and never the run or the file export", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of [
      "list_automations",
      "get_automation",
      "save_automation",
      "approve_automation",
      "get_automation_report",
    ]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    for (const name of [
      "start_automation_run",
      "record_automation_results",
      "export_automation_report_html",
    ]) {
      expect(transport.supportsTool(name)).toBe(false);
    }
    const view = createAutomationTransport(transport);
    expect(view.offered).toBe(true);
    expect(view.report).toBeDefined();
    expect(view.approve).toBeDefined();
  });

  it("sends a save with its idempotency key in the header and never in the body", async () => {
    const native = fakeNative(() =>
      wrapped("save_automation", { automation: { id: ID } }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("save_automation", {
      changes: { title: "Hyresmail" },
      idempotency_key: "auto-save-0001",
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/save_automation",
        body: { changes: { title: "Hyresmail" } },
        idempotencyKey: "auto-save-0001",
      },
    ]);
  });

  it("sends the ticket the read handed out with the approval, once, in the body", async () => {
    let issued = 0;
    const native = fakeNative((request) => {
      if (request.path.endsWith("/get_automation")) {
        issued += 1;
        return wrapped(
          "get_automation",
          { automation: { id: ID } },
          {
            [`approve_automation:${ID}`]: issued === 1 ? TICKET : NEXT_TICKET,
          },
        );
      }
      return wrapped("approve_automation", { automation: { id: ID } });
    });
    const transport = new CompanionRoomTransport(native);
    const args = {
      automation_id: ID,
      spec_digest: DIGEST,
      idempotency_key: "auto-approve-0001",
    };

    await transport.call("approve_automation", args);
    await transport.call("approve_automation", args);

    const sent = native.requests
      .filter((request) => request.path.endsWith("/approve_automation"))
      .map(
        (request) => (request.body as Record<string, unknown>).decision_ticket,
      );
    expect(sent).toEqual([TICKET, NEXT_TICKET]);
    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual([
      "get_automation",
      "approve_automation",
      "get_automation",
      "approve_automation",
    ]);
    expect(native.requests[1]).toMatchObject({
      body: {
        automation_id: ID,
        spec_digest: DIGEST,
        decision_ticket: TICKET,
      },
      idempotencyKey: "auto-approve-0001",
    });
  });

  it("lets the server's refusal reach the room when the automation cannot be read", async () => {
    const native = fakeNative(() => FORBIDDEN);
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("approve_automation", {
        automation_id: ID,
        spec_digest: DIGEST,
        idempotency_key: "auto-approve-0002",
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
    expect(native.requests.at(-1)?.body).toEqual({
      automation_id: ID,
      spec_digest: DIGEST,
    });
  });
});
