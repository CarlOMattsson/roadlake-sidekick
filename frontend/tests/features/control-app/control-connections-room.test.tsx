import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HostToolError } from "@/features/mcp-apps/bridge";
import { createConnectionsTransport } from "@/features/control-app/connections-transport";
import { viewOf } from "@/features/control-app/control-app";
import { controlSv } from "@/features/control-app/labels";
import { ControlRoom } from "@/features/control-app/room";
import type {
  ConnectionList,
  ConnectionRecord,
} from "@/features/control-app/transport";
import { ROOT_VIEW } from "@/features/mcp-apps/nav-state";
import type { RoomProps, RoomTransport } from "@/features/mcp-apps/room-types";
import {
  RoomAdapter,
  RoomHostContext,
  type RoomHost,
} from "@/features/mcp-apps/sidekick-rooms";
import type { ShellRoomProps } from "@/features/mcp-apps/sidekick-shell";
import {
  UnsavedGuardContext,
  createUnsavedRegistry,
} from "@/features/mcp-apps/unsaved-guard";

/** A mock that answers whatever type the caller asks for, as the transport's generic `call` does. */
const asCall = (mock: unknown) => mock as RoomTransport["call"];

/** An error as the app client throws it: only the closed code (and reason) is read. */
function fail(code: string, reason?: string): Error {
  return Object.assign(new Error(code), { code, reason });
}

const phone: ConnectionRecord = {
  kind: "companion_device",
  id: "019f0000-0000-7000-8000-000000000201",
  label: "Pixel 8",
  capabilities: ["companion:tasks:read", "companion:push"],
  status: "active",
  created_at: "2026-10-01T08:00:00Z",
  last_used_at: "2026-11-29T09:30:00Z",
  expires_at: null,
  revoked_at: null,
  current: false,
};

const list: ConnectionList = { items: [phone], truncated: false };

describe("createConnectionsTransport", () => {
  it("reads the list with list_connections and returns it", async () => {
    const call = vi.fn(() => Promise.resolve(list));
    const transport = createConnectionsTransport(asCall(call));

    await expect(transport.connections?.()).resolves.toBe(list);
    expect(call).toHaveBeenCalledWith("list_connections", {});
  });

  it("resolves refused when the server says forbidden", async () => {
    const call = vi.fn(() => Promise.reject(fail("forbidden")));
    const transport = createConnectionsTransport(asCall(call));

    await expect(transport.connections?.()).resolves.toBe("refused");
  });

  it("rejects on forbidden with the app_only reason, which is no statement about permission", async () => {
    const error = fail("forbidden", "app_only");
    const call = vi.fn(() => Promise.reject(error));
    const transport = createConnectionsTransport(asCall(call));

    await expect(transport.connections?.()).rejects.toBe(error);
  });

  it.each(["internal_error", "unavailable", "unauthorized", "not_found"])(
    "rejects on %s",
    async (code) => {
      const error = fail(code);
      const call = vi.fn(() => Promise.reject(error));
      const transport = createConnectionsTransport(asCall(call));

      await expect(transport.connections?.()).rejects.toBe(error);
    },
  );

  it("rejects on an error without a code (the connection itself failed)", async () => {
    const error = new TypeError("Failed to fetch");
    const call = vi.fn(() => Promise.reject(error));
    const transport = createConnectionsTransport(asCall(call));

    await expect(transport.connections?.()).rejects.toBe(error);
  });

  it("revokes with kind, connection_id and confirm true, and returns the answer", async () => {
    const answer = {
      status: "revoked",
      connection: { ...phone, status: "revoked" },
    };
    const call = vi.fn(() => Promise.resolve(answer));
    const transport = createConnectionsTransport(asCall(call));

    await expect(transport.revokeConnection?.(phone)).resolves.toBe(answer);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith("revoke_connection", {
      kind: "companion_device",
      connection_id: phone.id,
    });
  });

  it("offers both to a host without supportsTool (Claude)", () => {
    const transport = createConnectionsTransport(asCall(vi.fn()));

    expect(transport.connections).toBeTypeOf("function");
    expect(transport.revokeConnection).toBeTypeOf("function");
  });

  it("offers neither where the host has no list_connections, even if it has revoke_connection", () => {
    const supportsTool = (name: string) => name !== "list_connections";
    const transport = createConnectionsTransport(asCall(vi.fn()), supportsTool);

    expect(transport.connections).toBeUndefined();
    expect(transport.revokeConnection).toBeUndefined();
  });

  it("offers the list but no revoke where the host has no revoke_connection", () => {
    const supportsTool = (name: string) => name !== "revoke_connection";
    const transport = createConnectionsTransport(asCall(vi.fn()), supportsTool);

    expect(transport.connections).toBeTypeOf("function");
    expect(transport.revokeConnection).toBeUndefined();
  });
});

