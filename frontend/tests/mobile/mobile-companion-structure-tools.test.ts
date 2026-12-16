import { describe, expect, it } from "vitest";
import { HostToolError } from "@/features/mcp-apps/bridge";
import { createWorkTransport } from "@/features/work-app/transport/work-transport";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { GATEWAY_TOOLS } from "@/mobile/companion-tools";
import { fakeNative, nativeError, ok } from "@tests/helpers/fake-native";
import {
  DOMAIN_ID,
  KEY,
  PROJECT_ID,
} from "@tests/helpers/companion-transport-fixtures";

const STRUCTURE = [
  "list_domains",
  "create_domain",
  "update_domain",
  "list_processes",
  "create_process",
  "update_process",
  "list_projects",
  "create_project",
  "update_project",
  "list_tags",
  "list_saved_work_views",
  "create_saved_work_view",
  "update_saved_work_view",
  "archive_saved_work_view",
  "restore_saved_work_view",
];
const VIEW_ID = "019f0000-0000-7000-8000-0000000000b1";

function wrapped(tool: string, structured: unknown) {
  return ok({ api_version: "companion.v1", tool, structured });
}

describe("the structure tools of the device tool gateway (ADR-016)", () => {
  it("offers every structure tool, and leaves the hierarchy reads to their own routes", () => {
    const transport = new CompanionRoomTransport(fakeNative(() => ok({})));
    for (const name of STRUCTURE) {
      expect(GATEWAY_TOOLS).toContain(name);
      expect(transport.supportsTool(name)).toBe(true);
    }
    for (const name of ["get_work_hierarchy", "get_project", "get_domain"]) {
      expect(transport.supportsTool(name)).toBe(true);
      expect(GATEWAY_TOOLS).not.toContain(name);
    }
  });

  it("sends a read as a body and a write with its key in the header, never in the body", async () => {
    const native = fakeNative((request) =>
      wrapped(request.path.split("/").pop() ?? "", {}),
    );
    const transport = new CompanionRoomTransport(native);

    await transport.call("list_projects", { status: "paused", limit: 10 });
    await transport.call("create_project", {
      domain_id: DOMAIN_ID,
      title: "Bygge",
      idempotency_key: KEY,
    });
    await transport.call("archive_saved_work_view", {
      view_id: VIEW_ID,
      version: 2,
      idempotency_key: KEY,
    });

    expect(native.requests).toEqual([
      {
        method: "POST",
        path: "/companion/v1/tools/list_projects",
        body: { status: "paused", limit: 10 },
      },
      {
        method: "POST",
        path: "/companion/v1/tools/create_project",
        body: { domain_id: DOMAIN_ID, title: "Bygge" },
        idempotencyKey: KEY,
      },
      {
        method: "POST",
        path: "/companion/v1/tools/archive_saved_work_view",
        body: { view_id: VIEW_ID, version: 2 },
        idempotencyKey: KEY,
      },
    ]);
  });

  it("keeps one key for a structure write that came without one, so its retry repeats it", async () => {
    const native = fakeNative(() => {
      throw nativeError("network");
    });
    const transport = new CompanionRoomTransport(native);

    await transport
      .call("create_domain", { name: "Hem" })
      .catch(() => undefined);
    await transport
      .call("create_domain", { name: "Hem" })
      .catch(() => undefined);

    expect(native.requests).toHaveLength(2);
    const [first, second] = native.requests;
    expect(first?.idempotencyKey).toMatch(/.{8,}/);
    expect(first?.idempotencyKey).toBe(second?.idempotencyKey);
  });

  it("is what the Work room lists its domains, tags and saved views through on the phone", async () => {
    const native = fakeNative((request) =>
      request.path.endsWith("list_domains")
        ? wrapped("list_domains", { domains: [{ id: DOMAIN_ID, name: "Hem" }] })
        : request.path.endsWith("list_saved_work_views")
          ? wrapped("list_saved_work_views", { saved_views: [] })
          : wrapped("list_tags", { tags: [] }),
    );
    const transport = new CompanionRoomTransport(native);
    const work = createWorkTransport(transport.call, {
      supportsTool: transport.supportsTool,
      supportsCall: transport.supportsCall,
    });

    expect(await work.listDomains?.()).toEqual([
      expect.objectContaining({ id: DOMAIN_ID }),
    ]);
    expect(native.requests[0]?.path).toBe("/companion/v1/tools/list_domains");
  });

  it("answers a closed 403 as the room's error", async () => {
    const native = fakeNative(() => ({
      status: 403,
      body: { code: "forbidden", api_version: "companion.v1" },
    }));
    const transport = new CompanionRoomTransport(native);

    const error = await transport
      .call("create_domain", { name: "Hem", idempotency_key: KEY })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HostToolError);
    expect((error as HostToolError).code).toBe("forbidden");
  });

  it("still answers a Project's own edit fields over its edit route, and a Project's reads over theirs", async () => {
    const native = fakeNative(() => ok({ project: { id: PROJECT_ID } }));
    const transport = new CompanionRoomTransport(native);

    await transport.call("update_project", {
      project_id: PROJECT_ID,
      version: 1,
      idempotency_key: KEY,
      changes: { title: "Nytt" },
    });
    await transport.call("get_project", { project_id: PROJECT_ID });

    expect(native.requests.map((request) => request.path)).toEqual([
      `/companion/v1/projects/${PROJECT_ID}/update`,
      `/companion/v1/projects/${PROJECT_ID}`,
    ]);
  });
});
