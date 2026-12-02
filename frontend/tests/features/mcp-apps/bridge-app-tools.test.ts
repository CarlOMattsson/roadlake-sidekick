import { afterEach, expect, it, vi } from "vitest";
import {
  createHostBridge,
  MCP_APPS_PROTOCOL_VERSION,
} from "@/features/mcp-apps/bridge";
import { textResult } from "@/features/mcp-apps/app-tools";
import { currentMatterTool } from "@/features/communications-app/current-matter-tool";
import { viewTools } from "@/features/communications-app/view-tools";

// App Tools (SIDEKICK_MCP_APP_TOOLS) against a simulated host. This is not a real Claude host.
type Sent = {
  id?: number;
  method?: string;
  result?: {
    tools?: { name: string }[];
    content?: { text: string }[];
    isError?: boolean;
  };
  error?: { code: number; message: string };
  params?: { appCapabilities?: Record<string, unknown> };
};
const sent: Sent[] = [];

function fromHost(body: object) {
  window.dispatchEvent(
    new MessageEvent("message", {
      data: { jsonrpc: "2.0", ...body },
      source: window,
    }),
  );
}
function lastOf(method: string) {
  return sent.filter((message) => message.method === method).at(-1);
}
const answers = (id: number) =>
  sent.filter((message) => message.id === id).at(-1);
/** The bridge answers asynchronously: wait for the reply to the request with this id. */
async function answered(id: number) {
  await vi.waitFor(() => expect(answers(id)).toBeDefined());
  return answers(id);
}

async function bridgeWith(flag: boolean) {
  if (flag) {
    const meta = document.createElement("meta");
    meta.name = "sidekick-app-tools";
    meta.content = "on";
    document.head.append(meta);
  }
  vi.spyOn(window, "postMessage").mockImplementation((message: unknown) => {
    sent.push(message as Sent);
  });
  const bridge = createHostBridge({ name: "Test app", version: "1.0.0" });
  const initialized = bridge.initialize();
  fromHost({
    id: lastOf("ui/initialize")?.id,
    result: { protocolVersion: MCP_APPS_PROTOCOL_VERSION, hostContext: {} },
  });
  await initialized;
  return bridge;
}

const tool = {
  name: "current_thing",
  description: "d",
  inputSchema: { type: "object" as const },
  annotations: { readOnlyHint: true },
  run: () => textResult("one line", { n: 1 }),
};

afterEach(() => {
  // Each bridge listens on the window until torn down; a later test must not hear an earlier one's bridge.
  fromHost({ method: "ui/resource-teardown", params: {} });
  sent.length = 0;
  document.head
    .querySelectorAll("meta[name=sidekick-app-tools]")
    .forEach((meta) => meta.remove());
  vi.restoreAllMocks();
});

it("declares no tools and refuses tools/list when the flag is off", async () => {
  const bridge = await bridgeWith(false);
  expect(lastOf("ui/initialize")?.params?.appCapabilities).not.toHaveProperty(
    "tools",
  );
  bridge.registerTool(tool);
  fromHost({ id: 70, method: "tools/list" });
  expect((await answered(70))?.error?.code).toBe(-32601);
  fromHost({ id: 71, method: "tools/call", params: { name: "current_thing" } });
  expect((await answered(71))?.error?.code).toBe(-32601);
  expect(lastOf("notifications/tools/list_changed")).toBeUndefined();
});

it("declares tools with listChanged and lists a registered tool without its code", async () => {
  const bridge = await bridgeWith(true);
  expect(lastOf("ui/initialize")?.params?.appCapabilities).toMatchObject({
    tools: { listChanged: true },
  });
  const remove = bridge.registerTool(tool);
  expect(lastOf("notifications/tools/list_changed")).toBeDefined();
  fromHost({ id: 72, method: "tools/list" });
  const listed = (await answered(72))?.result?.tools;
  expect(listed?.map((entry) => entry.name)).toEqual(["current_thing"]);
  expect(JSON.stringify(listed)).not.toContain("run");
  sent.length = 0;
  remove();
  expect(lastOf("notifications/tools/list_changed")).toBeDefined();
  fromHost({ id: 73, method: "tools/list" });
  expect((await answered(73))?.result?.tools).toEqual([]);
});

it("runs a tools/call and answers its text", async () => {
  const bridge = await bridgeWith(true);
  bridge.registerTool(tool);
  fromHost({
    id: 74,
    method: "tools/call",
    params: { name: "current_thing", arguments: {} },
  });
  expect((await answered(74))?.result?.content?.[0]?.text).toBe("one line");
});

it("answers an unknown tool, a missing name and bad arguments with a JSON-RPC error", async () => {
  const bridge = await bridgeWith(true);
  bridge.registerTool(tool);
  fromHost({ id: 75, method: "tools/call", params: { name: "constructor" } });
  fromHost({ id: 76, method: "tools/call", params: {} });
  fromHost({
    id: 77,
    method: "tools/call",
    params: { name: "current_thing", arguments: [1] },
  });
  expect((await answered(75))?.error?.code).toBe(-32602);
  expect((await answered(76))?.error?.code).toBe(-32602);
  expect((await answered(77))?.error?.code).toBe(-32602);
});

it("passes on nothing of a tool that throws", async () => {
  const bridge = await bridgeWith(true);
  bridge.registerTool({
    ...tool,
    run: () => {
      throw new Error("secret detail");
    },
  });
  fromHost({ id: 78, method: "tools/call", params: { name: "current_thing" } });
  const reply = await answered(78);
  expect(reply?.result?.isError).toBe(true);
  expect(JSON.stringify(reply)).not.toContain("secret");
});

const roomTools = () => [
  currentMatterTool(() => undefined),
  ...viewTools(() => undefined),
];

it("declares nothing and lists nothing when the room's five tools register with the flag off", async () => {
  const bridge = await bridgeWith(false);
  for (const one of roomTools()) bridge.registerTool(one);
  expect(lastOf("ui/initialize")?.params?.appCapabilities).not.toHaveProperty(
    "tools",
  );
  expect(lastOf("notifications/tools/list_changed")).toBeUndefined();
  fromHost({ id: 90, method: "tools/list" });
  expect((await answered(90))?.error?.code).toBe(-32601);
});

it("lists the room's five tools with the flag on", async () => {
  const bridge = await bridgeWith(true);
  for (const one of roomTools()) bridge.registerTool(one);
  fromHost({ id: 91, method: "tools/list" });
  const names = (await answered(91))?.result?.tools?.map((entry) => entry.name);
  expect(names).toHaveLength(5);
});

it("refuses a definition the host would reject, so one bad tool cannot take the others down", async () => {
  const bridge = await bridgeWith(true);
  bridge.registerTool({ ...tool, name: "bad name!" });
  bridge.registerTool({
    ...tool,
    name: "bad_schema",
    inputSchema: { type: "array" } as unknown as typeof tool.inputSchema,
  });
  bridge.registerTool({ ...tool, name: "no_line", description: "" });
  bridge.registerTool({
    ...tool,
    name: "long_line",
    description: "x".repeat(201),
  });
  bridge.registerTool(tool);
  fromHost({ id: 92, method: "tools/list" });
  const listed = (await answered(92))?.result?.tools;
  expect(listed?.map((entry) => entry.name)).toEqual(["current_thing"]);
});
