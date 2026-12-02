import { describe, expect, it, vi } from "vitest";

import { readSource } from "@tests/helpers/source-files";
import {
  OPEN_ITEM_TOOL,
  OPEN_NEXT_DRAFT_TOOL,
  SELECT_ITEMS_TOOL,
  SET_FILTER_TOOL,
  viewTools,
  type RoomControl,
} from "@/features/communications-app/view-tools";

// The four view tools against a fake room: what they say, what they ask the room to do, and that they cannot do more.

function control(over: Partial<RoomControl> = {}) {
  const room = {
    view: { filter: { states: ["open"] }, selected: [] },
    openId: undefined,
    shown: [
      { id: "a", hasDraft: true },
      { id: "b", hasDraft: false },
      { id: "c", hasDraft: true },
    ],
    open: vi.fn(),
    select: vi.fn(),
    showState: vi.fn(),
    ...over,
  } as unknown as RoomControl;
  const tools = new Map(viewTools(() => room).map((tool) => [tool.name, tool]));
  const run = async (name: string, args: Record<string, unknown> = {}) =>
    (await tools.get(name)?.run(args))?.content[0]?.text ?? "";
  return { room, run };
}

/** What the host sees of the tools: everything but the code. */
function listing(read: () => RoomControl | undefined) {
  return JSON.stringify(
    viewTools(read).map((tool) => ({ ...tool, run: undefined })),
  );
}

describe("the view tools", () => {
  it("are listed the same whatever the room holds", () => {
    const empty = listing(() => undefined);
    expect(listing(() => control({ openId: "a" }).room)).toBe(empty);
    expect(listing(() => control({ shown: [] }).room)).toBe(empty);
  });

  it("say the room is not open when it is not", async () => {
    for (const tool of viewTools(() => undefined))
      expect((await tool.run({})).content[0]?.text).toMatch(/not open/);
  });

  it("open a loaded matter, and only that", async () => {
    const { room, run } = control();
    expect(await run(OPEN_ITEM_TOOL, { item_id: "b", focus: "draft" })).toBe(
      "Opened matter b. It has no draft yet.",
    );
    expect(room.open).toHaveBeenCalledWith("b", "draft");
    expect(await run(OPEN_ITEM_TOOL, { item_id: "zz" })).toMatch(
      /No matter "zz" is loaded/,
    );
    expect(room.open).toHaveBeenCalledTimes(1);
  });

  it("cut a long unknown id in the answer", async () => {
    const { run } = control();
    const said = await run(OPEN_ITEM_TOOL, { item_id: "x".repeat(500) });
    expect(said.length).toBeLessThan(200);
  });

  it("choose loaded matters once each, and change nothing on one unknown id", async () => {
    const { room, run } = control();
    expect(await run(SELECT_ITEMS_TOOL, { item_ids: ["a", "a", "c"] })).toMatch(
      /Chose 2 matters: a, c/,
    );
    expect(room.select).toHaveBeenCalledWith(["a", "c"]);
    await run(SELECT_ITEMS_TOOL, { item_ids: ["a", 7] });
    expect(room.select).toHaveBeenCalledTimes(1);
  });

  it("switch the tab only to a known state, and not to the one already up", async () => {
    const { room, run } = control();
    await run(SET_FILTER_TOOL, { state: "resolved" });
    expect(room.showState).toHaveBeenCalledWith("resolved");
    expect(await run(SET_FILTER_TOOL, { state: "open" })).toMatch(/already/);
    await run(SET_FILTER_TOOL, { state: "all" });
    expect(room.showState).toHaveBeenCalledTimes(1);
  });

  it("find the next draft after the open matter, skipping those without one, and say when there is none", async () => {
    const { room, run } = control({ openId: "a" });
    expect(await run(OPEN_NEXT_DRAFT_TOOL)).toContain("c");
    expect(room.open).toHaveBeenCalledWith("c", "draft");
    const alone = control({
      openId: "a",
      shown: [
        { id: "a", hasDraft: true },
        { id: "b", hasDraft: false },
      ],
    });
    expect(await alone.run(OPEN_NEXT_DRAFT_TOOL)).toMatch(/No other matter/);
    expect(alone.room.open).not.toHaveBeenCalled();
  });

  it("have no way to write: the module takes no transport and names no write tool", () => {
    const file = readSource("features/communications-app/view-tools.ts");
    // The doc comments say what the tools never do; only the code is checked for it.
    const source = file.replace(/\/\*[\s\S]*?\*\//g, "");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(imports.sort()).toEqual([
      "../mcp-apps/app-tools",
      "./current-matter-tool",
      "./transport",
    ]);
    // What it takes from the transport module is a type only.
    expect(source).toMatch(/import type \{ ItemState \} from "\.\/transport"/);
    expect(source).not.toMatch(
      /save_communication|decide|approve|send_|\.call\(|saveItems|saveDraft|createCommunicationsTransport/,
    );
  });
});