describe("viewOf", () => {
  it("reads a list_connections result as the connections view", () => {
    expect(viewOf(list)).toEqual({ view: "connections", data: list });
    const empty: ConnectionList = { items: [], truncated: true };
    expect(viewOf(empty)).toEqual({ view: "connections", data: empty });
  });

  it("does not take the trash or a hierarchy for connections", () => {
    expect(
      viewOf({ items: [], has_more: false, next_cursor: null })?.view,
    ).toBe("trash");
    expect(viewOf({ nodes: [], truncated: false })).toBeUndefined();
  });
});

type Call = (name: string, args: object) => Promise<unknown>;

function hiddenProps(
  call: ReturnType<typeof vi.fn<Call>>,
  view?: string,
  supportsTool?: (name: string) => boolean,
  mode: RoomProps["mode"] = "full",
) {
  const props: RoomProps = {
    mode,
    view,
    transport: {
      call: call as RoomTransport["call"],
      requestDisplayMode: vi.fn(),
      updateModelContext: vi.fn(),
      ...(supportsTool ? { supportsTool } : {}),
    },
  };
  return props;
}

function answer(name: string): Promise<unknown> {
  if (name === "list_trash")
    return Promise.resolve({ items: [], has_more: false, next_cursor: null });
  if (name === "list_connections") return Promise.resolve(list);
  return Promise.reject(new Error(`unexpected ${name}`));
}

