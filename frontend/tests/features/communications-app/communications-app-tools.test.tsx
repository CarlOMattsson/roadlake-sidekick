import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommunicationsRoom } from "@/features/communications-app/room";
import {
  MAX_SELECTED,
  OPEN_ITEM_TOOL,
  OPEN_NEXT_DRAFT_TOOL,
  SELECT_ITEMS_TOOL,
  SET_FILTER_TOOL,
} from "@/features/communications-app/view-tools";
import { CURRENT_MATTER_TOOL } from "@/features/communications-app/current-matter-tool";
import {
  APP_TOOL_FIRST_LINE_MAX,
  APP_TOOL_NAME,
  createAppToolRegistry,
  type AppTool,
  type AppToolResult,
} from "@/features/mcp-apps/app-tools";
import type { RoomTransport } from "@/features/mcp-apps/room-types";
import { NO_DETAILS } from "./draft-fixtures";

// The Communications room in jsdom (one column) with a simulated host that lists the room's App Tools and calls
// them. It is not a real Claude host: it shows what the room does with the calls, not what a host sends.

const ids = {
  a: "019f1000-0000-7000-8000-00000000a001",
  b: "019f1000-0000-7000-8000-00000000a002",
  c: "019f1000-0000-7000-8000-00000000a003",
};

const counts = {
  open_total: 3,
  open_by_attention: {
    needs_reply: 3,
    needs_decision: 0,
    needs_follow_up: 0,
    fyi: 0,
    unknown: 0,
  },
  open_by_responsibility: { me: 3, other: 0, shared: 0, unknown: 0 },
  follow_up_due: 0,
  drafts_ready: 0,
  deferred: 0,
  resolved: 0,
};

function draftOf(itemId: string, state = "editing") {
  return {
    id: `d-${itemId}`,
    item_id: itemId,
    version: 1,
    state,
    last_edited_by: "assistant",
    destination: { label: "Anna, e-post", provider: null, account_label: null },
    approval_expires_at: null,
    digest: "a".repeat(64),
    body_length: 10,
    closed_at: null,
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-01T08:00:00Z",
  };
}

function row(id: string, title: string, draft: unknown, changedAt: string) {
  return {
    id,
    title,
    has_note: false,
    source_kind: "manual",
    account_label: null,
    last_checked_at: null,
    context_count: 0,
    attention: "needs_reply",
    responsibility: "me",
    state: "open",
    deferred_until: null,
    resolved_at: null,
    follow_up_on: null,
    contact_id: null,
    project_id: null,
    task_id: null,
    created_by: "assistant",
    version: 1,
    changed_at: changedAt,
    created_at: "2026-12-01T08:00:00Z",
    draft,
  };
}

const rows = [
  row(ids.a, "Alfa", draftOf(ids.a), "2026-12-01T09:03:00Z"),
  row(ids.b, "Beta", null, "2026-12-01T09:02:00Z"),
  row(ids.c, "Gamma", draftOf(ids.c), "2026-12-01T09:01:00Z"),
];
const queue = {
  counts,
  items: rows,
  next_cursor: null,
  poll_cursor: "c0",
  reviews: [],
};

const calls: { name: string; args: Record<string, unknown> }[] = [];
const contexts: string[] = [];
const tools = new Map<string, AppTool>();
const registered = vi.fn();

function setup(mode: "full" | "inline" = "full") {
  calls.length = 0;
  contexts.length = 0;
  tools.clear();
  registered.mockClear();
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      calls.push({ name, args: args as Record<string, unknown> });
      if (name === "get_communication_item") {
        const found = rows.find(
          (one) => one.id === (args as { item_id: string }).item_id,
        );
        return Promise.resolve({
          item: { ...found, note: null },
          drafts: found?.draft
            ? [{ ...found.draft, ...NO_DETAILS, body: "Hej" }]
            : [],
        }) as Promise<never>;
      }
      if (name === "get_communications")
        return Promise.resolve({ ...queue, items: [] }) as Promise<never>;
      return Promise.resolve({
        counts,
        cursor: "c1",
        items: [],
        drafts: [],
        removed: [],
        resync: false,
      }) as Promise<never>;
    }),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn((text: string) => {
      contexts.push(text);
      return Promise.resolve();
    }),
    registerTool: vi.fn((tool: AppTool) => {
      registered(tool.name);
      tools.set(tool.name, tool);
      return () => {
        if (tools.get(tool.name) === tool) tools.delete(tool.name);
      };
    }),
  };
  return render(
    <CommunicationsRoom
      mode={mode}
      initial={queue}
      resultId={1}
      transport={transport}
    />,
  );
}

