// The Status board of the Work room in the mobile app, over the device tool gateway (ADR-016): the read and the order of
// a column. The native plugin and the platform are simulated; this is not a real Android run.
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import { PairingGate } from "@/mobile/pairing-gate";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";

const FIRST = "019f0000-0000-7000-8000-0000000000a1";
const SECOND = "019f0000-0000-7000-8000-0000000000a2";
const AGENDA = { items: [], filters: {}, next_cursor: null };
const card = (id: string, title: string, version: number) => ({
  kind: "task",
  id,
  title,
  status: "todo",
  due_at: null,
  version,
  priority: "normal",
});
const BOARD = {
  columns: {
    todo: [card(FIRST, "Boka målare", 3), card(SECOND, "Skicka offert", 5)],
  },
  next_cursor: null,
  manually_ordered: ["todo"],
  column_totals: { todo: 2 },
  overdue_total: 0,
};
const TOOLS = "/companion/v1/tools/";

function tool(request: NativeRequest): string | undefined {
  return request.path.startsWith(TOOLS)
    ? request.path.slice(TOOLS.length)
    : undefined;
}

/** What the server answers: the tools' own structured content in the gateway's wrapper. */
function server(request: NativeRequest) {
  if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
  const name = tool(request);
  const wrapped = (structured: unknown) =>
    ok({ api_version: "companion.v1", tool: name, structured });
  if (name === "get_work_board") return wrapped(BOARD);
  if (name === "reorder_work_board_column") {
    const { items } = request.body as {
      items: { task_id: string; version: number }[];
    };
    return wrapped({
      items: items.map((item) => ({
        task_id: item.task_id,
        version: item.version + 1,
      })),
    });
  }
  return { status: 404, body: { code: "not_found" } };
}

function app(native: FakeNative) {
  const platform = simulatedPlatform();
  render(
    <PairingGate native={native} platform={platform} locale="sv">
      <MobileApp
        transport={new CompanionRoomTransport(native)}
        platform={platform}
        locale="sv"
        native={native}
      />
    </PairingGate>,
  );
}

async function openStatus(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Arbete" }));
  await user.click(await screen.findByRole("button", { name: "Status" }));
}

// jsdom has no layout: a phone-wide board is measured through a stubbed ResizeObserver, as the board's own tests do.
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly notify: () => void) {}
      observe() {
        this.notify();
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width: 400,
  } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the Status board on the phone", () => {
  it("reads the board through the gateway, as a POST of its filters", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);

    await openStatus(user);

    // The layout settles after the first draw, so the cards are looked for again until they stand.
    await waitFor(() => {
      expect(screen.getByText("Boka målare")).toBeVisible();
      expect(screen.getByText("Skicka offert")).toBeVisible();
    });
    const read = native.requests.find(
      (request) => tool(request) === "get_work_board",
    );
    expect(read?.method).toBe("POST");
    // The board has no route of its own: nothing it read is a path about the board.
    expect(
      native.requests.some((request) => request.path.includes("/work/board")),
    ).toBe(false);
  });

  it("puts a card down in its column with the versions it read and the key in the header", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native);

    await openStatus(user);
    await user.click(
      await screen.findByRole("button", { name: "Fler val för Boka målare" }),
    );
    await user.click(await screen.findByRole("button", { name: "Flytta ned" }));

    const order = native.requests.find(
      (request) => tool(request) === "reorder_work_board_column",
    );
    expect(order?.body).toEqual({
      status: "todo",
      items: [
        { task_id: SECOND, version: 5 },
        { task_id: FIRST, version: 3 },
      ],
    });
    expect(order?.body).not.toHaveProperty("idempotency_key");
    expect(order?.idempotencyKey).toMatch(/.{8,}/);
  });
});
