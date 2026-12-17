// The Control room in the mobile app: the trash, the connections and the memory settings over the device tool gateway
// and the trash route, with the owner's fingerprint before a connection is cut off or memory is erased (ADR-016). The
// native plugin and the platform are simulated; this is not a real Android run.
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { NativeRequest } from "@/mobile/sidekick-native";
import { fakeNative, ok, type FakeNative } from "@tests/helpers/fake-native";
import { simulatedPlatform } from "@tests/helpers/mobile-platform";

const AGENDA = { items: [], filters: {}, next_cursor: null };
const TOOLS = "/companion/v1/tools/";
const TICKET = "v1.1893456000.nonce-one.mac-one";
const OTHER_PHONE = "019f0000-0000-7000-8000-000000000201";
const TABLET = "019f0000-0000-7000-8000-000000000202";

const CONNECTIONS = {
  items: [
    {
      kind: "companion_device",
      id: OTHER_PHONE,
      label: "Pixel 8",
      capabilities: ["companion:tasks:read"],
      status: "active",
      created_at: "2026-10-01T08:00:00Z",
      last_used_at: "2026-11-29T09:30:00Z",
      expires_at: null,
      revoked_at: null,
      current: false,
    },
    {
      kind: "companion_device",
      id: TABLET,
      label: "Surfplatta",
      capabilities: ["companion:tasks:read"],
      status: "active",
      created_at: "2026-10-02T08:00:00Z",
      last_used_at: null,
      expires_at: null,
      revoked_at: null,
      current: false,
    },
  ],
  truncated: false,
};

const MEMORY_SETTINGS = {
  journal: true,
  contacts: false,
  projects: true,
  tasks: false,
  paused: false,
  version: 4,
};
const MEMORY_STATUS = {
  settings: MEMORY_SETTINGS,
  provider: "hindsight",
  sources: [
    {
      kind: "journal_entry",
      retained: 12,
      pending: 0,
      failed: 0,
      parked: 0,
      excluded: 0,
    },
  ],
};

function tool(request: NativeRequest): string | undefined {
  return request.path.startsWith(TOOLS)
    ? request.path.slice(TOOLS.length)
    : undefined;
}

