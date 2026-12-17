import { describe, expect, it } from "vitest";
import { createConnectionsTransport } from "@/features/control-app/connections-transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import {
  createOperationStatusCheck,
  statusRefused,
} from "@/features/mcp-apps/operation-status";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const LOST = "0192f0e0-1234-7abc-8def-0123456789ab";
const OWN = "0192f0e0-1234-7abc-8def-0123456789ac";
const TICKET = "v1.1893456000.nonce-one.mac-one";
const NEXT_TICKET = "v1.1893456000.nonce-two.mac-two";
const CONNECTIONS = {
  items: [
    { kind: "companion_device", id: LOST, label: "Samsung", status: "active" },
    { kind: "companion_device", id: OWN, label: "Pixel", status: "active" },
  ],
  truncated: false,
};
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

describe("the Control tools of the device tool gateway (ADR-016)", () => {
  it("offers the Control tools and the connections view reads and revokes through them", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of [
      "list_recent_changes",
      "show_work_changes",
      "list_assistant_activity",
      "get_memory_status",
      "get_ai_usage",
      "get_operation_status",
      "exclude_from_memory",
      "set_memory_settings",
      "list_connections",
      "revoke_connection",
    ]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    const view = createConnectionsTransport(
      transport.call,
      transport.supportsTool,
    );
    expect(view.connections).toBeDefined();
    expect(view.revokeConnection).toBeDefined();
  });

  it("sends the ticket the list handed out with the revocation, once, in the body", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/list_connections")
        ? wrapped("list_connections", CONNECTIONS, {
            [`revoke_connection:${LOST}`]: TICKET,
          })
        : wrapped("revoke_connection", { status: "revoked" }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("list_connections", {});
    await transport.call("revoke_connection", {
      kind: "companion_device",
      connection_id: LOST,
    });

    expect(native.requests.map((request) => request.path)).toEqual([
      "/companion/v1/tools/list_connections",
      "/companion/v1/tools/revoke_connection",
    ]);
    expect(native.requests[1]).toEqual({
      method: "POST",
      path: "/companion/v1/tools/revoke_connection",
      body: {
        kind: "companion_device",
        connection_id: LOST,
        decision_ticket: TICKET,
      },
    });
  });

  it("reads the list first when no ticket is held, and never sends a ticket twice", async () => {
    let issued = 0;
    const native = fakeNative((request) => {
      if (request.path.endsWith("/list_connections")) {
        issued += 1;
        return wrapped("list_connections", CONNECTIONS, {
          [`revoke_connection:${LOST}`]: issued === 1 ? TICKET : NEXT_TICKET,
        });
      }
      return wrapped("revoke_connection", { status: "revoked" });
    });
    const transport = new CompanionRoomTransport(native);
    const args = { kind: "companion_device", connection_id: LOST };

    await transport.call("revoke_connection", args);
    await transport.call("revoke_connection", args);

    const sent = native.requests
      .filter((request) => request.path.endsWith("/revoke_connection"))
      .map(
        (request) => (request.body as Record<string, unknown>).decision_ticket,
      );
    expect(sent).toEqual([TICKET, NEXT_TICKET]);
    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual([
      "list_connections",
      "revoke_connection",
      "list_connections",
      "revoke_connection",
    ]);
  });

  it("sends the revocation without a ticket when the list cannot be read, and the server's refusal reaches the room", async () => {
    const native = fakeNative(() => FORBIDDEN);
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("revoke_connection", {
        kind: "companion_device",
        connection_id: LOST,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
    expect(native.requests.at(-1)?.body).toEqual({
      kind: "companion_device",
      connection_id: LOST,
    });
  });

  it("answers a device's refusal to revoke itself with the server's closed conflict", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/list_connections")
        ? wrapped("list_connections", CONNECTIONS, {
            [`revoke_connection:${OWN}`]: TICKET,
          })
        : {
            status: 409,
            body: {
              code: "conflict",
              reason: "own_device",
              api_version: "companion.v1",
            },
          },
    );
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("revoke_connection", {
        kind: "companion_device",
        connection_id: OWN,
      })
      .catch((e: unknown) => e);

    expect((error as HostToolError).code).toBe("conflict");
  });

  it("sends the arguments of a memory change as the body with no key of its own", async () => {
    const native = fakeNative(() =>
      wrapped("set_memory_settings", { status: "changed" }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("set_memory_settings", {
      expected_version: 2,
      paused: true,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/set_memory_settings",
        body: { expected_version: 2, paused: true },
      },
    ]);
  });

  it("asks whether a write was recorded with its key in the header, and the status as the answer", async () => {
    const native = fakeNative(() =>
      wrapped("get_operation_status", { status: "recorded", result_ref: null }),
    );
    const transport = new CompanionRoomTransport(native);

    const check = createOperationStatusCheck(
      transport.call,
      transport.supportsTool("get_operation_status"),
    );
    await expect(
      check?.("status-key-0001", "write_journal_entry"),
    ).resolves.toBe("recorded");

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/get_operation_status",
        body: { operation: "write_journal_entry" },
        idempotencyKey: "status-key-0001",
      },
    ]);
  });

  it("refuses the question with the closed forbidden code when the phone lacks the room's capability", async () => {
    const transport = new CompanionRoomTransport(fakeNative(() => FORBIDDEN));
    const check = createOperationStatusCheck(transport.call, true);

    const error = await check?.(
      "status-key-0001",
      "decide_communication_draft",
    ).catch((e: unknown) => e);

    expect(statusRefused(error)).toBe(true);
  });
});
