// A Communications matter to the trash from the phone: ⋯, Ångra, and a matter another device threw away while the
// owner was writing. The native plugin and the server are simulated; this is not a real Android run.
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
import { draftSummary, itemRead, queue } from "../e2e/communications-fixtures";

const TOOLS = "/companion/v1/tools/";
const MATTER = "Svara om offerten till föreningen";
const READ = itemRead({}, { state: "editing" });
const ID = READ.item.id;
const ITEM_PATH = `/companion/v1/communications/items/${ID}`;
const IN_TRASH = "Ärendet ligger i papperskorgen";

const NOT_SAVED = /Det gick inte att spara/;
const NOT_RESTORED = /Det gick inte att ta tillbaka det/;

/**
 * The server, with the matter in the trash or not and its version, which every move raises. `elsewhere` and
 * `restoredElsewhere` are another device throwing it away and taking it back.
 */
function server() {
  let trashed = false;
  let version = READ.item.version;
  const move = (toTrash: boolean) => {
    trashed = toTrash;
    version += 1;
  };
  const record = () => ({
    kind: "communication_item",
    id: ID,
    label: MATTER,
    trashed_at: "2026-12-25T10:00:00Z",
    version,
  });
  const gone = { status: 404, body: { code: "not_found" } };
  const stale = {
    status: 409,
    body: { code: "conflict", reason: "stale_version" },
  };
  const answer = (request: NativeRequest) => {
    if (request.path === "/companion/v1/work/agenda")
      return ok({ items: [], filters: {}, next_cursor: null });
    if (
      request.path === `${ITEM_PATH}/trash` ||
      request.path === `${ITEM_PATH}/untrash`
    ) {
      const toTrash = request.path.endsWith("/trash");
      const { version: seen } = request.body as { version: number };
      if (seen !== version || trashed === toTrash) return stale;
      move(toTrash);
      return ok(record());
    }
    if (request.path === "/companion/v1/trash")
      return ok({
        items: trashed ? [record()] : [],
        has_more: false,
        next_cursor: null,
      });
    const name = request.path.slice(TOOLS.length);
    const wrapped = (structured: unknown) =>
      ok({ api_version: "companion.v1", tool: name, structured });
    if (name === "get_communications") return wrapped(queue);
    if (trashed) return gone;
    if (name === "get_communication_item")
      return wrapped({ ...READ, item: { ...READ.item, version } });
    if (name === "save_communication_draft")
      return wrapped({ draft: draftSummary({ state: "editing", version: 2 }) });
    return gone;
  };
  return {
    answer,
    elsewhere: () => move(true),
    restoredElsewhere: () => move(false),
  };
}

async function openMatter(native: FakeNative) {
  const user = userEvent.setup();
  const rooms = ["work", "journal", "communications"];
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
  const strip = await screen.findByRole("navigation", { name: "Rum" });
  await user.click(within(strip).getByRole("button", { name: "Mer" }));
  await user.click(
    await screen.findByRole("button", { name: "Kommunikation" }),
  );
  await user.click(await screen.findByText(MATTER));
  await screen.findByRole("button", { name: "Fler val för ärendet" });
  return user;
}

const paths = (native: FakeNative) =>
  native.requests.map((request) => request.path);

const untrashVersions = (native: FakeNative) =>
  native.requests
    .filter((request) => request.path === `${ITEM_PATH}/untrash`)
    .map((request) => (request.body as { version: number }).version);

type User = ReturnType<typeof userEvent.setup>;

const noteField = () =>
  screen.findByRole("textbox", { name: "Arbetsanteckning" });
const undo = (user: User) =>
  user.click(screen.getByRole("button", { name: "Ångra" }));

/** Opens the matter, writes a note, lets another device throw the matter away and presses Spara. */
async function noteWhileThrownAway(
  world: ReturnType<typeof server>,
  native: FakeNative,
) {
  const user = await openMatter(native);
  await user.click(screen.getByText(READ.item.note));
  const field = screen.getByRole("textbox", { name: "Arbetsanteckning" });
  await user.clear(field);
  await user.type(field, "Ring på torsdag");
  world.elsewhere();
  await user.click(screen.getByRole("button", { name: "Spara" }));
  expect(await screen.findByText(IN_TRASH)).toBeVisible();
  return user;
}