/** What the server answers; `revoking` decides the answer to a revoke (a closed 409 reason, or success). */
function serverFor(revoking: "ok" | "own_device") {
  return (request: NativeRequest) => {
    if (request.path === "/companion/v1/work/agenda") return ok(AGENDA);
    if (request.path.startsWith("/companion/v1/trash"))
      return ok({ items: [], has_more: false, next_cursor: null });
    const name = tool(request);
    const wrapped = (structured: unknown, tickets?: Record<string, string>) =>
      ok({
        api_version: "companion.v1",
        tool: name,
        structured,
        ...(tickets ? { tickets } : {}),
      });
    if (name === "list_connections")
      return wrapped(CONNECTIONS, {
        [`revoke_connection:${OTHER_PHONE}`]: TICKET,
        [`revoke_connection:${TABLET}`]: TICKET,
      });
    if (name === "get_memory_status") return wrapped(MEMORY_STATUS);
    if (name === "set_memory_settings") {
      const confirmed = (request.body as { confirm?: boolean }).confirm;
      return wrapped({
        status: confirmed ? "updated" : "needs_confirmation",
        settings: confirmed
          ? { ...MEMORY_SETTINGS, journal: false, version: 5 }
          : MEMORY_SETTINGS,
        turning_off: [{ domain: "journal", documents: 12 }],
      });
    }
    if (name === "revoke_connection") {
      if (revoking === "own_device")
        return {
          status: 409,
          body: { code: "conflict", reason: "own_device" },
        };
      return wrapped({
        status: "revoked",
        connection: {
          ...CONNECTIONS.items[0],
          status: "revoked",
          revoked_at: "2026-11-29T09:59:50Z",
          current: false,
        },
      });
    }
    return { status: 404, body: { code: "not_found" } };
  };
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

async function openControl(user: ReturnType<typeof userEvent.setup>) {
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Mer" }));
  await user.click(await screen.findByRole("button", { name: "Kontroll" }));
}

/** Opens Anslutningar, presses Återkalla on the first row and says yes to the room's own question. */
async function revokeFirst(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Anslutningar" }));
  await user.click(
    await screen.findByRole("button", { name: "Återkalla Pixel 8" }),
  );
  await screen.findByText("Återkalla åtkomsten för Pixel 8?");
  // The phone's own confirmation follows the room's question, and the question says so.
  expect(
    screen.getByText("Sedan bekräftar du med skärmlåset på den här telefonen."),
  ).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Återkalla" }));
}

afterEach(() => cleanup());

describe("the Control room on the phone", () => {
  it("stands under Mer when the server names it, and leaves it out otherwise", async () => {
    app(fakeNative(serverFor("ok")), ["work", "journal", "control"]);
    const strip = await screen.findByRole("navigation", { name: "Rum" });
    await userEvent
      .setup()
      .click(within(strip).getByRole("button", { name: "Mer" }));
    expect(
      await screen.findByRole("button", { name: "Kontroll" }),
    ).toBeVisible();
    cleanup();

    app(fakeNative(serverFor("ok")), ["work", "journal"]);
    await screen.findByRole("button", { name: "Agenda" });
    expect(screen.queryByRole("button", { name: "Mer" })).toBeNull();
  });

  it("reads the trash over its own route and the connections through the gateway", async () => {
    const user = userEvent.setup();
    const native = fakeNative(serverFor("ok"));
    app(native, ["work", "journal", "control"]);

    await openControl(user);
    // The room is the one chosen: Mer names it.
    const strip = await screen.findByRole("navigation", { name: "Rum" });
    expect(
      within(strip).getByRole("button", { name: /Kontroll/ }),
    ).toHaveAttribute("aria-current", "page");
    await user.click(
      await screen.findByRole("button", { name: "Anslutningar" }),
    );

    expect(await screen.findByText("Pixel 8")).toBeVisible();
    expect(native.requests.map((request) => request.path)).toEqual(
      expect.arrayContaining([
        "/companion/v1/trash",
        `${TOOLS}list_connections`,
      ]),
    );
  });

  it("cuts a connection off only after the fingerprint, with the ticket the list handed out", async () => {
    const user = userEvent.setup();
    const native = fakeNative(serverFor("ok"));
    app(native, ["work", "journal", "control"]);

    await openControl(user);
    await revokeFirst(user);

    await waitFor(() =>
      expect(
        native.requests.some(
          (request) => tool(request) === "revoke_connection",
        ),
      ).toBe(true),
    );
    expect(native.confirmDecision).toHaveBeenCalledExactlyOnceWith({
      reason: "revoke",
    });
    const revoke = native.requests.find(
      (request) => tool(request) === "revoke_connection",
    );
    expect(revoke?.body).toMatchObject({
      connection_id: OTHER_PHONE,
      decision_ticket: TICKET,
    });
  });

  it("sends nothing and says so when the fingerprint is refused", async () => {
    const user = userEvent.setup();
    const native = fakeNative(serverFor("ok"));
    native.confirmDecision.mockResolvedValue({
      confirmed: false,
      reason: "canceled",
    });
    app(native, ["work", "journal", "control"]);

    await openControl(user);
    await revokeFirst(user);

    expect(
      await screen.findByText("Inte bekräftat. Inget har ändrats."),
    ).toBeVisible();
    expect(
      native.requests.some((request) => tool(request) === "revoke_connection"),
    ).toBe(false);
  });

  it("says a phone cannot revoke itself when the server answers own_device", async () => {
    const user = userEvent.setup();
    app(fakeNative(serverFor("own_device")), ["work", "journal", "control"]);

    await openControl(user);
    await revokeFirst(user);

    expect(
      await screen.findByText(
        "En telefon kan inte återkalla sig själv. Återkalla den från en annan enhet eller koppla från den i dess egna inställningar.",
      ),
    ).toBeVisible();
  });

  it("asks for the fingerprint only on the call that erases the memory, not on the question before it", async () => {
    const user = userEvent.setup();
    const native = fakeNative(serverFor("ok"));
    app(native, ["work", "journal", "control"]);

    await openControl(user);
    await user.click(
      await screen.findByRole("button", { name: "Sidekicks minne" }),
    );
    await user.click(await screen.findByRole("switch", { name: "Dagbok: på" }));
    await screen.findByRole("group", { name: "Slå av minnet av dagboken?" });
    expect(native.confirmDecision).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Ja, slå av minnet av dagboken" }),
    );

    await waitFor(() =>
      expect(native.confirmDecision).toHaveBeenCalledExactlyOnceWith({
        reason: "erase",
      }),
    );
    const sent = native.requests.filter(
      (request) => tool(request) === "set_memory_settings",
    );
    expect(sent.map((request) => request.body)).toEqual([
      expect.not.objectContaining({ confirm: true }),
      expect.objectContaining({ confirm: true }),
    ]);
  });
});
