// The Library room in the mobile app: its lists, a source and its text, over the device tool gateway (ADR-016). The
// native plugin and the platform are simulated; this is not a real Android run.
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";
import { itemResult, lists, rows } from "../e2e/library-fixtures";

const AGENDA = { items: [], filters: {}, next_cursor: null };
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
  if (name === "list_library")
    return wrapped(lists[(request.body as { view: keyof typeof lists }).view]);
  if (name === "get_library_item")
    return wrapped(
      itemResult(
        Object.values(rows).find(
          (one) => one.id === (request.body as { item_id: string }).item_id,
        ) ?? rows.sleep,
      ),
    );
  if (name === "list_review_facts") return wrapped({ facts: [] });
  return { status: 404, body: { code: "not_found" } };
}

function app(native: FakeNative, rooms: string[]) {
  native.status.mockResolvedValue({
    paired: true,
    serverHost: "sidekick.example",
    enabledRooms: rooms,
  });
  native.deviceStatus.mockResolvedValue({ paired: true, enabledRooms: rooms });
  render(
    <MobileApp
      transport={new CompanionRoomTransport(native)}
      platform={simulatedPlatform()}
      locale="sv"
      native={native}
    />,
  );
}

async function openLibrary(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Mer" }));
  await user.click(await screen.findByRole("button", { name: "Bibliotek" }));
}

afterEach(() => cleanup());

describe("the Library room on the phone", () => {
  it("stands under Mer when the server names the Library", async () => {
    app(fakeNative(server), ["work", "journal", "library"]);

    const strip = await screen.findByRole("navigation", { name: "Rum" });
    expect(
      Array.from(strip.querySelectorAll("button")).map((b) => b.textContent),
    ).toEqual(["Arbete", "Dagbok", "Mer"]);
    await userEvent
      .setup()
      .click(within(strip).getByRole("button", { name: "Mer" }));
    expect(
      await screen.findByRole("button", { name: "Bibliotek" }),
    ).toBeVisible();
  });

  it("leaves the Library out when the server does not name it", async () => {
    app(fakeNative(server), ["work", "journal"]);

    const strip = await screen.findByRole("navigation", { name: "Rum" });
    expect(
      Array.from(strip.querySelectorAll("button")).map((b) => b.textContent),
    ).toEqual(["Arbete", "Dagbok"]);
    expect(screen.queryByText("Bibliotek")).toBeNull();
  });

  it("lists the sources and opens one, reading both through the gateway and nothing over a library path", async () => {
    const user = userEvent.setup();
    const native = fakeNative(server);
    app(native, ["work", "journal", "library"]);

    await openLibrary(user);
    await user.click(await screen.findByText(rows.sleep.title));

    expect(
      await screen.findByRole("heading", { name: rows.sleep.title }),
    ).toBeVisible();
    const gateway = native.requests.filter((request) => tool(request));
    expect(gateway.every((request) => request.method === "POST")).toBe(true);
    expect(gateway.map(tool)).toEqual(
      expect.arrayContaining(["list_library", "get_library_item"]),
    );
    // Nothing is written by looking: no request carries a key.
    expect(
      gateway.every((request) => request.idempotencyKey === undefined),
    ).toBe(true);
    expect(
      native.requests.some((request) =>
        request.path.startsWith("/companion/v1/library"),
      ),
    ).toBe(false);
  });
});
