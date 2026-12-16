import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { createHomeTransport } from "@/features/start-app/home/transport";
import { createPrioritiesTransport } from "@/features/start-app/priorities/transport";
import {
  CompanionNetworkError,
  CompanionRoomTransport,
  NotInAppError,
} from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";

const KEY = "prio-key-0000001";
const BOARD = { version: 3, top: [], important: [], not_now: [] };

/** What the server answers for a device tool: the tool's structured content in the wrapper. */
function wrapped(tool: string, structured: unknown) {
  return ok({ api_version: "companion.v1", tool, structured });
}

describe("the device tool gateway of the companion transport (ADR-016)", () => {
  it("answers get_priorities with the tool's structured content from POST /tools/get_priorities", async () => {
    const native = fakeNative(() => wrapped("get_priorities", BOARD));
    const transport = new CompanionRoomTransport(native);

    const result = await transport.call("get_priorities", {});

    expect(result).toEqual(BOARD);
    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/get_priorities",
        body: {},
      },
    ]);
  });

  it("sends the arguments of a read as the body and nothing as a path or query", async () => {
    const native = fakeNative(() => wrapped("get_priorities", BOARD));
    const transport = new CompanionRoomTransport(native);

    await transport.call("get_priorities", {
      include_history: true,
      limit: 20,
    });

    expect(native.requests[0]).toEqual({
      method: "POST",
      path: "/companion/v1/tools/get_priorities",
      body: { include_history: true, limit: 20 },
    });
  });

  it("moves the idempotency key of a write into the header and out of the body", async () => {
    const native = fakeNative(() => wrapped("set_priorities", BOARD));
    const transport = new CompanionRoomTransport(native);
    const args = {
      expected_version: 3,
      changes: [{ op: "add", tier: "top", title: "Ring mamma" }],
      idempotency_key: KEY,
    };

    await transport.call("set_priorities", args);

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/set_priorities",
        body: { expected_version: 3, changes: args.changes },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("keeps one key for a write that came without one, so its retry repeats it", async () => {
    const native = fakeNative(() => {
      throw nativeError("network");
    });
    const transport = new CompanionRoomTransport(native);
    const args = {
      expected_version: 3,
      changes: [{ op: "remove", id: "0192f0e0-1234-7abc-8def-0123456789ab" }],
    };

    const first = await transport
      .call("set_priorities", args)
      .catch((e: unknown) => e);
    await transport.call("set_priorities", args).catch(() => undefined);

    expect(first).toBeInstanceOf(CompanionNetworkError);
    expect(native.requests).toHaveLength(2);
    const [one, two] = native.requests;
    expect(one?.idempotencyKey).toMatch(/.{8,}/);
    expect(two?.idempotencyKey).toBe(one?.idempotencyKey);
  });

  it("refuses a key that is too short before anything is sent", async () => {
    const native = fakeNative(() => ok({}));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("set_priorities", {
        expected_version: 1,
        changes: [],
        idempotency_key: "short",
      })
      .catch((e: unknown) => e);

    expect((error as HostToolError).code).toBe("validation_error");
    expect(native.requests).toEqual([]);
  });

  it("offers exactly the listed tools, and answers any other name as not in the app", async () => {
    const native = fakeNative(() => ok({}));
    const transport = new CompanionRoomTransport(native);

    for (const name of GATEWAY_TOOLS)
      expect(transport.supportsTool(name)).toBe(true);
    for (const name of [
      "record_communication_delivery",
      "get_contact",
      "execute",
    ])
      expect(transport.supportsTool(name)).toBe(false);
    const error = await transport
      .call("begin_communication_delivery", {})
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotInAppError);
    expect(native.requests).toEqual([]);
  });

  it("sends a contact read as a body and a contact write with its key in the header", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", { contacts: [] }),
    );
    const transport = new CompanionRoomTransport(native);
    const contact = "019f0000-0000-7000-8000-0000000000e1";
    const project = "019f0000-0000-7000-8000-0000000000f1";

    await transport.call("list_contacts", { q: "Anna", limit: 25 });
    await transport.call("link_contact_to_project", {
      contact_id: contact,
      project_id: project,
      idempotency_key: KEY,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/list_contacts",
        body: { q: "Anna", limit: 25 },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/link_contact_to_project",
        body: { contact_id: contact, project_id: project },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("offers every contact tool, and leaves a contact's tasks to their own route", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/contacts")
        ? ok({ items: [], next_cursor: null })
        : ok({}),
    );
    const transport = new CompanionRoomTransport(native);

    for (const name of [
      "list_contacts",
      "get_contact_context",
      "create_contact",
      "update_contact",
      "archive_contact",
      "restore_contact",
      "add_contact_alias",
      "remove_contact_alias",
      "link_contact_to_project",
      "unlink_contact_from_project",
      "link_contact_to_task",
      "unlink_contact_from_task",
    ])
      expect(transport.supportsTool(name)).toBe(true);
    // list_task_contacts is answered once, by the task route, not by the gateway.
    expect(transport.supportsTool("list_task_contacts")).toBe(true);
    expect(GATEWAY_TOOLS).not.toContain("list_task_contacts");
    await transport.call("list_task_contacts", {
      task_id: "019f0000-0000-7000-8000-0000000000a1",
    });
    expect(native.requests[0]?.path).toBe(
      "/companion/v1/tasks/019f0000-0000-7000-8000-0000000000a1/contacts",
    );
  });

  it("sends the board read as a body and a column order or a batch with its key in the header", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", { items: [] }),
    );
    const transport = new CompanionRoomTransport(native);
    const task = "019f0000-0000-7000-8000-0000000000a1";

    await transport.call("get_work_board", { limit: 25, status: "todo" });
    await transport.call("reorder_work_board_column", {
      status: "todo",
      items: [{ task_id: task, version: 2 }],
      idempotency_key: KEY,
    });
    await transport.call("reschedule_tasks", {
      items: [{ task_id: task, expected_version: 2, when: "tomorrow" }],
      idempotency_key: KEY,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/get_work_board",
        body: { limit: 25, status: "todo" },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/reorder_work_board_column",
        body: { status: "todo", items: [{ task_id: task, version: 2 }] },
        idempotencyKey: KEY,
      },
      {
        method: "POST",
        path: "/companion/v1/tools/reschedule_tasks",
        body: {
          items: [{ task_id: task, expected_version: 2, when: "tomorrow" }],
        },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("keeps one key for a step action written without one, so its retry repeats it", async () => {
    const native = fakeNative(() => {
      throw nativeError("network");
    });
    const transport = new CompanionRoomTransport(native);
    const args = {
      step_id: "019f0000-0000-7000-8000-0000000000b1",
      title: "Ring",
    };

    await transport.call("create_step_action", args).catch(() => undefined);
    await transport.call("create_step_action", args).catch(() => undefined);

    const [one, two] = native.requests;
    expect(one?.idempotencyKey).toMatch(/.{8,}/);
    expect(two?.idempotencyKey).toBe(one?.idempotencyKey);
  });

  it("offers every board and step tool, and leaves a task's references to their own route", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/external-references")
        ? ok({ items: [], next_cursor: null })
        : ok({}),
    );
    const transport = new CompanionRoomTransport(native);

    for (const name of [
      "get_work_board",
      "reorder_work_board_column",
      "list_step_actions",
      "create_step_action",
      "update_step_action",
      "complete_step_action",
      "reorder_step_actions",
      "reorder_task_steps",
      "create_tasks",
      "review_tasks",
      "reschedule_tasks",
      "link_external_reference_to_task",
    ]) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
      expect(transport.supportsCall(name, {})).toBe(true);
    }
    // list_task_external_references is answered once, by the task route, not by the gateway.
    expect(transport.supportsTool("list_task_external_references")).toBe(true);
    expect(GATEWAY_TOOLS).not.toContain("list_task_external_references");
    await transport.call("list_task_external_references", {
      task_id: "019f0000-0000-7000-8000-0000000000a1",
    });
    expect(native.requests[0]?.path).toBe(
      "/companion/v1/tasks/019f0000-0000-7000-8000-0000000000a1/external-references",
    );
    // The steps tools that have no row stay out.
    for (const name of ["archive_step_action", "restore_step_action"])
      expect(transport.supportsTool(name)).toBe(false);
  });

  it("turns the server's closed problem into the room's error, with its code and reason", async () => {
    const native = fakeNative(() => ({
      status: 409,
      body: {
        code: "conflict",
        reason: "stale_version",
        api_version: "companion.v1",
      },
    }));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("set_priorities", {
        expected_version: 1,
        changes: [],
        idempotency_key: KEY,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("conflict");
    expect((error as HostToolError).reason).toBe("stale_version");
  });

  it.each([
    "ai_runner_off",
    "ai_budget_reached",
    "ai_limit_reached",
    "plan_changed",
    "own_device",
  ])("hands the room the closed conflict reason %s", async (reason) => {
    const native = fakeNative(() => ({
      status: 409,
      body: { code: "conflict", reason, api_version: "companion.v1" },
    }));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("set_priorities", {
        expected_version: 1,
        changes: [],
        idempotency_key: KEY,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).reason).toBe(reason);
  });

  it.each([
    [409, "Hemlig anteckning om skilsmässan"],
    [409, "not_a_known_reason"],
    [403, "plan_changed"],
    [422, "own_device"],
  ])(
    "drops a reason that is not a known conflict reason (%s, %s)",
    async (status, reason) => {
      const native = fakeNative(() => ({
        status,
        body: { reason, api_version: "companion.v1" },
      }));
      const transport = new CompanionRoomTransport(native);

      const error = await transport
        .call("set_priorities", {
          expected_version: 1,
          changes: [],
          idempotency_key: KEY,
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HostToolError);
      expect((error as HostToolError).reason).toBeUndefined();
    },
  );

  it("treats an answer without structured content as a failed call", async () => {
    const native = fakeNative(() => ok({ api_version: "companion.v1" }));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("get_priorities", {})
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
  });

  it("sends the ready conversations of Start through the gateway, writes with a key in the header", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", { conversations: [] }),
    );
    const transport = new CompanionRoomTransport(native);
    const id = "0192f0e0-1234-7abc-8def-0123456789ab";

    await transport.call("list_ready_conversations", { state: "active" });
    await transport.call("skip_ready_conversation", {
      conversation_id: id,
      undo: true,
      idempotency_key: KEY,
    });
    await transport.call("start_ready_conversation", {
      conversation_id: id,
      idempotency_key: KEY,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/list_ready_conversations",
        body: { state: "active" },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/skip_ready_conversation",
        body: { conversation_id: id, undo: true },
        idempotencyKey: KEY,
      },
      {
        method: "POST",
        path: "/companion/v1/tools/start_ready_conversation",
        body: { conversation_id: id },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("is what Start skips a ready conversation through on the phone", async () => {
    const native = fakeNative(() => wrapped("skip_ready_conversation", {}));
    const transport = new CompanionRoomTransport(native);

    const home = createHomeTransport(transport);

    expect(home.skip).toBeDefined();
    await home.skip?.("0192f0e0-1234-7abc-8def-0123456789ab", false, KEY);
    expect(native.requests[0]?.path).toBe(
      "/companion/v1/tools/skip_ready_conversation",
    );
    expect(native.requests[0]?.idempotencyKey).toBe(KEY);
  });

  it("keeps one key for a ready conversation save that came without one", async () => {
    const native = fakeNative(() => {
      throw nativeError("network");
    });
    const transport = new CompanionRoomTransport(native);
    const args = { changes: { title: "Morgon" } };

    await transport.call("save_ready_conversation", args).catch(() => 0);
    await transport.call("save_ready_conversation", args).catch(() => 0);

    const [one, two] = native.requests;
    expect(one?.idempotencyKey).toMatch(/.{8,}/);
    expect(two?.idempotencyKey).toBe(one?.idempotencyKey);
  });

  it("is what the priorities card reads and writes through on the phone", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", BOARD),
    );
    const transport = new CompanionRoomTransport(native);

    const api = createPrioritiesTransport(transport);

    expect(api.offered).toBe(true);
    expect(api.write).toBeDefined();
    expect(await api.read()).toEqual(BOARD);
    expect(native.requests[0]?.path).toBe("/companion/v1/tools/get_priorities");
  });
});