describe("Control room, the Connections view", () => {
  afterEach(() => cleanup());

  it("opens on Anslutningar and lists what it reads", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(<ControlRoom {...hiddenProps(call, "connections")} />);

    expect(await screen.findByText("Pixel 8")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Anslutningar" }),
    ).toBeInTheDocument();
    expect(call.mock.calls.map(([name]) => name)).toContain("list_connections");
    expect(call).not.toHaveBeenCalledWith("list_trash", {});
  });

  it("shows the calm refused sentence, under its heading and with no Försök igen, when the first read is forbidden", async () => {
    const call = vi.fn<Call>((name) =>
      name === "list_connections"
        ? Promise.reject(fail("forbidden"))
        : answer(name),
    );
    render(<ControlRoom {...hiddenProps(call, "connections")} />);

    expect(await screen.findByText(controlSv.connectionsRefused)).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Anslutningar" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the refused sentence, not the error card, when the first tool result is a forbidden error", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom
        {...hiddenProps(call, "connections")}
        initialError
        initial={{ code: "forbidden", message: "Forbidden." }}
        resultId={1}
      />,
    );

    expect(await screen.findByText(controlSv.connectionsRefused)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Anslutningar" }),
    ).toBeInTheDocument();
  });

  it("keeps the error card, with Försök igen, for another error on the Connections view", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom
        {...hiddenProps(call, "connections")}
        initialError
        initial={{ code: "internal_error", message: "Boom." }}
        resultId={1}
      />,
    );

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Försök igen" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(controlSv.connectionsRefused)).toBeNull();
  });

  it("keeps the error card for a forbidden error on a view that is not Connections", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom
        {...hiddenProps(call, "trash")}
        initialError
        initial={{ code: "forbidden", message: "Forbidden." }}
        resultId={1}
      />,
    );

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByText(controlSv.connectionsRefused)).toBeNull();
  });

  it("draws no Anslutningar entry where the host has no list_connections", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom
        {...hiddenProps(call, "trash", (name) => name !== "list_connections")}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Borttaget", pressed: true }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Anslutningar" })).toBeNull();
    expect(call).not.toHaveBeenCalledWith("list_connections", {});
  });

  it("draws the entry where the host has the tool, outside the three tabs", async () => {
    const call = vi.fn<Call>((name) => answer(name));
    render(<ControlRoom {...hiddenProps(call, "trash")} />);

    expect(
      await screen.findByRole("button", { name: "Anslutningar" }),
    ).toBeInTheDocument();
    const tabs = screen.getByRole("group", { name: "Minne och kontroll" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((tab) => tab.textContent),
    ).toEqual(["Borttaget", "Historik", "Sidekicks minne"]);
  });

  it("opens Connections from the entry with the focus on its Back, and Back returns to the tab with the focus on the entry", async () => {
    const user = userEvent.setup();
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom {...hiddenProps(call, "memory", undefined, "inline")} />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Anslutningar" }),
    );
    expect(await screen.findByText("Pixel 8")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Anslutningar" })).toBeVisible();
    expect(
      screen.queryByRole("group", { name: "Minne och kontroll" }),
    ).toBeNull();
    const back = screen.getByRole("button", {
      name: "Tillbaka till Minne och kontroll",
    });
    expect(back).toHaveFocus();

    await user.click(back);
    expect(
      await screen.findByRole("button", {
        name: "Sidekicks minne",
        pressed: true,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anslutningar" })).toHaveFocus();
  });

  it("draws one Back only in fullscreen under the shell's Back row: the shell's, with the view's title and no Back of its own", async () => {
    const user = userEvent.setup();
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom {...hiddenProps(call, "memory")} onBack={() => undefined} />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Anslutningar" }),
    );
    expect(await screen.findByText("Pixel 8")).toBeVisible();
    expect(
      screen.getAllByRole("heading", { name: "Anslutningar" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Tillbaka till/ })).toBeNull();
    expect(
      screen.queryByRole("group", { name: "Minne och kontroll" }),
    ).toBeNull();
  });

  it("draws its own Back in fullscreen where Control is the root (the phone), and the system Back leads to the tabs too", async () => {
    const user = userEvent.setup();
    const call = vi.fn<Call>((name) => answer(name));
    const registry = createUnsavedRegistry();
    render(
      <UnsavedGuardContext.Provider
        value={{
          layer: "control",
          set: registry.set,
          claimBack: registry.claimBack,
        }}
      >
        <ControlRoom {...hiddenProps(call, "memory")} />
      </UnsavedGuardContext.Provider>,
    );
    // On the tabs nothing claims the system Back: at the root it is the host's (it leaves the app).
    await screen.findByRole("button", { name: "Anslutningar" });
    expect(registry.takeBack("control")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Anslutningar" }));
    expect(await screen.findByText("Pixel 8")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Tillbaka till Minne och kontroll" }),
    ).toHaveFocus();

    act(() => {
      expect(registry.takeBack("control")).toBe(true);
    });
    expect(
      await screen.findByRole("button", {
        name: "Sidekicks minne",
        pressed: true,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anslutningar" })).toHaveFocus();
    expect(registry.takeBack("control")).toBe(false);
  });

  it("leads Back to Borttaget when Claude opened Connections directly", async () => {
    const user = userEvent.setup();
    const call = vi.fn<Call>((name) => answer(name));
    render(
      <ControlRoom
        {...hiddenProps(call, "connections", undefined, "inline")}
      />,
    );

    await user.click(
      await screen.findByRole("button", {
        name: "Tillbaka till Minne och kontroll",
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Borttaget", pressed: true }),
    ).toBeInTheDocument();
  });
});

describe("the shell and a refused Connections read", () => {
  afterEach(() => cleanup());

  /** A host whose every tools/call is refused with `forbidden`, as a connector without the owner scope gets. */
  function refusingHost() {
    const call = vi.fn((name: string, args: object): Promise<never> => {
      void name;
      void args;
      return Promise.reject(new HostToolError("forbidden"));
    });
    const host: RoomHost = {
      transport: {
        call,
        requestDisplayMode: vi.fn().mockResolvedValue("inline"),
        updateModelContext: vi.fn().mockResolvedValue(undefined),
      },
      fullscreenAvailable: () => false,
      onExpand: vi.fn(),
    };
    return { call, host };
  }

  function shellFor(view: string): ShellRoomProps {
    return {
      entry: { room: "control", view },
      full: false,
      visible: true,
      refreshKey: 0,
      markDirty: () => undefined,
      locale: "sv",
    };
  }

  it("does not cover the room with the shell's no-access line, but draws the view's own sentence", async () => {
    const { call, host } = refusingHost();
    render(
      <RoomHostContext.Provider value={host}>
        <RoomAdapter Room={ControlRoom} shell={shellFor("connections")} />
      </RoomHostContext.Provider>,
    );

    expect(await screen.findByText(controlSv.connectionsRefused)).toBeVisible();
    expect(call).toHaveBeenCalledWith("list_connections", {});
    expect(
      screen.queryByText(/Sidekick-anslutningen har inte tillgång/),
    ).toBeNull();
  });

  it("still covers the room with the no-access line when another first read is refused", async () => {
    const { host } = refusingHost();
    render(
      <RoomHostContext.Provider value={host}>
        <RoomAdapter Room={ControlRoom} shell={shellFor(ROOT_VIEW)} />
      </RoomHostContext.Provider>,
    );

    expect(
      await screen.findByText(/Sidekick-anslutningen har inte tillgång/),
    ).toBeVisible();
  });
});
