import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UNDO_MS } from "@/features/mcp-apps/ui/undo-hold";
import type { ShoppingItem } from "@/features/shopping-app/transport";
import { CompanionRoomTransport } from "@/mobile/companion-transport";
import { MobileApp } from "@/mobile/mobile-app";
import type { MobilePlatform } from "@/mobile/platform";
import type { FailedWrite, NativeRequest } from "@/mobile/sidekick-native";
import {
  fakeNative,
  nativeError,
  ok,
  type FakeNative,
} from "@tests/helpers/fake-native";

// A purchase ticked without a network that the server then refuses: the item's own row says so until the owner has
// settled it, also after the receipt has gone and after the app was closed and opened again. The whole phone app, over a
// simulated phone and server.

const LIST_ID = "019f0000-0000-7000-8000-000000000001";
const OTHER_LIST = "019f0000-0000-7000-8000-000000000002";
const MILK = "019f0000-0000-7000-8000-0000000000a1";
const BREAD = "019f0000-0000-7000-8000-0000000000a2";

const listOf = (id: string, name: string) => ({
  id,
  name,
  version: 1,
  archived: false,
  created_at: "2026-10-24T12:00:00Z",
  updated_at: "2026-10-24T12:00:00Z",
});

function item(over: Partial<ShoppingItem>): ShoppingItem {
  return {
    id: MILK,
    list_id: LIST_ID,
    name: "Mjölk",
    quantity: "1",
    unit: "st",
    note: null,
    occasion: null,
    offer: null,
    offer_status: "none",
    product_url: null,
    purchased: false,
    purchased_at: null,
    recipient_contact_id: null,
    store: null,
    target_date: null,
    created_at: "2026-10-24T12:00:00Z",
    updated_at: "2026-10-24T12:00:00Z",
    version: 1,
    ...over,
  };
}

/** The server's lists, a network that can be cut, and the phone's native side over them. */
function phone(lists = [listOf(LIST_ID, "Veckohandling")]) {
  const server = {
    online: true,
    items: [item({}), item({ id: BREAD, name: "Bröd" })],
  };
  const native = fakeNative((request: NativeRequest) => {
    const bought = /\/items\/([^/]+)\/purchased$/.exec(request.path);
    if (bought) {
      if (!server.online) throw nativeError("network", 0);
      const body = request.body as { purchased: boolean; version: number };
      const row = server.items.find((entry) => entry.id === bought[1])!;
      const next = {
        ...row,
        purchased: body.purchased,
        version: row.version + 1,
      };
      server.items = server.items.map((entry) =>
        entry.id === next.id ? next : entry,
      );
      return ok({ item: next });
    }
    const read = /\/shopping\/lists\/([^/]+)$/.exec(request.path);
    if (read)
      return ok({
        shopping_list: lists.find((entry) => entry.id === read[1]),
        evaluated_on: "2026-11-11",
        next_offset: null,
        items: read[1] === LIST_ID ? server.items : [],
      });
    if (request.path.endsWith("/shopping/lists"))
      return ok({ lists, next_offset: null });
    return ok({});
  });
  return { native, server };
}

const platform: MobilePlatform = {
  onBack: () => () => undefined,
  launchSearch: () => "",
  onLaunchSearch: () => () => undefined,
  onResume: () => () => undefined,
  safeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
};

function openApp(native: FakeNative) {
  return render(
    <MobileApp
      transport={new CompanionRoomTransport(native)}
      platform={platform}
      locale="sv"
      native={native}
    />,
  );
}

const goTo = async (room: string) =>
  userEvent.click(await screen.findByRole("button", { name: room }));

/** The outbox ran: the server refused what waited for `id` (it had been changed elsewhere) and took the rest. */
function refuse(native: FakeNative, id: string) {
  const entry = native.outbox.get(id)!;
  native.failedWrites.set(entry.idempotencyKey, {
    key: entry.idempotencyKey,
    kind: "purchase",
    reason: "rejected",
    queuedAt: Date.UTC(2026, 10, 11),
    itemId: id,
    purchased: entry.purchased,
    ...(entry.name ? { title: entry.name } : {}),
    ...(entry.listId ? { listId: entry.listId } : {}),
  });
  act(() => native.runOutbox());
}

const refusedBread = (over: Partial<FailedWrite> = {}): FailedWrite => ({
  key: "shop-key-0001",
  kind: "purchase",
  reason: "rejected",
  queuedAt: Date.UTC(2026, 10, 11),
  itemId: BREAD,
  purchased: true,
  title: "Bröd",
  listId: LIST_ID,
  ...over,
});

