import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HostFeatures } from "@/features/mcp-apps/bridge";
import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import { matterTargetOf } from "@/features/mcp-apps/matter-target";
import type { NavEntry } from "@/features/mcp-apps/nav-state";
import { ROOM_IDS } from "@/features/mcp-apps/router";
import {
  entryOfTarget,
  RoomHostContext,
  SIDEKICK_ROOMS,
  type RoomHost,
} from "@/features/mcp-apps/sidekick-rooms";
import {
  SidekickShell,
  type RoomRegistry,
  type ShellRoomProps,
} from "@/features/mcp-apps/sidekick-shell";
import { ids, itemRead, queue, rows } from "../../e2e/communications-fixtures";

// One column, as jsdom measures, unless a test asks for the queue beside the matter.
const width = vi.hoisted(() => ({ two: false }));
vi.mock(
  "@/features/communications-app/use-room-width",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("@/features/communications-app/use-room-width")
      >();
    return {
      ...real,
      useRoomWidth: () => {
        const measured = real.useRoomWidth();
        return width.two ? { ...measured, layout: "two" as const } : measured;
      },
    };
  },
);

// Where Back leads from a matter or a reply that was opened from outside the Communications room, by the Back row and by
// the system Back of the phone: the real room in the real shell, over a simulated host. Not a real Android run.

const LOCAL: HostFeatures = {
  serverTools: true,
  message: true,
  openLinks: true,
};
const MATTER = "Svara om offerten till föreningen";
const QUEUE: NavEntry = {
  room: "communications",
  view: "root",
  data: queue,
};
const REPLY = "Bekräfta tid för styrelsemötet";

let journal: ShellRoomProps | undefined;
const record = (props: ShellRoomProps) => {
  journal = props;
};
function Elsewhere(props: ShellRoomProps) {
  record(props);
  return <h2>Dagens sida</h2>;
}
const rooms = {
  ...(Object.fromEntries(
    ROOM_IDS.map((room) => [room, Elsewhere]),
  ) as RoomRegistry),
  communications: SIDEKICK_ROOMS.communications,
};
const host: RoomHost = {
  transport: {
    call: vi.fn((name: string, args: { item_id?: string }) => {
      if (name === "get_communications") return Promise.resolve(queue);
      const row = rows.find((one) => one.id === args.item_id);
      if (name === "get_communication_item" && row)
        return Promise.resolve(
          itemRead(
            row,
            // A service is named, so who it goes to can be changed.
            row.draft && {
              ...(row.draft as Record<string, unknown>),
              destination: {
                label: "Anna, e-post",
                provider: "gmail",
                account_label: "Privat",
                delivery_mode: "send",
              },
            },
          ),
        );
      return Promise.reject(new Error(`unexpected ${name}`));
    }) as unknown as RoomHost["transport"]["call"],
    requestDisplayMode: vi.fn().mockResolvedValue("fullscreen"),
    updateModelContext: vi.fn().mockResolvedValue(undefined),
  },
  fullscreenAvailable: () => false,
  onExpand: vi.fn(),
};

const matter = (id: string, data?: object) =>
  entryOfTarget(matterTargetOf(id, { data }));

/** Opens `target` in Communications from the journal; `system` is the phone's own Back. */
function enter(target: NavEntry) {
  let system: (() => boolean) | undefined;
  render(
    <RoomHostContext.Provider value={host}>
      <SidekickShell
        locale="sv"
        rooms={rooms}
        start={{ room: "journal", view: "day", id: "2026-11-03" }}
        full
        features={LOCAL}
        registerBack={(handler) => {
          system = handler;
        }}
      />
    </RoomHostContext.Provider>,
  );
  act(() => journal?.navigate?.(target));
  return () => {
    let took: boolean | undefined;
    act(() => {
      took = system?.();
    });
    return took;
  };
}

const user = () => userEvent.setup();
/** The one Back there is, by the place it names. */
const back = () => {
  const all = screen.getAllByRole("button", { name: /^Tillbaka till / });
  expect(all).toHaveLength(1);
  return all[0]!;
};
const title = (name: string) => screen.findByRole("heading", { name });
const draftCard = () => screen.findByRole("button", { name: /^Svarsutkast:/ });
const home = () => {
  expect(screen.getByRole("heading", { name: "Dagens sida" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Tillbaka till / })).toBeNull();
};

beforeEach(() => declareEnabledRooms(ROOM_IDS));
afterEach(() => {
  cleanup();
  declareEnabledRooms(undefined);
});

