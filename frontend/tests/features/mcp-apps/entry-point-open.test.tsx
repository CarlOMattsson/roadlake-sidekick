import { act, screen } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The app as a global entry point opens it: get_start is called with no arguments, the view gets the
// full display mode and no conversation before it. A host may report the tool's name (toolInfo) or not.
// Simulated host (the bridge is mocked), not a real Claude host.

type Listener<T> = (value: T) => void;

const host = vi.hoisted(() => ({
  toolInput: [] as Listener<Record<string, unknown>>[],
  toolResult: [] as Listener<{
    structuredContent: unknown;
    isError: boolean;
  }>[],
  initialize: vi.fn(),
  call: vi.fn<
    (name: string, args: Record<string, unknown>) => Promise<unknown>
  >(),
}));

vi.mock("@/features/mcp-apps/bridge", async (original) => ({
  ...(await original()),
  createHostBridge: () => ({
    initialize: host.initialize,
    call: host.call,
    requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
    updateModelContext: vi.fn().mockResolvedValue(undefined),
    getFeatures: () => ({
      serverTools: true,
      message: false,
      openLinks: false,
    }),
    sendMessage: vi.fn().mockResolvedValue(false),
    onToolInput: (listener: Listener<Record<string, unknown>>) => {
      host.toolInput.push(listener);
    },
    onToolCancelled: () => undefined,
    onToolResult: (listener: (typeof host.toolResult)[number]) => {
      host.toolResult.push(listener);
    },
    onHostContext: () => undefined,
    onTeardown: () => undefined,
  }),
}));

const quietDay = {
  day: "2026-11-23",
  weekday: "Monday",
  timezone: "Europe/Stockholm",
};

beforeAll(async () => {
  document.head.innerHTML = '<meta name="sidekick-app-locale" content="en">';
  document.body.innerHTML = '<div id="root"></div>';
  host.initialize.mockResolvedValue({
    displayMode: "fullscreen",
    availableDisplayModes: ["inline", "fullscreen"],
  });
  host.call.mockImplementation(() => new Promise(() => undefined));
  await import("@/features/mcp-apps/sidekick-entry");
}, 60_000);

afterAll(() => {
  document.head.innerHTML = "";
});

describe("entry, opened from a global entry point", () => {
  it("draws Start with the room strip, also when the host names no tool", async () => {
    act(() => {
      for (const listener of host.toolInput) listener({});
      for (const listener of host.toolResult)
        listener({ structuredContent: quietDay, isError: false });
    });
    expect(
      await screen.findByRole("heading", { name: "Monday 23 November" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Rooms" }),
    ).toBeInTheDocument();
    expect(document.querySelector(".start-home")).not.toBeNull();
    expect(host.call).not.toHaveBeenCalledWith(
      "get_work_agenda",
      expect.anything(),
    );
  });
});
