import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { HostFeatures } from "@/features/mcp-apps/bridge";
import {
  SidekickShell,
  type RoomRegistry,
  type ShellRoomProps,
} from "@/features/mcp-apps/sidekick-shell";
import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import type { NavEntry } from "@/features/mcp-apps/nav-state";
import { entryOfTarget } from "@/features/mcp-apps/sidekick-rooms";
import { ROOM_IDS, type RoomId } from "@/features/mcp-apps/router";

// A record opened from Start's card keeps the line of where it came from and why, and the way on to the other record of
// the same commitment; Back walks back through both to Start. Simulated-host tests with stub rooms, not a real Claude or
// Android host.

const LOCAL: HostFeatures = {
  serverTools: true,
  message: true,
  openLinks: true,
};

let seen: Partial<Record<RoomId, ShellRoomProps>>;
function record(props: ShellRoomProps) {
  seen[props.entry.room] = props;
}
function Stub(props: ShellRoomProps) {
  record(props);
  return <h2>{`${props.entry.room}/${props.entry.view}`}</h2>;
}
const stubs = Object.fromEntries(
  ROOM_IDS.map((room) => [room, Stub]),
) as RoomRegistry;

const start: NavEntry = { room: "start", view: "root" };
const fromStart = entryOfTarget({
  room: "work",
  view: "task",
  id: "t1",
  label: "Ring Anna",
  origin: {
    text: "Från Start: 8 dagar försenad",
    also: {
      label: "Öppna ärendet",
      target: {
        room: "communications",
        view: "root",
        data: { focus_item_id: "m1" },
      },
    },
  },
});

beforeEach(() => {
  seen = {};
  declareEnabledRooms([...ROOM_IDS]);
});
afterEach(() => {
  cleanup();
  declareEnabledRooms(undefined);
});

function layerOf(text: string) {
  return screen.getByText(text).closest(".sk-rooms__layer");
}

it("draws the origin over the record, opens the other record on the same stack, and Back returns through both", () => {
  render(
    <SidekickShell
      locale="sv"
      rooms={stubs}
      start={start}
      full
      features={LOCAL}
    />,
  );
  // Start's own root draws no origin line.
  expect(document.querySelector(".sk-origin")).toBeNull();

  act(() => seen.start?.navigate?.(fromStart));
  const line = screen.getByText("Från Start: 8 dagar försenad");
  expect(line.closest(".sk-origin")).not.toBeNull();
  // The line belongs to the Task's layer, over the room's own heading.
  expect(layerOf("work/task")).toBe(line.closest(".sk-rooms__layer"));
  expect(
    screen.getByRole("button", { name: "Tillbaka till Start" }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Öppna ärendet" }));
  expect(seen.communications?.entry.data).toEqual({ focus_item_id: "m1" });
  // The matter sits on Start's stack: Back names the Task it was opened from.
  expect(
    screen.getByRole("button", { name: "Tillbaka till Ring Anna" }),
  ).toBeTruthy();

  fireEvent.click(
    screen.getByRole("button", { name: "Tillbaka till Ring Anna" }),
  );
  // The Task's layer is the one shown again, with its line.
  expect(layerOf("work/task")?.hasAttribute("hidden")).toBe(false);
  expect(screen.getByText("Från Start: 8 dagar försenad")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Tillbaka till Start" }));
  expect(screen.queryByText("work/task")).toBeNull();
  expect(layerOf("start/root")?.hasAttribute("hidden")).toBe(false);
});

it("draws the line alone where the record has no other record to lead to", () => {
  render(
    <SidekickShell
      locale="sv"
      rooms={stubs}
      start={start}
      full
      features={LOCAL}
    />,
  );
  act(() =>
    seen.start?.navigate?.(
      entryOfTarget({
        room: "communications",
        data: { focus_item_id: "m1" },
        origin: { text: "Från Start: ett utkast väntar på dig" },
      }),
    ),
  );
  const line = screen
    .getByText("Från Start: ett utkast väntar på dig")
    .closest(".sk-origin");
  expect(line?.querySelector("button")).toBeNull();
});
