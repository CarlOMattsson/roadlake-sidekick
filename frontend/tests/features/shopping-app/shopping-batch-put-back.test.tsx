import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { ShoppingRoom } from "@/features/shopping-app/room";
import { shoppingEn, shoppingSv } from "@/features/shopping-app/labels";
import type { ShoppingItem } from "@/features/shopping-app/transport";

// The batch card after add_shopping_items (backend 24be2a14): a bought item that matched is "Back on the list", and a
// possible match (another unit, a similar name) is one line under its new row that asks. "Yes, put it back" puts the
// bought row back (set_shopping_item_purchased) and trashes the new row (move_to_trash); "Keep both" writes nothing.

const listId = "019f0000-0000-7000-8000-000000000001";

function item(over: Partial<ShoppingItem>): ShoppingItem {
  return {
    id: "019f0000-0000-7000-8000-0000000000a0",
    list_id: listId,
    name: "Milk",
    quantity: "1",
    unit: null,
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

const newBananas = item({
  id: "019f0000-0000-7000-8000-0000000000b1",
  name: "Bananas",
  quantity: "1.5",
  unit: "kg",
});
const boughtBananas = {
  item_id: "019f0000-0000-7000-8000-0000000000b0",
  version: 4,
  name: "Bananas",
  quantity: "2",
  unit: "st",
  reason: "unit_differs" as const,
};
const putBackMilk = item({ quantity: "2", unit: "l", version: 3 });

function result(withMatch = true) {
  return {
    items: [
      { client_ref: "0", item: putBackMilk, merged: true, put_back: true },
      {
        client_ref: "1",
        item: newBananas,
        merged: false,
        put_back: false,
        possible_matches: withMatch ? [boughtBananas] : [],
      },
    ],
    evaluated_on: "2026-10-24",
    list_name: "Weekly shopping",
    merged_count: 1,
    put_back_count: 1,
    open_count: 4,
  };
}

function rowText(text: string) {
  return screen.getByText(
    (_content, element) =>
      element?.tagName === "LI" && element.textContent === text,
  );
}

type Call = Mock<(name: string, args?: unknown) => Promise<unknown>>;

function room(
  locale: "en" | "sv",
  call: Call,
  { withTrash = true, withMatch = true } = {},
) {
  document.head.innerHTML = `<meta name="sidekick-app-locale" content="${locale}">`;
  const updateModelContext = vi.fn().mockResolvedValue(undefined);
  render(
    <ShoppingRoom
      mode="inline"
      transport={{
        call: call as never,
        requestDisplayMode: vi.fn() as never,
        updateModelContext: updateModelContext as never,
        ...(withTrash
          ? {}
          : { supportsTool: (name: string) => name !== "move_to_trash" }),
      }}
      initial={result(withMatch)}
      resultId={1}
    />,
  );
  return { updateModelContext };
}

/** A host that answers both writes; the put-back answers the bought row as stored, open again. */
function answering(): Call {
  return vi.fn((name: string): Promise<unknown> => {
    if (name === "set_shopping_item_purchased")
      return Promise.resolve({
        item: item({
          id: boughtBananas.item_id,
          name: "Bananas",
          quantity: "2",
          unit: "st",
          version: 5,
        }),
      });
    if (name === "move_to_trash") return Promise.resolve({ version: 1 });
    return new Promise(() => undefined);
  });
}

afterEach(() => {
  document.head.innerHTML = "";
});

describe("batch card: put back and possible matches", () => {
  it("says a put-back item is back on the list, in English and Swedish", () => {
    room("en", answering(), { withMatch: false });
    expect(rowText("Back on the list: Milk, 2 l")).toBeInTheDocument();
    expect(screen.queryByText(/Updated:/)).not.toBeInTheDocument();
    expect(shoppingSv.putBackPrefix).toBe("Tillbaka på listan:");
  });

  it("asks once under the new row, naming the bought item and its amount", () => {
    room("sv", answering());
    expect(rowText("Tillagd: Bananas, 1,5 kg")).toBeInTheDocument();
    expect(
      screen.getByText("Bananas finns redan som köpt (2 st) — samma?"),
    ).toBeInTheDocument();
    const same = screen.getByRole("button", { name: "Ja, lägg tillbaka" });
    expect(same).toHaveAccessibleDescription(
      "Bananas finns redan som köpt (2 st) — samma?",
    );
    expect(
      screen.getByRole("button", { name: "Behåll båda" }),
    ).toBeInTheDocument();
  });

  it("Yes puts the bought row back, then trashes the new row, and the row says so", async () => {
    const user = userEvent.setup();
    const call = answering();
    const { updateModelContext } = room("en", call);
    await user.click(screen.getByRole("button", { name: "Yes, put it back" }));
    await waitFor(() =>
      expect(rowText("Back on the list: Bananas, 2 st")).toBeInTheDocument(),
    );
    expect(call.mock.calls.map(([name]) => name)).toEqual([
      "set_shopping_item_purchased",
      "move_to_trash",
    ]);
    expect(call).toHaveBeenNthCalledWith(1, "set_shopping_item_purchased", {
      item_id: boughtBananas.item_id,
      purchased: false,
      version: 4,
      idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
    });
    expect(call).toHaveBeenNthCalledWith(2, "move_to_trash", {
      kind: "shopping_item",
      record_id: newBananas.id,
      version: newBananas.version,
      idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
    });
    expect(screen.queryByText(/already bought/)).not.toBeInTheDocument();
    expect(rowText("Back on the list: Bananas, 2 st")).toHaveFocus();
    expect(updateModelContext).toHaveBeenCalledWith(
      shoppingEn.matchModelNote.same,
    );
  });

  it("Keep both writes nothing and drops the question", async () => {
    const user = userEvent.setup();
    const call = answering();
    const { updateModelContext } = room("en", call);
    await user.click(screen.getByRole("button", { name: "Keep both" }));
    expect(call).not.toHaveBeenCalled();
    expect(screen.queryByText(/already bought/)).not.toBeInTheDocument();
    expect(rowText("Added: Bananas, 1.5 kg")).toHaveFocus();
    expect(updateModelContext).toHaveBeenCalledWith(
      shoppingEn.matchModelNote.keepBoth,
    );
  });

  it("a failed trash keeps the question; Try again repeats only the trash, with the same key", async () => {
    const user = userEvent.setup();
    let trashTries = 0;
    const base = answering();
    const call: Call = vi.fn((name: string, args?: unknown) => {
      if (name === "move_to_trash" && trashTries++ === 0)
        return Promise.reject(new Error("offline"));
      return base(name, args);
    });
    room("en", call);
    await user.click(screen.getByRole("button", { name: "Yes, put it back" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t change the list.",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(rowText("Back on the list: Bananas, 2 st")).toBeInTheDocument(),
    );
    const names = call.mock.calls.map(([name]) => name);
    expect(names).toEqual([
      "set_shopping_item_purchased",
      "move_to_trash",
      "move_to_trash",
    ]);
    const keys = call.mock.calls
      .filter(([name]) => name === "move_to_trash")
      .map(([, args]) => (args as { idempotency_key: string }).idempotency_key);
    expect(keys[0]).toBe(keys[1]);
  });

  it("without move_to_trash the card names the match but offers no buttons", () => {
    room("en", answering(), { withTrash: false });
    expect(
      screen.getByText("Bananas is already bought (2 st) — same?"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Yes, put it back" }),
    ).not.toBeInTheDocument();
  });

  it("leaves out a bare 1 without a unit", () => {
    document.head.innerHTML = '<meta name="sidekick-app-locale" content="en">';
    render(
      <ShoppingRoom
        mode="inline"
        transport={{
          call: answering() as never,
          requestDisplayMode: vi.fn() as never,
          updateModelContext: vi.fn().mockResolvedValue(undefined) as never,
        }}
        initial={{
          ...result(),
          items: [
            {
              client_ref: "0",
              item: newBananas,
              possible_matches: [
                {
                  ...boughtBananas,
                  quantity: "1",
                  unit: null,
                  reason: "similar_name",
                },
              ],
            },
          ],
        }}
        resultId={1}
      />,
    );
    expect(
      screen.getByText("Bananas is already bought — same?"),
    ).toBeInTheDocument();
  });

  it("the match labels have both languages", () => {
    expect(shoppingEn.boughtMatch("Bananas", "2")).toBe(
      "Bananas is already bought (2) — same?",
    );
    expect(shoppingSv.matchKeepBoth).toBe("Behåll båda");
    expect(shoppingEn.matchKeepBoth).toBe("Keep both");
  });
});
