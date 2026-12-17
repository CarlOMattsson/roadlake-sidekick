import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LIBRARY_LABELS,
  libraryLabelsFor,
} from "@/features/library-app/labels";
import { rowMeta, snippetText, titleOf } from "@/features/library-app/model";
import { LibraryRoom } from "@/features/library-app/room";
import { captureOf } from "@/features/library-app/transport";
import { HostToolError } from "@/features/mcp-apps/bridge";
import type { RoomProps, RoomTransport } from "@/features/mcp-apps/room-types";
import {
  emptyLists,
  facts,
  itemResult,
  libraryIds,
  list,
  lists,
  page,
  row,
  rows,
  search,
} from "../../e2e/library-fixtures";

// The room in jsdom over a fake host transport: one column, nothing is measured.

type Args = Record<string, unknown>;
type Answers = Record<string, (args: Args) => unknown>;

const defaults: Answers = {
  list_library: (args) => lists[args.view as keyof typeof lists],
  search_library: () => search,
  get_library_item: (args) =>
    itemResult(Object.values(rows).find((one) => one.id === args.item_id)!),
  get_library_page: () => page,
  list_review_facts: () => ({ facts: [] }),
};

function setup(answers: Answers = {}, props: Partial<RoomProps> = {}) {
  const calls: { name: string; args: Args }[] = [];
  const all = { ...defaults, ...answers };
  const transport: RoomTransport = {
    call: vi.fn((name: string, args: object) => {
      calls.push({ name, args: args as Args });
      const answer = all[name];
      if (!answer) return Promise.reject(new HostToolError("not_found"));
      // An answer that throws is a refused call.
      return Promise.resolve(args as Args).then(answer) as Promise<never>;
    }),
    requestDisplayMode: vi.fn(() => Promise.resolve("fullscreen" as const)),
    updateModelContext: vi.fn(() => Promise.resolve()),
  };
  const onNavigate = vi.fn();
  const room = (more: Partial<RoomProps> = {}) => (
    <LibraryRoom
      mode="full"
      resultId={1}
      transport={transport}
      onNavigate={onNavigate}
      {...props}
      {...more}
    />
  );
  const view = render(room());
  return {
    calls,
    onNavigate,
    rerender: (more: Partial<RoomProps>) => view.rerender(room(more)),
    of: (name: string) => calls.filter((call) => call.name === name),
  };
}

const item = (
  row: keyof typeof rows,
  answers?: Answers,
  props?: Partial<RoomProps>,
) => setup(answers, { view: "item", initial: itemResult(rows[row]), ...props });

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: new Date("2026-12-11T09:00:00Z"),
  });
  document.documentElement.lang = "sv";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const section = async (name: string | RegExp) =>
  (await screen.findByRole("heading", { name })).closest("section")!;