async function run(
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const tool = tools.get(name);
  expect(tool).toBeDefined();
  let result: AppToolResult | undefined;
  await act(async () => {
    result = await tool?.run(args);
  });
  return result?.content[0]?.text ?? "";
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Communications room's App Tools", () => {
  it("lists five tools whose definitions do not change as the owner moves between matters", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    const listed = () =>
      JSON.stringify(
        [...tools.values()].map((tool) => ({ ...tool, run: undefined })),
      );
    const first = listed();
    await run(OPEN_ITEM_TOOL, { item_id: ids.a });
    await run(SELECT_ITEMS_TOOL, { item_ids: [ids.b] });
    await run(SET_FILTER_TOOL, { state: "deferred" });
    // Registered once each: re-renders after those changes did not register again, and the listing is as it was.
    expect(registered).toHaveBeenCalledTimes(5);
    expect(listed()).toBe(first);
  });

  it("registers only definitions the host accepts, with read-only on the read tool alone", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    const registry = createAppToolRegistry();
    const names = new Set<string>();
    for (const tool of tools.values()) {
      expect(tool.name).toMatch(APP_TOOL_NAME);
      expect(names.has(tool.name)).toBe(false);
      names.add(tool.name);
      expect(tool.inputSchema.type).toBe("object");
      const first = tool.description.split("\n", 1)[0] ?? "";
      expect(first.length).toBeGreaterThan(20);
      expect(first.length).toBeLessThanOrEqual(APP_TOOL_FIRST_LINE_MAX);
      expect(tool.title?.length ?? 0).toBeGreaterThan(0);
      // The registry accepts it (it refuses what the host would reject).
      registry.register(tool);
      expect(tool.annotations?.readOnlyHint === true).toBe(
        tool.name === CURRENT_MATTER_TOOL,
      );
      if (tool.name !== CURRENT_MATTER_TOOL)
        expect(tool.annotations?.destructiveHint).toBe(false);
    }
    expect(
      registry
        .list()
        .map((tool) => tool.name)
        .sort(),
    ).toEqual(
      [
        CURRENT_MATTER_TOOL,
        OPEN_ITEM_TOOL,
        OPEN_NEXT_DRAFT_TOOL,
        SELECT_ITEMS_TOOL,
        SET_FILTER_TOOL,
      ].sort(),
    );
  });

  it("opens a matter, with its draft in view, and tells the model the new line", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    const said = await run(OPEN_ITEM_TOOL, { item_id: ids.a, focus: "draft" });
    expect(said).toContain(ids.a);
    await screen.findByLabelText("Text", { selector: "textarea" });
    expect(document.querySelector("[data-pane=draft]")).not.toBeNull();
    await waitFor(() =>
      expect(contexts.some((line) => line.includes(`open item ${ids.a}`))).toBe(
        true,
      ),
    );
    // The line holds ids and versions only.
    expect(contexts.join(" ")).not.toContain("Alfa");
    expect(contexts.join(" ")).not.toContain("Hej");
  });

  it("answers an unknown or malformed id with text and changes nothing", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    expect(await run(OPEN_ITEM_TOOL, { item_id: "nope" })).toMatch(
      /No matter "nope" is loaded/,
    );
    expect(await run(OPEN_ITEM_TOOL, {})).toMatch(/item_id is required/);
    expect(await run(OPEN_ITEM_TOOL, { item_id: ids.a, focus: "x" })).toMatch(
      /focus must be/,
    );
    expect(await run(SELECT_ITEMS_TOOL, { item_ids: [ids.a, "nope"] })).toMatch(
      /Not loaded.*"nope".*Nothing was changed/,
    );
    expect(await run(SELECT_ITEMS_TOOL, { item_ids: "all" })).toMatch(
      /item_ids is required/,
    );
    expect(
      await run(SELECT_ITEMS_TOOL, {
        item_ids: Array.from({ length: MAX_SELECTED + 1 }, () => ids.a),
      }),
    ).toMatch(/At most 10/);
    expect(await run(SET_FILTER_TOOL, { state: "archived" })).toMatch(
      /state must be one of/,
    );
    expect(
      calls.filter((call) => call.name === "get_communication_item"),
    ).toHaveLength(0);
    expect(document.querySelector("[data-pane=item]")).toBeNull();
    expect(screen.queryByText(/valda?$/)).toBeNull();
  });

  it("chooses up to ten matters, replaces and clears the choice, and reports it in the model-context line", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    expect(await run(SELECT_ITEMS_TOOL, { item_ids: [ids.a, ids.c] })).toMatch(
      /Chose 2 matters/,
    );
    await screen.findByText("2 valda");
    await waitFor(() =>
      expect(
        contexts.some((line) => line.includes(ids.a) && line.includes(ids.c)),
      ).toBe(true),
    );
    await run(SELECT_ITEMS_TOOL, { item_ids: [ids.b] });
    await screen.findByText("1 vald");
    expect(await run(SELECT_ITEMS_TOOL, { item_ids: [] })).toMatch(/cleared/);
    await waitFor(() => expect(screen.queryByText("1 vald")).toBeNull());
  });

  it("switches the state tab by reading the queue of that state", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    expect(await run(SET_FILTER_TOOL, { state: "open" })).toMatch(/already/);
    expect(await run(SET_FILTER_TOOL, { state: "deferred" })).toMatch(
      /now shows the deferred tab/,
    );
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.name === "get_communications" &&
            JSON.stringify(call.args.states) === '["deferred"]',
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(
        contexts.some((line) => line.includes("filter states=deferred")),
      ).toBe(true),
    );
  });

  it("opens the next matter with a draft, after the open one and around the end", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    // Nothing open: the first matter with a draft.
    expect(await run(OPEN_NEXT_DRAFT_TOOL)).toContain(ids.a);
    // From Alfa the next draft skips Beta (no draft) and lands on Gamma.
    expect(await run(OPEN_NEXT_DRAFT_TOOL)).toContain(ids.c);
    // From Gamma it wraps round to Alfa.
    expect(await run(OPEN_NEXT_DRAFT_TOOL)).toContain(ids.a);
  });

  it("cannot reach any write or send path: it only ever reads", async () => {
    setup();
    await waitFor(() => expect(tools.size).toBe(5));
    await run(CURRENT_MATTER_TOOL);
    await run(OPEN_ITEM_TOOL, { item_id: ids.b, focus: "draft" });
    await run(SELECT_ITEMS_TOOL, { item_ids: [ids.a, ids.b] });
    await run(SET_FILTER_TOOL, { state: "resolved" });
    await run(OPEN_NEXT_DRAFT_TOOL);
    // Reads the room makes on its own (the queue, a matter, the poll, the review offer) are fine; any other tool is a
    // write or a send.
    const reads = new Set([
      "get_communications",
      "get_communication_item",
      "poll_communications",
      "list_ready_conversations",
    ]);
    const written = calls.filter((call) => !reads.has(call.name));
    expect(written.map((call) => call.name)).toEqual([]);
  });

  it("unregisters when the room closes, and registers nothing in the inline card", async () => {
    const view = setup();
    await waitFor(() => expect(tools.size).toBe(5));
    view.unmount();
    expect(tools.size).toBe(0);
    setup("inline");
    await screen.findAllByRole("region", {
      name: /Kommunikation|Communications/,
    });
    expect(registered).not.toHaveBeenCalled();
  });
});