for (const way of ["the Back row", "the system Back"] as const) {
  const go = async (system: () => boolean | undefined) => {
    if (way === "the Back row") await user().click(back());
    else expect(system()).toBe(true);
  };

  describe(`from another room, by ${way}`, () => {
    it("leads from a matter straight out to where the owner came from", async () => {
      const system = enter(matter(ids.a));
      await title(MATTER);
      expect(back()).toHaveAccessibleName("Tillbaka till Dagbok");
      // The row that stands is the shell's, with the matter's ⋯ in it.
      expect(
        back().closest(".sk-back-header")?.querySelector(".sk-iconbtn"),
      ).toBeTruthy();
      await go(system);
      home();
    });

    it("leads from the matter's draft to the matter and then out, with what was written kept", async () => {
      const system = enter(matter(ids.a));
      await user().click(await draftCard());
      expect(back()).toHaveAccessibleName("Tillbaka till Ärendet");
      await user().click(
        screen.getByRole("button", { name: "Ändra mottagare och ämne" }),
      );
      await user().type(
        screen.getByLabelText("Till, en adress per rad"),
        "kim@example.org",
      );
      await go(system);
      await title(MATTER);
      expect(
        screen.getByText("Ändrade mottagare eller ämne är inte sparade"),
      ).toBeVisible();
      expect(back()).toHaveAccessibleName("Tillbaka till Dagbok");
      await go(system);
      home();
      act(() => journal?.navigate?.(matter(ids.a)));
      await user().click(await draftCard());
      expect(screen.getByLabelText("Till, en adress per rad")).toHaveValue(
        "kim@example.org",
      );
    });

    it("leads from a reply straight out, and from its matter to the reply first", async () => {
      const system = enter(matter(ids.b, queue));
      await user().click(await screen.findByRole("button", { name: REPLY }));
      await title(REPLY);
      expect(back()).toHaveAccessibleName("Tillbaka till Svarsutkast");
      await go(system);
      expect(
        await screen.findByRole("region", { name: "Svarsutkast" }),
      ).toBeVisible();
      expect(back()).toHaveAccessibleName("Tillbaka till Dagbok");
      await go(system);
      home();
    });
  });
}

it("opens a second matter on the first one's Task, and leads back through the Task to the first", async () => {
  const system = enter(matter(ids.a));
  await title(MATTER);
  act(() =>
    journal?.navigate?.({
      room: "work",
      view: "task",
      id: "t1",
      label: "Ring Anna",
    }),
  );
  act(() => journal?.navigate?.(matter(ids.b)));
  await title(REPLY);
  expect(back()).toHaveAccessibleName("Tillbaka till Ring Anna");
  expect(system()).toBe(true);
  expect(back()).toHaveAccessibleName("Tillbaka till Kommunikation");
  expect(system()).toBe(true);
  await title(MATTER);
  expect(back()).toHaveAccessibleName("Tillbaka till Dagbok");
  expect(system()).toBe(true);
  home();
});

describe("from the room's own queue", () => {
  it("still leads to the queue, and then out", async () => {
    const system = enter(QUEUE);
    await user().click(
      await screen.findByRole("button", { name: new RegExp(`^${MATTER}`) }),
    );
    await title(MATTER);
    expect(back()).toHaveAccessibleName("Tillbaka till Kommunikation");
    expect(system()).toBe(true);
    expect(
      await screen.findByRole("button", { name: new RegExp(`^${MATTER}`) }),
    ).toBeVisible();
    expect(back()).toHaveAccessibleName("Tillbaka till Dagbok");
    expect(system()).toBe(true);
    home();
  });

  it("takes the same step by Escape as by Back", async () => {
    enter(matter(ids.a));
    await user().click(await draftCard());
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    await user().keyboard("{Escape}");
    await title(MATTER);
    await user().keyboard("{Escape}");
    home();
  });
});

describe("a link to a matter whose view has gone on to another", () => {
  beforeEach(() => {
    width.two = true;
  });
  afterEach(() => {
    width.two = false;
  });

  async function onAnotherMatter() {
    const system = enter(matter(ids.a, queue));
    await title(MATTER);
    await user().click(
      screen.getByRole("button", { name: new RegExp(`^${REPLY}`) }),
    );
    await title(REPLY);
    return system;
  }
  const writing = () =>
    screen.getByRole("textbox", { name: "Arbetsanteckning" });

  it("shows the matter it names, and leads back to the other one with what was written", async () => {
    const system = await onAnotherMatter();
    await user().click(
      await screen.findByRole("button", { name: /^Föreningen vill ha svar/ }),
    );
    await user().type(writing(), " Ring dem.");

    act(() => journal?.navigate?.(matter(ids.a)));
    await title(MATTER);
    expect(screen.queryByRole("heading", { name: REPLY })).toBeNull();

    expect(system()).toBe(true);
    await title(REPLY);
    expect(writing()).toHaveDisplayValue(/Ring dem\.$/);
    expect(system()).toBe(true);
    home();
  });

  it("followed from a step above, leads back to that step and then to the other one", async () => {
    const system = await onAnotherMatter();
    act(() =>
      journal?.navigate?.({ room: "contacts", view: "contact", id: "c1" }),
    );
    await title("Dagens sida");

    act(() => journal?.navigate?.(matter(ids.a)));
    await title(MATTER);

    expect(system()).toBe(true);
    await title("Dagens sida");
    expect(system()).toBe(true);
    await title(REPLY);
    expect(system()).toBe(true);
    home();
  });
});