const NOT_SAVED = /Sparades inte som köpt/;
/** What the item's row says and offers. */
const breadRow = async () =>
  within(await screen.findByRole("group", { name: "Bröd" }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a purchase the server refused after the network came back", () => {
  it("is told on the item's row once the receipt has gone, and again after a restart of the app", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    });
    const { native, server } = phone();
    const app = openApp(native);
    await user.click(await screen.findByRole("button", { name: "Inköp" }));
    server.online = false;
    await user.click(
      await screen.findByRole("button", { name: "Markera Bröd som köpt" }),
    );
    await waitFor(() => expect(native.outbox.size).toBe(1));
    server.online = true;
    refuse(native, BREAD);

    // The receipt starts with what went wrong and names it.
    expect(await screen.findByText("Sparades inte: Bröd.")).toBeInTheDocument();
    // Nothing grows under the thumb while the bar shows.
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(UNDO_MS + 1_000));
    await waitFor(() =>
      expect(screen.queryByText("Sparades inte: Bröd.")).toBeNull(),
    );
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    // Told once: the phone's own card leaves it to the row.
    expect(screen.queryByText("Det här skickades inte")).toBeNull();

    // The app is closed and opened again.
    app.unmount();
    openApp(native);
    await user.click(await screen.findByRole("button", { name: "Inköp" }));
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    // It waits for the owner in any room: elsewhere the card names it.
    await user.click(await screen.findByRole("button", { name: "Arbete" }));
    expect(await screen.findByText(/Köpt: Bröd\./)).toBeVisible();
  });

  it("is reached from the receipt, which leads to the item's row", async () => {
    const user = userEvent.setup();
    const { native, server } = phone();
    openApp(native);
    await goTo("Inköp");
    server.online = false;
    await user.click(
      await screen.findByRole("button", { name: "Markera Bröd som köpt" }),
    );
    await waitFor(() => expect(native.outbox.size).toBe(1));
    server.online = true;
    refuse(native, BREAD);
    await user.click(await screen.findByRole("button", { name: "Visa" }));
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    await waitFor(() =>
      expect(document.activeElement?.closest("li")).toHaveTextContent("Bröd"),
    );
  });

  it("is bought again from the row, against the item as it is now, and is then forgotten on the phone", async () => {
    const { native, server } = phone();
    server.items = [item({}), item({ id: BREAD, name: "Bröd", version: 7 })];
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    await userEvent.click(
      (await breadRow()).getByRole("button", { name: "Försök igen" }),
    );
    await waitFor(() => expect(native.failedWrites.size).toBe(0));
    const sent = native.requests.filter((r) => r.path.endsWith("/purchased"));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ purchased: true, version: 7 });
    expect(sent[0]?.idempotencyKey).not.toBe("shop-key-0001");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(screen.queryByText("Det här skickades inte")).toBeNull();
  });

  it("is settled by leaving the item as it is, without a word to the server", async () => {
    const { native } = phone();
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    await userEvent.click(
      (await breadRow()).getByRole("button", { name: "Låt vara" }),
    );
    await waitFor(() => expect(native.failedWrites.size).toBe(0));
    await waitFor(() => expect(screen.queryByText(NOT_SAVED)).toBeNull());
    expect(screen.queryByText("Det här skickades inte")).toBeNull();
    expect(native.requests.some((r) => r.path.endsWith("/purchased"))).toBe(
      false,
    );
    // The focus stays at the item.
    expect(
      screen.getByRole("button", { name: "Markera Bröd som köpt" }),
    ).toHaveFocus();
  });

  it("is ticked again offline: the new purchase waits and the refused one is gone", async () => {
    const { native, server } = phone();
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    const row = await breadRow();
    server.online = false;
    await userEvent.click(row.getByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(native.outbox.get(BREAD)?.purchased).toBe(true));
    await waitFor(() => expect(native.failedWrites.size).toBe(0));
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("stays on its row while another item is ticked, so no row moves under the thumb", async () => {
    const { native } = phone();
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Markera Mjölk som köpt" }),
    );
    expect(await screen.findByText(/Mjölk.* köpt/)).toBeInTheDocument();
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
  });

  it("offers no new try on an archived list, which would be refused again", async () => {
    const { native } = phone([
      { ...listOf(LIST_ID, "Veckohandling"), archived: true },
    ]);
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    const row = await breadRow();
    expect(row.getByRole("button", { name: "Låt vara" })).toBeVisible();
    expect(row.queryByRole("button", { name: "Försök igen" })).toBeNull();
  });

  it("says why when it waited too long", async () => {
    const { native } = phone();
    native.failedWrites.set(
      "shop-key-0001",
      refusedBread({ reason: "expired" }),
    );
    openApp(native);
    await goTo("Inköp");
    expect((await breadRow()).getByText(/över 7 dagar/)).toBeVisible();
  });

  it("is forgotten when the item has meanwhile been bought elsewhere", async () => {
    const { native, server } = phone();
    server.items = [
      item({}),
      item({ id: BREAD, name: "Bröd", purchased: true }),
    ];
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    await waitFor(() => expect(native.failedWrites.size).toBe(0));
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("shows an item that could not be put back among the open rows, not under the fold", async () => {
    const { native, server } = phone();
    server.items = [
      item({}),
      item({ id: BREAD, name: "Bröd", purchased: true }),
    ];
    native.failedWrites.set(
      "shop-key-0001",
      refusedBread({ purchased: false }),
    );
    openApp(native);
    await goTo("Inköp");
    expect(
      (await breadRow()).getByText(/Lades inte tillbaka på listan/),
    ).toBeVisible();
  });
});

describe("a purchase ticked and undone without a network", () => {
  it("is not reported as unsaved when the other waiting one has synced", async () => {
    const { native, server } = phone();
    openApp(native);
    await goTo("Inköp");
    server.online = false;
    await userEvent.click(
      await screen.findByRole("button", { name: "Markera Mjölk som köpt" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Markera Bröd som köpt" }),
    );
    await waitFor(() => expect(native.outbox.size).toBe(2));
    // The network is back before the outbox has run: the undo takes Bröd out of it, nothing of it is ever sent.
    server.online = true;
    await userEvent.click(
      screen.getByRole("button", {
        name: "Ångra att Bröd markerades som köpt",
      }),
    );
    await waitFor(() => expect(native.outbox.size).toBe(1));
    server.items = [
      item({ purchased: true, version: 2 }),
      item({ id: BREAD, name: "Bröd" }),
    ];
    act(() => native.runOutbox([MILK]));
    expect((await screen.findByText(/synkades/)).textContent).toBe(
      "1 ändring synkades när nätet kom tillbaka.",
    );
  });
});

describe("a refused purchase the phone could not remove", () => {
  it("goes on showing on its row after Leave it", async () => {
    const { native } = phone();
    native.failedWrites.set("shop-key-0001", refusedBread());
    native.removeQueuedWrite.mockResolvedValue({ removed: false });
    openApp(native);
    await goTo("Inköp");
    await userEvent.click(
      (await breadRow()).getByRole("button", { name: "Låt vara" }),
    );
    await waitFor(() => expect(native.removeQueuedWrite).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
  });

  it("is not asked for again and again when the list already has the asked state", async () => {
    const { native, server } = phone();
    server.items = [
      item({}),
      item({ id: BREAD, name: "Bröd", purchased: true }),
    ];
    native.failedWrites.set("shop-key-0001", refusedBread());
    native.removeQueuedWrite.mockResolvedValue({ removed: false });
    openApp(native);
    await goTo("Inköp");
    await waitFor(() => expect(native.removeQueuedWrite).toHaveBeenCalled());
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(native.removeQueuedWrite).toHaveBeenCalledTimes(1);
  });
});

describe("the phone's card about a refused purchase", () => {
  it("opens the list the item is on, where its row takes over", async () => {
    const { native } = phone([
      listOf(OTHER_LIST, "Möbler"),
      listOf(LIST_ID, "Veckohandling"),
    ]);
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    expect(await screen.findByText(/Köpt: Bröd\./)).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Visa på listan: Köpt: Bröd" }),
    );
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByText("Det här skickades inte")).toBeNull(),
    );
  });

  it("tells the room when the purchase is left as it is, so its row says no more", async () => {
    const { native } = phone();
    native.failedWrites.set("shop-key-0001", refusedBread());
    openApp(native);
    await goTo("Inköp");
    expect((await breadRow()).getByText(NOT_SAVED)).toBeVisible();
    await goTo("Arbete");
    await userEvent.click(
      await screen.findByRole("button", { name: "Låt vara: Köpt: Bröd" }),
    );
    await waitFor(() => expect(native.failedWrites.size).toBe(0));
    await goTo("Inköp");
    await waitFor(() => expect(screen.queryByText(NOT_SAVED)).toBeNull());
  });

  it("gives the phone the item's name and list with a purchase that has to wait", async () => {
    const { native, server } = phone();
    openApp(native);
    await goTo("Inköp");
    server.online = false;
    await userEvent.click(
      await screen.findByRole("button", { name: "Markera Bröd som köpt" }),
    );
    await waitFor(() =>
      expect(native.queuePurchase).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: BREAD,
          name: "Bröd",
          listId: LIST_ID,
        }),
      ),
    );
  });
});