async function fromMenu(user: User) {
  await user.click(
    screen.getByRole("button", { name: "Fler val för ärendet" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Flytta till papperskorgen" }),
  );
  expect(await screen.findByText(IN_TRASH)).toBeVisible();
}

afterEach(() => cleanup());

describe("a matter and the trash on the phone", () => {
  it("goes to the trash from ⋯ and comes back with Ångra", async () => {
    const native = fakeNative(server().answer);
    const user = await openMatter(native);

    await user.click(
      screen.getByRole("button", { name: "Fler val för ärendet" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Flytta till papperskorgen" }),
    );
    expect(await screen.findByText(IN_TRASH)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ångra" }));

    expect(
      await screen.findByRole("button", { name: "Fler val för ärendet" }),
    ).toBeVisible();
    expect(paths(native)).toContain(`${ITEM_PATH}/trash`);
    expect(paths(native)).toContain(`${ITEM_PATH}/untrash`);
    const trash = native.requests.find((one) => one.path.endsWith("/trash"));
    expect(trash?.body).toEqual({ version: READ.item.version });
    expect(trash?.idempotencyKey).toBeTruthy();
  });

  it("keeps a note being written when another device threw the matter away", async () => {
    const world = server();
    const native = fakeNative(world.answer);
    const user = await noteWhileThrownAway(world, native);

    expect(screen.getByDisplayValue("Ring på torsdag")).toBeVisible();
    await undo(user);

    expect(await noteField()).toHaveValue("Ring på torsdag");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(paths(native)).toContain(`${ITEM_PATH}/untrash`);
  });

  it("reads the matter again when it was taken back elsewhere before Ångra", async () => {
    const world = server();
    const native = fakeNative(world.answer);
    const user = await noteWhileThrownAway(world, native);

    world.restoredElsewhere();
    await undo(user);

    expect(await noteField()).toHaveValue("Ring på torsdag");
    expect(screen.queryByText(IN_TRASH)).toBeNull();
    expect(screen.queryByText(NOT_RESTORED)).toBeNull();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("finds the new trash record when the matter was thrown away again", async () => {
    const world = server();
    const native = fakeNative(world.answer);
    const user = await noteWhileThrownAway(world, native);

    world.restoredElsewhere();
    world.elsewhere();
    await undo(user);

    await waitFor(() => expect(untrashVersions(native)).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ångra" })).toBeEnabled(),
    );
    expect(screen.getByText(IN_TRASH)).toBeVisible();
    expect(screen.queryByText(NOT_RESTORED)).toBeNull();
    expect(screen.getByDisplayValue("Ring på torsdag")).toBeVisible();
    await undo(user);

    expect(await noteField()).toHaveValue("Ring på torsdag");
    const [first, second] = untrashVersions(native);
    expect(second).toBe((first as number) + 2);
  });

  it("does not get stuck after its own trash when the matter was moved elsewhere", async () => {
    const world = server();
    const native = fakeNative(world.answer);
    const user = await openMatter(native);
    await fromMenu(user);

    world.restoredElsewhere();
    await undo(user);

    expect(
      await screen.findByRole("button", { name: "Fler val för ärendet" }),
    ).toBeVisible();
    expect(screen.queryByText(IN_TRASH)).toBeNull();

    // Thrown away and taken back, then away again: the next Ångra names the record that is there now.
    await fromMenu(user);
    world.restoredElsewhere();
    world.elsewhere();
    await undo(user);
    await waitFor(() => expect(untrashVersions(native)).toHaveLength(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ångra" })).toBeEnabled(),
    );
    expect(screen.getByText(IN_TRASH)).toBeVisible();
    await undo(user);

    expect(
      await screen.findByRole("button", { name: "Fler val för ärendet" }),
    ).toBeVisible();
    expect(untrashVersions(native)).toHaveLength(3);
  });

  it("keeps a reply being written when another device threw the matter away", async () => {
    const world = server();
    const native = fakeNative(world.answer);
    const user = await openMatter(native);

    const card = await screen.findByText(/Svarsutkast/);
    await user.click(card.closest("button") ?? card);
    const body = (await screen.findAllByRole("textbox")).find(
      (one) => one.tagName === "TEXTAREA",
    ) as HTMLTextAreaElement;
    world.elsewhere();
    await user.type(body, " Hälsningar");
    const written = body.value;

    // The autosave is refused: the matter is gone.
    expect(
      await screen.findByText(IN_TRASH, undefined, { timeout: 3000 }),
    ).toBeVisible();
    expect(screen.getByDisplayValue(written)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Ångra" }));

    expect(
      await screen.findByDisplayValue(written, undefined, { timeout: 3000 }),
    ).not.toHaveAttribute("readonly");
    // The reply that was refused goes by itself once the matter is back: nothing says it could not be saved.
    await waitFor(
      () => {
        const sinceBack = paths(native).slice(
          paths(native).indexOf(`${ITEM_PATH}/untrash`),
        );
        expect(sinceBack).toContain(`${TOOLS}save_communication_draft`);
      },
      { timeout: 3000 },
    );
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    const last = native.requests
      .filter((one) => one.path === `${TOOLS}save_communication_draft`)
      .at(-1);
    expect(last?.body).toMatchObject({ body: written });
  });
});