describe("the lists", () => {
  it("has what is read next on top, then the unread without it, then what waits for Claude", async () => {
    setup();
    const next = await section(/^Läs härnäst\s*\(2\)$/);
    const unread = await section(/^Övrigt att läsa\s*\(2\)$/);
    const waiting = await section(/^Väntar på bearbetning\s*\(2\)$/);
    expect(within(next).getAllByRole("button")).toHaveLength(2);
    expect(within(unread).getByText(rows.heat.title)).toBeInTheDocument();
    expect(within(unread).queryByText(rows.sleep.title)).toBeNull();
    expect(
      within(waiting).getByText(rows.pastedText.title),
    ).toBeInTheDocument();
    expect(
      next.compareDocumentPosition(unread) &
        unread.compareDocumentPosition(waiting) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("opens a source as a record beside or above the list", async () => {
    const { onNavigate } = setup();
    await userEvent.click(
      await screen.findByRole("button", { name: /^Värmepump i hus/ }),
    );
    expect(onNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        room: "library",
        view: "item",
        id: libraryIds.heat,
      }),
    );
  });

  it("asks the server for one topic, and says when nothing in it is unread", async () => {
    const { of } = setup({
      list_library: (args) =>
        args.topic_id
          ? emptyLists[args.view as keyof typeof lists]
          : lists[args.view as keyof typeof lists],
    });
    await userEvent.click(
      within(
        await screen.findByRole("group", { name: "Filtrera på ämne" }),
      ).getByRole("button", { name: "Inlärning" }),
    );
    expect(
      await screen.findByText("Inget kvar att läsa i det här ämnet."),
    ).toBeInTheDocument();
    expect(
      of("list_library").some(
        (call) =>
          call.args.view === "unread" &&
          call.args.topic_id === libraryIds.topicLearning,
      ),
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Visa alla ämnen" }),
    );
    expect(await screen.findByText(rows.heat.title)).toBeInTheDocument();
  });

  it("reads on from the cursor", async () => {
    const { of } = setup({
      list_library: (args) =>
        args.view !== "all"
          ? emptyLists[args.view as keyof typeof lists]
          : args.cursor === "more"
            ? list("all", [rows.garden], { total: 2 })
            : list("all", [rows.heat], { total: 2, next_cursor: "more" }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Alla" }));
    await userEvent.click(
      await screen.findByRole("button", { name: /^Visa fler/ }),
    );
    expect(await screen.findByText(rows.garden.title)).toBeInTheDocument();
    expect(screen.getByText(rows.heat.title)).toBeInTheDocument();
    expect(of("list_library").at(-1)!.args.cursor).toBe("more");
  });

  it("an empty library names its three ways in", async () => {
    setup({
      list_library: (args) => emptyLists[args.view as keyof typeof lists],
    });
    expect(await screen.findByText("Biblioteket är tomt.")).toBeInTheDocument();
    for (const way of ["Från telefonen", "Med Claude", "Från Obsidian"])
      expect(screen.getByText(way)).toBeInTheDocument();
  });

  it("a failed read is said and tried again", async () => {
    let down = true;
    setup({
      list_library: (args) => {
        if (down) throw new HostToolError(undefined);
        return lists[args.view as keyof typeof lists];
      },
    });
    const again = await screen.findByRole("button", { name: /Försök igen/ });
    down = false;
    await userEvent.click(again);
    expect(await screen.findByText(rows.sleep.title)).toBeInTheDocument();
  });

  it("reads again in place when another room has written", async () => {
    const { of, rerender } = setup({}, { refreshKey: 0 });
    await section(/^Läs härnäst/);
    const before = of("list_library").length;
    rerender({ refreshKey: 1 });
    await waitFor(() =>
      expect(of("list_library").length).toBeGreaterThan(before),
    );
    expect(screen.getByText(rows.sleep.title)).toBeInTheDocument();
  });
});

describe("saving with +", () => {
  it("reads what was pasted as a link, a text, or both", () => {
    expect(captureOf("  https://example.com/a ")).toEqual({
      url: "https://example.com/a",
    });
    expect(captureOf("https://example.com/a\n\nHela texten")).toEqual({
      url: "https://example.com/a",
      text: "Hela texten",
    });
    expect(captureOf("Se https://example.com/a")).toEqual({
      text: "Se https://example.com/a",
    });
    expect(captureOf("javascript:alert(1)")).toEqual({
      text: "javascript:alert(1)",
    });
    expect(captureOf(" \n ")).toBeUndefined();
  });

  it("keeps the words and the key when the save failed", async () => {
    let down = true;
    const { of } = setup({
      capture_to_library: () => {
        if (down) throw new HostToolError(undefined);
        return itemResult(rows.captured);
      },
    });
    await section(/^Läs härnäst/);
    await userEvent.click(
      screen.getByRole("button", { name: "Spara en länk eller text" }),
    );
    const field = screen.getByRole("textbox");
    await userEvent.type(field, "https://example.com/a{Enter}");
    await screen.findByRole("alert");
    expect(field).toHaveValue("https://example.com/a");
    down = false;
    await userEvent.type(field, "{Enter}");
    expect(await screen.findByText("Sparad i biblioteket")).toBeInTheDocument();
    const [first, second] = of("capture_to_library");
    expect(second!.args.idempotency_key).toBe(first!.args.idempotency_key);
  });

  it("says it is saved, with no source to show, when the phone kept the capture for the network", async () => {
    const { onNavigate } = setup({
      capture_to_library: () => ({ capture: { id: "queued-1" } }),
    });
    await section(/^Läs härnäst/);
    await userEvent.click(
      screen.getByRole("button", { name: "Spara en länk eller text" }),
    );
    await userEvent.type(
      screen.getByRole("textbox"),
      "https://example.com/a{Enter}",
    );
    expect(await screen.findByText("Sparad i biblioteket")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Visa" })).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("says when the link was there already", async () => {
    setup({
      capture_to_library: () => ({
        ...itemResult(rows.heat),
        already_saved: true,
      }),
    });
    await section(/^Läs härnäst/);
    await userEvent.click(
      screen.getByRole("button", { name: "Spara en länk eller text" }),
    );
    await userEvent.type(
      screen.getByRole("textbox"),
      "https://example.com/a{Enter}",
    );
    expect(
      await screen.findByText(/Finns redan|fanns redan/i),
    ).toBeInTheDocument();
  });
});

describe("the reading tab's groups", () => {
  it("names what is left 'Kvar att läsa' when nothing is marked, counting its own rows", async () => {
    const unmarked = lists.unread.items.map((one) => ({
      ...one,
      read_next: false,
    }));
    setup({
      list_library: (args) =>
        args.view === "read_next"
          ? list("read_next", [])
          : args.view === "unread"
            ? list("unread", unmarked)
            : lists[args.view as keyof typeof lists],
    });
    const left = await section(/^Kvar att läsa\s*\(4\)$/);
    expect(within(left).getAllByRole("button")).toHaveLength(4);
    expect(screen.queryByRole("heading", { name: /^Läs härnäst/ })).toBeNull();
    expect(
      screen.getByRole("heading", { name: /^Väntar på bearbetning/ }),
    ).toBeInTheDocument();
  });

  it("says that Läst took the source off Läs härnäst, and Ångra gives back both", async () => {
    const { of } = item("sleep", {
      update_library_item: (args) => {
        const changes = args.changes as {
          reading_state?: string;
          read_next?: boolean;
        };
        return {
          item: {
            ...rows.sleep,
            reading_state: changes.reading_state ?? rows.sleep.reading_state,
            // The server's rule: a read source is no longer next.
            read_next:
              changes.reading_state === "read"
                ? false
                : (changes.read_next ?? rows.sleep.read_next),
            version: (args.expected_version as number) + 1,
          },
        };
      },
    });
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    expect(
      await screen.findByText("Läst och borttagen från Läs härnäst"),
    ).toBeInTheDocument();
    // The switch gives way to a line in its place, so the text under it does not move.
    expect(screen.queryByRole("switch", { name: "Läs härnäst" })).toBeNull();
    expect(screen.getByText("Läst, så inte i Läs härnäst")).toHaveClass(
      "lib-next",
    );
    await userEvent.click(screen.getByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(of("update_library_item")).toHaveLength(2));
    expect(of("update_library_item")[1]!.args).toMatchObject({
      expected_version: rows.sleep.version + 1,
      changes: { reading_state: "added", read_next: true },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Oläst" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(screen.getByRole("switch", { name: "Läs härnäst" })).toBeChecked();
  });

  it("sends the earlier times with Ångra so the source keeps its place in Läs härnäst", async () => {
    const skimmed = {
      ...rows.sleep,
      reading_state: "skimmed" as const,
      read_next: true,
      skimmed_at: "2026-12-10T08:00:00Z",
      read_next_at: "2026-12-09T07:00:00Z",
    };
    const { of } = setup(
      {
        update_library_item: (args) => ({
          item: {
            ...skimmed,
            reading_state: (args.changes as { reading_state: string })
              .reading_state,
            read_next: false,
            read_next_at: null,
            version: (args.expected_version as number) + 1,
          },
        }),
      },
      { view: "item", initial: itemResult(skimmed) },
    );
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(of("update_library_item")).toHaveLength(2));
    expect(of("update_library_item")[0]!.args.changes).toEqual({
      reading_state: "read",
    });
    expect(of("update_library_item")[1]!.args.changes).toEqual({
      reading_state: "skimmed",
      read_next: true,
      restore_skimmed_at: "2026-12-10T08:00:00Z",
      restore_read_next_at: "2026-12-09T07:00:00Z",
    });
  });

  it("sends no restore time for a time the source did not have", async () => {
    const { of } = item("sleep", {
      update_library_item: (args) => ({
        item: {
          ...rows.sleep,
          read_next: false,
          version: (args.expected_version as number) + 1,
        },
      }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(of("update_library_item")).toHaveLength(2));
    expect(of("update_library_item")[1]!.args.changes).toEqual({
      reading_state: "added",
      read_next: true,
    });
  });

  it("gives back Skummad, not Oläst, when Ångra follows Läst on a skimmed source", async () => {
    const skimmed = { ...rows.sleep, reading_state: "skimmed" as const };
    const { of } = setup(
      {
        update_library_item: (args) => ({
          item: {
            ...skimmed,
            ...(args.changes as object),
            read_next:
              (args.changes as { reading_state?: string }).reading_state ===
              "read"
                ? false
                : true,
            version: (args.expected_version as number) + 1,
          },
        }),
      },
      { view: "item", initial: itemResult(skimmed) },
    );
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    await userEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(of("update_library_item")).toHaveLength(2));
    expect(of("update_library_item")[1]!.args).toMatchObject({
      changes: { reading_state: "skimmed", read_next: true },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Skummad" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(screen.getByRole("switch", { name: "Läs härnäst" })).toBeChecked();
  });

  it("says nothing more when Läst was not marked to read next", async () => {
    item("heat", {
      update_library_item: () => ({
        item: { ...rows.heat, reading_state: "read", version: 9 },
      }),
    });
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Läst" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(screen.queryByText(/borttagen från Läs härnäst/)).toBeNull();
  });
});

describe("a source", () => {
  it("has one tap per reading step, in both directions, at the version it was read", async () => {
    const updated = {
      ...rows.memory,
      reading_state: "read" as const,
      version: 5,
    };
    const { of } = item("memory", {
      update_library_item: (args) =>
        args.expected_version === 4
          ? { item: updated }
          : { item: { ...updated, reading_state: "added", version: 6 } },
    });
    const steps = screen.getByRole("group", {
      name: "Lässtatus",
    });
    const step = (name: string) => within(steps).getByRole("button", { name });
    expect(step("Skummad")).toHaveAttribute("aria-pressed", "true");
    expect(within(steps).getAllByRole("button")).toHaveLength(3);
    await userEvent.click(step("Läst"));
    await waitFor(() =>
      expect(step("Läst")).toHaveAttribute("aria-pressed", "true"),
    );
    await userEvent.click(step("Oläst"));
    await waitFor(() =>
      expect(step("Oläst")).toHaveAttribute("aria-pressed", "true"),
    );
    expect(
      of("update_library_item").map((call) => call.args.expected_version),
    ).toEqual([4, 5]);
  });

  it("shows Memorerad as a result and offers no way to set it", () => {
    item("note");
    expect(
      screen.getByText("Alla 4 kort från källan sitter."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /memorerad/i })).toBeNull();
  });

  it("reads the source again when someone else changed it", async () => {
    const { of } = item("sleep", {
      update_library_item: () => {
        throw new HostToolError("conflict");
      },
    });
    await userEvent.click(screen.getByRole("button", { name: "Läst" }));
    await waitFor(() => expect(of("get_library_item")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Oläst" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("reads a long text on from where it stopped", async () => {
    const { of } = item(
      "sleep",
      {
        get_library_item: (args) => ({
          ...itemResult(rows.sleep),
          body: args.body_offset
            ? { markdown: " Den andra halvan.", next_offset: null }
            : { markdown: "Den första halvan.", next_offset: 18 },
        }),
      },
      {
        initial: {
          ...itemResult(rows.sleep),
          body: { markdown: "Den första halvan.", next_offset: 18 },
        },
      },
    );
    await userEvent.click(screen.getByRole("button", { name: "Läs vidare" }));
    // The parts are one text: the second goes on where the first was cut.
    expect(
      await screen.findByText("Den första halvan. Den andra halvan."),
    ).toBeInTheDocument();
    expect(of("get_library_item")[0]!.args).toMatchObject({ body_offset: 18 });
  });

  it("drops a fact card after a question, never at the first press", async () => {
    const { of } = item("memory", {
      list_review_facts: () => ({ facts }),
      trash_review_fact: () => ({}),
    });
    await userEvent.click(
      await screen.findByRole("button", {
        name: `Ta bort kortet: ${facts[0]!.prompt}`,
      }),
    );
    expect(of("trash_review_fact")).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    await waitFor(() => expect(of("trash_review_fact")).toHaveLength(1));
    await waitFor(() =>
      expect(screen.queryByText(facts[0]!.prompt)).toBeNull(),
    );
  });

  it("goes to the trash and comes back with Ångra", async () => {
    const { of } = item("sleep", {
      move_to_trash: () => ({ version: 2 }),
      restore_from_trash: () => ({ version: 3 }),
    });
    await userEvent.click(screen.getByRole("button", { name: /^Fler val/ }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Ta bort ur biblioteket" }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() => expect(of("restore_from_trash")).toHaveLength(1));
    expect(of("restore_from_trash")[0]!.args).toMatchObject({
      kind: "library_item",
      record_id: libraryIds.sleep,
      version: 2,
    });
  });

  it("names an untidied link by its address without the scheme", async () => {
    expect(titleOf({ title: "https://www.example.com/a/" })).toBe(
      "example.com/a",
    );
    expect(titleOf({ title: "Om https://example.com" })).toBe(
      "Om https://example.com",
    );
    item("captured");
    expect(await screen.findByText("Inte bearbetad än")).toBeInTheDocument();
  });
});

describe("a text Claude has not tidied", () => {
  const captured = (text: string, next_offset: number | null = null) => ({
    ...itemResult(rows.pastedText),
    capture: { text, first_line: 1, next_offset },
  });

  it("is read as it was pasted, marked, and never as markup", () => {
    const pasted = "# Zoner\n  - zon 1\n**<b>driften</b>**";
    item("pastedText", {}, { initial: captured(pasted) });
    const text = screen.getByRole("region", { name: "Text" });
    expect(text.querySelector(".lib-raw")!.textContent).toBe(pasted);
    expect(text.querySelector("h3, li, b, strong")).toBeNull();
    expect(screen.getByText(/^Obearbetad text/)).toBeInTheDocument();
    expect(screen.queryByText("Inte bearbetad än")).toBeNull();
  });

  it("is fetched when the result that opened the source left it out, and read on", async () => {
    const { of } = item("pastedText", {
      get_library_item: (args) =>
        args.body_offset ? captured("Rad två") : captured("Rad ett\n", 8),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Läs vidare" }),
    );
    await waitFor(() =>
      expect(document.querySelector(".lib-raw")!.textContent).toBe(
        "Rad ett\nRad två",
      ),
    );
    expect(of("get_library_item").at(-1)!.args).toMatchObject({
      body_offset: 8,
    });
  });
});

describe("where a source comes from", () => {
  const t = libraryLabelsFor("sv");
  const ownText = { url: null, source_domain: null } as const;

  it("is its site, how the owner's text came in, or nothing when it is not known", () => {
    expect(rowMeta(row({ captured_via: "claude" }), t)).toBe(
      "example.com · 6 min",
    );
    expect(rowMeta(row({ ...ownText, captured_via: "app" }), t)).toBe(
      "Inklistrad text · 6 min",
    );
    expect(rowMeta(row({ ...ownText, captured_via: "companion" }), t)).toBe(
      "Delad text · 6 min",
    );
    expect(rowMeta(row({ ...ownText, captured_via: "vault" }), t)).toBe(
      "Från Obsidian · 6 min",
    );
    // A book Claude saved has no address: that does not make it a pasted text.
    expect(rowMeta(row({ ...ownText, captured_via: "claude" }), t)).toBe(
      "6 min",
    );
  });

  it("gives way to the day it was saved when there is nothing else to say", () => {
    expect(
      rowMeta(
        row({ ...ownText, captured_via: "claude", reading_minutes: null }),
        t,
      ),
    ).toBe("sparad 9 dec");
  });
});

describe("the words around a match", () => {
  it("shows no half of a [[link]] that the piece was cut in", () => {
    expect(snippetText("innan [[Sömn]] och [[Utspridd rep")).toBe(
      "innan Sömn och Utspridd rep",
    );
    expect(snippetText("tition|att sprida]] hjälper [[Minne|minn")).toBe(
      "att sprida hjälper minn",
    );
  });
});

describe("a search", () => {
  const found = {
    ...search,
    items: [{ ...rows.sleep, snippet: "Sömnen **befäster** &lt;fakta&gt;" }],
    pages: [
      {
        id: libraryIds.topicLearning,
        title: "Inlärning",
        snippet: "## Sov på det Se [[Minne|minnet]] och sömnen.",
      },
    ],
    total: 2,
  };

  it("lists the topics apart from the sources, each with the words that matched", async () => {
    const { onNavigate } = setup({ search_library: () => found });
    await section(/^Läs härnäst/);
    await userEvent.click(
      screen.getByRole("button", { name: "Sök i biblioteket" }),
    );
    await userEvent.type(screen.getByRole("searchbox"), "sömn");
    const topics = await screen.findByRole("group", { name: "Ämnen" });
    const sources = screen.getByRole("group", { name: "Källor" });
    expect(
      within(topics).getByText("Sov på det Se minnet och sömnen."),
    ).toBeInTheDocument();
    expect(
      within(sources).getByText("Sömnen befäster <fakta>"),
    ).toBeInTheDocument();
    expect(within(sources).queryByText("Inlärning")).toBeNull();
    await userEvent.click(
      within(topics).getByRole("button", { name: /^Inlärning/ }),
    );
    expect(onNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ view: "page", id: libraryIds.topicLearning }),
    );
  });

  it("has no empty group when only topics match, inline neither", () => {
    setup(
      {},
      {
        mode: "inline",
        view: "list",
        initial: { ...found, items: [], total: 1 },
      },
    );
    expect(screen.getByText("1 träff för ”sömn”")).toBeInTheDocument();
    expect(screen.getByText("Inlärning")).toBeInTheDocument();
    expect(screen.getByText(/^Ämne · Sov på det/)).toBeInTheDocument();
  });
});

describe("a wiki page", () => {
  it("says who wrote it from how many sources, and opens them", async () => {
    const { onNavigate } = setup({}, { view: "page", initial: page });
    expect(
      screen.getByText(/Skriven av Claude från dina källor · version 3/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Värmepumpar i äldre hus" }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ view: "page", id: libraryIds.topicHome }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /^Varför sömnen/ }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({ view: "item", id: libraryIds.sleep }),
    );
  });
});

it("a topic nobody has written about offers to ask Claude for the page", async () => {
  const sendMessage = vi.fn(() => Promise.resolve(true));
  setup(
    {},
    {
      view: "page",
      sendMessage,
      initial: {
        ...page,
        page: { ...page.page, body_markdown: "", revision: 0 },
      },
    },
  );
  expect(screen.queryByText(/Skriven av/)).toBeNull();
  await userEvent.click(
    screen.getByRole("button", { name: "Be Claude skriva den" }),
  );
  expect(sendMessage).toHaveBeenCalledWith(
    "Skriv bibliotekssidan om ”Inlärning” från dess källor",
  );
});

describe("the inline cards", () => {
  const inline = { mode: "inline", fullscreenAvailable: true } as const;

  it("shows three hits and counts the rest", () => {
    setup(
      {},
      {
        ...inline,
        view: "list",
        initial: {
          ...search,
          items: [rows.sleep, rows.memory, rows.heat, rows.note],
          total: 8,
        },
      },
    );
    expect(screen.getByText("8 träffar för ”sömn”")).toBeInTheDocument();
    expect(screen.queryByText(rows.note.title)).toBeNull();
    expect(screen.getByText(/5 till/)).toBeInTheDocument();
  });

  it("a receipt offers Läs härnäst, pressed once it is chosen", async () => {
    const saved = { ...rows.garden };
    const { of } = setup(
      {
        update_library_item: () => ({
          item: { ...saved, read_next: true, version: 2 },
        }),
      },
      {
        ...inline,
        view: "saved",
        initial: { ...itemResult(saved), already_saved: false },
      },
    );
    await userEvent.click(screen.getByRole("button", { name: "Läs härnäst" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Läs härnäst" }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
    expect(of("update_library_item")[0]!.args).toMatchObject({
      changes: { read_next: true },
    });
  });
});

it("turns on from its own line when it is off", async () => {
  let on = false;
  const { of } = setup({
    list_library: (args) => {
      if (!on) throw new HostToolError("library_off");
      return lists[args.view as keyof typeof lists];
    },
    update_library_settings: () => {
      on = true;
      return { settings: { enabled: true } };
    },
  });
  await userEvent.click(
    await screen.findByRole("button", { name: "Slå på biblioteket" }),
  );
  expect(await screen.findByText(rows.sleep.title)).toBeInTheDocument();
  expect(of("update_library_settings")[0]!.args).toMatchObject({
    enabled: true,
  });
});

it("says the same things in both languages", () => {
  const shape = (value: unknown): unknown =>
    typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, one]) => [key, shape(one)]),
        )
      : typeof value;
  expect(shape(LIBRARY_LABELS.sv)).toEqual(shape(LIBRARY_LABELS.en));
});
