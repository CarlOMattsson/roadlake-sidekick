import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { createWorkTransport } from "@/features/work-app/transport/work-transport";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, ok } from "@tests/helpers/fake-native";

const TASK_ID = "0192f0e0-1234-7abc-8def-0123456789ab";
const RUN_ID = "0192f0e0-1234-7abc-8def-0123456789ac";
const DIGEST = "a".repeat(64);
const TICKET = "v1.1893456000.nonce-one.mac-one";
const NEXT_TICKET = "v1.1893456000.nonce-two.mac-two";
const KEY = "ai-plan-key-0001";
const AI_PLAN = [
  "get_ai_plan",
  "set_ai_plan",
  "approve_ai_plan",
  "run_ai_plan",
  "list_ai_steps",
  "get_ai_step_run",
  "cancel_ai_step_run",
  "review_ai_step_result",
];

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

describe("the AI plan tools of the device tool gateway (ADR-016)", () => {
  it("offers the eight plan tools and never starting or reporting", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of AI_PLAN) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    for (const name of ["start_ai_step", "report_ai_step_result"]) {
      expect(GATEWAY_TOOLS).not.toContain(name);
      expect(transport.supportsTool(name)).toBe(false);
    }
  });

  it("classes a write by its name: a read goes without a key, every other tool with one in the header", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("get_ai_plan", { task_id: TASK_ID });
    await transport.call("list_ai_steps", { state: "ready" });
    await transport.call("get_ai_step_run", {
      run_id: RUN_ID,
      include_content: true,
    });
    await transport.call("set_ai_plan", {
      task_id: TASK_ID,
      task_version: 3,
      steps: [{ performer: "ai", title: "Slå upp", ai_spec: { goal: "x" } }],
      idempotency_key: KEY,
    });
    await transport.call("review_ai_step_result", {
      run_id: RUN_ID,
      run_version: 2,
      decision: "accept",
    });

    const sent = native.requests.map((request) => [
      request.path.split("/").pop(),
      request.idempotencyKey === undefined ? "no key" : "key",
    ]);
    expect(sent).toEqual([
      ["get_ai_plan", "no key"],
      ["list_ai_steps", "no key"],
      ["get_ai_step_run", "no key"],
      ["set_ai_plan", "key"],
      ["review_ai_step_result", "key"],
    ]);
    expect(native.requests[3]).toMatchObject({
      body: { task_id: TASK_ID, task_version: 3 },
      idempotencyKey: KEY,
    });
    expect(native.requests[3]?.body).not.toHaveProperty("idempotency_key");
  });

  it("sends the ticket the plan's read handed out with the approval, once, in the body", async () => {
    let issued = 0;
    const native = fakeNative((request) => {
      if (request.path.endsWith("/get_ai_plan")) {
        issued += 1;
        return wrapped(
          "get_ai_plan",
          { plan: { task_id: TASK_ID, digest: DIGEST } },
          {
            [`approve_ai_plan:${TASK_ID}`]: issued === 1 ? TICKET : NEXT_TICKET,
          },
        );
      }
      return wrapped("approve_ai_plan", { plan: { state: "approved" } });
    });
    const transport = new CompanionRoomTransport(native);
    const args = { task_id: TASK_ID, digest: DIGEST, idempotency_key: KEY };

    await transport.call("approve_ai_plan", args);
    await transport.call("approve_ai_plan", args);

    const sent = native.requests
      .filter((request) => request.path.endsWith("/approve_ai_plan"))
      .map(
        (request) => (request.body as Record<string, unknown>).decision_ticket,
      );
    expect(sent).toEqual([TICKET, NEXT_TICKET]);
    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual([
      "get_ai_plan",
      "approve_ai_plan",
      "get_ai_plan",
      "approve_ai_plan",
    ]);
    expect(native.requests[1]).toMatchObject({
      body: { task_id: TASK_ID, digest: DIGEST, decision_ticket: TICKET },
      idempotencyKey: KEY,
    });
  });

  it("sends the run ticket with the owner's run of the plan on the server, as a write with a key", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/get_ai_plan")
        ? wrapped(
            "get_ai_plan",
            { plan: { task_id: TASK_ID, digest: DIGEST } },
            { [`run_ai_plan:${TASK_ID}`]: TICKET },
          )
        : wrapped("run_ai_plan", { plan: { state: "approved" } }),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("run_ai_plan", {
      task_id: TASK_ID,
      digest: DIGEST,
      idempotency_key: KEY,
    });

    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual(["get_ai_plan", "run_ai_plan"]);
    expect(native.requests[1]).toMatchObject({
      body: { task_id: TASK_ID, digest: DIGEST, decision_ticket: TICKET },
      idempotencyKey: KEY,
    });
  });

  it("lets the server's refusal reach the room when the plan cannot be read", async () => {
    const native = fakeNative(() => ({
      status: 403,
      body: { code: "forbidden", api_version: "companion.v1" },
    }));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("approve_ai_plan", {
        task_id: TASK_ID,
        digest: DIGEST,
        idempotency_key: KEY,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
    expect(native.requests.at(-1)?.body).toEqual({
      task_id: TASK_ID,
      digest: DIGEST,
    });
  });

  it("is what the Work room reads, approves and reviews a plan through on the phone", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("/get_ai_plan")
        ? wrapped(
            "get_ai_plan",
            { plan: { task_id: TASK_ID, digest: DIGEST } },
            { [`approve_ai_plan:${TASK_ID}`]: TICKET },
          )
        : wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);
    const work = createWorkTransport(transport.call, {
      supportsTool: transport.supportsTool,
      supportsCall: transport.supportsCall,
    });

    await work.getAiPlan?.(TASK_ID);
    await work.approveAiPlan?.(TASK_ID, DIGEST, 2.35, KEY);
    await work.reviewAiStepResult?.(RUN_ID, 2, "accept", null, KEY);

    expect(
      native.requests.map((request) => request.path.split("/").pop()),
    ).toEqual(["get_ai_plan", "approve_ai_plan", "review_ai_step_result"]);
    expect(native.requests[1]?.body).toMatchObject({
      decision_ticket: TICKET,
      seen_task_cap_usd: 2.35,
    });
    // Running the plan is the owner's spend on the server: it goes through the gateway like an approval.
    expect(transport.supportsTool("run_ai_plan")).toBe(true);
  });
  it("writes the plan the Work room's form sends as set_ai_plan, in the gateway body with its key in the header", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", { plan: {} }),
    );
    const transport = new CompanionRoomTransport(native);
    const work = createWorkTransport(transport.call, {
      supportsTool: transport.supportsTool,
      supportsCall: transport.supportsCall,
    });

    await work.setAiPlan?.(
      TASK_ID,
      3,
      [{ title: "Slå upp", performer: "ai", ai_spec: { goal: "x" } }],
      KEY,
    );

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/set_ai_plan",
        body: {
          task_id: TASK_ID,
          task_version: 3,
          steps: [
            { title: "Slå upp", performer: "ai", ai_spec: { goal: "x" } },
          ],
        },
        idempotencyKey: KEY,
      },
    ]);
  });
});
